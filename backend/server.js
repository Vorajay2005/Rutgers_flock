// Topology of Memory: one Node server for the map (site/), its data (data/), the memories API,
// photo handling, moderation and the /admin review page.
//
// Configuration comes only from environment variables (see backend/.env.example). Nothing secret is
// ever sent to the browser: the only value the page receives is the public Turnstile site key.
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStore } from './lib/store.js';
import { createModerator, GUIDELINES } from './lib/moderation.js';
import { processPhoto, PhotoError, MAX_BYTES, MAX_PHOTOS } from './lib/images.js';
import {
  securityHeaders, limiter, clientKey, makeSession, validSession, sessionCookie, passwordMatches,
  verifyTurnstile, newToken, hashToken,
} from './lib/security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
// The website folder is site/ in the project and public/ in the Vercel copy.
const SITE_DIR = [path.join(__dirname, '..', 'site'), path.join(__dirname, '..', 'public')].find(d => fs.existsSync(path.join(d, 'index.html'))) || path.join(__dirname, '..', 'site');
// LOCAL_STORE_DIR lets tests use a copy of the database; normally the files live in backend/.
const store = createStore(process.env.LOCAL_STORE_DIR || __dirname, path.join(DATA_DIR, 'memories.json'));
const mod = createModerator({ blocklistFile: path.join(__dirname, 'moderation', 'blocklist.txt') });
const env = process.env;
const RATE_PER_HOUR = Math.max(1, Number(env.RATE_LIMIT_PER_HOUR) || 3);
// Photo storage cap. Upstash's free plan holds 250 MB; photos are kept under ~400 KB (about 535 KB as base64),
// so 300 photos use at most ~160 MB and leave room for memories and the log. Both limits can be changed.
const MAX_STORED_PHOTOS = Math.max(0, Number(env.MAX_STORED_PHOTOS ?? 300));
const MAX_PHOTO_STORAGE_BYTES = Math.max(0, Number(env.MAX_PHOTO_STORAGE_MB ?? 180)) * 1048576;
// AUTO_APPROVE=true: a memory goes live at once when the OpenAI check ran on its text and every photo
// and nothing was flagged. Everything else still waits in /admin. Needs OPENAI_API_KEY.
const AUTO_APPROVE = /^(1|true|yes)$/i.test(env.AUTO_APPROVE || '') && !!env.OPENAI_API_KEY;

// ---------- sites from data/buildings.csv (for "pick a site" and the legacy /api/buildings) ----------
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
function loadSites() {
  return parseCSV(fs.readFileSync(path.join(DATA_DIR, 'buildings.csv'), 'utf8')).map(r => ({
    name: r.name, campus: r.campus, description: r.description,
    lat: r.lat ? Number(r.lat) : null, lng: r.lng ? Number(r.lng) : null,
    year_built: r.year_built ? Number(r.year_built) : null, year_demolished: r.year_demolished ? Number(r.year_demolished) : null,
  }));
}
const sites = loadSites();
const siteByName = new Map(sites.map(s => [s.name, s]));

const app = express();
app.disable('x-powered-by');
if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY === 'true' ? true : Number(env.TRUST_PROXY) || env.TRUST_PROXY);
app.use(securityHeaders);

app.get('/api/buildings', (_req, res) => res.json({ buildings: sites.filter(s => s.lat != null), unmapped: sites.filter(s => s.lat == null).length }));

