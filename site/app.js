'use strict';
/* Rutgers Through Time: static map of historical buildings and events.
   All CSV text is written to the page with textContent / attributes only,
   never innerHTML, so data cannot inject markup. */

const MIN_YEAR = 1766, MAX_YEAR = 2026;
const CAMPUSES = ['College Ave', 'Busch', 'Livingston', 'Cook-Douglass', 'Downtown'];
const CATEGORIES = ['fire', 'protest', 'athletics', 'war', 'construction', 'renovation', 'rename', 'demolition', 'academic', 'other'];
const TYPES = ['building', 'mural', 'monument', 'marker', 'field', 'landmark'];

const state = {
  year: MAX_YEAR,
  showDemolished: false,
  campuses: new Set(CAMPUSES),
  categories: new Set(CATEGORIES),
  types: new Set(TYPES),
  selected: null, // site object
  siteYear: null, // year on the selected site's own history slider
};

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

// ---------- data shaping ----------
// buildings.csv: one row per site. site_images.csv: one row per photo. site_history.csv: chapters.
function buildSites(rows, imgRows, histRows) {
  const byName = new Map();
  for (const r of rows) {
    if (!r.name || byName.has(r.name)) continue;
    byName.set(r.name, {
      name: r.name, campus: r.campus, description: r.description,
      type: TYPES.includes(r.site_type) ? r.site_type : 'building',
      lat: toNum(r.lat), lng: toNum(r.lng),
      built: toYear(r.year_built), demolished: toYear(r.year_demolished),
      coordSource: r.coord_source, coordConfidence: r.coord_confidence || 'none',
      images: [], chapters: [], sources: r.source_url ? [r.source_url] : [],
    });
  }
  for (const r of imgRows) {
    const b = byName.get(r.site_name);
    if (!b || !r.image_file) continue;
    b.images.push({ file: r.image_file, year: toYear(r.image_year), credit: r.image_credit, license: r.image_license, page: r.source_url, caption: r.caption });
  }
  const allImages = new Map(imgRows.map(r => [r.image_file, { file: r.image_file, year: toYear(r.image_year), credit: r.image_credit, license: r.image_license, page: r.source_url, caption: r.caption }]));
  for (const r of histRows) {
    const b = byName.get(r.site_name);
    const y0 = toYear(r.year_start);
    if (!b || y0 == null) continue;
    b.chapters.push({ start: y0, end: toYear(r.year_end), title: r.title, description: r.description,
      image: r.image_file ? allImages.get(r.image_file) || { file: r.image_file } : null,
      sourceTitle: r.source_title, sourceUrl: r.source_url });
  }
  for (const b of byName.values()) b.chapters.sort((a, c) => a.start - c.start);
  return [...byName.values()];
}

// standing | future (not built yet) | gone (demolished by this year) | unknown (no build year)
function statusAt(b, y) {
  if (b.built == null) return 'unknown';
  if (y < b.built) return 'future';
  if (b.demolished != null && y >= b.demolished) return 'gone';
  return 'standing';
}

const eventYear = e => toYear(e.date_start);
const eventPasses = e => state.categories.has(e.category) && (!e.campus || state.campuses.has(e.campus));
const fmtDate = e => e.date_end ? `${e.date_start} – ${e.date_end}` : e.date_start;

// ---------- map ----------
const map = L.map('map', { minZoom: 11, maxZoom: 19 }).setView([40.50, -74.45], 15);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© OpenStreetMap contributors',
}).addTo(map);

let buildings = [], events = [];
const markers = new Map(); // name -> { marker, cls }

// Pin shape/colour comes from the site type (t-building, t-mural, ...); status classes add the
// demolished / unknown-year / selected looks on top.
function pinIcon(type, cls, dx = 0) {
  // dx shifts the drawn pin sideways (pixels) when several sites share one point; the data is unchanged.
  return L.divIcon({ className: `pin t-${type} ${cls}`, html: '<i></i>', iconSize: [22, 22], iconAnchor: [11 - dx, 11] });
}

