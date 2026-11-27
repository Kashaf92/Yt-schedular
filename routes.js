const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const storage = require('./storage');
const youtube = require('./youtube');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const secret = () => process.env.APP_SECRET || 'dev-secret';
const upload = multer({ dest: os.tmpdir() });
const imageUpload = multer({
  dest: os.tmpdir(), limits: { fileSize: 10 * 1024 * 1024, files: 20 },
  fileFilter: (req, f, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(f.mimetype)),
});
const videoUpload = multer({
  dest: os.tmpdir(), limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (req, f, cb) => cb(null, f.mimetype.startsWith('video/')),
});

// ---------- auth ----------
function auth(req, res, next) {
  try {
    req.user = jwt.verify(req.cookies.token, secret());
    next();
  } catch (e) {
    res.status(401).json({ error: 'Please log in.' });
  }
}
function setSession(res, user) {
  const token = jwt.sign({ id: user.id, email: user.email }, secret(), { expiresIn: '7d' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 864e5 });
}

router.post('/register', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return res.status(409).json({ error: 'An account with this email already exists.' });
  const info = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(email, bcrypt.hashSync(password, 10));
  const user = { id: info.lastInsertRowid, email };
  setSession(res, user);
  res.json(user);
}));

router.post('/login', wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if (!row || !bcrypt.compareSync(String(req.body.password || ''), row.password_hash))
    return res.status(401).json({ error: 'Incorrect email or password.' });
  setSession(res, row);
  res.json({ id: row.id, email: row.email });
}));

router.post('/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
router.get('/me', auth, (req, res) => res.json({ id: req.user.id, email: req.user.email }));

// ---------- projects & images ----------
const owns = (table, id, userId) => table === 'projects'
  ? db.prepare('SELECT * FROM projects WHERE id=? AND user_id=?').get(id, userId)
  : db.prepare('SELECT i.* FROM images i JOIN projects p ON p.id=i.project_id WHERE i.id=? AND p.user_id=?').get(id, userId);

router.get('/projects', auth, (req, res) => {
  const projects = db.prepare('SELECT * FROM projects WHERE user_id=? ORDER BY id DESC').all(req.user.id);
  const imgs = db.prepare('SELECT id, project_id, filename FROM images WHERE project_id IN (SELECT id FROM projects WHERE user_id=?)').all(req.user.id);
  res.json(projects.map((p) => ({ ...p, images: imgs.filter((i) => i.project_id === p.id) })));
});

router.post('/projects', auth, (req, res) => {
  const { name, title = '', description = '', tags = '' } = req.body;
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Project name is required.' });
  const info = db.prepare('INSERT INTO projects (user_id, name, title, description, tags) VALUES (?,?,?,?,?)')
    .run(req.user.id, name.trim(), title, description, tags);
  res.json({ id: info.lastInsertRowid });
});

router.put('/projects/:id', auth, (req, res) => {
  if (!owns('projects', req.params.id, req.user.id)) return res.status(404).json({ error: 'Project not found.' });
  const { name, title = '', description = '', tags = '' } = req.body;
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Project name is required.' });
  db.prepare('UPDATE projects SET name=?, title=?, description=?, tags=? WHERE id=?').run(name.trim(), title, description, tags, req.params.id);
  res.json({ ok: true });
});

router.delete('/projects/:id', auth, wrap(async (req, res) => {
  if (!owns('projects', req.params.id, req.user.id)) return res.status(404).json({ error: 'Project not found.' });
  const imgs = db.prepare('SELECT storage_key FROM images WHERE project_id=?').all(req.params.id);
  db.prepare('DELETE FROM projects WHERE id=?').run(req.params.id);
  await Promise.all(imgs.map((i) => storage.remove(i.storage_key)));
  res.json({ ok: true });
}));

router.post('/projects/:id/images', auth, imageUpload.array('images', 20), wrap(async (req, res) => {
  if (!owns('projects', req.params.id, req.user.id)) return res.status(404).json({ error: 'Project not found.' });
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Choose JPG, PNG, WebP or GIF images (up to 10 MB each).' });
  for (const f of req.files) {
    const key = `${req.user.id}/images/${crypto.randomUUID()}${path.extname(f.originalname).toLowerCase()}`;
    await storage.put(key, f.path, f.mimetype);
    db.prepare('INSERT INTO images (project_id, storage_key, filename, mime) VALUES (?,?,?,?)').run(req.params.id, key, f.originalname, f.mimetype);
  }
  res.json({ ok: true });
}));

router.delete('/images/:id', auth, wrap(async (req, res) => {
  const img = owns('images', req.params.id, req.user.id);
  if (!img) return res.status(404).json({ error: 'Image not found.' });
  db.prepare('DELETE FROM images WHERE id=?').run(img.id);
  await storage.remove(img.storage_key);
  res.json({ ok: true });
}));

// ---------- videos ----------
router.get('/videos', auth, (req, res) => {
  res.json(db.prepare(`SELECT id, project_id, name, filename, size, created_at FROM videos WHERE user_id=? ORDER BY id DESC`).all(req.user.id));
});

router.post('/videos', auth, videoUpload.single('video'), wrap(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a video file (MP4, MOV or WebM).' });
  const projectId = req.body.projectId ? Number(req.body.projectId) : null;
  if (projectId && !owns('projects', projectId, req.user.id)) return res.status(400).json({ error: 'Project not found.' });
  const key = `${req.user.id}/videos/${crypto.randomUUID()}${path.extname(req.file.originalname).toLowerCase()}`;
  const size = req.file.size;
  await storage.put(key, req.file.path, req.file.mimetype);
  const name = (req.body.name || '').trim() || req.file.originalname;
  const info = db.prepare('INSERT INTO videos (user_id, project_id, name, storage_key, filename, mime, size) VALUES (?,?,?,?,?,?,?)')
    .run(req.user.id, projectId, name, key, req.file.originalname, req.file.mimetype, size);
  res.json({ id: info.lastInsertRowid });
}));

