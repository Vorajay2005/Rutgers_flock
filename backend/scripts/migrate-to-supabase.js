// Copy every memory, photo and log entry from the local store (backend/memories.db + backend/uploads/)
// into Supabase. Reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_BUCKET from the environment.
// Safe to re-run: memories already copied (same title, coordinates and created_at) are skipped.
// Usage (from backend/): node --env-file=.env scripts/migrate-to-supabase.js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localStore, supabaseStore } from '../lib/store.js';
import { DatabaseSync } from 'node:sqlite';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_BUCKET: bucket = 'memory-photos' } = process.env;
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.'); process.exit(1); }
const local = localStore({ dbFile: path.join(dir, 'memories.db'), uploadDir: path.join(dir, 'uploads') });
const remote = supabaseStore({ url, key, bucket });
const db = new DatabaseSync(path.join(dir, 'memories.db'));
const rows = db.prepare('SELECT id FROM memories ORDER BY id').all();
const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/memories?select=title,lat,lng,created_at`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
if (!r.ok) { console.error(`Could not read Supabase memories: HTTP ${r.status}. Did you run supabase/schema.sql?`); process.exit(1); }
const have = new Set((await r.json()).map(m => `${m.title}|${(+m.lat).toFixed(6)}|${(+m.lng).toFixed(6)}|${new Date(m.created_at + (m.created_at.endsWith('Z') || m.created_at.includes('+') ? '' : 'Z')).toISOString().slice(0, 19)}`));
let copied = 0;
for (const { id } of rows) {
  const m = await local.get(id);
  const k = `${m.title}|${(+m.lat).toFixed(6)}|${(+m.lng).toFixed(6)}|${new Date(m.created_at.replace(' ', 'T') + 'Z').toISOString().slice(0, 19)}`;
  if (have.has(k)) continue;
  for (const p of m.photos) { const buf = await local.getPhoto(p.key); if (buf) await remote.putPhoto(p.key, buf); }
  const { id: _old, ...rest } = m;
  await remote.insert({ ...rest, created_at: new Date(m.created_at.replace(' ', 'T') + 'Z').toISOString() });
  copied++;
}
console.log(`Copied ${copied} of ${rows.length} memories (others were already there). Moderation history stays in the local file.`);
