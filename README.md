# Reel Queue – Automated Product Video Scheduling & YouTube Publishing

A web platform where users register, upload product images and finished videos, connect their YouTube channel with Google OAuth 2.0, and schedule videos that publish automatically at a chosen date and time.

## Features (mapped to the project description)
1. **Website**: register/login, projects, multi-angle image uploads, titles/descriptions/tags.
2. **YouTube integration**: Google OAuth 2.0 + YouTube Data API v3; refresh tokens are stored encrypted (AES-256-GCM).
3. **Video upload & management**: stored in Cloudflare R2 (falls back to `./storage` locally); preview, organise, delete.
4. **Automated scheduling**: a background job (`node-cron`, every minute) picks up due posts; each post is claimed atomically so it can't publish twice.
5. **Automatic publishing**: sets title, description, tags, thumbnail and visibility, then stores the YouTube link and status.
6. **Dashboard**: counts for scheduled / uploading / published / failed, edit or delete scheduled posts, reschedule failed ones, links to published videos.

Video generation is out of scope: make videos with any external tool and upload them.

## Stack
Node.js 18+, Express, SQLite (better-sqlite3), vanilla JS frontend, `googleapis`, AWS S3 SDK (for R2), `node-cron`.

## Setup
```bash
npm install
cp .env.example .env     # then fill it in
npm start                # http://localhost:3000
```

### 1. Google / YouTube
1. Go to Google Cloud Console, create a project, and enable **YouTube Data API v3**.
2. *OAuth consent screen*: choose External, add yourself and any teammates under **Test users**.
3. *Credentials > Create credentials > OAuth client ID > Web application*. Add the redirect URI `http://localhost:3000/api/youtube/callback` (use your real domain in production).
4. Put the client ID and secret into `.env`.

### 2. Cloudflare R2 (optional for local dev)
Create a bucket, then create an R2 API token (Object Read & Write). Fill `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. With these blank, files are stored in `./storage`.

## Things to know for your demo
- Until Google audits your API project, uploaded videos are **locked to private**. This is fine for a course demo; mention it in your report.
- The default YouTube quota is 10,000 units/day and one upload costs about 1,600, so roughly 6 uploads/day.
- Custom thumbnails need a phone-verified YouTube channel; if rejected, the video still publishes and a note is shown.
- The scheduler runs inside the server process, so keep the server running. Times are entered in your browser's timezone and stored in UTC.

## Structure
```
server.js          Express app + scheduler start
src/db.js          SQLite schema
src/routes.js      Auth, projects, images, videos, posts, YouTube API
src/youtube.js     OAuth + video upload
src/scheduler.js   Background publishing job
src/storage.js     R2 / local storage
src/crypto.js      Token encryption
public/            Frontend (index.html, app.js, style.css)
```
