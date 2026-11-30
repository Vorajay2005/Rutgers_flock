'use strict';
/* Trends page: four charts computed from the CSVs. Readings are generated from the same numbers and only
   describe what the data shows. All text from the CSVs is inserted with textContent. */
const SVGNS = 'http://www.w3.org/2000/svg';
const LAST = 2026;
const LIMIT = 'These counts only cover what this project has recorded so far; missing buildings, dates and events make some decades look emptier than they were.';
const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
const decadeOf = y => Math.floor(y / 10) * 10;
const dlabel = d => `${d}s`;
function svgEl(tag, attrs = {}) { const n = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; }
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- tooltip ----------
const tipBox = document.getElementById('tip');
function showTip(evt, title, rows) {
  tipBox.replaceChildren(el('b', { text: title }));
  for (const [name, val, color] of rows) {
    const line = el('div');
    if (color) { const sw = el('span', { className: 'sw' }); sw.style.background = color; line.append(sw); }
    line.append(document.createTextNode(`${name}: ${val}`));
    tipBox.append(line);
  }
  tipBox.hidden = false;
  const x = Math.min(evt.clientX + 14, window.innerWidth - tipBox.offsetWidth - 8);
  const y = Math.min(evt.clientY + 14, window.innerHeight - tipBox.offsetHeight - 8);
  tipBox.style.left = x + 'px'; tipBox.style.top = y + 'px';
}
const hideTip = () => { tipBox.hidden = true; };

function legend(card, series) {
  card.querySelector('[data-legend]').replaceChildren(...series.map(s => {
    const i = el('i'); i.style.background = s.color; return el('span', {}, i, document.createTextNode(s.name));
  }));
}
function table(card, head, rows) {
  const t = el('table');
  t.append(el('thead', {}, el('tr', {}, ...head.map(h => el('th', { text: h })))));
  const tb = el('tbody');
  rows.forEach(r => tb.append(el('tr', {}, ...r.map(c => el('td', { text: String(c) })))));
  t.append(tb);
  card.querySelector('[data-table]').replaceChildren(el('div', { className: 'scroll' }, t));
}
function reading(card, sentences) {
  const p = card.querySelector('[data-reading]');
  p.replaceChildren(document.createTextNode(sentences.join(' ')), el('span', { className: 'limit', text: LIMIT }));
}

