/**
 * @fileoverview Multer upload middleware for PULSE.
 * Uses memory storage so the buffer can be piped to Cloudflare Stream
 * or written to local disk in the upload controller.
 *
 * Limits: 500MB max file size, video MIME types only.
 */

const multer = require('multer');

/** @type {string[]} Allowed video MIME types */
const ALLOWED_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-msvideo'];

module.exports = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    ALLOWED_TYPES.includes(file.mimetype)
      ? cb(null, true)
      : cb(new Error('Invalid file type. Allowed: mp4, webm, ogg, mov, avi'));
  },
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});
