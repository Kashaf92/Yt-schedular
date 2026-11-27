const { google } = require('googleapis');
const db = require('./db');
const storage = require('./storage');
const { encrypt, decrypt } = require('./crypto');

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    `${process.env.APP_URL}/api/youtube/callback`
  );
}

const configured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

function authUrl(state) {
  return oauthClient().generateAuthUrl({
    access_type: 'offline', prompt: 'consent', scope: SCOPES, state, include_granted_scopes: true,
  });
}

async function connect(userId, code) {
  const client = oauthClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove the app from your Google account permissions and connect again.');
  client.setCredentials(tokens);
  const yt = google.youtube({ version: 'v3', auth: client });
  const ch = await yt.channels.list({ part: ['snippet'], mine: true });
  const channel = ch.data.items && ch.data.items[0];
  if (!channel) throw new Error('No YouTube channel found on this Google account.');
  db.prepare(`INSERT INTO youtube_accounts (user_id, channel_id, channel_title, refresh_token_enc)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET channel_id=excluded.channel_id,
              channel_title=excluded.channel_title, refresh_token_enc=excluded.refresh_token_enc,
              connected_at=CURRENT_TIMESTAMP`)
    .run(userId, channel.id, channel.snippet.title, encrypt(tokens.refresh_token));
}

async function disconnect(userId) {
  const row = db.prepare('SELECT refresh_token_enc FROM youtube_accounts WHERE user_id=?').get(userId);
  if (row) {
    try { await oauthClient().revokeToken(decrypt(row.refresh_token_enc)); } catch (e) { /* ignore */ }
    db.prepare('DELETE FROM youtube_accounts WHERE user_id=?').run(userId);
  }
}

// Uploads the post's video to the owner's channel. Returns { id, url, warning? }.
async function publish(post) {
  const acct = db.prepare('SELECT refresh_token_enc FROM youtube_accounts WHERE user_id=?').get(post.user_id);
  if (!acct) throw new Error('No YouTube channel connected.');
  const video = post.video_id && db.prepare('SELECT * FROM videos WHERE id=?').get(post.video_id);
  if (!video) throw new Error('The video file for this post was deleted.');

  const auth = oauthClient();
  auth.setCredentials({ refresh_token: decrypt(acct.refresh_token_enc) });
  const yt = google.youtube({ version: 'v3', auth });

  const tags = (post.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
  const res = await yt.videos.insert({
    part: ['snippet', 'status'],
    requestBody: {
      snippet: { title: post.title.slice(0, 100), description: post.description || '', tags, categoryId: '22' },
      status: { privacyStatus: post.visibility, selfDeclaredMadeForKids: false },
    },
    media: { mimeType: video.mime, body: await storage.readStream(video.storage_key) },
  });
  const id = res.data.id;
  const out = { id, url: `https://www.youtube.com/watch?v=${id}` };

  if (post.thumbnail_image_id) {
    const img = db.prepare('SELECT * FROM images WHERE id=?').get(post.thumbnail_image_id);
    if (img) {
      try {
        await yt.thumbnails.set({ videoId: id, media: { mimeType: img.mime, body: await storage.readStream(img.storage_key) } });
      } catch (e) {
        out.warning = 'Video published, but the thumbnail was rejected (the channel may need phone verification).';
      }
    }
  }
  return out;
}

module.exports = { authUrl, connect, disconnect, publish, configured };
