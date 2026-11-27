const cron = require('node-cron');
const db = require('./db');
const youtube = require('./youtube');

let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const due = db.prepare(`SELECT * FROM posts WHERE status='scheduled' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 10`)
      .all(new Date().toISOString());
    for (const post of due) {
      // Claim the post so it can never be published twice.
      const claimed = db.prepare(`UPDATE posts SET status='publishing', error=NULL WHERE id=? AND status='scheduled'`).run(post.id);
      if (claimed.changes !== 1) continue;
      try {
        const r = await youtube.publish(post);
        db.prepare(`UPDATE posts SET status='published', youtube_video_id=?, youtube_url=?, error=?, published_at=? WHERE id=?`)
          .run(r.id, r.url, r.warning || null, new Date().toISOString(), post.id);
        console.log(`[scheduler] published post ${post.id} -> ${r.url}`);
      } catch (e) {
        const msg = (e.errors && e.errors[0] && e.errors[0].message) || e.message || 'Upload failed';
        db.prepare(`UPDATE posts SET status='failed', error=? WHERE id=?`).run(msg.slice(0, 500), post.id);
        console.error(`[scheduler] post ${post.id} failed: ${msg}`);
      }
    }
  } finally {
    running = false;
  }
}

function start() {
  // Anything left "publishing" by a crash is marked failed so the user can retry it manually.
  db.prepare(`UPDATE posts SET status='failed', error='Interrupted by a server restart. Reschedule to retry.' WHERE status='publishing'`).run();
  cron.schedule('* * * * *', tick);
  tick();
  console.log('[scheduler] running every minute');
}

module.exports = { start, tick };
