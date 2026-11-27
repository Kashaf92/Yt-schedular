const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { user: null, view: 'dashboard', projects: [], videos: [], posts: [], yt: null, timer: null };

async function api(path, opts = {}) {
  const o = { credentials: 'same-origin', ...opts };
  if (o.body && !(o.body instanceof FormData)) { o.headers = { 'Content-Type': 'application/json' }; o.body = JSON.stringify(o.body); }
  const r = await fetch('/api' + path, o);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Request failed'); e.status = r.status; throw e; }
  return d;
}
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 3500);
}
const run = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); } };
const fmtDate = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const toLocalInput = (iso) => { const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const LABEL = { scheduled: 'Scheduled', publishing: 'Uploading', published: 'Published', failed: 'Failed' };

/* ---------- boot ---------- */
async function boot() {
  try { S.user = await api('/me'); } catch { S.user = null; }
  S.user ? await loadAll() : renderAuth();
}
async function loadAll() {
  [S.projects, S.videos, S.posts, S.yt] = await Promise.all([api('/projects'), api('/videos'), api('/posts'), api('/youtube/status')]);
  const h = location.hash.slice(1); if (['dashboard', 'projects', 'videos', 'channel'].includes(h)) S.view = h;
  renderShell();
}
async function refresh(what) {
  const map = { projects: '/projects', videos: '/videos', posts: '/posts' };
  for (const k of what) S[k] = await api(map[k]);
  renderView();
}

/* ---------- auth ---------- */
function renderAuth(mode = 'login') {
  const reg = mode === 'register';
  $('#app').innerHTML = `
  <div class="auth">
    <section class="auth-hero">
      <h1>Reel Queue</h1>
      <p>Upload your product videos once. They go live on YouTube at the time you pick.</p>
      <div class="timeline" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
    </section>
    <section class="auth-form">
      <form id="af">
        <h2>${reg ? 'Create your account' : 'Log in'}</h2>
        <label>Email<input name="email" type="email" required autocomplete="email"></label>
        <label>Password<input name="password" type="password" required minlength="8" autocomplete="${reg ? 'new-password' : 'current-password'}"></label>
        <button class="btn">${reg ? 'Create account' : 'Log in'}</button>
        <p class="muted">${reg ? 'Already registered?' : 'New here?'} <a href="#" id="sw">${reg ? 'Log in' : 'Create an account'}</a></p>
      </form>
    </section>
  </div>`;
  $('#sw').onclick = (e) => { e.preventDefault(); renderAuth(reg ? 'login' : 'register'); };
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const u = await run(() => api(reg ? '/register' : '/login', { method: 'POST', body: f }));
    if (u) { S.user = u; await loadAll(); }
  };
}

/* ---------- shell ---------- */
function renderShell() {
  const nav = [['dashboard', 'Dashboard'], ['projects', 'Projects'], ['videos', 'Videos'], ['channel', 'YouTube channel']];
  $('#app').innerHTML = `
  <div class="shell">
    <aside>
      <div class="brand">Reel Queue</div>
      <nav>${nav.map(([k, l]) => `<button data-v="${k}" ${S.view === k ? 'aria-current="page"' : ''}>${l}</button>`).join('')}</nav>
      <div class="who">${esc(S.user.email)}<button id="out">Log out</button></div>
    </aside>
    <main id="view"></main>
  </div>`;
  document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => { S.view = b.dataset.v; location.hash = S.view; renderShell(); }));
  $('#out').onclick = async () => { await api('/logout', { method: 'POST' }); S.user = null; clearInterval(S.timer); renderAuth(); };
  renderView();
  const q = new URLSearchParams(location.search).get('ytError');
  if (q) { toast('YouTube connection failed: ' + q, true); history.replaceState(null, '', '/#channel'); }
}
function renderView() {
  clearInterval(S.timer);
  const v = $('#view'); if (!v) return;
  ({ dashboard: viewDashboard, projects: viewProjects, videos: viewVideos, channel: viewChannel })[S.view](v);
  if (S.view === 'dashboard') S.timer = setInterval(() => refresh(['posts']), 15000);
}

