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
    console.warn(`Image missing or failed to load: ${img.url || 'data/images/' + img.file}`);
    im.replaceWith(el('div', { className: 'placeholder', text: 'Image unavailable' }));
  }, { once: true });
  im.src = img.url ? (safeUrl(img.url) || '') : 'data/images/' + encodeURIComponent(img.file);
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

  // Photos shared by visitors (approved memories tied to this site)
  const shared = communityBySite.get(b.name) || [];
  const sharedBox = el('div', { className: 'photos shared' });
  shared.forEach(m => m.photos.forEach((u, i) => {
    const fig = photoFigure({ file: null, url: u, year: toYear(m.when), credit: m.display_name || 'Anonymous', caption: m.description,
      license: 'Shared by a visitor (not openly licensed)', page: 'guidelines.html' }, b.name);
    const rep = el('button', { type: 'button', className: 'report', text: 'Report this photo' });
    const out = el('span', { className: 'memmeta', role: 'status' });
    rep.addEventListener('click', async () => {
      if (!confirm('Report this photo to the moderators? It will be hidden until they review it.')) return;
      rep.disabled = true;
      const res = await reportMemory(m.id);
      out.textContent = res.message;
      if (res.ok) setTimeout(renderPanel, 1200); else rep.disabled = false;
    });
    if (i === 0) fig.append(rep, out);
    sharedBox.append(fig);
  }));
  const addPhoto = el('button', { type: 'button', className: 'addphoto', text: '+ Add your photo or memory of this place' });
  addPhoto.addEventListener('click', () => openMemoryFormFor(b));
  const sharedSection = el('section', { className: 'sharedsec' },
    el('h3', { className: 'sub', text: `Photos shared by visitors (${shared.reduce((a, m) => a + m.photos.length, 0)})` }),
    shared.length ? sharedBox : el('p', { className: 'muted', text: 'No visitor photos yet. Be the first!' }),
    serverAvailable && b.lat != null ? addPhoto : null);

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
    sharedSection,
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
  document.getElementById('missing').hidden = missing.length === 0; // nothing to report: hide the box
  document.getElementById('missingList').replaceChildren(...missing.map(b => el('li', { text: b.name })));
}

function renderAll() {
  renderMarkers();
  renderTicks();
  renderPanel();
  renderCampusWide();
}

// ---------- memories (daffodils) ----------
// With the Node server: approved memories come from GET /api/memories (pending, rejected and reported ones
// are never returned). Your own submissions are remembered in this browser (id + private token) so you
// can see them marked "Pending review". Static copy (no server): the old data/memories.json is shown read-only.
// All memory text is inserted with textContent, never as HTML.
const memLayer = L.layerGroup().addTo(map);
const memMarkers = new Map(); // key -> marker
let memCount = 0, serverAvailable = false, memConfig = null;
const MINE_KEY = 'tom.myMemories';
const daffIcon = (extra = '') => L.divIcon({
  className: 'daff ' + extra, html: '<svg viewBox="0 0 100 100"><use href="#daffodil"/></svg>',
  iconSize: [40, 40], iconAnchor: [20, 36], popupAnchor: [0, -30],
});
function readMine() {
  try { return JSON.parse(localStorage.getItem(MINE_KEY) || '[]').filter(x => Number.isInteger(x.id) && typeof x.token === 'string'); }
  catch { return []; }
}
function writeMine(list) { try { localStorage.setItem(MINE_KEY, JSON.stringify(list.slice(-50))); } catch { /* storage blocked: fine */ } }
function setMemCount() { document.getElementById('memCount').textContent = `(${memCount})`; }

