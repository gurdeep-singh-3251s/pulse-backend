/**
 * @fileoverview Cloudflare Stream service — upload and delete videos via the REST API.
 * Set CF_ACCOUNT_ID and CF_API_TOKEN in .env to enable; leave blank to use local storage.
 */

'use strict';

const axios    = require('axios');
const FormData = require('form-data');

const CF_BASE = () => `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/stream`;

/** @returns {{ Authorization: string }} */
const cfHeaders = () => ({ Authorization: `Bearer ${process.env.CF_API_TOKEN}` });

/**
 * Uploads a video buffer to Cloudflare Stream.
 * @param {Buffer} buffer
 * @param {string} filename
 * @param {string} mimetype
 * @returns {Promise<{ uid: string, playbackUrl: string, thumbnailUrl: string }>}
 */
const uploadToCloudflare = async (buffer, filename, mimetype) => {
  const form = new FormData();
  form.append('file', buffer, { filename, contentType: mimetype });

  const { data } = await axios.post(CF_BASE(), form, {
    headers: { ...cfHeaders(), ...form.getHeaders() },
    maxBodyLength:   Infinity,
    maxContentLength: Infinity,
  });

  if (!data.success) {
    throw new Error(`Cloudflare upload failed: ${JSON.stringify(data.errors)}`);
  }

  const { uid } = data.result;
  const base    = `https://customer-${process.env.CF_ACCOUNT_ID}.cloudflarestream.com/${uid}`;

  return {
    uid,
    playbackUrl:  `${base}/manifest/video.m3u8`,
    thumbnailUrl: `${base}/thumbnails/thumbnail.jpg`,
  };
};

/**
 * Deletes a video from Cloudflare Stream by UID.
 * @param {string} uid
 */
const deleteFromCloudflare = async (uid) => {
  await axios.delete(`${CF_BASE()}/${uid}`, { headers: cfHeaders() });
};

module.exports = { uploadToCloudflare, deleteFromCloudflare };