/* ---------- dashboard ---------- */
function viewDashboard(v) {
  const n = (s) => S.posts.filter((p) => p.status === s).length;
  const stat = (s, color) => `<div class="stat" style="--c:${color}"><b>${n(s)}</b><span>${LABEL[s]}</span></div>`;
  v.innerHTML = `
  <div class="head"><div><h2>Dashboard</h2><p>Everything queued for YouTube, and what already went out.</p></div>
    <button class="btn" id="np" ${S.videos.length ? '' : 'disabled title="Upload a video first"'}>Schedule a video</button></div>
  ${S.yt.connected ? '' : `<div class="banner">Connect your YouTube channel before scheduling. <a href="#channel" onclick="S.view='channel';renderShell()">Connect now</a></div>`}
  <div class="stats">${stat('scheduled', '#f5a623')}${stat('publishing', '#2563eb')}${stat('published', 'var(--ok)')}${stat('failed', 'var(--bad)')}</div>
  ${S.posts.length ? `<table><thead><tr><th>Video</th><th>Publish time</th><th>Status</th><th></th></tr></thead><tbody>
  ${S.posts.map((p) => `<tr>
    <td><b class="sans">${esc(p.title)}</b><div class="muted">${esc(p.video_name || 'Video deleted')} · ${p.visibility}</div></td>
    <td>${fmtDate(p.scheduled_at)}</td>
    <td><span class="badge ${p.status}">${LABEL[p.status]}</span>${p.error ? `<div class="err">${esc(p.error)}</div>` : ''}</td>
    <td><div class="acts">
      ${p.youtube_url ? `<a class="btn sm" href="${esc(p.youtube_url)}" target="_blank" rel="noopener">Watch on YouTube</a>` : ''}
      ${['scheduled', 'failed'].includes(p.status) ? `<button class="btn ghost sm" data-edit="${p.id}">${p.status === 'failed' ? 'Reschedule' : 'Edit'}</button>` : ''}
      ${p.status !== 'publishing' ? `<button class="btn danger sm" data-del="${p.id}">Delete</button>` : ''}
    </div></td></tr>`).join('')}</tbody></table>`
    : `<div class="empty">No posts yet. Upload a video, then choose when it should go live.</div>`}`;
  $('#np')?.addEventListener('click', () => postDialog());
  v.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => postDialog(S.posts.find((p) => p.id == b.dataset.edit))));
  v.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Delete this post? Published videos stay on YouTube.')) return;
    if (await run(() => api('/posts/' + b.dataset.del, { method: 'DELETE' }), 'Post deleted')) refresh(['posts']);
  }));
}

