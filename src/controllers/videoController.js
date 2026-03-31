/**
 * @fileoverview Video controller — CRUD, streaming, likes, comments, reprocessing.
 *
 * Access model:
 *   admin  → all videos in their organisation
 *   editor → own videos (any visibility) + other users' public videos in org
 *   viewer → public videos in org only
 */

'use strict';

const fs   = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const Video = require('../models/Video');
const { processVideo }          = require('../services/sensitivityService');
const { uploadToCloudflare, deleteFromCloudflare } = require('../services/cloudflareService');
const { deleteFile, USE_R2 } = require('../services/storageService');

const UPLOADS_DIR    = path.join(__dirname, '..', '..', 'uploads');
const THUMBNAILS_DIR = path.join(__dirname, '..', '..', 'thumbnails');
const FRAMES_DIR     = path.join(__dirname, '..', '..', 'frames');

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Returns true if the requesting user is allowed to read the given video.
 * @param {object} user  - req.user (Mongoose doc)
 * @param {object} video - lean Video document
 */
const canAccess = (user, video) => {
  if (user.role === 'admin' && user.organisation === video.organisation) return true;
  const ownerId = video.owner?._id?.toString() ?? video.owner?.toString();
  if (ownerId === user._id.toString()) return true;
  return video.organisation === user.organisation && video.visibility === 'public';
};

/**
 * Appends computed engagement fields to a lean video array.
 * @param {object[]} videos
 * @param {string}   userId
 */
const enrich = (videos, userId) =>
  videos.map((v) => ({
    ...v,
    likesCount:    v.likes?.length ?? 0,
    commentsCount: v.comments?.length ?? 0,
    isLiked:       v.likes?.map(String).includes(userId.toString()) ?? false,
  }));

/** Maps sort param to Mongoose sort object. */
const SORT_MAP = {
  newest: { createdAt: -1 },
  oldest: { createdAt:  1 },
  views:  { views:     -1 },
  likes:  { likesCount:-1 },
};

// ─── Query Builders ───────────────────────────────────────────────────────────

const buildAdminQuery = (user, { status, search, tag } = {}) => {
  const q = { organisation: user.organisation };
  if (status) q.status = status;
  if (search) q.title  = { $regex: search, $options: 'i' };
  if (tag)    q.tags   = tag;
  return q;
};

const buildEditorQuery = (user, { status, search, tag } = {}) => {
  const filters = {};
  if (status) filters.status = status;
  if (search) filters.title  = { $regex: search, $options: 'i' };
  if (tag)    filters.tags   = tag;
  return {
    organisation: user.organisation,
    $or: [{ owner: user._id }, { visibility: 'public' }],
    ...filters,
  };
};

const buildPublicQuery = (user, { status, search, tag } = {}) => {
  const q = { organisation: user.organisation, visibility: 'public' };
  if (status) q.status = status;
  if (search) q.title  = { $regex: search, $options: 'i' };
  if (tag)    q.tags   = tag;
  return q;
};

const buildMyQuery = (user, { status, search } = {}) => {
  const q = { owner: user._id };
  if (status) q.status = status;
  if (search) q.title  = { $regex: search, $options: 'i' };
  return q;
};

// ─── Controllers ─────────────────────────────────────────────────────────────

/**
 * GET /api/videos
 * Paginated video feed filtered by role.
 */
