'use strict';
/* Shared helpers for every page (map, trends, sources).
   CSV text only ever reaches the page through textContent or attributes, never innerHTML. */
// ---------- CSV ----------
// Small RFC 4180-style parser: quoted fields, "" escapes, commas and newlines inside quotes, CRLF.
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter(r => r.some(v => v !== ''));
  if (!header) return [];
  return body.map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

async function loadCSV(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return parseCSV(await res.text());
}

const toYear = s => { const m = /^(\d{4})/.exec(s || ''); return m ? Number(m[1]) : null; };
const toNum = s => { if (s === '' || s == null) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

// Only allow http(s) links from the data (blocks javascript: and similar).
function safeUrl(u) {
  try { const x = new URL(u, location.href); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : null; }
  catch { return null; }
}

// Small DOM helper: el('p', {className:'x', text:'hi'}, child, ...)
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'text') n.textContent = v;
    else if (k === 'className') n.className = v;
    else n.setAttribute(k, v);
  }
  for (const c of children) if (c) n.append(c);
  return n;
}
function link(text, url) {
  const href = safeUrl(url);
  if (!href) return el('span', { text });
  return el('a', { text, href, target: '_blank', rel: 'noopener noreferrer' });
}

// Hostname of a source URL, without "www." (used by the sources page).
function domainOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }
