const router = require('express').Router();
const { auth, requireRole } = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const upload = require('../middleware/upload');
const {
  listVideos, listMyVideos, uploadVideo, getVideo, streamVideo, getThumbnail,
  updateVideo, deleteVideo, likeVideo, commentVideo, deleteComment,
  reprocessVideo, getAllTags,
} = require('../controllers/videoController');

const streamAuth = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1] || req.query.token;
  if (!token) return res.status(401).json({ message: 'No token provided' });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).select('-password');
    if (!req.user) return res.status(401).json({ message: 'User not found' });
    next();
  } catch {
    res.status(401).json({ message: 'Invalid token' });
  }
};

/**
 * @swagger
 * tags:
 *   name: Videos
 *   description: Video management and streaming
 */

/**
 * @swagger
 * /api/videos:
 *   get:
 *     summary: Public feed — all public videos in org (admin sees all)
 *     tags: [Videos]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: tag, schema: { type: string } }
 *       - { in: query, name: sort, schema: { type: string, enum: [newest, oldest, views, likes], default: newest } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20 } }
 *     responses:
 *       200:
 *         description: Paginated video list
 */
router.get('/', auth, listVideos);

/**
 * @swagger
 * /api/videos/tags:
 *   get:
 *     summary: Get all unique tags from public videos in org
 *     tags: [Videos]
 *     responses:
 *       200:
 *         description: Array of tag strings
 */
router.get('/tags', auth, getAllTags);

/**
 * @swagger
 * /api/videos/mine:
 *   get:
 *     summary: Get current user's own videos (all visibilities)
 *     tags: [Videos]
 *     responses:
 *       200:
 *         description: Paginated list of own videos
 */
router.get('/mine', auth, listMyVideos);

/**
 * @swagger
 * /api/videos/upload:
 *   post:
 *     summary: Upload a video — Editor or Admin only
 *     tags: [Videos]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [video]
 *             properties:
 *               video: { type: string, format: binary }
 *               title: { type: string }
 *               description: { type: string }
 *               tags: { type: string, description: Comma-separated }
 *               visibility: { type: string, enum: [public, private], default: public }
 *     responses:
 *       201:
 *         description: Video created, async processing started
 */
router.post('/upload', auth, requireRole('editor', 'admin'), upload.single('video'), uploadVideo);

/**
 * @swagger
 * /api/videos/{id}:
 *   get:
 *     summary: Get video metadata + comments
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Video object }
 *       403: { description: Access denied }
 *       404: { description: Not found }
 */
router.get('/:id', auth, getVideo);

/**
 * @swagger
 * /api/videos/{id}/stream:
 *   get:
 *     summary: Stream video bytes (range) or get CF playback URL
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: query, name: token, schema: { type: string }, description: JWT for video element }
 *       - { in: header, name: Range, schema: { type: string } }
 *     responses:
 *       206: { description: Partial content }
 *       200: { description: Full stream or CF URL }
 */
router.get('/:id/stream', streamAuth, streamVideo);

/**
 * @swagger
 * /api/videos/{id}/thumbnail:
 *   get:
 *     summary: Serve FFmpeg-generated thumbnail JPEG
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: query, name: token, schema: { type: string } }
 *     responses:
 *       200: { description: JPEG image }
 *       404: { description: Not ready yet }
 */
router.get('/:id/thumbnail', streamAuth, getThumbnail);

/**
 * @swagger
 * /api/videos/{id}:
 *   patch:
 *     summary: Update title, description, tags, visibility
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title: { type: string }
 *               description: { type: string }
 *               tags: { type: array, items: { type: string } }
 *               visibility: { type: string, enum: [public, private] }
 *     responses:
 *       200: { description: Updated video }
 */
router.patch('/:id', auth, requireRole('editor', 'admin'), updateVideo);

/**
 * @swagger
 * /api/videos/{id}:
 *   delete:
 *     summary: Delete video + files from storage
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 */
router.delete('/:id', auth, requireRole('editor', 'admin'), deleteVideo);

/**
 * @swagger
 * /api/videos/{id}/like:
 *   post:
 *     summary: Toggle like
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: likesCount + isLiked
 */
router.post('/:id/like', auth, likeVideo);

/**
 * @swagger
 * /api/videos/{id}/comments:
 *   post:
 *     summary: Add a comment
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text: { type: string, maxLength: 500 }
 *     responses:
 *       201: { description: Created comment }
 */
router.post('/:id/comments', auth, commentVideo);

/**
 * @swagger
 * /api/videos/{id}/comments/{commentId}:
 *   delete:
 *     summary: Delete a comment (own comment or admin)
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *       - { in: path, name: commentId, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 */
router.delete('/:id/comments/:commentId', auth, deleteComment);

/**
 * @swagger
 * /api/videos/{id}/reprocess:
 *   post:
 *     summary: Re-run FFmpeg pipeline on errored video
 *     tags: [Videos]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Started }
 */
router.post('/:id/reprocess', auth, requireRole('editor', 'admin'), reprocessVideo);

module.exports = router;