const listVideos = async (req, res, next) => {
  try {
    const { sort = 'newest', page = 1, limit = 20 } = req.query;
    const pageNum  = Math.max(1, Number(page));
    const limitNum = Math.min(100, Math.max(1, Number(limit)));

    const query =
      req.user.role === 'admin'  ? buildAdminQuery(req.user, req.query)  :
      req.user.role === 'editor' ? buildEditorQuery(req.user, req.query) :
                                   buildPublicQuery(req.user, req.query);

    const [videos, total] = await Promise.all([
      Video.find(query)
        .populate('owner', 'name email')
        .sort(SORT_MAP[sort] ?? SORT_MAP.newest)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Video.countDocuments(query),
    ]);

    res.json({
      videos: enrich(videos, req.user._id),
      total,
      page:  pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (err) { next(err); }
};

/**
 * GET /api/videos/mine
 * Current user's own videos (all visibilities).
 */
const listMyVideos = async (req, res, next) => {
  try {
    const { sort = 'newest', page = 1, limit = 20 } = req.query;
    const pageNum  = Math.max(1, Number(page));
    const limitNum = Math.min(100, Math.max(1, Number(limit)));
    const query    = buildMyQuery(req.user, req.query);

    const [videos, total] = await Promise.all([
      Video.find(query)
        .populate('owner', 'name email')
        .sort(SORT_MAP[sort] ?? SORT_MAP.newest)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Video.countDocuments(query),
    ]);

    res.json({
      videos: enrich(videos, req.user._id),
      total,
      page:  pageNum,
      pages: Math.ceil(total / limitNum),
    });
  } catch (err) { next(err); }
};

/**
 * POST /api/videos/upload
 * Saves file to Cloudflare Stream or local disk, then kicks off async FFmpeg pipeline.
 */
const uploadVideo = async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No video file provided' });

    const { buffer, originalname, mimetype, size } = req.file;
    const title       = req.body.title?.trim() || originalname.replace(/\.[^.]+$/, '').trim();
    const description = req.body.description?.trim() || '';
    const visibility  = req.body.visibility === 'private' ? 'private' : 'public';
    const quality     = ['4k','1080p','720p','480p','360p'].includes(req.body.quality) ? req.body.quality : 'original';
    const tags        = req.body.tags
      ? req.body.tags.split(',').map((t) => t.trim()).filter(Boolean)
      : [];

    // Disable CF Stream until token is confirmed working — use local storage
    const useCF = false;

    const videoData = {
      title, description, visibility, quality,
      originalName: originalname, mimetype, size,
      owner: req.user._id, organisation: req.user.organisation,
      tags, status: 'processing', processingProgress: 0,
    };

    if (useCF) {
      try {
        const cf = await uploadToCloudflare(buffer, originalname, mimetype);
        Object.assign(videoData, {
          storageType:    'cloudflare',
          cfStreamId:     cf.uid,
          cfPlaybackUrl:  cf.playbackUrl,
          cfThumbnailUrl: cf.thumbnailUrl,
        });
      } catch (cfErr) {
        console.error('[upload] Cloudflare Stream failed, falling back to local:', cfErr.message);
        const filename = `${uuidv4()}${path.extname(originalname)}`;
        fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
        Object.assign(videoData, { storageType: 'local', filename });
      }
    } else {
      const filename = `${uuidv4()}${path.extname(originalname)}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
      Object.assign(videoData, { storageType: 'local', filename });
    }

    const video = await Video.create(videoData);
    // Respond immediately — processing runs in the background
    res.status(201).json(video);

    const io = req.app.get('io');
    processVideo(video._id, req.user._id, buffer, io, quality)
      .then((result) => Video.findByIdAndUpdate(video._id, result))
      .catch((err) => {
        console.error('[upload] processing failed:', err.message);
        Video.findByIdAndUpdate(video._id, { status: 'error' }).exec();
      });
  } catch (err) { next(err); }
};

/**
 * GET /api/videos/:id
 * Full video metadata including populated comments and engagement fields.
 */
const getVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id)
      .populate('owner', 'name email')
      .populate('comments.user', 'name')
      .lean();

    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (!canAccess(req.user, video)) return res.status(403).json({ message: 'Access denied' });

    res.json({
      ...video,
      likesCount:    video.likes?.length ?? 0,
      commentsCount: video.comments?.length ?? 0,
      isLiked:       video.likes?.map(String).includes(req.user._id.toString()) ?? false,
    });
  } catch (err) { next(err); }
};

/**
 * GET /api/videos/:id/stream
 * HTTP range-request streaming for local files.
 * Cloudflare videos return the HLS playback URL instead.
 */
const streamVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id).lean();
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (!canAccess(req.user, video)) return res.status(403).json({ message: 'Access denied' });

    // Fire-and-forget view increment — don't await to keep latency low
    Video.findByIdAndUpdate(video._id, { $inc: { views: 1 } }).exec();

    if (video.storageType === 'cloudflare') {
      return res.json({ playbackUrl: video.cfPlaybackUrl });
    }

    const filePath = path.join(UPLOADS_DIR, video.filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'File not found on disk' });
    }

    const { size: fileSize } = fs.statSync(filePath);
    const range = req.headers.range;

    if (range) {
      const [rawStart, rawEnd] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(rawStart, 10);
      const end   = rawEnd ? parseInt(rawEnd, 10) : fileSize - 1;

      if (start >= fileSize || end >= fileSize) {
        return res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
      }

      res.writeHead(206, {
        'Content-Range':  `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges':  'bytes',
        'Content-Length': end - start + 1,
        'Content-Type':   video.mimetype,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type':   video.mimetype,
        'Accept-Ranges':  'bytes',
      });
      fs.createReadStream(filePath).pipe(res);
    }
  } catch (err) { next(err); }
};