function postDialog(post) {
  const dlg = $('#dlg');
  const images = S.projects.flatMap((p) => p.images.map((i) => ({ ...i, pname: p.name })));
  const def = post || {};
  dlg.innerHTML = `<form method="dialog" id="pf">
    <h2>${post ? 'Edit scheduled post' : 'Schedule a video'}</h2>
    <label>Video<select name="videoId" required>${S.videos.map((x) => `<option value="${x.id}" ${x.id == def.video_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label>YouTube title<input name="title" maxlength="100" required value="${esc(def.title)}"></label>
    <label>Description<textarea name="description">${esc(def.description)}</textarea></label>
    <label>Tags (comma separated)<input name="tags" value="${esc(def.tags)}"></label>
    <div class="row">
      <label>Visibility<select name="visibility">${['public', 'unlisted', 'private'].map((o) => `<option ${o === (def.visibility || 'public') ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
      <label>Publish at<input name="scheduledAt" type="datetime-local" required value="${def.scheduled_at ? toLocalInput(def.scheduled_at) : ''}"></label>
    </div>
    <label>Thumbnail<select name="thumbnailImageId"><option value="">None</option>${images.map((i) => `<option value="${i.id}" ${i.id == def.thumbnail_image_id ? 'selected' : ''}>${esc(i.pname)} – ${esc(i.filename)}</option>`).join('')}</select></label>
    <div class="foot"><button type="button" class="btn ghost" id="cx">Cancel</button><button class="btn">${post ? 'Save changes' : 'Schedule'}</button></div>
  </form>`;
  const f = $('#pf');
  if (!post) {
    const fill = () => { // prefill from the video's project
      const vid = S.videos.find((x) => x.id == f.videoId.value); const pr = vid && S.projects.find((p) => p.id === vid.project_id);
      f.title.value = pr?.title || vid?.name || ''; f.description.value = pr?.description || ''; f.tags.value = pr?.tags || '';
    };
    f.videoId.onchange = fill; fill();
  }
  $('#cx').onclick = () => dlg.close();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    d.scheduledAt = new Date(d.scheduledAt).toISOString();
    const ok = await run(() => api(post ? '/posts/' + post.id : '/posts', { method: post ? 'PUT' : 'POST', body: d }), post ? 'Changes saved' : 'Scheduled');
    if (ok) { dlg.close(); refresh(['posts']); }
  };
  dlg.showModal();
}

/* ---------- projects ---------- */
function viewProjects(v) {
  v.innerHTML = `
  <div class="head"><div><h2>Projects</h2><p>One project per product. Add its photos from every angle and its default YouTube details.</p></div>
    <button class="btn" id="npj">New project</button></div>
  ${S.projects.length ? `<div class="grid">${S.projects.map((p) => `
    <div class="card"><div class="body">
      <h3>${esc(p.name)}</h3>
      <div class="muted">${esc(p.title || 'No default title')}</div>
      <div class="thumbs">${p.images.map((i) => `<div class="thumb"><img loading="lazy" src="/api/files/image/${i.id}" alt="${esc(i.filename)}"><button data-rmimg="${i.id}" aria-label="Remove ${esc(i.filename)}">×</button></div>`).join('') || '<span class="muted">No images yet</span>'}</div>
      <div class="acts" style="display:flex;gap:6px;flex-wrap:wrap">
        <label class="btn ghost sm" style="display:inline-block;cursor:pointer">Add images<input type="file" accept="image/*" multiple hidden data-up="${p.id}"></label>
        <button class="btn ghost sm" data-ed="${p.id}">Edit details</button>
        <button class="btn danger sm" data-dp="${p.id}">Delete</button>
      </div></div></div>`).join('')}</div>`
    : `<div class="empty">No projects yet. Create one to start collecting product images.</div>`}`;
  $('#npj').onclick = () => projectDialog();
  v.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => projectDialog(S.projects.find((p) => p.id == b.dataset.ed))));
  v.querySelectorAll('[data-dp]').forEach((b) => (b.onclick = async () => {
    if (confirm('Delete this project and its images? Uploaded videos are kept.') && await run(() => api('/projects/' + b.dataset.dp, { method: 'DELETE' }), 'Project deleted')) refresh(['projects', 'videos']);
  }));
  v.querySelectorAll('[data-rmimg]').forEach((b) => (b.onclick = async () => { if (await run(() => api('/images/' + b.dataset.rmimg, { method: 'DELETE' }))) refresh(['projects']); }));
  v.querySelectorAll('[data-up]').forEach((inp) => (inp.onchange = async () => {
    const fd = new FormData(); [...inp.files].forEach((f) => fd.append('images', f));
    toast('Uploading images…');
    if (await run(() => api(`/projects/${inp.dataset.up}/images`, { method: 'POST', body: fd }), 'Images added')) refresh(['projects']);
  }));
}
function projectDialog(p) {
  const dlg = $('#dlg'); p = p || {};
  dlg.innerHTML = `<form id="jf"><h2>${p.id ? 'Edit project' : 'New project'}</h2>
    <label>Project name<input name="name" required value="${esc(p.name)}" placeholder="Leather weekender bag"></label>
    <label>Default YouTube title<input name="title" maxlength="100" value="${esc(p.title)}"></label>
    <label>Default description<textarea name="description">${esc(p.description)}</textarea></label>
    <label>Default tags (comma separated)<input name="tags" value="${esc(p.tags)}"></label>
    <div class="foot"><button type="button" class="btn ghost" id="cx">Cancel</button><button class="btn">Save project</button></div></form>`;
  $('#cx').onclick = () => dlg.close();
  $('#jf').onsubmit = async (e) => {
    e.preventDefault();
    const ok = await run(() => api(p.id ? '/projects/' + p.id : '/projects', { method: p.id ? 'PUT' : 'POST', body: Object.fromEntries(new FormData(e.target)) }), 'Project saved');
    if (ok) { dlg.close(); refresh(['projects']); }
  };
  dlg.showModal();
}

