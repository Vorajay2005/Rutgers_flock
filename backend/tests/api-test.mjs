// API tests for memories, moderation and admin.
// Usage: BASE=http://localhost:8020 ADMIN_PASSWORD=... node tests/api-test.mjs            (main suite)
//        BASE=http://localhost:8021 node tests/api-test.mjs ratelimit                       (needs RATE_LIMIT_PER_HOUR=3)
// Run against a server that uses a throwaway store (LOCAL_STORE_DIR), never the real one.
import sharp from 'sharp';

const BASE = process.env.BASE || 'http://localhost:8020';
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

async function makeJpeg(width = 2400, height = 1600) {
  // a photo with identifying metadata that must be stripped
  return sharp({ create: { width, height, channels: 3, background: { r: 180, g: 40, b: 60 } } })
    .jpeg().withExif({ IFD0: { Artist: 'Jane Test', Copyright: 'secret-copyright', ImageDescription: 'GPS 40.4987 -74.4463' } }).toBuffer();
}
async function makeBigPng() {
  // random noise does not compress, so this PNG is well over 5 MB
  const w = 1800, h = 1400, raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (Math.random() * 256) | 0;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
}
function form(fields, files = []) {
  const fd = new FormData();
  const base = { where: 'Steps of Old Queens', when: '2019-04-12', description: 'We sat here after our last exam.', display_name: '', consent: 'yes', lat: '40.49876', lng: '-74.44627', website: '' };
  for (const [k, v] of Object.entries({ ...base, ...fields })) if (v !== undefined) fd.set(k, v);
  for (const f of files) fd.append('photos', new Blob([f.buf], { type: f.type }), f.name);
  return fd;
}
const post = async (fd) => { const r = await fetch(`${BASE}/api/memories`, { method: 'POST', body: fd }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const publicIds = async () => (await (await fetch(`${BASE}/api/memories`)).json()).map(m => m.id);

async function main() {
  // 1. normal memory with a photo -> pending, hidden from the public
  const jpg = await makeJpeg();
  const n = await post(form({ display_name: 'Test Student' }, [{ buf: jpg, type: 'image/jpeg', name: 'IMG_0001.jpg' }]));
  ok(n.status === 201 && n.body.status === 'pending', `normal memory accepted as pending (${n.status})`);
  const id = n.body.id, token = n.body.token;
  ok(!(await publicIds()).includes(id), 'pending memory is NOT in the public API');
  const mine = await (await fetch(`${BASE}/api/memories/mine`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id, token }] }) })).json();
  ok(mine[0]?.status === 'pending', 'submitter can see their own post as pending');
  ok((await fetch(`${BASE}/api/photos/${id}/0`)).status === 404, 'pending photo is not public');
  const own = await fetch(`${BASE}${mine[0].photos[0]}`);
  const ownBuf = Buffer.from(await own.arrayBuffer());
  const meta = await sharp(ownBuf).metadata();
  ok(own.status === 200 && meta.format === 'webp' && meta.width === 1600, `photo re-encoded to WebP and resized to 1600px wide (${meta.format} ${meta.width}x${meta.height})`);
  ok(!meta.exif && !meta.xmp && !ownBuf.includes('Jane Test') && !ownBuf.includes('secret-copyright') && !ownBuf.includes('GPS 40.4987'), 'all EXIF/GPS metadata stripped');

  // 2-8. rejections
  const phone = await post(form({ description: 'Call me at 732-555-0142 if you were there!' }));
  ok(phone.status === 400 && phone.body.guideline === 'personal_info', `phone number rejected: "${phone.body.error}"`);
  const email = await post(form({ description: 'Write to me: someone@example.com' }));
  ok(email.status === 400 && email.body.guideline === 'personal_info', 'email address rejected');
  const bad = await post(form({ description: 'This shit was the best day ever' }));
  ok(bad.status === 400 && bad.body.guideline === 'abusive' && !JSON.stringify(bad.body).toLowerCase().includes('shit'), `blocked word rejected without repeating it: "${bad.body.error}"`);
  const threat = await post(form({ description: 'I will hurt you if I see you here again' }));
  ok(threat.status === 400 && threat.body.guideline === 'threat', 'threat phrase rejected');
  const fake = await post(form({}, [{ buf: Buffer.from('this is plain text, not an image\n'.repeat(40)), type: 'image/jpeg', name: 'photo.jpg' }]));
  ok(fake.status === 400 && fake.body.guideline === 'photo', `non-image renamed .jpg rejected: "${fake.body.error}"`);
  const big = await makeBigPng();
  const huge = await post(form({}, [{ buf: big, type: 'image/png', name: 'big.png' }]));
  ok(huge.status === 400 && /5 MB/.test(huge.body.error), `${(big.length / 1048576).toFixed(1)} MB image rejected: "${huge.body.error}"`);
  const noConsent = await post(form({ consent: undefined }));
  ok(noConsent.status === 400 && noConsent.body.guideline === 'consent', 'missing consent checkbox rejected');
  const four = await post(form({}, [1, 2, 3, 4].map(i => ({ buf: jpg, type: 'image/jpeg', name: `p${i}.jpg` }))));
  ok(four.status === 400 && /up to 3/.test(four.body.error), '4 photos rejected (max 3)');
  const honey = await post(form({ website: 'http://spam.example' }));
  ok(honey.status === 400, 'honeypot field filled -> rejected');
  const flagged = await post(form({ description: 'Bought tickets at www.example-tickets.com for the game' }));
  ok(flagged.status === 201, 'borderline text (a link) is accepted but held as pending');

  // 9. admin
  const login = async pw => fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
  ok((await fetch(`${BASE}/api/admin/queue`)).status === 401, 'admin queue needs a login');
  ok((await login('wrong')).status === 401, 'wrong admin password refused');
  const good = await login(process.env.ADMIN_PASSWORD);
  const cookie = (good.headers.get('set-cookie') || '').split(';')[0];
  ok(good.ok && /HttpOnly/i.test(good.headers.get('set-cookie')) && /SameSite=Strict/i.test(good.headers.get('set-cookie')), 'admin login sets an HttpOnly, SameSite=Strict cookie');
  const H = { Cookie: cookie, 'Content-Type': 'application/json', 'X-Admin': '1' };
  const q = await (await fetch(`${BASE}/api/admin/queue`, { headers: H })).json();
  const qi = q.queue.find(m => m.id === id), qf = q.queue.find(m => m.id === flagged.body.id);
  ok(!!qi && qi.photos.length === 1 && qi.flags.some(f => /not machine-checked/.test(f)), 'queue shows the pending memory, its photo and the "not machine-checked" flag');
  ok(qf && qf.flags.some(f => /link/.test(f)), 'borderline item carries a flag for the reviewer');
  ok((await fetch(`${BASE}/api/admin/memories/${id}/approve`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })).status === 403, 'admin action without the X-Admin header refused (CSRF guard)');
  await fetch(`${BASE}/api/admin/memories/${id}/approve`, { method: 'POST', headers: H, body: '{}' });
  ok((await publicIds()).includes(id), 'after Approve the memory is public');
  ok((await fetch(`${BASE}/api/photos/${id}/0`)).status === 200, 'after Approve its photo is public');
  const rep = await fetch(`${BASE}/api/memories/${id}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  ok(rep.ok && !(await publicIds()).includes(id), 'Report hides it from the public immediately');
  const q2 = await (await fetch(`${BASE}/api/admin/queue`, { headers: H })).json();
  ok(q2.queue.some(m => m.id === id && m.reported), 'reported memory is back in the admin queue, marked reported');
  await fetch(`${BASE}/api/admin/memories/${id}/approve`, { method: 'POST', headers: H, body: JSON.stringify({ reason: 'report reviewed, fine' }) });
  ok((await publicIds()).includes(id), 'Approve after review restores it');
  await fetch(`${BASE}/api/admin/memories/${flagged.body.id}/reject`, { method: 'POST', headers: H, body: JSON.stringify({ reason: 'advertising' }) });
  ok(!(await publicIds()).includes(flagged.body.id), 'Reject keeps it hidden');
  await fetch(`${BASE}/api/admin/memories/${id}/delete`, { method: 'POST', headers: H, body: '{}' });
  ok(!(await publicIds()).includes(id) && (await fetch(`${BASE}/api/photos/${id}/0`)).status === 404, 'Delete removes the memory and its photo');
  const log = (await (await fetch(`${BASE}/api/admin/queue`, { headers: H })).json()).log;
  ok(['approve', 'reported', 'reject', 'delete', 'auto-reject', 'auto-pending'].every(a => log.some(l => l.action.startsWith(a))), 'moderation log records automatic and admin decisions');
  ok(!JSON.stringify(log).match(/\b\d{1,3}(\.\d{1,3}){3}\b|::1|::ffff/), 'moderation log contains no IP addresses');
  // login rate limit: 5 attempts per 15 minutes
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await login('nope' + i)).status);
  ok(codes.slice(0, 5).every(c => c === 401) && codes[5] === 429, `login attempts are rate limited (${codes.join(',')})`);
}

async function rateLimit() {
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await post(form({ description: `Rapid test ${i}` }))).status);
  ok(codes.slice(0, 3).every(c => c === 201) && codes[3] === 429, `4 rapid submissions: 4th is rate limited (${codes.join(',')})`);
}

await (process.argv[2] === 'ratelimit' ? rateLimit() : main());
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
