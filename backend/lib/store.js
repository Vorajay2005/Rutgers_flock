// Storage for memories, their photos and the moderation log.
//
// Two interchangeable backends with the same async interface:
//   - local (default): SQLite file backend/memories.db + photo files in backend/uploads/
//   - redis: Upstash Redis, used when KV_REST_API_URL + KV_REST_API_TOKEN (set by Vercel's Upstash
//     integration) or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are present
//
// A memory row: id, title (the "where" text), text (description), lat, lng, created_at,
// site_name, when_text, display_name, status ('approved' | 'pending' | 'rejected'),
// reported (bool), report_count, flags (array of strings), photos (array of {key, flags}),
// owner_hash (sha256 of the submitter's private token), source ('legacy' | 'seed' | 'form').
import fs from 'node:fs';
import path from 'node:path';

const parseJSON = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// ---------------------------------------------------------------- local ----
export function localStore({ dbFile, uploadDir, seedFile }) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite'); // loaded only when the local store is used
  fs.mkdirSync(uploadDir, { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE IF NOT EXISTS memories(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, text TEXT NOT NULL,
    lat REAL NOT NULL, lng REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  // Migration: add the new columns without touching existing values. Rows that existed before
  // moderation were already public, so they default to 'approved'; new submissions set 'pending'.
  const have = new Set(db.prepare('PRAGMA table_info(memories)').all().map(c => c.name));
  const add = [
    ['site_name', "TEXT"], ['when_text', "TEXT"], ['display_name', "TEXT NOT NULL DEFAULT 'Anonymous'"],
    ['status', "TEXT NOT NULL DEFAULT 'approved'"], ['reported', 'INTEGER NOT NULL DEFAULT 0'],
    ['report_count', 'INTEGER NOT NULL DEFAULT 0'], ['flags', "TEXT NOT NULL DEFAULT '[]'"],
    ['photos', "TEXT NOT NULL DEFAULT '[]'"], ['owner_hash', 'TEXT'], ['source', "TEXT NOT NULL DEFAULT 'legacy'"],
    ['reviewed_at', 'TEXT'],
  ];
  for (const [c, t] of add) if (!have.has(c)) db.exec(`ALTER TABLE memories ADD COLUMN ${c} ${t}`);
  db.exec(`CREATE TABLE IF NOT EXISTS moderation_log(
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')),
    memory_id INTEGER, action TEXT NOT NULL, reason TEXT, actor TEXT NOT NULL)`);
  db.exec('CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)');

  // Fresh install: the original demo memories.
  if (db.prepare('SELECT COUNT(*) c FROM memories').get().c === 0) {
    const ins = db.prepare("INSERT INTO memories(title,text,lat,lng,status,source) VALUES(?,?,?,?,'approved','legacy')");
    [
      ['College Ave Student Center', 'Late-night study sessions with bad coffee.', 40.5030, -74.4510],
      ['Voorhees Mall', 'Frisbee on the first warm day of spring.', 40.4996, -74.4472],
      ['Old Queens', 'Convocation. Everyone was nervous and excited.', 40.4985, -74.4467],
      ['The Yard', 'Free food, loud music, new friends.', 40.5017, -74.4486],
      ['Rutgers Gardens', 'A quiet walk when finals got too loud.', 40.4738, -74.4220],
      ['Busch Student Center', 'First hackathon — 24 hours, zero sleep.', 40.5222, -74.4590],
      ['Passion Puddle', 'Skipping rocks and talking for hours.', 40.4803, -74.4366],
      ['George St', 'Where I met my best friend.', 40.4948, -74.4455],
    ].forEach(r => ins.run(...r));
  }
  // One-time import of the memories that used to be shown straight from data/memories.json, so every
  // public memory now lives in one place. Existing rows are never changed; duplicates are skipped.
  if (seedFile && !db.prepare("SELECT v FROM meta WHERE k='seed_import_v1'").get() && fs.existsSync(seedFile)) {
    const seen = new Set(db.prepare('SELECT title,lat,lng FROM memories').all().map(r => `${r.title.trim()}|${(+r.lat).toFixed(5)}|${(+r.lng).toFixed(5)}`));
    const ins = db.prepare("INSERT INTO memories(title,text,lat,lng,status,source) VALUES(?,?,?,?,'approved','seed')");
    let n = 0;
    for (const m of parseJSON(fs.readFileSync(seedFile, 'utf8'), [])) {
      const lat = Number(m.lat), lng = Number(m.lng);
      if (!m.title || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const k = `${String(m.title).trim()}|${lat.toFixed(5)}|${lng.toFixed(5)}`;
      if (seen.has(k)) continue;
      seen.add(k); ins.run(String(m.title).trim(), String(m.text ?? '').trim(), lat, lng); n++;
    }
    db.prepare("INSERT INTO meta(k,v) VALUES('seed_import_v1',?)").run(`${n} imported ${new Date().toISOString()}`);
  }

  const row = r => r && ({ ...r, reported: !!r.reported, flags: parseJSON(r.flags, []), photos: parseJSON(r.photos, []) });
  const safeKey = k => { if (!/^[a-f0-9-]{36}\.webp$/.test(k)) throw new Error('bad photo key'); return path.join(uploadDir, k); };
  return {
    kind: 'local',
    async insert(m) {
      const r = db.prepare(`INSERT INTO memories(title,text,lat,lng,site_name,when_text,display_name,status,flags,photos,owner_hash,source)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(m.title, m.text, m.lat, m.lng, m.site_name, m.when_text, m.display_name,
        m.status, JSON.stringify(m.flags), JSON.stringify(m.photos), m.owner_hash, m.source);
      return row(db.prepare('SELECT * FROM memories WHERE id=?').get(r.lastInsertRowid));
    },
    async get(id) { return row(db.prepare('SELECT * FROM memories WHERE id=?').get(id)); },
    async listPublic() { return db.prepare("SELECT * FROM memories WHERE status='approved' AND reported=0 ORDER BY id").all().map(row); },
    async listQueue() {
      return db.prepare("SELECT * FROM memories WHERE status='pending' OR reported=1 ORDER BY reported DESC, id DESC").all().map(row);
    },
    async listRecent(limit) { return db.prepare("SELECT * FROM memories WHERE status!='pending' AND reported=0 ORDER BY COALESCE(reviewed_at, created_at) DESC LIMIT ?").all(limit).map(row); },
    async update(id, fields) {
      const cols = Object.keys(fields);
      const OK = new Set(['status', 'reported', 'report_count', 'flags', 'photos', 'reviewed_at']);
      if (!cols.length || cols.some(c => !OK.has(c))) throw new Error('update: unexpected column');
      const vals = cols.map(c => (c === 'flags' || c === 'photos') ? JSON.stringify(fields[c]) : (c === 'reported' ? (fields[c] ? 1 : 0) : fields[c]));
      db.prepare(`UPDATE memories SET ${cols.map(c => `${c}=?`).join(',')} WHERE id=?`).run(...vals, id);
      return this.get(id);
    },
    async remove(id) { db.prepare('DELETE FROM memories WHERE id=?').run(id); },
    async log(entry) {
      db.prepare('INSERT INTO moderation_log(memory_id,action,reason,actor) VALUES(?,?,?,?)').run(entry.memory_id ?? null, entry.action, entry.reason ?? null, entry.actor);
    },
    async readLog(limit) { return db.prepare('SELECT * FROM moderation_log ORDER BY id DESC LIMIT ?').all(limit); },
    async counts() { return db.prepare("SELECT status, SUM(reported) reported, COUNT(*) n FROM memories GROUP BY status").all(); },
    async photoUsage() {
      const files = fs.readdirSync(uploadDir).filter(f => f.endsWith('.webp'));
      return { count: files.length, bytes: files.reduce((n, f) => n + fs.statSync(path.join(uploadDir, f)).size, 0) };
    },
    async putPhoto(key, buf) { fs.writeFileSync(safeKey(key), buf, { flag: 'wx' }); },
    async getPhoto(key) { const p = safeKey(key); return fs.existsSync(p) ? fs.readFileSync(p) : null; },
    async deletePhoto(key) { try { fs.unlinkSync(safeKey(key)); } catch { /* already gone */ } },
  };
}

// ---------------------------------------------------------------- redis ----
// Upstash Redis over its REST API (plain fetch, no SDK). The URL and token stay on the server.
// Keys (all prefixed "tom:"):
//   nextid            counter for memory ids
//   mem:<id>          one memory as JSON
//   ids               sorted set of all memory ids
//   photo:<uuid>.webp one photo, base64 (never reachable at a public URL: only via the app's routes)
//   photos:count/bytes running totals used for the storage cap
//   log               moderation log (newest first, trimmed to 2000 entries)
//   seed:<hash>       guards each seeded memory so seeding can never duplicate
export function redisStore({ url, token, seedFile }) {
  const base = url.replace(/\/$/, '');
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const K = s => `tom:${s}`;
  async function cmd(...args) {
    const r = await fetch(base, { method: 'POST', headers: H, body: JSON.stringify(args), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`Redis ${args[0]}: ${r.ok ? 'command failed' : 'HTTP ' + r.status}`);
    return j.result;
  }
  async function pipe(cmds) {
    if (!cmds.length) return [];
    const r = await fetch(`${base}/pipeline`, { method: 'POST', headers: H, body: JSON.stringify(cmds), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(j) || j.some(x => x.error)) throw new Error(`Redis pipeline: ${r.ok ? 'command failed' : 'HTTP ' + r.status}`);
    return j.map(x => x.result);
  }
  const parse = s => { try { const m = JSON.parse(s); return { ...m, flags: m.flags || [], photos: m.photos || [], reported: !!m.reported }; } catch { return null; } };
  const safeKey = k => { if (!/^[a-f0-9-]{36}\.webp$/.test(k)) throw new Error('bad photo key'); return k; };
  async function all() {
    const ids = await cmd('ZRANGE', K('ids'), 0, -1);
    const out = [];
    for (let i = 0; i < ids.length; i += 200) {
      const vals = await cmd('MGET', ...ids.slice(i, i + 200).map(id => K(`mem:${id}`)));
      vals.forEach(v => { const m = v && parse(v); if (m) out.push(m); });
    }
    return out.sort((a, b) => a.id - b.id);
  }
  async function insertRaw(m) {
    const id = await cmd('INCR', K('nextid'));
    const rec = { reported: false, report_count: 0, reviewed_at: null, flags: [], photos: [], ...m, id, created_at: new Date().toISOString() };
    await pipe([['SET', K(`mem:${id}`), JSON.stringify(rec)], ['ZADD', K('ids'), id, String(id)]]);
    return parse(JSON.stringify(rec));
  }
  // Seed the original public memories once. SET ... NX per memory makes re-runs and parallel cold starts safe.
  async function seed() {
    if (!seedFile || await cmd('GET', K('meta:seeded'))) return;
    const fs = await import('node:fs'); const crypto = await import('node:crypto');
    let list = [];
    try { list = JSON.parse(fs.readFileSync(seedFile, 'utf8')); } catch { return; }
    let added = 0;
    for (const m of list) {
      const lat = Number(m.lat), lng = Number(m.lng), title = String(m.title || '').trim(), text = String(m.text || '').trim();
      if (!title || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const h = crypto.createHash('sha256').update(`${title}|${lat.toFixed(6)}|${lng.toFixed(6)}|${text}`).digest('hex').slice(0, 32);
      if (await cmd('SET', K(`seed:${h}`), '1', 'NX') !== 'OK') continue;   // already seeded
      await insertRaw({ title, text, lat, lng, site_name: null, when_text: null, display_name: 'Anonymous', status: 'approved', source: 'seed' });
      added++;
    }
    await cmd('SET', K('meta:seeded'), `${added} ${new Date().toISOString()}`);
  }
  let ready = null;
  const init = () => (ready ||= seed().catch(e => { ready = null; throw e; }));
  const OK = new Set(['status', 'reported', 'report_count', 'flags', 'photos', 'reviewed_at']);
  return {
    kind: 'redis',
    async insert(m) { await init(); return insertRaw(m); },
    async get(id) { await init(); const v = await cmd('GET', K(`mem:${Number(id)}`)); return v ? parse(v) : null; },
    async listPublic() { await init(); return (await all()).filter(m => m.status === 'approved' && !m.reported); },
    async listQueue() { await init(); return (await all()).filter(m => m.status === 'pending' || m.reported).sort((a, b) => (b.reported - a.reported) || (b.id - a.id)); },
    async listRecent(limit) {
      await init();
      return (await all()).filter(m => m.status !== 'pending' && !m.reported)
        .sort((a, b) => String(b.reviewed_at || b.created_at).localeCompare(String(a.reviewed_at || a.created_at))).slice(0, limit);
    },
    async update(id, fields) {
      if (!Object.keys(fields).length || Object.keys(fields).some(c => !OK.has(c))) throw new Error('update: unexpected column');
      const cur = await this.get(id);
      if (!cur) return null;
      const next = { ...cur, ...fields };
      await cmd('SET', K(`mem:${cur.id}`), JSON.stringify(next));
      return next;
    },
    async remove(id) { await pipe([['DEL', K(`mem:${Number(id)}`)], ['ZREM', K('ids'), String(Number(id))]]); },
    async log(entry) {
      const rec = { at: new Date().toISOString().replace('T', ' ').slice(0, 19), memory_id: entry.memory_id ?? null, action: entry.action, reason: entry.reason ?? null, actor: entry.actor };
      await pipe([['LPUSH', K('log'), JSON.stringify(rec)], ['LTRIM', K('log'), 0, 1999]]);
    },
    async readLog(limit) { return (await cmd('LRANGE', K('log'), 0, Number(limit) - 1)).map(s => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean); },
    async counts() {
      const m = new Map();
      for (const r of await all()) { const e = m.get(r.status) || { status: r.status, reported: 0, n: 0 }; e.n++; if (r.reported) e.reported++; m.set(r.status, e); }
      return [...m.values()];
    },
    async photoUsage() {
      const [c, b] = await cmd('MGET', K('photos:count'), K('photos:bytes'));
      return { count: Number(c) || 0, bytes: Number(b) || 0 };
    },
    async putPhoto(key, buf) {
      const b64 = buf.toString('base64');
      const [set] = await pipe([['SET', K(`photo:${safeKey(key)}`), b64, 'NX']]);
      if (set !== 'OK') throw new Error('photo key collision');
      await pipe([['INCR', K('photos:count')], ['INCRBY', K('photos:bytes'), b64.length]]);
    },
    async getPhoto(key) { const v = await cmd('GET', K(`photo:${safeKey(key)}`)); return v ? Buffer.from(v, 'base64') : null; },
    async deletePhoto(key) {
      const [len, del] = await pipe([['STRLEN', K(`photo:${safeKey(key)}`)], ['DEL', K(`photo:${key}`)]]);
      if (del) await pipe([['DECR', K('photos:count')], ['DECRBY', K('photos:bytes'), Number(len) || 0]]);
    },
  };
}

export function createStore(dir, seedFile) {
  // Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN; Upstash's own names also work.
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisStore({ url, token, seedFile });
  if (process.env.VERCEL) {
    throw new Error('On Vercel, memories need hosted storage: connect Upstash Redis (it sets KV_REST_API_URL and KV_REST_API_TOKEN). Local files cannot be saved there.');
  }
  return localStore({ dbFile: path.join(dir, 'memories.db'), uploadDir: path.join(dir, 'uploads'), seedFile });
}