/**
 * GET /api/videos/:id/thumbnail
 * Serves the FFmpeg-generated JPEG thumbnail (1-day cache).
 * Redirects to Cloudflare thumbnail URL for CF-stored videos.
 */
const getThumbnail = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id).lean();
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (!canAccess(req.user, video)) return res.status(403).json({ message: 'Access denied' });

    if (video.storageType === 'cloudflare' && video.cfThumbnailUrl) {
      return res.redirect(video.cfThumbnailUrl);
    }

    // R2-stored thumbnail — thumbnailPath is a full URL
    if (video.thumbnailPath?.startsWith('http')) {
      return res.redirect(video.thumbnailPath);
    }

    const thumbPath = path.join(THUMBNAILS_DIR, `${video._id}.jpg`);
    if (!fs.existsSync(thumbPath)) {
      return res.status(404).json({ message: 'Thumbnail not ready yet' });
    }

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(thumbPath).pipe(res);
  } catch (err) { next(err); }
};

/**
 * PATCH /api/videos/:id
 * Updates editable metadata fields. Owner or admin only.
 */
const updateVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id);
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (req.user.role !== 'admin' && video.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const { title, description, tags, visibility } = req.body;
    if (title       !== undefined) video.title       = title;
    if (description !== undefined) video.description = description;
    if (tags        !== undefined) video.tags        = tags;
    if (visibility  !== undefined) video.visibility  = visibility;

    await video.save();
    res.json(video);
  } catch (err) { next(err); }
};

/**
 * DELETE /api/videos/:id
 * Removes the video document and all associated files (upload, thumbnail, frames).
 */
const deleteVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id);
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (req.user.role !== 'admin' && video.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Access denied' });
    }

    // Remove from Cloudflare or local disk
    if (video.storageType === 'cloudflare' && video.cfStreamId) {
      await deleteFromCloudflare(video.cfStreamId).catch((e) =>
        console.error('[deleteVideo] CF delete failed:', e.message)
      );
    } else if (video.filename) {
      const fp = path.join(UPLOADS_DIR, video.filename);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }

    // Remove thumbnail
    if (USE_R2) {
      await deleteFile(`thumbnails/${video._id}.jpg`);
      if (video.frames?.length) {
        await Promise.all(video.frames.map((_, i) => deleteFile(`frames/${video._id}/frame_${i + 1}.jpg`)));
      }
    } else {
      const tp = path.join(THUMBNAILS_DIR, `${video._id}.jpg`);
      if (fs.existsSync(tp)) fs.unlinkSync(tp);
      const framesDir = path.join(FRAMES_DIR, video._id.toString());
      if (fs.existsSync(framesDir)) fs.rmSync(framesDir, { recursive: true, force: true });
    }

    await video.deleteOne();
    res.json({ message: 'Video deleted successfully' });
  } catch (err) { next(err); }
};

