// Security helpers: headers, in-memory rate limits, admin sessions, Turnstile, client keys.
import crypto from 'node:crypto';

// One key per server process for hashing client addresses in the rate limiter. Addresses are never
// stored: only an HMAC of them, kept in memory for the length of the rate-limit window.
const ADDR_KEY = crypto.randomBytes(32);
export const clientKey = req => crypto.createHmac('sha256', ADDR_KEY).update(String(req.ip || '')).digest('base64url').slice(0, 22);

// Sliding-window limiter: allow `max` hits per `windowMs` for each key.
export function limiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, a] of hits) { const keep = a.filter(t => now - t < windowMs); keep.length ? hits.set(k, keep) : hits.delete(k); } }, 60_000).unref();
  return {
    take(key) {
      const now = Date.now();
      const a = (hits.get(key) || []).filter(t => now - t < windowMs);
      if (a.length >= max) { hits.set(key, a); return { ok: false, retryAfter: Math.ceil((windowMs - (now - a[0])) / 1000) }; }
      a.push(now); hits.set(key, a); return { ok: true };
    },
    reset(key) { hits.delete(key); },
  };
}

// Content-Security-Policy and friends. Scripts only from this site, the Leaflet CDN and Turnstile;
// no inline scripts anywhere. CSV and memory text are rendered with textContent, never as HTML.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com https://challenges.cloudflare.com",
  "style-src 'self' https://cdnjs.cloudflare.com https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://cdnjs.cloudflare.com",
  "connect-src 'self'",
  'frame-src https://challenges.cloudflare.com',
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
export function securityHeaders(_req, res, next) {
  res.set({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  next();
}

// ---- admin session: a signed, expiring cookie. Needs ADMIN_PASSWORD; SESSION_SECRET signs it. ----
const SESSION_HOURS = 8;
let warned = false;
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (!warned) { console.warn('SESSION_SECRET is not set: using a random one, so admin logins end when the server restarts.'); warned = true; }
  secret.fallback ||= crypto.randomBytes(32).toString('hex');
  return secret.fallback;
}
const sign = v => crypto.createHmac('sha256', secret()).update(v).digest('base64url');
export function makeSession() { const exp = String(Date.now() + SESSION_HOURS * 3600_000); return `${exp}.${sign(exp)}`; }
export function validSession(req) {
  const c = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('tom_admin='));
  if (!c) return false;
  const [exp, sig] = c.slice('tom_admin='.length).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
export function sessionCookie(value, req, maxAgeSec = SESSION_HOURS * 3600) {
  // Secure (HTTPS-only) on Vercel and in production; plain http is only allowed for local testing.
  const secure = req.secure || !!process.env.VERCEL || process.env.NODE_ENV === 'production';
  return `tom_admin=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}
export function passwordMatches(given) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

// ---- Cloudflare Turnstile (bot check). Off when TURNSTILE_SECRET_KEY is not set (local testing). ----
export async function verifyTurnstile(token, ip) {
  const key = process.env.TURNSTILE_SECRET_KEY;
  if (!key) return { ok: true, skipped: true };
  if (!token) return { ok: false };
  try {
    const body = new URLSearchParams({ secret: key, response: String(token) });
    if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    return { ok: !!j.success };
  } catch {
    return { ok: false, unavailable: true };
  }
}

export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');