router.delete('/videos/:id', auth, wrap(async (req, res) => {
  const v = db.prepare('SELECT * FROM videos WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!v) return res.status(404).json({ error: 'Video not found.' });
  const active = db.prepare(`SELECT 1 FROM posts WHERE video_id=? AND status IN ('scheduled','publishing')`).get(v.id);
  if (active) return res.status(409).json({ error: 'This video has a scheduled post. Delete the post first.' });
  db.prepare('DELETE FROM videos WHERE id=?').run(v.id);
  await storage.remove(v.storage_key);
  res.json({ ok: true });
}));

// Serves videos/images to the logged-in owner (signed R2 URL, or local file).
router.get('/files/:kind(video|image)/:id', auth, wrap(async (req, res) => {
  const row = req.params.kind === 'video'
    ? db.prepare('SELECT * FROM videos WHERE id=? AND user_id=?').get(req.params.id, req.user.id)
    : owns('images', req.params.id, req.user.id);
  if (!row) return res.status(404).end();
  const url = await storage.signedUrl(row.storage_key);
  if (url) return res.redirect(url);
  res.type(row.mime).sendFile(storage.localPath(row.storage_key));
}));

// ---------- posts (schedule) ----------
const VIS = ['public', 'unlisted', 'private'];
function readPost(req, res) {
  const b = req.body;
  const when = new Date(b.scheduledAt);
  if (isNaN(when)) { res.status(400).json({ error: 'Pick a valid date and time.' }); return null; }
  if (!String(b.title || '').trim()) { res.status(400).json({ error: 'Title is required.' }); return null; }
  if (!VIS.includes(b.visibility)) { res.status(400).json({ error: 'Choose a visibility.' }); return null; }
  const video = db.prepare('SELECT id FROM videos WHERE id=? AND user_id=?').get(b.videoId, req.user.id);
  if (!video) { res.status(400).json({ error: 'Choose a video.' }); return null; }
  let thumb = null;
  if (b.thumbnailImageId) {
    if (!owns('images', b.thumbnailImageId, req.user.id)) { res.status(400).json({ error: 'Thumbnail not found.' }); return null; }
    thumb = Number(b.thumbnailImageId);
  }
  return { video_id: video.id, thumb, title: b.title.trim().slice(0, 100), description: b.description || '', tags: b.tags || '', visibility: b.visibility, at: when.toISOString() };
}

router.get('/posts', auth, (req, res) => {
  res.json(db.prepare(`SELECT p.*, v.name AS video_name FROM posts p LEFT JOIN videos v ON v.id=p.video_id
                       WHERE p.user_id=? ORDER BY p.scheduled_at DESC`).all(req.user.id));
});

router.post('/posts', auth, (req, res) => {
  const p = readPost(req, res); if (!p) return;
  if (new Date(p.at) <= new Date()) return res.status(400).json({ error: 'Pick a time in the future.' });
  if (!db.prepare('SELECT 1 FROM youtube_accounts WHERE user_id=?').get(req.user.id))
    return res.status(400).json({ error: 'Connect your YouTube channel first.' });
  const info = db.prepare(`INSERT INTO posts (user_id, video_id, thumbnail_image_id, title, description, tags, visibility, scheduled_at)
                           VALUES (?,?,?,?,?,?,?,?)`).run(req.user.id, p.video_id, p.thumb, p.title, p.description, p.tags, p.visibility, p.at);
  res.json({ id: info.lastInsertRowid });
});

router.put('/posts/:id', auth, (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (!['scheduled', 'failed'].includes(post.status)) return res.status(409).json({ error: 'Only scheduled or failed posts can be edited.' });
  const p = readPost(req, res); if (!p) return;
  if (new Date(p.at) <= new Date()) return res.status(400).json({ error: 'Pick a time in the future.' });
  db.prepare(`UPDATE posts SET video_id=?, thumbnail_image_id=?, title=?, description=?, tags=?, visibility=?, scheduled_at=?, status='scheduled', error=NULL WHERE id=?`)
    .run(p.video_id, p.thumb, p.title, p.description, p.tags, p.visibility, p.at, post.id);
  res.json({ ok: true });
});

router.delete('/posts/:id', auth, (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  if (post.status === 'publishing') return res.status(409).json({ error: 'This post is uploading right now.' });
  db.prepare('DELETE FROM posts WHERE id=?').run(post.id);
  res.json({ ok: true });
});

// ---------- YouTube connection ----------
router.get('/youtube/status', auth, (req, res) => {
  const a = db.prepare('SELECT channel_title, channel_id, connected_at FROM youtube_accounts WHERE user_id=?').get(req.user.id);
  res.json({ configured: youtube.configured(), connected: !!a, channel: a || null });
});

router.get('/youtube/connect', auth, (req, res) => {
  if (!youtube.configured()) return res.status(500).json({ error: 'Google credentials are missing. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.' });
  const state = jwt.sign({ id: req.user.id }, secret(), { expiresIn: '10m' });
  res.json({ url: youtube.authUrl(state) });
});

router.get('/youtube/callback', wrap(async (req, res) => {
  try {
    if (req.query.error) throw new Error(req.query.error);
    const { id } = jwt.verify(String(req.query.state), secret());
    await youtube.connect(id, String(req.query.code));
    res.redirect('/#channel');
  } catch (e) {
    res.redirect('/?ytError=' + encodeURIComponent(e.message) + '#channel');
  }
}));

router.delete('/youtube', auth, wrap(async (req, res) => {
  await youtube.disconnect(req.user.id);
  res.json({ ok: true });
}));

module.exports = router;