/**
 * POST /api/videos/:id/like
 * Atomically toggles like using $addToSet / $pull to avoid race conditions.
 */
const likeVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id).lean();
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (!canAccess(req.user, video)) return res.status(403).json({ message: 'Access denied' });

    const uid    = req.user._id;
    const isLiked = video.likes?.map(String).includes(uid.toString()) ?? false;

    const updated = await Video.findByIdAndUpdate(
      video._id,
      isLiked ? { $pull: { likes: uid } } : { $addToSet: { likes: uid } },
      { new: true, select: 'likes' }
    );

    res.json({ likesCount: updated.likes.length, isLiked: !isLiked });
  } catch (err) { next(err); }
};

/**
 * POST /api/videos/:id/comments
 * Appends a comment (max 500 chars) and returns the new comment with populated user.
 */
const commentVideo = async (req, res, next) => {
  try {
    const { text } = req.body;
    if (!text?.trim()) return res.status(400).json({ message: 'Comment text is required' });

    const video = await Video.findById(req.params.id);
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (!canAccess(req.user, video)) return res.status(403).json({ message: 'Access denied' });

    video.comments.push({ user: req.user._id, text: text.trim() });
    await video.save();

    // Populate only the new comment to avoid re-fetching the whole document
    await video.populate({ path: 'comments.user', select: 'name', match: { _id: req.user._id } });
    const newComment = video.comments[video.comments.length - 1];

    res.status(201).json(newComment);
  } catch (err) { next(err); }
};

/**
 * DELETE /api/videos/:id/comments/:commentId
 * Removes a comment. Only the comment author or an admin may delete.
 */
const deleteComment = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id);
    if (!video) return res.status(404).json({ message: 'Video not found' });

    const comment = video.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ message: 'Comment not found' });

    const isAuthor = comment.user.toString() === req.user._id.toString();
    if (!isAuthor && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Access denied' });
    }

    comment.deleteOne();
    await video.save();
    res.json({ message: 'Comment deleted' });
  } catch (err) { next(err); }
};

/**
 * POST /api/videos/:id/reprocess
 * Re-runs the FFmpeg pipeline on a locally stored video that errored.
 */
const reprocessVideo = async (req, res, next) => {
  try {
    const video = await Video.findById(req.params.id);
    if (!video) return res.status(404).json({ message: 'Video not found' });
    if (req.user.role !== 'admin' && video.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Access denied' });
    }
    if (video.status === 'processing') {
      return res.status(400).json({ message: 'Already processing' });
    }
    if (video.storageType === 'cloudflare') {
      return res.status(400).json({ message: 'Reprocessing is not available for Cloudflare videos' });
    }

    const filePath = path.join(UPLOADS_DIR, video.filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'Source file not found on disk' });
    }

    await Video.findByIdAndUpdate(video._id, { status: 'processing', processingProgress: 0 });
    res.json({ message: 'Reprocessing started' });

    const buffer = fs.readFileSync(filePath);
    const io     = req.app.get('io');
    processVideo(video._id, video.owner, buffer, io)
      .then((result) => Video.findByIdAndUpdate(video._id, result))
      .catch((err) => {
        console.error('[reprocess] failed:', err.message);
        Video.findByIdAndUpdate(video._id, { status: 'error' }).exec();
      });
  } catch (err) { next(err); }
};

/**
 * GET /api/videos/tags
 * Distinct tags from public videos in the user's organisation, sorted alphabetically.
 */
const getAllTags = async (req, res, next) => {
  try {
    const tags = await Video.distinct('tags', {
      organisation: req.user.organisation,
      visibility:   'public',
    });
    res.json(tags.filter(Boolean).sort());
  } catch (err) { next(err); }
};

module.exports = {
  listVideos, listMyVideos, uploadVideo, getVideo,
  streamVideo, getThumbnail, updateVideo, deleteVideo,
  likeVideo, commentVideo, deleteComment, reprocessVideo, getAllTags,
};