/* ---------- videos ---------- */
function viewVideos(v) {
  v.innerHTML = `
  <div class="head"><div><h2>Videos</h2><p>Upload finished videos made with any tool. Preview them here before scheduling.</p></div></div>
  <form class="panel" id="vf" style="display:grid;gap:14px;margin-bottom:22px">
    <div class="row"><label>Video file<input type="file" name="video" accept="video/*" required></label>
    <label>Name<input name="name" placeholder="Defaults to the file name"></label></div>
    <div class="row"><label>Project<select name="projectId"><option value="">No project</option>${S.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label>
    <div style="align-self:end"><button class="btn" id="vb">Upload video</button></div></div>
  </form>
  ${S.videos.length ? `<div class="grid">${S.videos.map((x) => `
    <div class="card"><video controls preload="metadata" src="/api/files/video/${x.id}"></video>
    <div class="body"><h3>${esc(x.name)}</h3>
      <div class="muted">${mb(x.size)} · ${S.projects.find((p) => p.id === x.project_id)?.name || 'No project'}</div>
      <div><button class="btn danger sm" data-dv="${x.id}">Delete</button></div></div></div>`).join('')}</div>`
    : `<div class="empty">No videos yet. Upload your first one above.</div>`}`;
  $('#vf').onsubmit = async (e) => {
    e.preventDefault(); const b = $('#vb'); b.disabled = true; b.textContent = 'Uploading…';
    const ok = await run(() => api('/videos', { method: 'POST', body: new FormData(e.target) }), 'Video uploaded');
    b.disabled = false; b.textContent = 'Upload video'; if (ok) refresh(['videos']);
  };
  v.querySelectorAll('[data-dv]').forEach((b) => (b.onclick = async () => {
    if (confirm('Delete this video?') && await run(() => api('/videos/' + b.dataset.dv, { method: 'DELETE' }), 'Video deleted')) refresh(['videos']);
  }));
}

/* ---------- channel ---------- */
function viewChannel(v) {
  const y = S.yt;
  v.innerHTML = `<div class="head"><div><h2>YouTube channel</h2><p>Connect once through Google. Videos upload to this channel at their scheduled time.</p></div></div>
  <div class="panel" style="display:grid;gap:14px;max-width:560px">
  ${y.connected
    ? `<div><span class="badge published">Connected</span></div><h3>${esc(y.channel.channel_title)}</h3>
       <div class="muted">Connected ${fmtDate(y.channel.connected_at)}</div>
       <div><button class="btn danger" id="dc">Disconnect channel</button></div>`
    : `<p style="margin:0">No channel connected. You will approve upload access on Google’s own sign-in screen.</p>
       ${y.configured ? '' : '<div class="banner">Google credentials are not set. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.</div>'}
       <div><button class="btn" id="cc">Connect YouTube</button></div>`}
  </div>`;
  $('#cc')?.addEventListener('click', async () => { const r = await run(() => api('/youtube/connect')); if (r) location.href = r.url; });
  $('#dc')?.addEventListener('click', async () => {
    if (confirm('Disconnect? Scheduled posts will fail until you reconnect.') && await run(() => api('/youtube', { method: 'DELETE' }), 'Channel disconnected')) { S.yt = await api('/youtube/status'); renderView(); }
  });
}

boot();
