/**
 * @fileoverview Admin controller — user management and org statistics.
 * All handlers are scoped to the authenticated admin's organisation.
 */

const User = require('../models/User');
const Video = require('../models/Video');

/**
 * GET /api/admin/users
 * Returns all users in the admin's organisation.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const listUsers = async (req, res, next) => {
  try {
    const users = await User.find({ organisation: req.user.organisation }).select('-password').lean();
    res.json(users);
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH /api/admin/users/:id/role
 * Changes a user's role. Cannot change your own role.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const changeUserRole = async (req, res, next) => {
  try {
    const { role } = req.body;
    if (!['viewer', 'editor', 'admin'].includes(role))
      return res.status(400).json({ message: 'Invalid role' });
    const user = await User.findById(req.params.id);
    if (!user || user.organisation !== req.user.organisation)
      return res.status(404).json({ message: 'User not found' });
    if (user._id.toString() === req.user._id.toString())
      return res.status(400).json({ message: 'Cannot change your own role' });
    user.role = role;
    await user.save();
    res.json({ _id: user._id, name: user.name, email: user.email, role: user.role });
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/admin/users/:id
 * Deletes a user from the organisation. Cannot delete yourself.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const deleteUser = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.organisation !== req.user.organisation)
      return res.status(404).json({ message: 'User not found' });
    if (user._id.toString() === req.user._id.toString())
      return res.status(400).json({ message: 'Cannot delete yourself' });
    await user.deleteOne();
    res.json({ message: 'User deleted' });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/videos
 * Lists all videos in the org with pagination, search and status filter.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const listAllVideos = async (req, res, next) => {
  try {
    const { status, search, page = 1, limit = 20 } = req.query;
    const query = { organisation: req.user.organisation };
    if (status) query.status = status;
    if (search) query.title = { $regex: search, $options: 'i' };

    const [videos, total] = await Promise.all([
      Video.find(query)
        .populate('owner', 'name email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .lean(),
      Video.countDocuments(query),
    ]);

    res.json({
      videos: videos.map((v) => ({ ...v, likesCount: v.likes?.length || 0, commentsCount: v.comments?.length || 0 })),
      total, page: Number(page), pages: Math.ceil(total / limit),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/admin/videos/:id
 * Force-deletes any video in the admin's organisation.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const adminDeleteVideo = async (req, res, next) => {
  try {
    const video = await Video.findOne({ _id: req.params.id, organisation: req.user.organisation });
    if (!video) return res.status(404).json({ message: 'Video not found' });
    await video.deleteOne();
    res.json({ message: 'Video deleted' });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/admin/stats
 * Returns aggregate counts for videos and users in the org.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const getStats = async (req, res, next) => {
  try {
    const org = req.user.organisation;
    const [totalVideos, safeVideos, flaggedVideos, processingVideos, totalUsers, publicVideos, privateVideos] =
      await Promise.all([
        Video.countDocuments({ organisation: org }),
        Video.countDocuments({ organisation: org, status: 'safe' }),
        Video.countDocuments({ organisation: org, status: 'flagged' }),
        Video.countDocuments({ organisation: org, status: 'processing' }),
        User.countDocuments({ organisation: org }),
        Video.countDocuments({ organisation: org, visibility: 'public' }),
        Video.countDocuments({ organisation: org, visibility: 'private' }),
      ]);
    res.json({ totalVideos, safeVideos, flaggedVideos, processingVideos, totalUsers, publicVideos, privateVideos });
  } catch (err) {
    next(err);
  }
};

module.exports = { listUsers, changeUserRole, deleteUser, listAllVideos, adminDeleteVideo, getStats };