// Bar with only its top corners rounded (4px), anchored to the baseline.
function barPath(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Vertical bar chart over decades: grouped (side by side) or stacked.
function decadeBars(card, decades, series, { stacked = false, unit = 'site' } = {}) {
  const W = 960, H = 280, m = { t: 12, r: 12, b: 34, l: 36 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const totals = decades.map((_, i) => stacked ? series.reduce((a, s) => a + s.values[i], 0) : Math.max(...series.map(s => s.values[i])));
  const max = Math.max(1, ...totals);
  const step = max <= 5 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : 10;
  const top = Math.ceil(max / step) * step;
  const y = v => m.t + ih - (v / top) * ih;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': card.querySelector('h2').textContent });
  for (let v = 0; v <= top; v += step) {
    svg.append(svgEl('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }));
    const t = svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = v; svg.append(t);
  }
  const bw = iw / decades.length, gap = 2;
  decades.forEach((d, i) => {
    const x0 = m.l + i * bw;
    if (stacked) {
      let acc = 0;
      const segs = series.filter(s => s.values[i] > 0);
      segs.forEach((s, k) => {
        const v = s.values[i], yTop = y(acc + v), h = y(acc) - yTop;
        const last = k === segs.length - 1;
        // 2px surface gap between stacked segments
        const node = last ? svgEl('path', { d: barPath(x0 + 3, yTop, bw - 6, h - (k ? gap : 0)), fill: s.color })
          : svgEl('rect', { x: x0 + 3, y: yTop, width: bw - 6, height: Math.max(0, h - (k ? gap : 0)), fill: s.color });
        svg.append(node); acc += v;
      });
    } else {
      const n = series.length, w = (bw - 6 - gap * (n - 1)) / n;
      series.forEach((s, k) => {
        const v = s.values[i]; if (!v) return;
        svg.append(svgEl('path', { d: barPath(x0 + 3 + k * (w + gap), y(v), w, y(0) - y(v)), fill: s.color }));
      });
    }
    if (decades.length <= 16 || i % 2 === 0) {
      const t = svgEl('text', { x: x0 + bw / 2, y: H - m.b + 16, 'text-anchor': 'middle' }); t.textContent = dlabel(d); svg.append(t);
    }
    // hit target: the whole decade column
    const hit = svgEl('rect', { x: x0, y: m.t, width: bw, height: ih, class: 'hit', tabindex: 0, 'aria-label': `${dlabel(d)}: ${series.map(s => `${s.name} ${s.values[i]}`).join(', ')}` });
    const rows = () => series.map(s => [s.name, s.values[i], s.color]).concat(stacked ? [['Total', totals[i], null]] : []);
    hit.addEventListener('mousemove', e => showTip(e, dlabel(d), rows()));
    hit.addEventListener('mouseleave', hideTip);
    hit.addEventListener('focus', () => { const r = hit.getBoundingClientRect(); showTip({ clientX: r.right, clientY: r.top }, dlabel(d), rows()); });
    hit.addEventListener('blur', hideTip);
    svg.append(hit);
  });
  // selective direct label: the tallest column only
  const iMax = totals.indexOf(Math.max(...totals));
  if (totals[iMax] > 0) {
    const t = svgEl('text', { x: m.l + iMax * bw + bw / 2, y: y(totals[iMax]) - 5, 'text-anchor': 'middle', class: 'lbl' });
    t.textContent = totals[iMax]; svg.append(t);
  }
  card.querySelector('[data-plot]').replaceChildren(svg);
}

// Line chart over decades with a crosshair tooltip.
function decadeLines(card, decades, series) {
  const W = 960, H = 280, m = { t: 12, r: 110, b: 34, l: 36 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const max = Math.max(1, ...series.flatMap(s => s.values));
  const step = max <= 5 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : 10;
  const top = Math.ceil(max / step) * step;
  const x = i => m.l + (decades.length === 1 ? iw / 2 : (i / (decades.length - 1)) * iw);
  const y = v => m.t + ih - (v / top) * ih;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': card.querySelector('h2').textContent });
  for (let v = 0; v <= top; v += step) {
    svg.append(svgEl('line', { x1: m.l, x2: m.l + iw, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }));
    const t = svgEl('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = v; svg.append(t);
  }
  decades.forEach((d, i) => {
    if (decades.length <= 16 || i % 2 === 0) { const t = svgEl('text', { x: x(i), y: H - m.b + 16, 'text-anchor': 'middle' }); t.textContent = dlabel(d); svg.append(t); }
  });
  // end labels, nudged apart so they don't collide
  const ends = series.map(s => ({ s, y: y(s.values[s.values.length - 1]) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 13) ends[k].y = ends[k - 1].y + 13;
  // if the stack ran below the plot, push it back up from the bottom so labels stay clear of the x axis
  const floor = m.t + ih - 4;
  for (let k = ends.length - 1; k >= 0; k--) {
    const limit = k === ends.length - 1 ? floor : ends[k + 1].y - 13;
    if (ends[k].y > limit) ends[k].y = limit;
  }
  series.forEach(s => {
    svg.append(svgEl('polyline', { points: s.values.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  });
  ends.forEach(({ s, y: ly }) => { const t = svgEl('text', { x: m.l + iw + 8, y: ly + 4, class: 'lbl' }); t.textContent = `${s.name} ${s.values[s.values.length - 1]}`; svg.append(t); });
  const cross = svgEl('line', { y1: m.t, y2: m.t + ih, class: 'axis', visibility: 'hidden' });
  const dots = series.map(s => { const c = svgEl('circle', { r: 4.5, fill: s.color, stroke: css('--surface-1') || '#fff', 'stroke-width': 2, visibility: 'hidden' }); svg.append(c); return c; });
  svg.append(cross);
  const hit = svgEl('rect', { x: m.l, y: m.t, width: iw, height: ih, class: 'hit' });
  hit.addEventListener('mousemove', e => {
    const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) * (W / r.width);
    const i = Math.max(0, Math.min(decades.length - 1, Math.round((px - m.l) / iw * (decades.length - 1))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    dots.forEach((c, k) => { c.setAttribute('cx', x(i)); c.setAttribute('cy', y(series[k].values[i])); c.setAttribute('visibility', 'visible'); });
    showTip(e, `End of the ${dlabel(decades[i])}`, series.map(s => [s.name, s.values[i], s.color]));
  });
  hit.addEventListener('mouseleave', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); dots.forEach(c => c.setAttribute('visibility', 'hidden')); });
  svg.append(hit);
  card.querySelector('[data-plot]').replaceChildren(svg);
}

const top2 = (labels, values) => {
  const best = Math.max(...values);
  return { best, at: labels.filter((_, i) => values[i] === best) };
};
const listJoin = a => a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

(async function init() {
  const [sites, events] = await Promise.all([loadCSV('data/buildings.csv'), loadCSV('data/events.csv')]);
  const S = n => css(`--series-${n}`);

  // ---- 1. built / demolished per decade ----
  {
    const card = document.getElementById('c-built');
    const built = sites.map(s => toYear(s.year_built)).filter(v => v != null);
    const gone = sites.map(s => toYear(s.year_demolished)).filter(v => v != null);
    const d0 = decadeOf(Math.min(...built, ...gone)), decades = [];
    for (let d = d0; d <= decadeOf(LAST); d += 10) decades.push(d);
    const count = arr => decades.map(d => arr.filter(y => decadeOf(y) === d).length);
    const series = [{ name: 'Built or first used', color: S(1), values: count(built) }, { name: 'Demolished', color: S(2), values: count(gone) }];
    legend(card, series); decadeBars(card, decades, series);
    table(card, ['Decade', ...series.map(s => s.name)], decades.map((d, i) => [dlabel(d), ...series.map(s => s.values[i])]));
    const b = top2(decades.map(dlabel), series[0].values), g = top2(decades.map(dlabel), series[1].values);
    const emptyB = decades.filter((_, i) => !series[0].values[i]).length;
    reading(card, [
      `Of ${sites.length} sites, ${built.length} have a build or first-use year; the other ${sites.length - built.length} are left out.`,
      `The most new sites recorded in a single decade is ${b.best}, in the ${listJoin(b.at)}.`,
      `${plural(gone.length, 'site has', 'sites have')} a demolition year${gone.length ? `, with the most (${g.best}) in the ${listJoin(g.at)}` : ''}.`,
      `${emptyB} of the ${decades.length} decades shown have no recorded new sites.`,
    ]);
  }

  // ---- 2. events by category per decade ----
  {
    const card = document.getElementById('c-events');
    const GROUPS = [
      { name: 'Construction', cats: ['construction'] }, { name: 'Renovation & renaming', cats: ['renovation', 'rename'] },
      { name: 'Academic', cats: ['academic'] }, { name: 'Athletics', cats: ['athletics'] }, { name: 'Protest', cats: ['protest'] },
      { name: 'Other (fire, war, demolition, other)', cats: ['fire', 'war', 'demolition', 'other'] },
    ];
    const ys = events.map(e => ({ y: toYear(e.date_start), c: e.category })).filter(e => e.y != null);
    const decades = [];
    for (let d = decadeOf(Math.min(...ys.map(e => e.y))); d <= decadeOf(LAST); d += 10) decades.push(d);
    const series = GROUPS.map((g, k) => ({ name: g.name, color: S(k + 1), values: decades.map(d => ys.filter(e => decadeOf(e.y) === d && g.cats.includes(e.c)).length) }));
    legend(card, series); decadeBars(card, decades, series, { stacked: true });
    table(card, ['Decade', ...series.map(s => s.name), 'Total'], decades.map((d, i) => [dlabel(d), ...series.map(s => s.values[i]), series.reduce((a, s) => a + s.values[i], 0)]));
    const totals = decades.map((_, i) => series.reduce((a, s) => a + s.values[i], 0));
    const t = top2(decades.map(dlabel), totals);
    const biggest = series.map(s => ({ n: s.name, v: s.values.reduce((a, b) => a + b, 0) })).sort((a, b) => b.v - a.v)[0];
    const empty = decades.filter((_, i) => !totals[i]).map(dlabel);
    reading(card, [
      `There are ${ys.length} dated events. The busiest decade in this dataset is the ${listJoin(t.at)} with ${t.best}.`,
      `The largest group overall is ${biggest.n.toLowerCase()} (${biggest.v} events).`,
      empty.length ? `${empty.length} decades have no recorded events at all.` : 'Every decade shown has at least one event.',
    ]);
  }

  // ---- 3. sites standing per campus over time ----
  {
    const card = document.getElementById('c-campus');
    const CAMPUSES = ['College Ave', 'Busch', 'Livingston', 'Cook-Douglass', 'Downtown'];
    const known = sites.filter(s => toYear(s.year_built) != null);
    const decades = [];
    for (let d = decadeOf(Math.min(...known.map(s => toYear(s.year_built)))); d <= decadeOf(LAST); d += 10) decades.push(d);
    const standing = (s, end) => toYear(s.year_built) <= end && (toYear(s.year_demolished) == null || toYear(s.year_demolished) > end);
    const series = CAMPUSES.map((c, k) => ({ name: c, color: S(k + 1),
      values: decades.map(d => known.filter(s => s.campus === c && standing(s, Math.min(d + 9, LAST))).length) }))
      .filter(s => s.values.some(v => v > 0));
    legend(card, series); decadeLines(card, decades, series);
    table(card, ['End of decade', ...series.map(s => s.name)], decades.map((d, i) => [dlabel(d), ...series.map(s => s.values[i])]));
    const lastVals = series.map(s => s.values[s.values.length - 1]);
    const lead = series[lastVals.indexOf(Math.max(...lastVals))];
    const firsts = series.map(s => `${s.name} from the ${dlabel(decades[s.values.findIndex(v => v > 0)])}`);
    reading(card, [
      `${known.length} sites with a known start year are counted; ${sites.length - known.length} without one are left out.`,
      `In this data, ${lead.name} has the most sites standing today (${Math.max(...lastVals)}).`,
      `Each campus first appears as follows: ${listJoin(firsts)}.`,
    ]);
  }

  // ---- 4. events per site ----
  {
    const card = document.getElementById('c-persite');
    const counts = new Map(sites.map(s => [s.name, 0]));
    events.forEach(e => { if (counts.has(e.building_name)) counts.set(e.building_name, counts.get(e.building_name) + 1); });
    const withEv = [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const none = [...counts].filter(([, n]) => n === 0).map(([n]) => n).sort();
    const max = Math.max(1, ...withEv.map(([, n]) => n));
    const grid = el('div', { className: 'hbars' });
    withEv.forEach(([name, n]) => {
      const bar = el('span', { className: 'bar' }); bar.style.width = `${(n / max) * 100}%`;
      const row = [el('span', { className: 'nm' }, el('a', { href: 'index.html#site=' + encodeURIComponent(name), text: name })),
        el('span', { className: 'track', title: `${name}: ${n} event${n === 1 ? '' : 's'}` }, bar, el('span', { className: 'val', text: String(n) }))];
      grid.append(...row);
    });
    card.querySelector('[data-plot]').replaceChildren(grid,
      el('p', { className: 'note', text: `No events yet (${none.length}): ${none.join('; ') || 'none'}.` }));
    table(card, ['Site', 'Events'], [...counts].sort((a, b) => b[1] - a[1]).map(([n, c]) => [n, c]));
    const campusWide = events.filter(e => !e.building_name).length;
    const median = (() => { const v = [...counts.values()].sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; })();
    reading(card, [
      `${withEv[0][0]} has the most events (${withEv[0][1]}). Half of the ${counts.size} sites have ${median} or fewer.`,
      `${none.length} sites have no events yet, and ${campusWide} events are campus-wide rather than tied to one site.`,
      'More events for a site means more has been recorded about it here, not that more happened there.',
    ]);
  }
})().catch(err => console.error('Could not build the charts', err));
