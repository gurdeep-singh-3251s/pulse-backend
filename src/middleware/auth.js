/**
 * @fileoverview Authentication middleware for PULSE API.
 * Provides JWT verification and role-based access control.
 */

const jwt = require('jsonwebtoken');
const User = require('../models/User');

/**
 * Verifies the JWT from the Authorization header and attaches the user to req.user.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const auth = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'No token provided' });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).select('-password');
    if (!req.user) return res.status(401).json({ message: 'User not found' });
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') return res.status(401).json({ message: 'Token expired' });
    return res.status(401).json({ message: 'Invalid token' });
  }
};

/**
 * Role-based access control guard.
 * Must be used after the `auth` middleware.
 *
 * @param {...string} roles - Allowed roles (e.g. 'admin', 'editor')
 * @returns {import('express').RequestHandler}
 *
 * @example
 * router.post('/upload', auth, requireRole('editor', 'admin'), uploadVideo);
 */
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ message: `Access denied. Required role: ${roles.join(' or ')}` });
  }
  next();
};

module.exports = { auth, requireRole };
