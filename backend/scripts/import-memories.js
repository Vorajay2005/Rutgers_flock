// One-time import of the original public memories (public/data/memories.json, 16 entries) into Supabase as
// approved rows. Keeps the place (title), text and coordinates; the source file has no date field, so
// when_text stays empty and created_at is the import time.
// Safe to run twice: each row gets an import_key (a hash of its content) and the insert ignores duplicates.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment. Prints counts only, never secrets.
// Usage:  node --env-file=.env.import backend/scripts/import-memories.js      (or export the two variables first)
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'); // project root (scripts live in backend/scripts)
const file = process.argv[2] || path.join(root, 'public', 'data', 'memories.json');
const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first (they are not printed).'); process.exit(1); }

const rows = JSON.parse(fs.readFileSync(file, 'utf8')).flatMap(m => {
  const lat = Number(m.lat), lng = Number(m.lng), title = String(m.title || '').trim(), text = String(m.text || '').trim();
  if (!title || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const import_key = 'seed:' + crypto.createHash('sha256').update(`${title}|${lat.toFixed(6)}|${lng.toFixed(6)}|${text}`).digest('hex').slice(0, 32);
  return [{ title, text, lat, lng, status: 'approved', source: 'seed', display_name: 'Anonymous', flags: [], photos: [], import_key }];
});

let res;
try {
  res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/memories?on_conflict=import_key`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify(rows),
  });
} catch (e) {
  console.error('Could not reach Supabase. Check SUPABASE_URL and your connection.'); process.exit(1);
}
if (!res.ok) {
  console.error(`Supabase refused the import (HTTP ${res.status}). Did you run backend/supabase/schema.sql (it adds the import_key column)?`);
  process.exit(1);
}
const inserted = (await res.json()).length;
console.log(`Read ${rows.length} memories from ${path.relative(root, file)}: added ${inserted}, skipped ${rows.length - inserted} already in Supabase.`);
