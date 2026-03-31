/**
 * @fileoverview Video Mongoose model.
 * Supports local and Cloudflare Stream storage, sensitivity analysis results,
 * engagement (likes, comments, views), and multi-tenant organisation scoping.
 */

'use strict';

const mongoose = require('mongoose');

const commentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

const videoSchema = new mongoose.Schema(
  {
    title:        { type: String, required: true, trim: true },
    originalName: { type: String, required: true },
    mimetype:     { type: String, required: true },
    size:         { type: Number, required: true },
    duration:     { type: Number, default: 0 },
    description:  { type: String, default: '', trim: true },

    // public = anyone in org; private = owner + admin only
    visibility: { type: String, enum: ['public', 'private'], default: 'public' },

    // Storage — local disk or Cloudflare Stream
    storageType:    { type: String, enum: ['cloudflare', 'local'], default: 'local' },
    cfStreamId:     { type: String, default: null },
    cfPlaybackUrl:  { type: String, default: null },
    cfThumbnailUrl: { type: String, default: null },
    filename:       { type: String, default: null },

    // FFmpeg-generated assets
    thumbnailPath: { type: String, default: null },
    frames:        [{ time: Number, path: String }],

    // Engagement
    views:    { type: Number, default: 0 },
    likes:    [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    comments: [commentSchema],

    // Ownership & multi-tenancy
    owner:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    organisation: { type: String, required: true },
    tags:         [String],

    // Processing pipeline
    status: {
      type:    String,
      enum:    ['uploading', 'processing', 'safe', 'flagged', 'error'],
      default: 'uploading',
    },
    processingProgress: { type: Number, default: 0 },
    sensitivityScore:   { type: Number, default: 0 },
    sensitivityDetails: { type: Object, default: {} },
  },
  { timestamps: true }
);

// Compound indexes for the most frequent query patterns
videoSchema.index({ organisation: 1, status: 1 });
videoSchema.index({ organisation: 1, visibility: 1 });
videoSchema.index({ organisation: 1, owner: 1 });

module.exports = mongoose.model('Video', videoSchema);
