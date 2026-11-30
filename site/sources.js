'use strict';
/* Sources index: every domain cited in the CSVs, how many rows cite it, its source_type values, and links to
   the rows. Plus a completeness note per decade. CSV text is inserted with textContent only. */
const LAST = 2026;
const FILES = [
  // file, row id, site column, fixed label for rows that have no source_type column
  { file: 'buildings.csv', id: r => r.name, site: r => r.name, kind: 'site description' },
  { file: 'events.csv', id: r => r.event_id, site: r => r.building_name, kind: null },
  { file: 'news.csv', id: r => r.news_id, site: r => r.building_name, kind: null },
  { file: 'site_images.csv', id: r => r.image_file, site: r => r.site_name, kind: 'photo page' },
  { file: 'site_history.csv', id: r => r.history_id, site: r => r.site_name, kind: 'history chapter' },
  { file: 'perspectives.csv', id: r => r.perspective_id, site: r => r.site_name, kind: r => `perspective: ${r.type}` },
  { file: 'tips.csv', id: r => r.tip_id, site: r => r.site_name, kind: 'tip' },
  { file: 'site_links.csv', id: r => `${r.from_site} → ${r.to_site}`, site: r => r.from_site, kind: 'site link' },
];
const decadeOf = y => Math.floor(y / 10) * 10;

(async function init() {
  const data = await Promise.all(FILES.map(f => loadCSV('data/' + f.file)));
  const byFile = Object.fromEntries(FILES.map((f, i) => [f.file, data[i]]));

  // ---------- domains ----------
  const domains = new Map();
  FILES.forEach((f, i) => data[i].forEach(r => {
    const d = domainOf(r.source_url || '');
    if (!d) return;
    if (!domains.has(d)) domains.set(d, { rows: [], types: new Map(), files: new Map() });
    const e = domains.get(d);
    const type = r.source_type || (typeof f.kind === 'function' ? f.kind(r) : f.kind);
    e.rows.push({ file: f.file, id: f.id(r), site: f.site(r), url: r.source_url });
    e.types.set(type, (e.types.get(type) || 0) + 1);
    e.files.set(f.file, (e.files.get(f.file) || 0) + 1);
  }));
  const sorted = [...domains].sort((a, b) => b[1].rows.length - a[1].rows.length || a[0].localeCompare(b[0]));
  const total = sorted.reduce((a, [, e]) => a + e.rows.length, 0);
  const noSource = FILES.reduce((a, f, i) => a + data[i].filter(r => !r.source_url).length, 0);
  document.getElementById('srcSummary').textContent =
    `${total} rows across ${FILES.length} files cite ${sorted.length} domains. ${noSource} rows have no source link (tips may be unsourced; every other row must have one). source_type comes from the events and news files; other rows are labelled by what they are.`;

  const t = document.getElementById('srcTable');
  t.append(el('thead', {}, el('tr', {}, ...['Domain', 'Rows', 'source_type', 'Rows citing it'].map((h, i) => el('th', { className: i === 1 ? '' : 'l', text: h })))));
  const tb = el('tbody');
  for (const [d, e] of sorted) {
    const types = el('td', { className: 'l' }, ...[...e.types].sort((a, b) => b[1] - a[1]).map(([k, n]) => el('span', { className: 'badge', text: `${k} ×${n}` })));
    const det = el('details', {}, el('summary', { text: [...e.files].map(([f, n]) => `${f} ${n}`).join(' · ') }));
    const links = el('div', { className: 'rowlinks' });
    e.rows.forEach(r => {
      const a = r.site ? el('a', { href: 'index.html#site=' + encodeURIComponent(r.site), text: r.id, title: `${r.file}: open ${r.site} on the map` })
        : el('span', { text: r.id, title: `${r.file} (campus-wide, no site)` });
      const src = safeUrl(r.url);
      links.append(el('span', {}, a, document.createTextNode(' '), src ? el('a', { href: src, target: '_blank', rel: 'noopener noreferrer', text: '↗', title: 'Open the source' }) : null));
    });
    det.append(links);
    tb.append(el('tr', {}, el('td', { className: 'l' }, el('b', { text: d })), el('td', { text: String(e.rows.length) }), types, el('td', { className: 'l' }, det)));
  }
  t.append(tb);

  // ---------- completeness per decade ----------
  const sites = byFile['buildings.csv'];
  const yearsOf = (rows, col) => rows.map(r => toYear(r[col])).filter(v => v != null);
  const evY = yearsOf(byFile['events.csv'], 'date_start'), nwY = yearsOf(byFile['news.csv'], 'year');
  const chY = yearsOf(byFile['site_history.csv'], 'year_start'), phY = yearsOf(byFile['site_images.csv'], 'image_year');
  const builtY = yearsOf(sites, 'year_built');
  const inDec = (arr, d) => arr.filter(y => decadeOf(y) === d).length;
  const c = document.getElementById('cmpTable');
  c.append(el('thead', {}, el('tr', {}, ...['Decade', 'Sites standing', 'New sites', 'Events', 'News', 'Chapters', 'Dated photos', 'Note'].map((h, i) => el('th', { className: i === 0 || i === 7 ? 'l' : '', text: h })))));
  const cb = el('tbody');
  for (let d = 1760; d <= decadeOf(LAST); d += 10) {
    const standing = sites.filter(s => { const b = toYear(s.year_built), g = toYear(s.year_demolished); return b != null && b <= d + 9 && (g == null || g > d); }).length;
    const row = { standing, built: inDec(builtY, d), ev: inDec(evY, d), nw: inDec(nwY, d), ch: inDec(chY, d), ph: inDec(phY, d) };
    const notes = [];
    let cls = '';
    if (!row.ev && !row.nw && !row.ch) { notes.push('Empty: no events, news or chapters recorded.'); cls = 'cmp-none'; }
    else if (row.ev + row.nw < 3) { notes.push(`Thin: only ${row.ev + row.nw} event/news row${row.ev + row.nw === 1 ? '' : 's'}.`); cls = 'cmp-thin'; }
    else notes.push(`${row.ev} events and ${row.nw} news items recorded.`);
    if (!row.ph && standing) notes.push('No dated photos.');
    if (!row.nw && d >= 1960) notes.push('No news items.');
    cb.append(el('tr', {}, el('td', { className: 'l', text: `${d}s` }),
      ...[row.standing, row.built, row.ev, row.nw, row.ch, row.ph].map(v => el('td', { text: String(v) })),
      el('td', { className: 'l ' + cls, text: notes.join(' ') })));
  }
  c.append(cb);
})().catch(err => console.error('Could not build the sources index', err));
