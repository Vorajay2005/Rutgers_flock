'use strict';
/* Review page. Every piece of memory text is inserted with textContent, never as HTML. */
const $ = id => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'text') n.textContent = v; else if (k === 'className') n.className = v; else n.setAttribute(k, v);
  }
  for (const c of kids) if (c) n.append(c);
  return n;
}
async function api(url, opts = {}) {
  const r = await fetch(url, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', 'X-Admin': '1', ...(opts.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, body };
}
let data = null, filter = 'all';

function showLogin(text) {
  $('app').hidden = true; $('logout').hidden = true; $('login').hidden = false;
  $('loginMsg').textContent = text || '';
}
$('login').addEventListener('submit', async e => {
  e.preventDefault();
  const r = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: e.target.password.value }) });
  e.target.password.value = '';
  if (r.ok) load(); else $('loginMsg').textContent = r.body.error || 'Could not log in.';
});
$('logout').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST' }); showLogin('Logged out.'); });
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  filter = b.dataset.filter;
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  render();
}));

async function load() {
  const st = await api('/api/admin/session');
  if (!st.body.enabled) return showLogin('Admin is turned off until ADMIN_PASSWORD is set on the server.');
  if (!st.body.loggedIn) return showLogin();
  const r = await api('/api/admin/queue');
  if (r.status === 401) return showLogin();
  if (!r.ok) return showLogin(r.body.error || 'Admin is unavailable.');
  data = r.body;
  $('login').hidden = true; $('app').hidden = false; $('logout').hidden = false;
  const s = data.services;
  const ph = data.photos || { count: 0, max: 0, mb: 0, maxMb: 0 };
  $('services').textContent = `Storage: ${s.storage} · Photos stored: ${ph.count}/${ph.max} (${ph.mb}/${ph.maxMb} MB) · Auto-approve: ${s.autoApprove} · Text check: ${s.text} · Photo check: ${s.image} · Bot check: ${s.turnstile}`;
  render();
}

function item(m) {
  const card = el('article', { className: 'card item' });
  const chips = el('div', { className: 'chips' },
    el('span', { className: `chip st-${m.status}`, text: m.status }),
    m.reported ? el('span', { className: 'chip rep', text: `reported ×${m.report_count}` }) : null,
    ...m.flags.map(f => el('span', { className: 'chip flag', text: f })));
  const photos = el('div', { className: 'photos' });
  m.photos.forEach((p, n) => {
    const rm = el('button', { type: 'button', text: 'Remove this photo' });
    rm.addEventListener('click', () => act(m, 'remove-photo', { n }));
    photos.append(el('figure', {}, el('img', { src: p.url, alt: `Photo ${n + 1} for memory ${m.id}`, loading: 'lazy' }),
      el('figcaption', { text: `${p.width}×${p.height}${p.flags.length ? ' · ' + p.flags.join('; ') : ''}` }), rm));
  });
  const reason = el('input', { type: 'text', className: 'reason', placeholder: 'Reason (optional, saved in the log)', maxlength: 200 });
  const btn = (label, cls, action, confirmText) => {
    const b = el('button', { type: 'button', className: cls, text: label });
    b.addEventListener('click', () => { if (!confirmText || confirm(confirmText)) act(m, action, { reason: reason.value }); });
    return b;
  };
  card.append(
    el('h3', { text: m.where }),
    el('p', { className: 'meta', text: `#${m.id} · ${m.when || 'no date'} · by ${m.display_name}${m.site_name ? ' · site: ' + m.site_name : ''} · ${m.lat.toFixed(5)}, ${m.lng.toFixed(5)} · submitted ${m.created_at}` }),
    chips, el('p', { className: 'desc', text: m.description }),
    m.photos.length ? photos : null, reason,
    el('div', { className: 'actions' },
      btn('Approve', 'ok', 'approve'), btn('Reject', 'no', 'reject'),
      btn('Delete', 'del', 'delete', 'Delete this memory and its photos for good?')));
  return card;
}
function render() {
  const list = $('list');
  if (filter === 'log') {
    const t = el('table', { className: 'log' });
    data.log.forEach(l => t.append(el('tr', {}, el('td', { text: l.at }), el('td', { text: l.actor }), el('td', { text: l.action }),
      el('td', { text: l.memory_id == null ? '—' : `#${l.memory_id}` }), el('td', { text: l.reason || '' }))));
    return list.replaceChildren(el('div', { className: 'card' }, t));
  }
  const items = filter === 'recent' ? data.recent
    : data.queue.filter(m => filter === 'all' || (filter === 'flagged' && m.flags.length) || (filter === 'reported' && m.reported));
  list.replaceChildren(...(items.length ? items.map(item) : [el('p', { className: 'empty', text: 'Nothing here.' })]));
}
async function act(m, action, extra) {
  const r = await api(`/api/admin/memories/${m.id}/${action}`, { method: 'POST', body: JSON.stringify(extra || {}) });
  $('msg').textContent = r.ok ? `#${m.id}: ${action} done.` : `#${m.id}: ${r.body.error || 'failed'}`;
  if (r.status === 401) return showLogin('Your session ended. Please log in again.');
  load();
}
load();