// ---------- public memories ----------
const IN_BOUNDS = (lat, lng) => lat > 40.43 && lat < 40.56 && lng > -74.55 && lng < -74.37;
const WHEN = /^(\d{4})(?:-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?$/;
// Photo links are only included for approved, unreported memories. For anything else (the submitter's own
// pending post) only the number of photos is given: pending/rejected photos are readable by the admin only.
const isPublicMemory = m => m.status === 'approved' && !m.reported;
const publicView = m => ({
  id: m.id, where: m.title, description: m.text, when: m.when_text || null, display_name: m.display_name || 'Anonymous',
  site_name: m.site_name || null, lat: m.lat, lng: m.lng, created_at: m.created_at,
  photos: isPublicMemory(m) ? m.photos.map((_, n) => `/api/photos/${m.id}/${n}`) : [],
  pending_photos: isPublicMemory(m) ? 0 : m.photos.length,
});

// Only approved, unreported memories are public.
app.get('/api/memories', async (_req, res, next) => {
  try { res.set('Cache-Control', 'no-store').json((await store.listPublic()).map(m => publicView(m))); } catch (e) { next(e); }
});

// A submitter's own posts (any status), identified by the private token their browser kept.
app.post('/api/memories/mine', express.json({ limit: '8kb' }), async (req, res, next) => {
  try {
    const list = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
    const out = [];
    for (const { id, token } of list) {
      const m = Number.isInteger(id) && typeof token === 'string' ? await store.get(id) : null;
      if (!m || !m.owner_hash || m.owner_hash !== hashToken(token)) { out.push({ id, status: 'gone' }); continue; }
      const status = m.status === 'approved' && m.reported ? 'pending' : m.status;
      out.push({ ...publicView(m), status });
    }
    res.set('Cache-Control', 'no-store').json(out);
  } catch (e) { next(e); }
});

// Public photos: approved, unreported memories only. Everything else is a 404 here (no exceptions);
// pending and rejected photos are only readable through /api/admin/photos (admin login required).
app.get('/api/photos/:id/:n', async (req, res, next) => {
  try {
    const m = await store.get(Number(req.params.id));
    const p = m?.photos?.[Number(req.params.n)];
    if (!p || !isPublicMemory(m)) return res.sendStatus(404);
    const buf = await store.getPhoto(p.key);
    if (!buf) return res.sendStatus(404);
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=300' }).send(buf);
  } catch (e) { next(e); }
});

// Public config for the page: only non-secret values.
app.get('/api/config', (_req, res) => res.set('Cache-Control', 'no-store').json({
  turnstileSiteKey: env.TURNSTILE_SITE_KEY || null, maxPhotos: MAX_PHOTOS, maxPhotoMB: MAX_BYTES / 1048576,
  descriptionMax: 1000, ratePerHour: RATE_PER_HOUR, autoApprove: AUTO_APPROVE,
}));

// ---------- new memory ----------
const submitLimit = limiter({ windowMs: 3600_000, max: RATE_PER_HOUR });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: MAX_PHOTOS, fields: 20, fieldSize: 4096, parts: 30 } });
const reject = (res, status, error, guideline) => res.status(status).json({ error, guideline: guideline || null });
const logAuto = (action, reason, memory_id) => store.log({ action, reason, memory_id, actor: 'auto' }).catch(() => {});

