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
      featured: r.featured === 'yes',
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

let buildings = [], events = [], perspectives = [], tips = [], links = [];
const markers = new Map(); // name -> { marker, cls }
const byName = name => buildings.find(x => x.name === name);

// Pin shape/colour comes from the site type (t-building, t-mural, ...); status classes add the
// demolished / unknown-year / selected looks on top. Featured sites get a star badge.
// (The icon HTML is a fixed string; no CSV text goes into it.)
function pinIcon(b, cls) {
  // b.dx shifts the drawn pin sideways (pixels) when several sites share one point; the data is unchanged.
  const dx = b.dx || 0;
  return L.divIcon({ className: `pin t-${b.type} ${cls}${b.featured ? ' featured' : ''}`,
    html: b.featured ? '<i></i><b class="star" aria-hidden="true">★</b>' : '<i></i>',
    iconSize: [22, 22], iconAnchor: [11 - dx, 11] });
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
    const m = L.marker([b.lat, b.lng], { icon: pinIcon(b, 'standing'), keyboard: true, title: b.name,
      zIndexOffset: b.featured ? 400 : b.type === 'building' ? 0 : 200 });
    m.bindTooltip(el('span', { text: `${b.featured ? '★ ' : ''}${b.name} (${b.type}${b.featured ? ', featured' : ''})` }), { direction: 'top', offset: [0, -10] }); // DOM node, not HTML string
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
    if (cls !== entry.cls) { entry.marker.setIcon(pinIcon(b, cls)); entry.cls = cls; }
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

// ----- perspectives, tips and connections (side panel) -----
const LINK_LABEL = {
  replaced_by: ['Replaced by', 'Replaced'], renamed_to: ['Became', 'Grew out of'], funded_with: ['Funded alongside', 'Funded alongside'],
  same_project: ['Same project as', 'Same project as'], influenced: ['Possible connection to', 'Possible connection to'],
  same_event: ['Same event as', 'Same event as'],
};
function siteLinks(b) {
  return links.filter(l => l.from_site === b.name || l.to_site === b.name)
    .map(l => ({ l, other: byName(l.from_site === b.name ? l.to_site : l.from_site), outgoing: l.from_site === b.name }))
    .filter(x => x.other);
}
function extraSections(b) {
  const out = [];
  const ps = perspectives.filter(p => p.site_name === b.name);
  const pl = el('ul', { className: 'plist' });
  ps.forEach(p => pl.append(el('li', {},
    el('span', { className: 'ptype', text: p.type.replace('_', ' ') }),
    link(p.title, p.source_url),
    el('span', { className: 'pby', text: ` · ${p.creator}${p.year ? ', ' + p.year : ''}` }),
    el('p', { className: 'psum', text: p.summary }))));
  out.push(el('h3', { className: 'sub', text: `Perspectives (${ps.length})` }),
    ps.length ? pl : el('p', { className: 'muted', text: 'No public perspectives linked yet.' }));

  const ts = tips.filter(t => t.site_name === b.name && t.tip);
  const tl = el('ul', { className: 'tlist' });
  ts.forEach(t => tl.append(el('li', {}, el('span', { text: t.tip + ' ' }),
    el('span', { className: 'tby', text: `(${t.contributor_type}` }),
    t.source_url ? document.createTextNode(', ') : null, t.source_url ? link('source', t.source_url) : null,
    el('span', { className: 'tby', text: ')' }))));
  out.push(el('h3', { className: 'sub', text: `Local tips (${ts.length})` }),
    ts.length ? tl : el('p', { className: 'muted', text: 'No sourced tips yet.' }));

  const ls = siteLinks(b);
  const ll = el('ul', { className: 'llist' });
  ls.forEach(({ l, other, outgoing }) => {
    const label = (LINK_LABEL[l.link_type] || [l.link_type, l.link_type])[outgoing ? 0 : 1];
    const go = el('button', { type: 'button', className: 'linkto', text: other.name });
    go.addEventListener('click', () => { selectBuilding(other); if (other.lat != null) map.panTo([other.lat, other.lng]); });
    ll.append(el('li', { className: 'lk lk-' + l.link_type },
      el('span', { className: 'lklabel', text: `${label}${l.year ? ' (' + l.year + ')' : ''}: ` }), go,
      el('p', { className: 'psum', text: l.explanation }),
      el('p', { className: 'ev-src' }, document.createTextNode('Source: '), link('link', l.source_url))));
  });
  out.push(el('h3', { className: 'sub', text: `Connections (${ls.length})` }),
    ls.length ? ll : el('p', { className: 'muted', text: 'No sourced connections yet.' }));
  return out;
}
// Lines from the selected site to the sites it is linked with (dashed for "possible connection").
const linkLayer = L.layerGroup().addTo(map);
function drawLinks() {
  linkLayer.clearLayers();
  const b = state.selected;
  if (!b || b.lat == null) return;
  for (const { l, other } of siteLinks(b)) {
    if (other.lat == null) continue;
    const possible = l.link_type === 'influenced';
    L.polyline([[b.lat, b.lng], [other.lat, other.lng]], {
      color: possible ? '#7b3fa0' : '#1f1b16', weight: 3, opacity: 0.75, dashArray: possible ? '6 8' : null, interactive: true,
    }).bindTooltip(el('span', { text: `${l.link_type.replace('_', ' ')}${possible ? ' (possible connection)' : ''}: ${other.name}` }), { sticky: true })
      .addTo(linkLayer);
  }
}

function renderPanel() {
  const b = state.selected;
  drawLinks();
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
    el('p', { className: 'campus', text: `${b.campus || 'Campus unknown'} · ${b.type}${b.featured ? ' · ★ featured' : ''}` }),
    el('h2', { text: b.name }),
    el('p', { className: 'years', text: years }),
    el('p', { className: 'status st-' + st, text: stLabel }),
    el('p', { className: 'desc', text: b.description }),
    srcs,
    loc,
    historyWidget(b, bEvents),
    gallery,
    ...extraSections(b),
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

// ---------- nearby tour ----------
// "Locate me" lists the 5 nearest mapped sites with straight-line distance and an estimated walk
// (about 80 m a minute). "Start tour" steps through them in that order, opening each site's panel.
// If location is blocked or unavailable, the visitor can pick a starting site instead.
const WALK_M_PER_MIN = 80;
const tour = { stops: [], i: -1 };
const $ = id => document.getElementById(id);
function distM(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lng2 - lng1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const fmtDist = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const fmtWalk = m => `about ${Math.max(1, Math.round(m / WALK_M_PER_MIN))} min walk`;
function nearestTo(lat, lng, exclude, n) {
  return buildings.filter(b => b.lat != null && b !== exclude)
    .map(b => ({ b, d: distM(lat, lng, b.lat, b.lng) })).sort((a, c) => a.d - c.d).slice(0, n);
}
function showTour() { $('tour').hidden = false; openSheet(true); $('tour').scrollIntoView({ block: 'nearest' }); }
function setTourStops(stops, msg) {
  tour.stops = stops; tour.i = -1;
  $('tourMsg').textContent = msg;
  $('tourList').replaceChildren(...stops.map((s, i) => {
    const btn = el('button', { type: 'button', className: 'linkto', text: s.b.name });
    btn.addEventListener('click', () => goStop(i));
    return el('li', {}, btn, el('span', { className: 'tdist', text: s.d == null ? ' · starting point' : ` · ${fmtDist(s.d)}, ${fmtWalk(s.d)}` }));
  }));
  $('tourStartBtn').hidden = stops.length === 0;
  $('tourNav').hidden = true;
  showTour();
}
function goStop(i) {
  if (i < 0 || i >= tour.stops.length) return;
  tour.i = i;
  const b = tour.stops[i].b;
  selectBuilding(b);
  map.flyTo([b.lat, b.lng], Math.max(map.getZoom(), 17), { duration: 0.6 });
  $('tourNav').hidden = false; $('tourStartBtn').hidden = true;
  $('tourStep').textContent = `Stop ${i + 1} of ${tour.stops.length}: ${b.name}`;
  $('tourPrev').disabled = i === 0;
  $('tourNext').textContent = i === tour.stops.length - 1 ? 'Finish' : 'Next stop ▶';
  [...$('tourList').children].forEach((li, k) => li.classList.toggle('current', k === i));
}
function endTour() {
  tour.i = -1; $('tourNav').hidden = true; $('tourStartBtn').hidden = tour.stops.length === 0;
  [...$('tourList').children].forEach(li => li.classList.remove('current'));
}
$('tourStartBtn').addEventListener('click', () => goStop(0));
$('tourPrev').addEventListener('click', () => goStop(tour.i - 1));
$('tourNext').addEventListener('click', () => (tour.i >= tour.stops.length - 1 ? endTour() : goStop(tour.i + 1)));
$('tourEnd').addEventListener('click', endTour);
function fillTourPicker() {
  const sel = $('tourStart');
  sel.replaceChildren(...buildings.filter(b => b.lat != null).sort((a, c) => a.name.localeCompare(c.name))
    .map(b => el('option', { value: b.name, text: b.name })));
}
function offerPicker(reason) {
  $('tourPick').hidden = false;
  setTourStops([], `${reason} You can still take the tour: pick a starting site below.`);
}
$('tourUseStart').addEventListener('click', () => {
  const start = byName($('tourStart').value);
  if (!start) return;
  const stops = [{ b: start, d: null }, ...nearestTo(start.lat, start.lng, start, 4)];
  setTourStops(stops, `Starting at ${start.name}, then the 4 nearest sites (straight-line distance from the start; walking time at about 80 m a minute).`);
});
$('locate').addEventListener('click', () => {
  $('tourPick').hidden = true;
  if (!navigator.geolocation) { offerPicker('Your browser does not share location.'); return; }
  $('tourMsg').textContent = 'Finding you…'; showTour();
  navigator.geolocation.getCurrentPosition(p => {
    const { latitude: lat, longitude: lng } = p.coords;
    placeMe(lat, lng, true);
    const stops = nearestTo(lat, lng, null, 5);
    const far = stops.length && stops[0].d > 3000 ? ' You seem to be away from campus, so these are a long way off.' : '';
    setTourStops(stops, `The 5 sites nearest to you (straight-line distance; walking time at about 80 m a minute; real routes are longer).${far}`);
  }, err => {
    const why = err && err.code === 1 ? 'Location permission was denied, so the tour can’t start from where you are.'
      : 'Your location isn’t available right now.';
    offerPicker(why);
  }, { timeout: 10000, maximumAge: 60000 });
});

// Open a site's panel from a link like index.html#site=Old%20Queens (used by sources.html).
function openFromHash() {
  const m = /^#site=(.+)$/.exec(location.hash);
  if (!m) return;
  const b = byName(decodeURIComponent(m[1]));
  if (!b) return;
  selectBuilding(b);
  if (b.lat != null) map.setView([b.lat, b.lng], 18);
}
window.addEventListener('hashchange', openFromHash);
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
    const [bRows, eRows, iRows, hRows, pRows, tRows, lRows] = await Promise.all([
      loadCSV('data/buildings.csv'), loadCSV('data/events.csv'),
      loadCSV('data/site_images.csv'), loadCSV('data/site_history.csv'),
      loadCSV('data/perspectives.csv'), loadCSV('data/tips.csv'), loadCSV('data/site_links.csv')]);
    buildings = buildSites(bRows, iRows, hRows);
    events = eRows.filter(e => e.title || e.summary);
    perspectives = pRows; tips = tRows; links = lRows;
  } catch (err) {
    console.error('Could not load data. Did you run build_site.py?', err);
    document.getElementById('panelHint').textContent = 'Could not load data files. Run python3 build_site.py, then reload.';
    return;
  }
  buildMarkers();
  renderMissing();
  fillTourPicker();
  setYear(MAX_YEAR);
  openFromHash();
  window.addEventListener('resize', () => map.invalidateSize());
})();
