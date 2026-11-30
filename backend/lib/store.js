// Storage for memories, their photos and the moderation log.
//
// Two interchangeable backends with the same async interface:
//   - local (default): SQLite file backend/memories.db + photo files in backend/uploads/
//   - supabase: used when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set
//     (Postgres table + private Storage bucket; schema in backend/supabase/schema.sql)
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
    async putPhoto(key, buf) { fs.writeFileSync(safeKey(key), buf, { flag: 'wx' }); },
    async getPhoto(key) { const p = safeKey(key); return fs.existsSync(p) ? fs.readFileSync(p) : null; },
    async deletePhoto(key) { try { fs.unlinkSync(safeKey(key)); } catch { /* already gone */ } },
  };
}

// ------------------------------------------------------------- supabase ----
// Talks to Supabase's REST (PostgREST) and Storage APIs with the service-role key, which stays on the
// server. Tables and the private bucket are described in backend/supabase/schema.sql.
export function supabaseStore({ url, key, bucket }) {
  const base = url.replace(/\/$/, '');
  const H = { apikey: key, Authorization: `Bearer ${key}` };
  async function rest(method, q, body, extra = {}) {
    const r = await fetch(`${base}/rest/v1/${q}`, { method, headers: { ...H, 'Content-Type': 'application/json', ...extra }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`Supabase ${method} ${q.split('?')[0]}: HTTP ${r.status}`);
    return r.status === 204 ? null : r.json();
  }
  const one = a => (Array.isArray(a) ? a[0] : a) || null;
  const fix = r => r && ({ ...r, flags: r.flags || [], photos: r.photos || [] });
  const safeKey = k => { if (!/^[a-f0-9-]{36}\.webp$/.test(k)) throw new Error('bad photo key'); return k; };
  return {
    kind: 'supabase',
    async insert(m) { return fix(one(await rest('POST', 'memories', m, { Prefer: 'return=representation' }))); },
    async get(id) { return fix(one(await rest('GET', `memories?id=eq.${Number(id)}&select=*`))); },
    async listPublic() { return (await rest('GET', 'memories?status=eq.approved&reported=is.false&order=id.asc&select=*')).map(fix); },
    async listQueue() { return (await rest('GET', 'memories?or=(status.eq.pending,reported.is.true)&order=reported.desc,id.desc&select=*')).map(fix); },
    async listRecent(limit) { return (await rest('GET', `memories?status=neq.pending&reported=is.false&order=reviewed_at.desc.nullslast,created_at.desc&limit=${Number(limit)}&select=*`)).map(fix); },
    async update(id, fields) { return fix(one(await rest('PATCH', `memories?id=eq.${Number(id)}`, fields, { Prefer: 'return=representation' }))); },
    async remove(id) { await rest('DELETE', `memories?id=eq.${Number(id)}`); },
    async log(entry) { await rest('POST', 'moderation_log', { memory_id: entry.memory_id ?? null, action: entry.action, reason: entry.reason ?? null, actor: entry.actor }); },
    async readLog(limit) { return rest('GET', `moderation_log?order=id.desc&limit=${Number(limit)}&select=*`); },
    async counts() {
      const all = await rest('GET', 'memories?select=status,reported');
      const m = new Map();
      for (const r of all) { const e = m.get(r.status) || { status: r.status, reported: 0, n: 0 }; e.n++; if (r.reported) e.reported++; m.set(r.status, e); }
      return [...m.values()];
    },
    async putPhoto(k, buf) {
      const r = await fetch(`${base}/storage/v1/object/${bucket}/${safeKey(k)}`, { method: 'POST', headers: { ...H, 'Content-Type': 'image/webp' }, body: buf });
      if (!r.ok) throw new Error(`Supabase storage upload: HTTP ${r.status}`);
    },
    async getPhoto(k) {
      const r = await fetch(`${base}/storage/v1/object/${bucket}/${safeKey(k)}`, { headers: H });
      return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    },
    async deletePhoto(k) {
      await fetch(`${base}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [safeKey(k)] }) });
    },
  };
}

export function createStore(dir, seedFile) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET } = process.env;
  if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
    return supabaseStore({ url: SUPABASE_URL, key: SUPABASE_SERVICE_ROLE_KEY, bucket: SUPABASE_BUCKET || 'memory-photos' });
  }
  if (process.env.VERCEL) {
    throw new Error('On Vercel, memories need hosted storage: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (local files cannot be saved there).');
  }
  return localStore({ dbFile: path.join(dir, 'memories.db'), uploadDir: path.join(dir, 'uploads'), seedFile });
}