function buildMarkers() {
  // Sites that share (almost) the same point, e.g. Old Queens and its bell, are fanned out
  // side by side on screen so each pin can be clicked.
  const spots = new Map();
  for (const b of buildings) {
    if (b.lat == null || b.lng == null) continue;
    const key = `${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
    if (!spots.has(key)) spots.set(key, []);
    spots.get(key).push(b);
  }
  for (const group of spots.values()) group.forEach((b, i) => { b.dx = (i - (group.length - 1) / 2) * 24; });
  for (const b of buildings) {
    if (b.lat == null || b.lng == null) continue;
    const m = L.marker([b.lat, b.lng], { icon: pinIcon(b.type, 'standing', b.dx), keyboard: true, title: b.name,
      zIndexOffset: b.type === 'building' ? 0 : 200 });
    m.bindTooltip(el('span', { text: `${b.name} (${b.type})` }), { direction: 'top', offset: [0, -10] }); // DOM node, not HTML string
    m.on('click', () => selectBuilding(b));
    markers.set(b.name, { marker: m, cls: 'standing' });
  }
}

function renderMarkers() {
  let shown = 0;
  for (const b of buildings) {
    const entry = markers.get(b.name);
    if (!entry) continue;
    const st = statusAt(b, state.year);
    const visible = state.campuses.has(b.campus) && state.types.has(b.type) &&
      (st === 'standing' || st === 'unknown' || (st === 'gone' && state.showDemolished));
    const cls = st + (state.selected === b ? ' sel' : '');
    if (cls !== entry.cls) { entry.marker.setIcon(pinIcon(b.type, cls, b.dx)); entry.cls = cls; }
    if (visible) { if (!map.hasLayer(entry.marker)) entry.marker.addTo(map); shown++; }
    else if (map.hasLayer(entry.marker)) entry.marker.remove();
  }
  document.getElementById('shownCount').textContent = `${shown} site${shown === 1 ? '' : 's'} on map`;
}

// ---------- slider + event ticks ----------
const slider = document.getElementById('year');
const yearOut = document.getElementById('yearOut');

function setYear(y) {
  state.year = Math.min(MAX_YEAR, Math.max(MIN_YEAR, Math.round(y)));
  state.siteYear = null; // the site slider follows the main slider until it is dragged
  slider.value = state.year;
  yearOut.textContent = state.year;
  renderAll();
}
slider.addEventListener('input', () => setYear(Number(slider.value)));

function renderTicks() {
  const box = document.getElementById('ticks');
  box.replaceChildren();
  const byYear = new Map();
  for (const e of events) {
    const y = eventYear(e);
    if (y == null || y < MIN_YEAR || y > MAX_YEAR || !eventPasses(e)) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(e.title || '(untitled event)');
  }
  for (const [y, titles] of [...byYear].sort((a, b) => a[0] - b[0])) {
    const pct = (y - MIN_YEAR) / (MAX_YEAR - MIN_YEAR) * 100;
    const t = el('button', { className: 'tick', type: 'button', 'aria-label': `Jump to ${y}: ${titles.join('; ')}` });
    t.title = `${y}\n• ${titles.join('\n• ')}`; // attribute text, not HTML
    t.style.left = `calc(${pct}% + ${(0.5 - pct / 100) * 18}px)`; // align with slider thumb travel (thumb ≈18px)
    t.addEventListener('click', () => setYear(y));
    box.append(t);
  }
}

// ---------- side panel ----------
const sidebar = document.getElementById('sidebar');
const panelBody = document.getElementById('panelBody');
const panelHint = document.getElementById('panelHint');

function selectBuilding(b) {
  state.selected = b;
  state.siteYear = null;
  sidebar.classList.remove('peek');
  document.body.classList.remove('peeking');
  openSheet(true);
  renderAll();
}

function photoFigure(img, name, note) {
  const fig = el('figure', { className: 'photo' });
  if (note) fig.append(el('p', { className: 'ph-note', text: note }));
  const im = el('img', { alt: `${name}${img.year ? ', ' + img.year : ''}`, loading: 'lazy' });
  im.addEventListener('error', () => {
    console.warn(`Image missing or failed to load: data/images/${img.file}`);
    im.replaceWith(el('div', { className: 'placeholder', text: 'Image unavailable' }));
  }, { once: true });
  im.src = 'data/images/' + encodeURIComponent(img.file);
  const cap = el('figcaption', {},
    img.caption ? el('span', { className: 'ph-cap', text: img.caption }) : null,
    el('span', { className: 'ph-year', text: img.year ? `Photo year: ${img.year}` : 'Photo year: unknown' }),
    el('span', { text: `Credit: ${img.credit || 'unknown'}` }),
    el('span', {}, document.createTextNode('License: '), link(img.license || 'unknown', img.page)),
  );
  fig.append(im, cap);
  return fig;
}

function eventItem(e) {
  return el('li', { className: 'event cat-' + (CATEGORIES.includes(e.category) ? e.category : 'other') },
    el('div', { className: 'ev-head' },
      el('span', { className: 'ev-date', text: fmtDate(e) }),
      el('span', { className: 'ev-cat', text: e.category })),
    el('p', { className: 'ev-title', text: e.title }),
    el('p', { className: 'ev-sum', text: e.summary }),
    el('p', { className: 'ev-src' }, document.createTextNode('Source: '), link(e.source_title || 'link', e.source_url)),
  );
}

// ----- per-site history slider -----
// Range: the site's first year (build year, else its earliest chapter/event/photo) to its
// demolition year (or 2026). Returns null when the site has no dated history at all.
function siteRange(b, bEvents) {
  const dated = [...b.chapters.map(c => c.start), ...bEvents.map(eventYear), ...b.images.map(i => i.year)].filter(v => v != null);
  const lo = b.built ?? (dated.length ? Math.min(...dated) : null);
  if (lo == null) return null;
  const hi = Math.max(lo, b.demolished ?? MAX_YEAR);
  return { lo: Math.max(MIN_YEAR, lo), hi: Math.min(MAX_YEAR, hi) };
}
// The chapter in force at year y: the latest one that has started by then.
function chapterAt(b, y) {
  let cur = null;
  for (const c of b.chapters) {
    if (c.start <= y) cur = c;
  }
  return cur;
}
// Closest dated photo at or before y; if none, the earliest later one (flagged); chapter image as a last resort.
function photoAt(b, y, chapter) {
  const dated = b.images.filter(i => i.year != null).sort((a, c) => a.year - c.year);
  const before = dated.filter(i => i.year <= y);
  if (before.length) return { img: before[before.length - 1] };
  if (dated.length) return { img: dated[0], note: 'Earliest known photo (taken after this year)' };
  if (chapter && chapter.image && chapter.image.file) return { img: chapter.image, note: 'Photo of the site today' };
  if (b.images.length) return { img: b.images[0], note: 'Photo year unknown' };
  return null;
}

function historyWidget(b, bEvents) {
  const range = siteRange(b, bEvents);
  const wrap = el('section', { className: 'history' });
  if (!range) {
    wrap.append(el('p', { className: 'muted', text: 'No dated history for this site yet.' }));
    return wrap;
  }
  if (state.siteYear == null) state.siteYear = Math.min(range.hi, Math.max(range.lo, state.year));
  const yOut = el('output', { className: 'h-year' });
  const input = el('input', { type: 'range', min: range.lo, max: range.hi, step: 1, 'aria-label': `Year in the history of ${b.name}` });
  input.value = state.siteYear;
  const ticks = el('div', { className: 'h-ticks', 'aria-hidden': 'true' });
  const span = Math.max(1, range.hi - range.lo);
  const tickAt = (y, cls, label) => {
    if (y == null || y < range.lo || y > range.hi) return;
    const pct = (y - range.lo) / span * 100;
    const t = el('span', { className: 'h-tick ' + cls });
    t.title = label; // attribute text, not HTML
    t.style.left = `calc(${pct}% + ${(0.5 - pct / 100) * 16}px)`;
    ticks.append(t);
  };
  b.chapters.forEach(c => tickAt(c.start, 'chap', `${c.start}: ${c.title}`));
  bEvents.forEach(e => tickAt(eventYear(e), 'ev', `${e.date_start}: ${e.title}`));

  const prev = el('button', { type: 'button', className: 'h-btn', text: '◀ Previous chapter' });
  const next = el('button', { type: 'button', className: 'h-btn', text: 'Next chapter ▶' });
  const body = el('div', { className: 'h-body', 'aria-live': 'polite' });

  function draw() {
    const y = state.siteYear;
    input.value = y; yOut.textContent = y;
    const ch = chapterAt(b, y);
    const parts = [];
    if (ch) {
      const when = ch.end ? `${ch.start}–${ch.end}` : `${ch.start}`;
      parts.push(el('div', { className: 'chapter' },
        el('p', { className: 'ch-when', text: when }),
        el('h4', { className: 'ch-title', text: ch.title }),
        el('p', { className: 'ch-desc', text: ch.description }),
        el('p', { className: 'ev-src' }, document.createTextNode('Source: '), link(ch.sourceTitle || 'link', ch.sourceUrl))));
    } else if (b.chapters.length) {
      parts.push(el('p', { className: 'muted', text: `No chapter before ${b.chapters[0].start}. Drag right or press “Next chapter”.` }));
    } else {
      parts.push(el('p', { className: 'muted', text: 'No history chapters written for this site yet.' }));
    }
    const ph = photoAt(b, y, ch);
    parts.push(ph ? photoFigure(ph.img, b.name, ph.note) : el('p', { className: 'muted', text: 'No photo of this site yet.' }));
    const upTo = bEvents.filter(e => (eventYear(e) ?? Infinity) <= y);
    parts.push(el('h3', { className: 'sub', text: `Events up to ${y} (${upTo.length})` }));
    const ul = el('ul', { className: 'events' });
    if (upTo.length) upTo.forEach(e => ul.append(eventItem(e)));
    else ul.append(el('li', { className: 'muted', text: 'No events up to this year.' }));
    parts.push(ul);
    body.replaceChildren(...parts);
    prev.disabled = !b.chapters.some(c => c.start < (ch ? ch.start : y));
    next.disabled = !b.chapters.some(c => c.start > y);
  }
  const jump = dir => {
    const cur = chapterAt(b, state.siteYear);
    const target = dir < 0
      ? [...b.chapters].reverse().find(c => c.start < (cur ? cur.start : state.siteYear))
      : b.chapters.find(c => c.start > state.siteYear);
    if (target) { state.siteYear = Math.min(range.hi, Math.max(range.lo, target.start)); draw(); }
  };
  input.addEventListener('input', () => { state.siteYear = Number(input.value); draw(); });
  // Arrow keys move one year (native range behaviour); Shift+Arrow or PageUp/PageDown jump chapters.
  input.addEventListener('keydown', e => {
    if ((e.shiftKey && e.key === 'ArrowLeft') || e.key === 'PageDown') { e.preventDefault(); jump(-1); }
    else if ((e.shiftKey && e.key === 'ArrowRight') || e.key === 'PageUp') { e.preventDefault(); jump(1); }
  });
  prev.addEventListener('click', () => jump(-1));
  next.addEventListener('click', () => jump(1));

  wrap.append(
    el('div', { className: 'h-head' }, el('span', { className: 'h-label', text: 'Site history' }), yOut),
    el('div', { className: 'h-slider' }, ticks, input),
    el('div', { className: 'h-ends' }, el('span', { text: String(range.lo) }), el('span', { text: String(range.hi) })),
    el('div', { className: 'h-nav' }, prev, next),
    el('p', { className: 'h-help', text: '← → one year · Shift+← → (or Page Up/Down) next chapter · gold ticks = chapters, red = events' }),
    body);
  draw();
  return wrap;
}

function renderPanel() {
  const b = state.selected;
  if (!b) { panelBody.hidden = true; panelHint.hidden = false; return; }
  panelHint.hidden = true; panelBody.hidden = false;
  const y = state.year, st = statusAt(b, y);
  const verb = b.type === 'building' ? 'Built' : b.type === 'field' ? 'First used' : 'Installed';
  const years = b.built == null ? 'Year unknown'
    : `${verb} ${b.built}` + (b.demolished != null ? ` · Gone ${b.demolished}` : ' · Still here');
  const stLabel = { standing: `Here in ${y}`, future: `Not here yet in ${y}`, gone: `Gone by ${y}`, unknown: 'Year unknown' }[st];

  const bEvents = events.filter(e => e.building_name === b.name && state.categories.has(e.category))
    .sort((a, c) => a.date_start.localeCompare(c.date_start));

  const close = el('button', { className: 'close', type: 'button', 'aria-label': 'Close details', text: '×' });
  close.addEventListener('click', () => { state.selected = null; renderAll(); });

  const srcs = el('p', { className: 'bsrc' });
  if (b.sources.length) {
    srcs.append(document.createTextNode('Source: '));
    b.sources.forEach((s, i) => { if (i) srcs.append(document.createTextNode(', ')); srcs.append(link(`[${i + 1}]`, s)); });
  }
  const loc = el('p', { className: 'bsrc loc', text: b.lat == null
    ? `Location: not mapped (${b.coordSource || 'no source'})`
    : `Location: ${b.coordConfidence} · ${b.coordSource || ''}` });

  // all photos, oldest first, tucked away under the history slider
  const photos = [...b.images].sort((a, c) => (a.year == null) - (c.year == null) || (a.year ?? 0) - (c.year ?? 0));
  const gallery = el('details', { className: 'gallery' }, el('summary', { text: `All photos (${photos.length})` }));
  const photoBox = el('div', { className: 'photos' });
  photos.forEach(p => photoBox.append(photoFigure(p, b.name)));
  gallery.append(photos.length ? photoBox : el('p', { className: 'muted', text: 'No photos yet.' }));

  panelBody.replaceChildren(
    close,
    el('p', { className: 'campus', text: `${b.campus || 'Campus unknown'} · ${b.type}` }),
    el('h2', { text: b.name }),
    el('p', { className: 'years', text: years }),
    el('p', { className: 'status st-' + st, text: stLabel }),
    el('p', { className: 'desc', text: b.description }),
    srcs,
    loc,
    historyWidget(b, bEvents),
    gallery,
  );
}

// Campus-wide events (no site) for the selected year only; the whole box hides when there are none.
function renderCampusWide() {
  const box = document.getElementById('campusWide');
  const items = events.filter(e => !e.building_name && eventPasses(e) && eventYear(e) === state.year)
    .sort((a, c) => a.date_start.localeCompare(c.date_start));
  document.getElementById('cwTitle').textContent = `Campus-wide events in ${state.year}`;
  document.getElementById('cwList').replaceChildren(...items.map(eventItem));
  box.hidden = items.length === 0;
}

// ---------- filters ----------
function makeChecks(boxId, values, set, keyClass) {
  const box = document.getElementById(boxId);
  for (const v of values) {
    const cb = el('input', { type: 'checkbox', value: v });
    cb.checked = true;
    cb.addEventListener('change', () => { cb.checked ? set.add(v) : set.delete(v); renderAll(); });
    const key = keyClass ? el('i', { className: keyClass(v), 'aria-hidden': 'true' }) : null; // little pin swatch
    box.append(el('label', { className: 'chip' }, cb, key, document.createTextNode(' ' + v)));
  }
}
document.getElementById('showDemolished').addEventListener('change', e => { state.showDemolished = e.target.checked; renderAll(); });

// ---------- mobile bottom sheet ----------
const handle = document.getElementById('sheetHandle');
function openSheet(open) { sidebar.classList.toggle('collapsed', !open); handle.setAttribute('aria-expanded', String(open)); }
handle.addEventListener('click', () => openSheet(sidebar.classList.contains('collapsed')));

function renderMissing() {
  const missing = buildings.filter(b => b.lat == null || b.lng == null);
  document.getElementById('missingCount').textContent = String(missing.length);
  document.getElementById('missingList').replaceChildren(...missing.map(b => el('li', { text: b.name })));
}

function renderAll() {
  renderMarkers();
  renderTicks();
  renderPanel();
  renderCampusWide();
}

// ---------- memories (daffodils) ----------
// Loaded from data/memories.json plus, when the Node server is running, the
// memories people have added (GET /api/memories). New ones are saved with POST.
const memLayer = L.layerGroup().addTo(map);
const memSeen = new Set();
let memCount = 0;
const daffIcon = (extra = '') => L.divIcon({
  className: 'daff ' + extra, html: '<svg viewBox="0 0 100 100"><use href="#daffodil"/></svg>',
  iconSize: [40, 40], iconAnchor: [20, 36], popupAnchor: [0, -30],
});
function addMemoryMarker(m) {
  const lat = Number(m.lat), lng = Number(m.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !m.title) return;
  const key = `${String(m.title).trim()}|${lat.toFixed(5)}|${lng.toFixed(5)}`;
  if (memSeen.has(key)) return; // same memory in both the JSON file and the database
  memSeen.add(key);
  const box = el('div', { className: 'mempop' }, el('b', { text: String(m.title) }), el('p', { text: String(m.text ?? '') }));
  L.marker([lat, lng], { icon: daffIcon(), title: String(m.title), zIndexOffset: -100 }).bindPopup(box).addTo(memLayer);
  memCount++;
  document.getElementById('memCount').textContent = `(${memCount})`;
}
let serverAvailable = false;
async function loadMemories() {
  try {
    const r = await fetch('data/memories.json', { cache: 'no-store' });
    if (r.ok) (await r.json()).forEach(addMemoryMarker);
    else console.warn('data/memories.json not found');
  } catch (err) { console.warn('Could not read data/memories.json', err); }
  // data/mode.json says whether the Node API is there: build_site.py writes {"api": false} for
  // static hosting and the Node server answers {"api": true}. Skipping the API when static avoids
  // failed requests in the console.
  try {
    const mode = await (await fetch('data/mode.json', { cache: 'no-store' })).json();
    if (mode && mode.api === false) return;
  } catch { /* no mode file: just try the API */ }
  try {
    const r = await fetch('/api/memories', { cache: 'no-store' });
    if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
      serverAvailable = true;
      (await r.json()).forEach(addMemoryMarker);
    }
  } catch { /* static hosting: no API, that's fine */ }
}
document.getElementById('showMemories').addEventListener('change', e => {
  e.target.checked ? memLayer.addTo(map) : memLayer.remove();
});

// add-a-memory form (lives in the side panel so it never covers the map)
const addMem = document.getElementById('addMem');
const memForm = document.getElementById('memForm');
const memHint = document.getElementById('memHint');
let pick = null, pickMarker = null;
function setMemHint(text, cls = '') { memHint.textContent = text; memHint.className = 'memhint ' + cls; }
document.getElementById('addBtn').addEventListener('click', () => {
  addMem.open = true;
  openSheet(true);
  if (matchMedia('(max-width: 700px)').matches) {
    // phones: a shorter sheet so the map stays tappable for pinning the spot
    sidebar.classList.add('peek');
    document.body.classList.add('peeking'); // extra room so the map can scroll to the top
    document.querySelector('.mapcol').scrollIntoView({ block: 'start' });
    sidebar.scrollTop = addMem.offsetTop - 50;
  } else {
    addMem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    memForm.elements.title.focus({ preventScroll: true });
  }
});
map.on('click', e => {
  if (!addMem.open) return;
  pick = e.latlng;
  if (pickMarker) pickMarker.setLatLng(pick);
  else pickMarker = L.marker(pick, { icon: daffIcon('pending'), interactive: false }).addTo(map);
  setMemHint('Location pinned ✓', 'ok');
});
addMem.addEventListener('toggle', () => {
  if (!addMem.open) { sidebar.classList.remove('peek'); document.body.classList.remove('peeking'); }
  if (!addMem.open && pickMarker) { pickMarker.remove(); pickMarker = null; pick = null; setMemHint('Click the map to pin where this memory happened.'); }
});
memForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (!pick) { setMemHint('Please click the map to pin a location first.', 'err'); return; }
  const f = new FormData(memForm);
  const body = { title: String(f.get('title')).trim(), text: String(f.get('text')).trim(), lat: pick.lat, lng: pick.lng };
  let saved = null;
  if (serverAvailable) {
    try {
      const r = await fetch('/api/memories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) saved = await r.json();
      else if (r.status === 400) { setMemHint((await r.json().catch(() => ({}))).error || 'The server rejected this memory.', 'err'); return; }
    } catch { /* server went away */ }
  }
  addMemoryMarker(saved || body);
  pickMarker.remove(); pickMarker = null; pick = null;
  memForm.reset();
  setMemHint(saved ? 'Memory planted! 🌼' : 'Shown on the map, but not saved: start the server (npm start) to keep memories.', saved ? 'ok' : 'err');
});

// ---------- locate me / in person mode ----------
const personIcon = L.divIcon({ className: 'me', html: '<svg viewBox="0 0 40 50"><use href="#person"/></svg>', iconSize: [30, 38], iconAnchor: [15, 38] });
let meMarker = null, watchId = null;
function placeMe(lat, lng, fly) {
  if (meMarker) meMarker.setLatLng([lat, lng]);
  else meMarker = L.marker([lat, lng], { icon: personIcon, zIndexOffset: 1000, interactive: false }).addTo(map);
  if (fly) map.flyTo([lat, lng], 17);
}
document.getElementById('locate').addEventListener('click', () => {
  if (!navigator.geolocation) { alert('Your browser does not support location.'); return; }
  navigator.geolocation.getCurrentPosition(p => placeMe(p.coords.latitude, p.coords.longitude, true),
    () => alert('Could not get your location.'));
});
document.getElementById('inperson').addEventListener('click', e => {
  const btn = e.currentTarget, st = document.getElementById('ipstate');
  if (watchId === null) {
    if (!navigator.geolocation) { alert('Your browser does not support location.'); return; }
    watchId = navigator.geolocation.watchPosition(p => placeMe(p.coords.latitude, p.coords.longitude, false), () => {});
    st.textContent = 'On'; btn.setAttribute('aria-pressed', 'true');
  } else {
    navigator.geolocation.clearWatch(watchId); watchId = null;
    st.textContent = 'Off'; btn.setAttribute('aria-pressed', 'false');
  }
});

// ---------- boot ----------
(async function init() {
  makeChecks('campusFilters', CAMPUSES, state.campuses);
  makeChecks('typeFilters', TYPES, state.types, t => `pin-key t-${t}`);
  makeChecks('categoryFilters', CATEGORIES, state.categories);
  loadMemories(); // independent of the CSVs; runs in parallel
  try {
    const [bRows, eRows, iRows, hRows] = await Promise.all([
      loadCSV('data/buildings.csv'), loadCSV('data/events.csv'),
      loadCSV('data/site_images.csv'), loadCSV('data/site_history.csv')]);
    buildings = buildSites(bRows, iRows, hRows);
    events = eRows.filter(e => e.title || e.summary);
  } catch (err) {
    console.error('Could not load data. Did you run build_site.py?', err);
    document.getElementById('panelHint').textContent = 'Could not load data files. Run python3 build_site.py, then reload.';
    return;
  }
  buildMarkers();
  renderMissing();
  setYear(MAX_YEAR);
  window.addEventListener('resize', () => map.invalidateSize());
})();