app.post('/api/memories', (req, res, next) => {
  // 1. rate limit: every attempt counts, whatever happens next
  const lim = submitLimit.take(clientKey(req));
  if (!lim.ok) {
    res.set('Retry-After', String(lim.retryAfter));
    logAuto('rate-limited', 'too many submissions from one client');
    return reject(res, 429, `You've shared several memories in the last hour. Please try again in about ${Math.ceil(lim.retryAfter / 60)} minutes.`);
  }
  upload.array('photos', MAX_PHOTOS)(req, res, err => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return reject(res, 400, 'Each photo must be 5 MB or smaller.');
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return reject(res, 400, `You can add up to ${MAX_PHOTOS} photos.`);
    return reject(res, 400, 'The form could not be read. Please try again.');
  });
}, async (req, res, next) => {
  try {
    const b = req.body || {}, files = req.files || [];
    const str = (v, max) => (typeof v === 'string' ? v.trim() : '').slice(0, max + 1);
    // 2. honeypot: a hidden field people never fill in
    if (str(b.website, 200)) { logAuto('auto-reject', 'honeypot filled'); return reject(res, 400, 'Sorry, this submission could not be accepted.'); }
    // 3. bot check
    const bot = await verifyTurnstile(b['cf-turnstile-response'], req.ip);
    if (!bot.ok) return reject(res, 400, bot.unavailable ? 'The bot check is unavailable right now. Please try again in a minute.' : 'Please complete the "I am human" check and try again.');
    // 4. fields
    if (b.consent !== 'yes') return reject(res, 400, 'Please tick the box to confirm you own your photos (or have permission) and agree to the community guidelines.', 'consent');
    const where = str(b.where, 120), when = str(b.when, 10), description = str(b.description, 1000);
    const display = str(b.display_name, 40) || 'Anonymous';
    if (!where || where.length > 120) return reject(res, 400, 'Please say where this happened (up to 120 characters).');
    if (!description || description.length > 1000) return reject(res, 400, 'Please write your memory (up to 1000 characters).');
    if (display.length > 40) return reject(res, 400, 'Display names can be up to 40 characters.');
    const wm = WHEN.exec(when);
    if (!wm || Number(wm[1]) < 1766 || Number(wm[1]) > new Date().getFullYear()) return reject(res, 400, 'Please give a year (like 2019) or a date (like 2019-04-12).');
    let lat, lng, siteName = null;
    if (b.site_name) {
      const s = siteByName.get(String(b.site_name));
      if (!s || s.lat == null) return reject(res, 400, 'Please pick a site from the list or click the map.');
      ({ lat, lng } = s); siteName = s.name;
    } else {
      lat = Number(b.lat); lng = Number(b.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !IN_BOUNDS(lat, lng)) return reject(res, 400, 'Please pick a spot in the New Brunswick area on the map, or choose a site.');
    }
    // 5. text moderation (contact details, abusive language, threats, + OpenAI when configured)
    const txt = await mod.checkText([where, description, display, when].join('\n'));
    if (txt.reject) { logAuto('auto-reject', `text: ${txt.reject}`); return reject(res, 400, GUIDELINES[txt.reject], txt.reject); }
    const flags = [...(txt.flags || [])];
    // 6. photos: sniff + decode + re-encode (strips EXIF/GPS) + image moderation
    const photos = [];
    for (const f of files) {
      let p;
      try { p = await processPhoto(f.buffer); }
      catch (e) { if (e instanceof PhotoError) { logAuto('auto-reject', 'photo: invalid file'); return reject(res, 400, e.message, 'photo'); } throw e; }
      const chk = await mod.checkImage(p.buffer);
      if (chk.reject) { logAuto('auto-reject', `photo: ${chk.reject}`); return reject(res, 400, GUIDELINES[chk.reject], chk.reject); }
      photos.push({ buf: p.buffer, width: p.width, height: p.height, flags: chk.flags || [], aiChecked: !!chk.aiChecked });
    }
    // 7. storage cap: refuse new photos once the album is full (the memory itself can still be shared)
    if (photos.length) {
      const use = await store.photoUsage();
      const add = photos.reduce((n, p) => n + Math.ceil(p.buf.length * 4 / 3), 0); // stored as base64 in Redis
      if (use.count + photos.length > MAX_STORED_PHOTOS || use.bytes + add > MAX_PHOTO_STORAGE_BYTES) {
        logAuto('auto-reject', 'photo storage full');
        return reject(res, 400, 'The shared photo album is full right now, so new photos can\u2019t be added. You can still share your memory without photos.', 'photo_cap');
      }
    }
    // 8. save as pending (photos first, so a half-saved memory never points at a missing file)
    const saved = [];
    for (const p of photos) { const key = `${crypto.randomUUID()}.webp`; await store.putPhoto(key, p.buf); saved.push({ key, width: p.width, height: p.height, flags: p.flags }); }
    const token = newToken();
    const allFlags = [...flags, ...saved.flatMap((p, i) => p.flags.map(f => `photo ${i + 1}: ${f}`))];
    const goLive = AUTO_APPROVE && txt.aiChecked && photos.every(p => p.aiChecked) && allFlags.length === 0;
    const status = goLive ? 'approved' : 'pending';
    const m = await store.insert({ title: where, text: description, lat, lng, site_name: siteName, when_text: when,
      display_name: display, status, flags: allFlags, photos: saved, owner_hash: hashToken(token), source: 'form' });
    if (goLive) { await store.update(m.id, { reviewed_at: new Date().toISOString() }); logAuto('auto-approve', 'passed AI text and photo checks', m.id); }
    else logAuto(allFlags.length ? 'auto-pending-flagged' : 'auto-pending', allFlags.join('; ') || null, m.id);
    // If a moderation service was slow or down, say so: the post is safe, just waiting for a person.
    const note = !goLive && allFlags.some(f => /unavailable/.test(f)) ? 'check-slow' : undefined;
    res.status(201).json({ id: m.id, token, status, note, memory: publicView(m) });
  } catch (e) { next(e); }
});

// ---------- report ----------
const reportLimit = limiter({ windowMs: 3600_000, max: 10 });
app.post('/api/memories/:id/report', express.json({ limit: '2kb' }), async (req, res, next) => {
  try {
    if (!reportLimit.take(clientKey(req)).ok) return res.status(429).json({ error: 'Too many reports from this device. Please try later.' });
    const m = await store.get(Number(req.params.id));
    if (!m || m.status !== 'approved') return res.status(404).json({ error: 'Memory not found.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 60).replace(/[^\w ,.'-]/g, '') : '';
    await store.update(m.id, { reported: true, report_count: (m.report_count || 0) + 1 });
    await store.log({ memory_id: m.id, action: 'reported', reason: reason || null, actor: 'public' });
    res.json({ ok: true, message: 'Thanks. This memory is hidden until a moderator reviews it.' });
  } catch (e) { next(e); }
});

// ---------- admin ----------
const ADMIN_DIR = path.join(__dirname, 'admin');
const noindex = (_req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow, noarchive'); next(); };
app.get(['/admin', '/admin/'], noindex, (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(ADMIN_DIR, 'admin.html')));
app.use('/admin', noindex, express.static(ADMIN_DIR, { index: false }));
const loginLimit = limiter({ windowMs: 15 * 60_000, max: 5 });
const requireAdmin = (req, res, next) => {
  if (!env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin is turned off until ADMIN_PASSWORD is set on the server.' });
  if (!validSession(req)) return res.status(401).json({ error: 'Please log in.' });
  // Same-origin JavaScript only: a custom header can't be sent cross-site without a CORS preflight.
  if (req.method !== 'GET' && req.get('X-Admin') !== '1') return res.status(403).json({ error: 'Bad request.' });
  next();
};
app.post('/api/admin/login', noindex, express.json({ limit: '2kb' }), (req, res) => {
  if (!env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin is turned off until ADMIN_PASSWORD is set on the server.' });
  const key = clientKey(req), lim = loginLimit.take(key);
  if (!lim.ok) return res.status(429).set('Retry-After', String(lim.retryAfter)).json({ error: `Too many attempts. Try again in ${Math.ceil(lim.retryAfter / 60)} minutes.` });
  if (!passwordMatches(req.body?.password)) return res.status(401).json({ error: 'Wrong password.' });
  loginLimit.reset(key);
  res.set('Set-Cookie', sessionCookie(makeSession(), req)).json({ ok: true });
});
// Lets the page decide whether to show the login form, without a 401 in the console.
app.get('/api/admin/session', noindex, (req, res) => res.set('Cache-Control', 'no-store').json({ enabled: !!env.ADMIN_PASSWORD, loggedIn: !!env.ADMIN_PASSWORD && validSession(req) }));
app.post('/api/admin/logout', (req, res) => res.set('Set-Cookie', sessionCookie('', req, 0)).json({ ok: true }));
const adminView = m => ({
  ...publicView(m), status: m.status, reported: m.reported, report_count: m.report_count || 0, flags: m.flags, source: m.source,
  photos: m.photos.map((p, n) => ({ url: `/api/admin/photos/${m.id}/${n}`, flags: p.flags || [], width: p.width, height: p.height })),
});
app.get('/api/admin/queue', noindex, requireAdmin, async (_req, res, next) => {
  try {
    const [queue, recent, log, counts, use] = await Promise.all([store.listQueue(), store.listRecent(20), store.readLog(60), store.counts(), store.photoUsage()]);
    res.set('Cache-Control', 'no-store').json({ queue: queue.map(adminView), recent: recent.map(adminView), log, counts,
      photos: { count: use.count, max: MAX_STORED_PHOTOS, mb: +(use.bytes / 1048576).toFixed(1), maxMb: MAX_PHOTO_STORAGE_BYTES / 1048576 },
      services: { text: mod.textService, image: mod.imageService, storage: store.kind, autoApprove: AUTO_APPROVE ? 'on' : 'off', turnstile: env.TURNSTILE_SECRET_KEY ? 'on' : 'off (TURNSTILE_SECRET_KEY not set)' } });
  } catch (e) { next(e); }
});
// Admin-only photo route: the only way to see pending, flagged, rejected or reported photos.
app.get('/api/admin/photos/:id/:n', noindex, requireAdmin, async (req, res, next) => {
  try {
    const m = await store.get(Number(req.params.id));
    const p = m?.photos?.[Number(req.params.n)];
    const buf = p && await store.getPhoto(p.key);
    if (!buf) return res.sendStatus(404);
    res.set({ 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' }).send(buf);
  } catch (e) { next(e); }
});
app.post('/api/admin/memories/:id/:action', noindex, express.json({ limit: '2kb' }), requireAdmin, async (req, res, next) => {
  try {
    const m = await store.get(Number(req.params.id));
    if (!m) return res.status(404).json({ error: 'Not found.' });
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : null;
    const now = new Date().toISOString();
    switch (req.params.action) {
      case 'approve': await store.update(m.id, { status: 'approved', reported: false, reviewed_at: now }); break;
      case 'reject': await store.update(m.id, { status: 'rejected', reported: false, reviewed_at: now }); break;
      case 'remove-photo': {
        const n = Number(req.body?.n); const p = m.photos[n];
        if (!p) return res.status(400).json({ error: 'No such photo.' });
        await store.deletePhoto(p.key);
        await store.update(m.id, { photos: m.photos.filter((_, i) => i !== n) });
        break;
      }
      case 'delete':
        for (const p of m.photos) await store.deletePhoto(p.key);
        await store.remove(m.id); break;
      default: return res.status(400).json({ error: 'Unknown action.' });
    }
    await store.log({ memory_id: m.id, action: req.params.action, reason, actor: 'admin' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- the site: site/ is the frontend; its data is read live from data/ ----------
app.get('/data/mode.json', (_req, res) => res.set('Cache-Control', 'no-store').json({ api: true }));
for (const f of ['buildings.csv', 'events.csv', 'site_images.csv', 'site_history.csv', 'news.csv', 'perspectives.csv', 'tips.csv', 'site_links.csv']) {
  if (!fs.existsSync(path.join(DATA_DIR, f))) continue; // not in this copy: served from the site folder instead
  app.get('/data/' + f, (_req, res) => res.sendFile(path.join(DATA_DIR, f), { headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8' } }));
}
app.use('/data/images', express.static(path.join(DATA_DIR, 'images')));
app.get('/guidelines', (_req, res) => res.sendFile(path.join(SITE_DIR, 'guidelines.html')));
app.get('/about', (_req, res) => res.sendFile(path.join(SITE_DIR, 'about.html')));
app.use(express.static(SITE_DIR));

// Errors: log the message server-side, never leak details to the browser.
app.use((err, _req, res, _next) => { console.error('error:', err?.message || err); res.status(500).json({ error: 'Something went wrong on our side. Please try again.' }); });

// On Vercel this file is loaded by api/index.js as a serverless function, so it must not call listen().
if (!env.VERCEL) {
  const port = Number(env.PORT) || 8000;
  app.listen(port, () => {
    console.log(`http://localhost:${port}`);
    console.log(`storage: ${store.kind} | text check: ${mod.textService} | image check: ${mod.imageService}`);
  });
}
export default app;
