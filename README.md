# PULSE — Backend

> Node.js + Express REST API with MongoDB, Socket.io real-time updates, FFmpeg video processing, and optional Cloudflare R2 storage.

---

## Table of Contents

1. [Project Structure](#project-structure)
2. [Tech Stack](#tech-stack)
3. [Getting Started](#getting-started)
4. [Environment Variables](#environment-variables)
5. [API Reference](#api-reference)
6. [Rate Limiting](#rate-limiting)
7. [Socket.io Events](#socketio-events)
8. [Video Processing Pipeline](#video-processing-pipeline)
9. [Storage](#storage)
10. [Deployment](#deployment)

---

## Project Structure

```
backend/
├── src/
│   ├── config/
│   │   ├── db.js                 # MongoDB connection with auto-retry
│   │   └── swagger.js            # OpenAPI 3.0 spec
│   ├── controllers/
│   │   ├── authController.js     # register, login, getMe
│   │   ├── videoController.js    # CRUD, stream, like, comment, reprocess
│   │   └── adminController.js    # user management, org stats
│   ├── middleware/
│   │   ├── auth.js               # JWT verify + requireRole guard
│   │   └── upload.js             # Multer memory storage (500MB, video types)
│   ├── models/
│   │   ├── User.js               # name, email, password, role, organisation
│   │   └── Video.js              # metadata, status, frames, likes, comments
│   ├── routes/
│   │   ├── auth.js
│   │   ├── videos.js
│   │   └── admin.js
│   ├── services/
│   │   ├── sensitivityService.js # FFmpeg pipeline (probe → thumbnail → frames → score)
│   │   ├── storageService.js     # R2 upload/delete with local fallback
│   │   └── cloudflareService.js  # Cloudflare Stream upload/delete (optional)
│   └── server.js                 # Express app entry point
├── uploads/                      # Local video files (gitignored except .gitkeep)
├── thumbnails/                   # FFmpeg-generated thumbnails
├── frames/                       # Extracted keyframes per video
└── package.json
```

---

## Tech Stack

| Package | Purpose |
|---------|---------|
| express | REST API framework |
| mongoose | MongoDB ODM |
| socket.io | Real-time processing updates |
| jsonwebtoken | JWT auth (7-day expiry) |
| bcryptjs | Password hashing |
| multer | Multipart file upload (memory storage) |
| fluent-ffmpeg | Video probe, thumbnail & frame extraction |
| ffmpeg-static | Bundled FFmpeg binary |
| ffprobe-static | Bundled FFprobe binary |
| @aws-sdk/client-s3 | Cloudflare R2 uploads (S3-compatible) |
| express-rate-limit | Brute-force & abuse protection |
| swagger-ui-express | Interactive API docs |
| uuid | Unique temp filenames |
| dotenv | Environment variable loading |

---

## Getting Started

```bash
cd backend
npm install
cp .env.example .env   # fill in your values
npm run dev            # nodemon — http://localhost:5000
```

Production start:

```bash
npm start              # node src/server.js
```

---

## Environment Variables

Create a `.env` file in the `backend/` directory. All variables below are read at startup.

```env
# ── Server ────────────────────────────────────────────────
PORT=5000

# ── Database ──────────────────────────────────────────────
MONGO_URI=mongodb://localhost:27017/pulse

# ── Auth ──────────────────────────────────────────────────
JWT_SECRET=your_super_secret_key_here

# ── CORS ──────────────────────────────────────────────────
CLIENT_URL=http://localhost:5173

# ── Cloudflare R2 (optional — leave blank for local disk) ─
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_URL=
```

### Variable Reference

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `5000` | Port the server listens on |
| `MONGO_URI` | Yes | — | MongoDB connection string. Use Atlas URI for production |
| `JWT_SECRET` | Yes | — | Secret used to sign and verify JWT tokens. Use a long random string |
| `CLIENT_URL` | Yes | — | Frontend origin allowed by CORS and Socket.io (e.g. `http://localhost:5173`) |
| `R2_ACCOUNT_ID` | No | — | Cloudflare account ID — enables R2 storage when all R2 vars are set |
| `R2_ACCESS_KEY_ID` | No | — | R2 API token access key |
| `R2_SECRET_ACCESS_KEY` | No | — | R2 API token secret key |
| `R2_BUCKET` | No | — | R2 bucket name to store videos, thumbnails, and frames |
| `R2_PUBLIC_URL` | No | — | Public base URL for R2 assets (e.g. `https://pub-xxx.r2.dev`) |

> If any R2 variable is missing or empty, the app automatically falls back to local disk storage (`uploads/`, `thumbnails/`, `frames/`).

---

## API Reference

Interactive Swagger docs: `http://localhost:5000/api/docs`

All protected endpoints require:
```
Authorization: Bearer <token>
```

### Auth

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/auth/register` | Public | Register a new user |
| POST | `/api/auth/login` | Public | Login, returns JWT |
| GET | `/api/auth/me` | Required | Get current user profile |

#### POST `/api/auth/register`
```json
{
  "name": "Jane Doe",
  "email": "jane@example.com",
  "password": "secret123",
  "organisation": "acme-corp",
  "role": "editor"
}
```

#### POST `/api/auth/login`
```json
{
  "email": "jane@example.com",
  "password": "secret123"
}
```

Response:
```json
{
  "token": "<jwt>",
  "user": { "_id": "...", "name": "Jane Doe", "role": "editor", "organisation": "acme-corp" }
}
```

---

### Videos

| Method | Endpoint | Role | Description |
|--------|----------|------|-------------|
| GET | `/api/videos` | Any | List videos (role-filtered, paginated) |
| GET | `/api/videos/mine` | Any | List own videos |
| GET | `/api/videos/tags` | Any | All unique tags in org |
| POST | `/api/videos/upload` | Editor, Admin | Upload a video |
| GET | `/api/videos/:id` | Any | Get video metadata + comments |
| GET | `/api/videos/:id/stream` | Any | Stream video (range requests) |
| GET | `/api/videos/:id/thumbnail` | Any | Get thumbnail JPEG |
| PATCH | `/api/videos/:id` | Editor, Admin | Update title/description/tags/visibility |
| DELETE | `/api/videos/:id` | Editor, Admin | Delete video + files |
| POST | `/api/videos/:id/like` | Any | Toggle like |
| POST | `/api/videos/:id/comments` | Any | Add comment (max 500 chars) |
| DELETE | `/api/videos/:id/comments/:commentId` | Any | Delete own comment (admin can delete any) |
| POST | `/api/videos/:id/reprocess` | Editor, Admin | Re-run FFmpeg pipeline |

#### GET `/api/videos` — Query Parameters

| Param | Type | Description |
|-------|------|-------------|
| `search` | string | Filter by title (case-insensitive) |
| `status` | string | `safe` \| `flagged` \| `processing` \| `error` |
| `tag` | string | Filter by tag |
| `sort` | string | `newest` \| `oldest` \| `views` \| `likes` |
| `page` | number | Page number (default `1`) |
| `limit` | number | Results per page (default `20`) |

#### POST `/api/videos/upload` — multipart/form-data

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `video` | file | Yes | mp4, webm, ogg, mov, avi — max 500MB |
| `title` | string | No | Defaults to original filename |
| `description` | string | No | |
| `tags` | string | No | Comma-separated |
| `visibility` | string | No | `public` (default) or `private` |

---

### Admin

All admin routes require `role: admin`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/admin/stats` | Org statistics |
| GET | `/api/admin/users` | List all users in org |
| PATCH | `/api/admin/users/:id/role` | Change a user's role |
| DELETE | `/api/admin/users/:id` | Delete a user |
| GET | `/api/admin/videos` | List all videos in org |
| DELETE | `/api/admin/videos/:id` | Force delete any video |

#### GET `/api/admin/stats` — Response
```json
{
  "totalVideos": 42,
  "safeVideos": 35,
  "flaggedVideos": 5,
  "processingVideos": 2,
  "totalUsers": 10,
  "publicVideos": 30,
  "privateVideos": 12
}
```

---

## Rate Limiting

| Limiter | Applied To | Limit |
|---------|-----------|-------|
| `authLimiter` | `/api/auth/*` | 10 requests / 15 min / IP |
| `uploadLimiter` | `/api/videos/upload` | 10 uploads / hour / IP |
| `apiLimiter` | `/api/videos/*`, `/api/admin/*` | 100 requests / min / IP |

---

## Socket.io Events

The client must join a room with their `userId` after connecting:

```js
socket.emit('join', userId);
```

The server emits `processingUpdate` to that room during video processing:

```json
{
  "videoId": "64abc...",
  "progress": 55,
  "status": "processing",
  "score": null
}
```

| Field | Description |
|-------|-------------|
| `videoId` | MongoDB ObjectId |
| `progress` | `0`–`100` |
| `status` | `processing` \| `safe` \| `flagged` \| `error` |
| `score` | Sensitivity score `0.0`–`1.0`, only present at `progress: 100` |

---

## Video Processing Pipeline

Handled by `sensitivityService.js` after upload:

```
[10%]  Write buffer to temp file
[30%]  FFmpeg probe — duration, resolution, bitrate, format
[55%]  Extract thumbnail JPEG at 10% of duration (640px wide)
[80%]  Extract 5 evenly-spaced keyframes (320px wide)
[100%] Compute sensitivity score → safe | flagged
       Temp file deleted — MongoDB updated — Socket.io notified
```

### Sensitivity Score

```
score = (fileSize % 100) / 100 + (frameCount × 0.01)
score > 0.5  →  flagged
score ≤ 0.5  →  safe
```

> This is a simulation. Replace `computeSensitivityScore()` in `sensitivityService.js` with a real classifier (e.g. AWS Rekognition Video) for production.

---

## Storage

Handled by `storageService.js`. Behaviour is determined at startup based on whether all R2 env vars are present.

| Mode | Condition | Where files go |
|------|-----------|---------------|
| Local | Any R2 var missing | `uploads/`, `thumbnails/`, `frames/` served as static assets |
| R2 | All R2 vars set | Uploaded to Cloudflare R2, returned as public URLs |

---

## Deployment

The repo root includes a `render.yaml` for one-click Render deployment.

1. Push to GitHub
2. Go to [render.com](https://render.com) → New Web Service → connect repo
3. Render auto-detects `render.yaml`
4. Set these env vars in the Render dashboard:

| Key | Value |
|-----|-------|
| `MONGO_URI` | MongoDB Atlas connection string |
| `JWT_SECRET` | Long random secret |
| `CLIENT_URL` | Your Vercel frontend URL |
| `NODE_ENV` | `production` |

> Render's free tier spins down after inactivity — first request after idle may take ~30s.
