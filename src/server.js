/**
 * @fileoverview PULSE Express server entry point.
 * Configures middleware, rate limiting, static assets, routes, Socket.io and error handling.
 */

require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const path = require('path');
const { Server } = require('socket.io');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./config/swagger');
const connectDB = require('./config/db');

const app = express();
const server = http.createServer(app);

/** @type {import('socket.io').Server} */
const io = new Server(server, {
  cors: { origin: process.env.CLIENT_URL, credentials: true },
});

app.set('io', io);
connectDB();

// ─── Middleware ──────────────────────────────────────────────────────────────
app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));
app.use(express.json({ limit: '10mb' }));

// ─── Rate Limiters ───────────────────────────────────────────────────────────

/**
 * Strict limiter for auth endpoints — prevents brute force attacks.
 * 10 requests per 15 minutes per IP.
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * General API limiter — prevents abuse of video/admin endpoints.
 * 100 requests per minute per IP.
 */
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { message: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Upload limiter — prevents upload spam.
 * 10 uploads per hour per IP.
 */
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: { message: 'Upload limit reached. Try again in an hour.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// ─── Static Assets ───────────────────────────────────────────────────────────
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));
app.use('/thumbnails', express.static(path.join(__dirname, '..', 'thumbnails')));
app.use('/frames', express.static(path.join(__dirname, '..', 'frames')));

// ─── Swagger Docs ────────────────────────────────────────────────────────────
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  customSiteTitle: 'PULSE API Docs',
  customCss: '.swagger-ui .topbar { background-color: #1a1d27; } .swagger-ui .topbar-wrapper img { display: none; } .swagger-ui .topbar-wrapper::before { content: "PULSE API"; color: #6366f1; font-size: 1.4rem; font-weight: 800; letter-spacing: 2px; }',
}));

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/auth',          authLimiter,                    require('./routes/auth'));
app.use('/api/videos/upload', uploadLimiter,                  require('./routes/videos'));
app.use('/api/videos',        apiLimiter,                     require('./routes/videos'));
app.use('/api/admin',         apiLimiter,                     require('./routes/admin'));

// ─── Socket.io ───────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  /**
   * Join a private room keyed by userId so processing updates
   * are only sent to the video owner.
   * @param {string} userId - MongoDB ObjectId of the authenticated user
   */
  socket.on('join', (userId) => {
    socket.join(userId);
  });
});

// ─── Global Error Handler ────────────────────────────────────────────────────
/**
 * Catches any unhandled errors thrown in route handlers.
 * Returns a consistent JSON error response.
 *
 * @param {Error} err
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path} —`, err.message);

  // Multer file size error
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ message: 'File too large. Maximum size is 500MB.' });
  }
  // Multer file type error
  if (err.message?.startsWith('Invalid file type')) {
    return res.status(400).json({ message: err.message });
  }
  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ message: 'Invalid token.' });
  }
  // Mongoose validation errors
  if (err.name === 'ValidationError') {
    const messages = Object.values(err.errors).map((e) => e.message);
    return res.status(400).json({ message: messages.join(', ') });
  }
  // Mongoose duplicate key
  if (err.code === 11000) {
    return res.status(400).json({ message: 'Duplicate entry. This record already exists.' });
  }

  res.status(err.status || 500).json({
    message: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

// ─── Start ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
