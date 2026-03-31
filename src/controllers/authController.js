/**
 * @fileoverview Authentication controller — register, login, get current user.
 */

const jwt = require('jsonwebtoken');
const User = require('../models/User');

/**
 * Signs a JWT token for the given user ID.
 * @param {string} id - MongoDB ObjectId
 * @returns {string} Signed JWT valid for 7 days
 */
const signToken = (id) => jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '7d' });

/**
 * Strips sensitive fields from a user document.
 * @param {import('../models/User').UserDocument} user
 * @returns {{ _id, name, email, role, organisation }}
 */
const sanitize = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  organisation: user.organisation,
});

/**
 * POST /api/auth/register
 * Creates a new user account and returns a JWT.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const register = async (req, res, next) => {
  try {
    const { name, email, password, role, organisation } = req.body;

    if (!name?.trim() || !email?.trim() || !password)
      return res.status(400).json({ message: 'Name, email and password are required' });

    if (password.length < 6)
      return res.status(400).json({ message: 'Password must be at least 6 characters' });

    if (await User.findOne({ email: email.toLowerCase() }))
      return res.status(400).json({ message: 'Email already registered' });

    const user = await User.create({ name: name.trim(), email, password, role, organisation: organisation?.trim() || 'default' });
    res.status(201).json({ token: signToken(user._id), user: sanitize(user) });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/login
 * Authenticates a user and returns a JWT.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email?.trim() || !password)
      return res.status(400).json({ message: 'Email and password are required' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await user.comparePassword(password)))
      return res.status(401).json({ message: 'Invalid email or password' });

    res.json({ token: signToken(user._id), user: sanitize(user) });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/auth/me
 * Returns the currently authenticated user's profile.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
const getMe = (req, res) => res.json(sanitize(req.user));

module.exports = { register, login, getMe };