function memoryPopup(m, key, pending) {
  const meta = [m.when, m.display_name ? `shared by ${m.display_name}` : null].filter(Boolean).join(' · ');
  const box = el('div', { className: 'mempop' },
    pending ? el('p', { className: 'badge-pending', text: 'Pending review · only you can see this until a moderator approves it' }) : null,
    el('b', { text: String(m.where || '') }),
    meta ? el('p', { className: 'memmeta', text: meta }) : null,
    el('p', { text: String(m.description || '') }),
    pending && m.pending_photos ? el('p', { className: 'memmeta', text: `${m.pending_photos} photo${m.pending_photos === 1 ? '' : 's'} waiting for review` }) : null);
  (m.photos || []).forEach((u, i) => {
    const src = safeUrl(u);
    if (!src) return;
    const im = el('img', { className: 'memphoto', alt: `Photo ${i + 1} shared with this memory`, loading: 'lazy' });
    im.addEventListener('error', () => { console.warn('Memory photo failed to load'); im.replaceWith(el('div', { className: 'placeholder', text: 'Photo unavailable' })); }, { once: true });
    im.src = src; box.append(im);
  });
  if (!pending && m.id != null && serverAvailable) {
    const btn = el('button', { type: 'button', className: 'report', text: 'Report this memory' });
    const out = el('p', { className: 'memmeta', role: 'status' });
    btn.addEventListener('click', async () => {
      if (!confirm('Report this memory to the moderators? It will be hidden until they review it.')) return;
      btn.disabled = true;
      const res = await reportMemory(m.id);
      out.textContent = res.message;
      if (!res.ok) btn.disabled = false;
      else if (state.selected) renderPanel();
    });
    box.append(btn, out);
  }
  return box;
}
// Approved memories tied to a site (with photos) also show their photos in that site's panel.
const communityBySite = new Map(); // site name -> [memory]
function indexCommunity(m) {
  if (!m || m.id == null || !m.site_name || !(m.photos || []).length) return;
  const list = communityBySite.get(m.site_name) || [];
  if (!list.some(x => x.id === m.id)) list.push(m);
  communityBySite.set(m.site_name, list);
  if (state.selected && state.selected.name === m.site_name) renderPanel();
}
function forgetCommunity(id) {
  for (const [k, list] of communityBySite) communityBySite.set(k, list.filter(x => x.id !== id));
}
async function reportMemory(id) {
  try {
    const r = await fetch(`/api/memories/${encodeURIComponent(id)}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      forgetCommunity(id);
      const mk = memMarkers.get(`id:${id}`);
      if (mk) { mk.remove(); memMarkers.delete(`id:${id}`); memCount--; setMemCount(); }
    }
    return { ok: r.ok, message: j.message || j.error || (r.ok ? 'Reported.' : 'Could not report right now.') };
  } catch { return { ok: false, message: 'Could not report right now.' }; }
}
function addMemoryMarker(m, { pending = false } = {}) {
  if (!pending) indexCommunity(m);
  const lat = Number(m.lat), lng = Number(m.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !m.where) return;
  const key = m.id != null ? `id:${m.id}` : `${String(m.where).trim()}|${lat.toFixed(5)}|${lng.toFixed(5)}`;
  if (memMarkers.has(key)) return;
  const mk = L.marker([lat, lng], { icon: daffIcon(pending ? 'mine' : ''), title: String(m.where) + (pending ? ' (pending review)' : ''), zIndexOffset: -100 })
    .bindPopup(memoryPopup(m, key, pending), { maxWidth: 280 }).addTo(memLayer);
  memMarkers.set(key, mk);
  if (!pending) { memCount++; setMemCount(); }
}
async function loadMine() {
  const mine = readMine();
  if (!mine.length) return;
  try {
    const r = await fetch('/api/memories/mine', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: mine }) });
    if (!r.ok) return;
    const keep = [];
    for (const m of await r.json()) {
      const tok = mine.find(x => x.id === m.id);
      if (m.status === 'pending') { addMemoryMarker(m, { pending: true }); keep.push(tok); }
      // approved ones are already on the map as public memories; rejected/removed ones are forgotten
    }
    writeMine(keep.filter(Boolean));
  } catch { /* offline: try next time */ }
}
async function loadMemories() {
  let api = true;
  try {
    const mode = await (await fetch('data/mode.json', { cache: 'no-store' })).json();
    if (mode && mode.api === false) api = false;
  } catch { /* no mode file: try the API */ }
  if (api) {
    try {
      const r = await fetch('/api/memories', { cache: 'no-store' });
      if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
        serverAvailable = true;
        (await r.json()).forEach(m => addMemoryMarker(m));
        memConfig = await (await fetch('/api/config', { cache: 'no-store' })).json().catch(() => null);
        loadMine();
        setupTurnstile();
      }
    } catch { /* no API */ }
  }
  if (!serverAvailable) {
    // read-only static copy: show the original memories file, disable the form
    try {
      const r = await fetch('data/memories.json', { cache: 'no-store' });
      if (r.ok) (await r.json()).forEach(m => addMemoryMarker({ where: m.title, description: m.text, lat: m.lat, lng: m.lng }));
    } catch (err) { console.warn('Could not read data/memories.json', err); }
    document.getElementById('memStatic').hidden = false;
    [...memForm.elements].forEach(x => { if (x.tagName !== 'FIELDSET') x.disabled = true; });
  }
}
document.getElementById('showMemories').addEventListener('change', e => {
  e.target.checked ? memLayer.addTo(map) : memLayer.remove();
});

// ----- the add-a-memory form (lives in the side panel so it never covers the map) -----
const addMem = document.getElementById('addMem');
const memForm = document.getElementById('memForm');
const memHint = document.getElementById('memHint');
const memMsg = document.getElementById('memMsg');
const memSite = document.getElementById('memSite');
const memPhotos = document.getElementById('memPhotos');
let pick = null, pickMarker = null;
function setMemHint(text, cls = '') { memHint.textContent = text; memHint.className = 'memhint ' + cls; }
function setMemMsg(text, cls = '') { memMsg.textContent = text; memMsg.className = 'memmsg ' + cls; }
const placeMode = () => memForm.elements.placeMode.value;
function fillMemSites() {
  memSite.replaceChildren(el('option', { value: '', text: 'Choose a site…' }),
    ...buildings.filter(b => b.lat != null).sort((a, c) => a.name.localeCompare(c.name)).map(b => el('option', { value: b.name, text: b.name })));
}
function syncPlaceMode() {
  const site = placeMode() === 'site';
  memSite.hidden = !site; memSite.disabled = !site || !serverAvailable;
  setMemHint(site ? 'Choose the site this memory belongs to.' : (pick ? 'Location pinned ✓' : 'Click the map to pin where this memory happened.'), !site && pick ? 'ok' : '');
  if (site && pickMarker) { pickMarker.remove(); pickMarker = null; pick = null; }
  movePinBtn.hidden = site || !pick;
  movingPin = false;
}
memForm.querySelectorAll('input[name=placeMode]').forEach(r => r.addEventListener('change', syncPlaceMode));
memSite.addEventListener('change', () => {
  const b = byName(memSite.value);
  if (b && b.lat != null) { map.panTo([b.lat, b.lng]); setMemHint(`Pinned at ${b.name} ✓`, 'ok'); }
});
// "Add your photo or memory of this place" from a site's panel: open the form with that site picked.
function openMemoryFormFor(b) {
  addMem.open = true;
  memForm.elements.placeMode.value = 'site';
  syncPlaceMode();
  memSite.value = b.name;
  memSite.dispatchEvent(new Event('change'));
  if (!memForm.elements.where.value.trim()) memForm.elements.where.value = b.name;
  if (matchMedia('(max-width: 700px)').matches) sidebar.scrollTop = addMem.offsetTop - 50;
  else addMem.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  memForm.elements.when.focus({ preventScroll: true });
}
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
    memForm.elements.where.focus({ preventScroll: true });
  }
});
// Placing the memory's pin: the first map click sets it; after that, clicks are ignored (so the flower
// doesn't follow you around) until "Move pin" is pressed. The pin can also be dragged.
const movePinBtn = document.getElementById('memMovePin');
let movingPin = false;
function placePin(latlng) {
  pick = latlng;
  if (pickMarker) pickMarker.setLatLng(pick);
  else {
    pickMarker = L.marker(pick, { icon: daffIcon('pending'), draggable: true, title: 'Your memory’s spot (drag to adjust)' }).addTo(map);
    pickMarker.on('dragend', () => { pick = pickMarker.getLatLng(); });
  }
  movingPin = false;
  movePinBtn.hidden = false;
  setMemHint('Pinned ✓ Drag the flower to adjust, or press Move pin.', 'ok');
}
map.on('click', e => {
  if (!addMem.open || placeMode() !== 'map' || !serverAvailable) return;
  if (pick && !movingPin) return; // already pinned: ignore ordinary map clicks
  placePin(e.latlng);
});
movePinBtn.addEventListener('click', () => {
  movingPin = true;
  setMemHint('Click the map where this memory happened.');
});
addMem.addEventListener('toggle', () => {
  if (!addMem.open) { sidebar.classList.remove('peek'); document.body.classList.remove('peeking'); }
  if (!addMem.open && pickMarker) { pickMarker.remove(); pickMarker = null; pick = null; syncPlaceMode(); }
});
const descBox = memForm.elements.description;
descBox.addEventListener('input', () => { document.getElementById('memCountChars').textContent = `${descBox.value.length} / 1000`; });

// ----- photos: shrunk in the browser before upload -----
// Each photo is decoded, scaled to at most 1600 px wide and re-encoded as JPEG (quality 0.8, lowered to
// 0.7/0.6 if needed). That keeps one request well under Vercel's 4.5 MB limit and also drops phone
// metadata (EXIF/GPS) before anything leaves the device. The server still checks the file contents,
// re-encodes and strips metadata again, so nothing depends on this step being honest.
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const MAX_INPUT_MB = 30;                    // originals up to this size are accepted for shrinking
const MAX_PHOTO_WIDTH = 1600;
const PER_PHOTO_MAX = 400 * 1024;           // each shrunk photo (keeps Redis storage low)
const TOTAL_BUDGET = 1.5 * 1048576;         // all photos together; Vercel rejects requests over 4.5 MB
let shrunkPhotos = [], photoProblem = '', shrinking = null;
const fmtSize = n => n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
async function decodePhoto(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* try an <img> */ }
  }
  return new Promise((resolve, reject) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { URL.revokeObjectURL(u); resolve(im); };
    im.onerror = () => { URL.revokeObjectURL(u); reject(new Error('cannot decode')); };
    im.src = u;
  });
}
const canvasToBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
async function shrinkPhoto(file) {
  const img = await decodePhoto(file);
  const w = img.width || img.naturalWidth, h = img.height || img.naturalHeight;
  if (!w || !h) throw new Error('empty image');
  let result = null;
  // quality 0.8 first; if the photo is still over 400 KB, lower the quality, then the size
  for (const maxW of [MAX_PHOTO_WIDTH, 1280, 1024]) {
    const scale = Math.min(1, maxW / w);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // transparent PNGs get a white background
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.7, 0.6, 0.5]) {
      const blob = await canvasToBlob(c, 'image/jpeg', q);
      result = { blob, width: c.width, height: c.height };
      if (blob && blob.size <= PER_PHOTO_MAX) { if (img.close) img.close(); return result; }
    }
  }
  if (img.close) img.close();
  return result;
}
function photoFail(msg) {
  photoProblem = msg; shrunkPhotos = [];
  memPhotos.value = ''; document.getElementById('memPreviews').replaceChildren();
  setMemMsg(msg, 'err');
}
async function preparePhotos() {
  const box = document.getElementById('memPreviews');
  box.replaceChildren(); shrunkPhotos = []; photoProblem = '';
  const files = [...memPhotos.files];
  if (!files.length) { setMemMsg(''); return; }
  const maxN = memConfig?.maxPhotos || 3;
  if (files.length > maxN) return photoFail(`Please choose up to ${maxN} photos.`);
  const odd = files.find(f => f.type && !PHOTO_TYPES.includes(f.type));
  if (odd) return photoFail(`“${odd.name}” isn’t a photo type we can use. Please choose JPG, PNG or WebP images.`);
  const huge = files.find(f => f.size > MAX_INPUT_MB * 1048576);
  if (huge) return photoFail(`“${huge.name}” is ${fmtSize(huge.size)}, which is too large even to shrink. Please choose a photo under ${MAX_INPUT_MB} MB.`);
  setMemMsg('Preparing your photos…');
  const out = [];
  for (const f of files) {
    let r;
    try { r = await shrinkPhoto(f); }
    catch { return photoFail(`We couldn’t open “${f.name}” as a photo on this device. Please save it as JPG or PNG and try again (on iPhone, choose “Most Compatible” photo format).`); }
    if (!r.blob || r.blob.size > PER_PHOTO_MAX) return photoFail(`“${f.name}” is still too big after shrinking. Please try a different photo.`);
    out.push({ name: f.name, before: f.size, after: r.blob.size, blob: r.blob, width: r.width, height: r.height });
  }
  const total = out.reduce((n, p) => n + p.after, 0);
  if (total > TOTAL_BUDGET) return photoFail(`Together these photos are still too big to send (${fmtSize(total)}). Please choose fewer photos.`);
  shrunkPhotos = out;
  out.forEach(p => {
    const url = URL.createObjectURL(p.blob);
    const im = el('img', { alt: `Preview of ${p.name}` });
    im.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    im.src = url;
    box.append(el('figure', { className: 'pv' }, im, el('figcaption', { text: `${fmtSize(p.before)} → ${fmtSize(p.after)}` })));
  });
  setMemMsg(`${out.length} photo${out.length === 1 ? '' : 's'} ready (${fmtSize(total)} to upload).`, 'ok');
}
memPhotos.addEventListener('change', () => { shrinking = preparePhotos(); });

// Cloudflare Turnstile bot check: only when the server has a site key configured.
function setupTurnstile() {
  const key = memConfig?.turnstileSiteKey;
  if (!key) return;
  window.onTurnstileLoad = () => window.turnstile.render('#turnstileBox', { sitekey: key, size: 'flexible' });
  const s = el('script', { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad', async: '', defer: '' });
  document.head.append(s);
}

memForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (!serverAvailable) { setMemMsg('Sharing memories needs the full app (run ./start.sh).', 'err'); return; }
  const f = memForm.elements;
  if (placeMode() === 'map' && !pick) { setMemMsg('Please click the map to pin where this happened, or pick a site.', 'err'); return; }
  if (placeMode() === 'site' && !memSite.value) { setMemMsg('Please choose a site from the list.', 'err'); return; }
  if (!f.where.value.trim()) { setMemMsg('Please say where this happened.', 'err'); f.where.focus(); return; }
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(f.when.value.trim())) { setMemMsg('Please give a year (like 2019) or a date (like 2019-04-12).', 'err'); f.when.focus(); return; }
  if (!f.description.value.trim()) { setMemMsg('Please write your memory.', 'err'); f.description.focus(); return; }
  if (!f.consent.checked) { setMemMsg('Please tick the box to confirm your photos are yours (or shared with permission) and that you agree to the guidelines.', 'err'); f.consent.focus(); return; }
  if (shrinking) await shrinking;                       // wait for photos still being prepared
  if (photoProblem) { setMemMsg(photoProblem, 'err'); return; }
  const body = new FormData(memForm);
  body.delete('placeMode');
  body.delete('photos');                                 // send the shrunk copies, never the originals
  shrunkPhotos.forEach((p, i) => body.append('photos', p.blob, `photo-${i + 1}.jpg`));
  if (placeMode() === 'map') { body.delete('site_name'); body.set('lat', String(pick.lat)); body.set('lng', String(pick.lng)); }
  const btn = memForm.querySelector('button[type=submit]');
  btn.disabled = true; setMemMsg('Checking and uploading…');
  try {
    const r = await fetch('/api/memories', { method: 'POST', body });
    const j = await r.json().catch(() => ({}));
    if (r.status === 201) {
      const live = j.status === 'approved';
      if (!live) writeMine([...readMine(), { id: j.id, token: j.token }]);
      addMemoryMarker(j.memory, { pending: !live });
      if (pickMarker) { pickMarker.remove(); pickMarker = null; pick = null; }
      memForm.reset(); document.getElementById('memPreviews').replaceChildren(); syncPlaceMode();
      shrunkPhotos = []; photoProblem = ''; shrinking = null;
      setTimeout(() => { addMem.open = false; }, 4000); // close the form after the thank-you so the map is clear
      document.getElementById('memCountChars').textContent = '0 / 1000';
      setMemMsg(live ? 'Thank you! Your memory passed the automatic checks and is now on the map for everyone.'
        : j.note === 'check-slow'
          ? 'Thank you! Our automatic check was slow to answer, so your memory is saved and waiting for a quick review by a person. Only you can see it (marked "Pending review") until then.'
          : 'Thank you! Your memory is waiting for a quick review. Only you can see it on the map (marked "Pending review") until a moderator approves it.', 'ok');
    } else if (r.status === 413) {
      setMemMsg('Your photos are too large to send. Please choose fewer or smaller photos.', 'err');
    } else {
      setMemMsg(j.error || 'Something went wrong. Please try again.', 'err');
    }
  } catch {
    setMemMsg('Could not reach the server. Please try again.', 'err');
  } finally {
    btn.disabled = false;
    if (window.turnstile) try { window.turnstile.reset(); } catch { /* widget not rendered */ }
  }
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
  fillMemSites();
  setYear(MAX_YEAR);
  openFromHash();
  window.addEventListener('resize', () => map.invalidateSize());
})();
