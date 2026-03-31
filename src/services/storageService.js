'use strict';

const { S3Client, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const fs   = require('fs');
const path = require('path');

// Falls back to local static serving if R2 env vars are not set
const USE_R2 = !!(
  process.env.R2_ACCOUNT_ID &&
  process.env.R2_ACCESS_KEY_ID &&
  process.env.R2_SECRET_ACCESS_KEY &&
  process.env.R2_BUCKET
);

const s3 = USE_R2
  ? new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId:     process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    })
  : null;

/**
 * Upload a file buffer or local file path to R2 (or keep local).
 * @param {Buffer|string} source  - Buffer or absolute local file path
 * @param {string}        key     - R2 object key e.g. "thumbnails/abc.jpg"
 * @param {string}        mime    - MIME type
 * @returns {Promise<string>}     - Public URL (R2) or local path (/thumbnails/...)
 */
const uploadFile = async (source, key, mime) => {
  const buffer = Buffer.isBuffer(source) ? source : fs.readFileSync(source);

  if (USE_R2) {
    await s3.send(new PutObjectCommand({
      Bucket:      process.env.R2_BUCKET,
      Key:         key,
      Body:        buffer,
      ContentType: mime,
    }));
    return `${process.env.R2_PUBLIC_URL}/${key}`;
  }

  // Local fallback — write to the appropriate static folder
  const localPath = path.join(__dirname, '..', '..', key);
  const dir = path.dirname(localPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(localPath, buffer);
  return `/${key}`;
};

/**
 * Delete a file from R2 or local disk.
 * @param {string} key - R2 object key or local relative path
 */
const deleteFile = async (key) => {
  if (USE_R2) {
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key })).catch(() => {});
    return;
  }
  const localPath = path.join(__dirname, '..', '..', key);
  if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
};

module.exports = { uploadFile, deleteFile, USE_R2 };
