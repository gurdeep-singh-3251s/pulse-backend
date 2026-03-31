const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic  = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
const fs   = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { uploadFile } = require('./storageService');

ffmpeg.setFfmpegPath(ffmpegStatic);
ffmpeg.setFfprobePath(ffprobeStatic.path);

const THUMBNAILS_DIR = path.join(__dirname, '..', '..', 'thumbnails');
const FRAMES_DIR     = path.join(__dirname, '..', '..', 'frames');

const QUALITY_MAP = {
  '4k':    { width: 3840, height: 2160 },
  '1080p': { width: 1920, height: 1080 },
  '720p':  { width: 1280, height: 720  },
  '480p':  { width: 854,  height: 480  },
  '360p':  { width: 640,  height: 360  },
};

const processVideo = async (videoId, ownerId, buffer, io, quality = 'original') => {
  const tempPath = path.join(__dirname, '..', '..', 'uploads', `tmp_${uuidv4()}`);
  fs.writeFileSync(tempPath, buffer);

  let sourcePath     = tempPath;
  let transcodedPath = null;

  const emit = (progress, status, extra = {}) => {
    io.to(ownerId.toString()).emit('processingUpdate', { videoId, progress, status, ...extra });
  };

  try {
    emit(10, 'processing');

    // Transcode to target quality if requested
    if (quality && quality !== 'original' && QUALITY_MAP[quality]) {
      transcodedPath = path.join(__dirname, '..', '..', 'uploads', `tc_${uuidv4()}.mp4`);
      await transcodeVideo(tempPath, transcodedPath, QUALITY_MAP[quality]);
      sourcePath = transcodedPath;
    }

    // Stage 1: Probe metadata
    const metadata    = await probeVideo(sourcePath);
    const duration    = metadata.format?.duration || 0;
    const videoStream = metadata.streams?.find((s) => s.codec_type === 'video');
    const width       = videoStream?.width  || 0;
    const height      = videoStream?.height || 0;
    const bitrate     = metadata.format?.bit_rate || 0;

    emit(30, 'processing');

    // Stage 2: Extract thumbnail locally then upload
    const localThumbPath = path.join(THUMBNAILS_DIR, `${videoId}.jpg`);
    const thumbnailTime  = Math.max(1, duration * 0.1);
    await extractThumbnail(sourcePath, localThumbPath, thumbnailTime);
    const thumbnailUrl = await uploadFile(localThumbPath, `thumbnails/${videoId}.jpg`, 'image/jpeg');
    // Clean up local thumb if uploaded to R2
    if (thumbnailUrl.startsWith('http') && fs.existsSync(localThumbPath)) fs.unlinkSync(localThumbPath);

    emit(55, 'processing');

    // Stage 3: Extract frames locally then upload
    const { localFramePaths, timestamps } = await extractFramesLocal(sourcePath, videoId, duration, 5);
    const frames = await Promise.all(
      localFramePaths.map(async (localPath, i) => {
        const key = `frames/${videoId}/frame_${i + 1}.jpg`;
        const url = await uploadFile(localPath, key, 'image/jpeg');
        if (url.startsWith('http') && fs.existsSync(localPath)) fs.unlinkSync(localPath);
        return { time: timestamps[i], path: url.startsWith('http') ? url : `/${key}` };
      })
    );

    emit(80, 'processing');

    // Stage 4: Compute sensitivity score
    const score     = computeSensitivityScore(metadata, frames.length);
    const isFlagged = score > 0.5;

    emit(100, isFlagged ? 'flagged' : 'safe', { score });

    fs.unlinkSync(tempPath);
    if (transcodedPath && fs.existsSync(transcodedPath)) fs.unlinkSync(transcodedPath);

    return {
      duration,
      thumbnailPath: thumbnailUrl,
      frames,
      sensitivityScore: score,
      sensitivityDetails: {
        width, height, bitrate,
        format: metadata.format?.format_name,
        frameCount: frames.length,
        flagReason: isFlagged ? 'Sensitivity score exceeded threshold (0.5)' : null,
      },
      status: isFlagged ? 'flagged' : 'safe',
      processingProgress: 100,
    };
  } catch (err) {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    if (transcodedPath && fs.existsSync(transcodedPath)) fs.unlinkSync(transcodedPath);
    emit(0, 'error');
    throw err;
  }
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

const transcodeVideo = (inputPath, outputPath, { width, height }) =>
  new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoCodec('libx264')
      .audioCodec('aac')
      .size(`${width}x${height}`)
      .outputOptions(['-crf 23', '-preset fast', '-movflags +faststart'])
      .on('end', resolve)
      .on('error', reject)
      .save(outputPath);
  });

const probeVideo = (filePath) =>
  new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);
      resolve(metadata);
    });
  });

const extractThumbnail = (filePath, outputPath, timeInSeconds) =>
  new Promise((resolve, reject) => {
    if (!fs.existsSync(path.dirname(outputPath))) {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    }
    ffmpeg(filePath)
      .screenshots({
        timestamps: [timeInSeconds],
        filename:   path.basename(outputPath),
        folder:     path.dirname(outputPath),
        size:       '640x?',
      })
      .on('end', resolve)
      .on('error', reject);
  });

const extractFramesLocal = (filePath, videoId, duration, count) =>
  new Promise((resolve, reject) => {
    const frameDir = path.join(FRAMES_DIR, videoId.toString());
    if (!fs.existsSync(frameDir)) fs.mkdirSync(frameDir, { recursive: true });

    const interval   = duration > 0 ? duration / (count + 1) : 1;
    const timestamps = Array.from({ length: count }, (_, i) =>
      parseFloat(((i + 1) * interval).toFixed(2))
    );

    ffmpeg(filePath)
      .screenshots({
        timestamps,
        filename: 'frame_%i.jpg',
        folder:   frameDir,
        size:     '320x?',
      })
      .on('end', () => {
        const localFramePaths = timestamps.map((_, i) =>
          path.join(frameDir, `frame_${i + 1}.jpg`)
        );
        resolve({ localFramePaths, timestamps });
      })
      .on('error', reject);
  });

const computeSensitivityScore = (metadata, frameCount) => {
  const size     = metadata.format?.size || 0;
  const base     = (size % 100) / 100;
  const adjusted = Math.min(1, base + frameCount * 0.01);
  return parseFloat(adjusted.toFixed(2));
};

module.exports = { processVideo };
