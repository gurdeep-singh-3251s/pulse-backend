const router = require('express').Router();
const { auth, requireRole } = require('../middleware/auth');
const { listUsers, changeUserRole, deleteUser, listAllVideos, adminDeleteVideo, getStats } = require('../controllers/adminController');

router.use(auth, requireRole('admin'));

/**
 * @swagger
 * tags:
 *   name: Admin
 *   description: Admin-only — full org management
 */

/**
 * @swagger
 * /api/admin/stats:
 *   get:
 *     summary: Org statistics
 *     tags: [Admin]
 *     responses:
 *       200: { description: Stats }
 */
router.get('/stats', getStats);

/**
 * @swagger
 * /api/admin/users:
 *   get:
 *     summary: List all users in org
 *     tags: [Admin]
 *     responses:
 *       200: { description: Array of users }
 */
router.get('/users', listUsers);

/**
 * @swagger
 * /api/admin/users/{id}/role:
 *   patch:
 *     summary: Change user role
 *     tags: [Admin]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               role: { type: string, enum: [viewer, editor, admin] }
 *     responses:
 *       200: { description: Updated user }
 */
router.patch('/users/:id/role', changeUserRole);

/**
 * @swagger
 * /api/admin/users/{id}:
 *   delete:
 *     summary: Delete user from org
 *     tags: [Admin]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 */
router.delete('/users/:id', deleteUser);

/**
 * @swagger
 * /api/admin/videos:
 *   get:
 *     summary: List ALL videos in org (admin view)
 *     tags: [Admin]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: Paginated video list }
 */
router.get('/videos', listAllVideos);

/**
 * @swagger
 * /api/admin/videos/{id}:
 *   delete:
 *     summary: Force delete any video in org
 *     tags: [Admin]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Deleted }
 */
router.delete('/videos/:id', adminDeleteVideo);

module.exports = router;
