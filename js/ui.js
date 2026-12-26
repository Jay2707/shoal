// Shared helpers. Every value placed in html`` is escaped unless it is itself html``, so data can never become markup.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const put = v => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : v == null || v === false ? '' : esc(v);
export const html = (parts, ...values) => new Safe(parts.reduce((out, p, i) => out + put(values[i - 1]) + p));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const fill = (el, content) => { el.innerHTML = put(content); return el; };

export const state = { meta: null, clock: null };
export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

export async function api(path, body, method) {
  const form = body instanceof FormData;
  const r = await fetch(`api/${path}`, {
    method: method || (body ? 'POST' : 'GET'), body: form ? body : body && JSON.stringify(body),
    headers: body && !form ? { 'content-type': 'application/json' } : {},
  }).catch(() => { throw new Error("Can't reach the server. Check that it is running, then try again."); });
  if (r.status === 401 && path !== 'login') { emit('signed-out'); throw new Error('Your session has ended. Sign in again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const d = data.detail;
    throw new Error(Array.isArray(d) ? d.map(e => `${e.loc.at(-1)}: ${e.msg}`).join('. ') : d || `The server answered ${r.status}.`);
  }
  return data;
}

export function toast(text, bad = false) {
  const el = document.createElement('div');
  el.textContent = text;
  el.className = bad ? 'bad' : '';
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

/** Run an async action, disabling its button meanwhile and showing any failure. */
export async function busy(button, work) {
  if (button) button.disabled = true;
  try { return await work(); } catch (e) { toast(e.message, true); } finally { if (button) button.disabled = false; }
}

const fmt = o => new Intl.NumberFormat('en-US', o);
const cents = fmt({ style: 'currency', currency: 'USD' }), dollars = fmt({ style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const short = fmt({ style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }), whole = fmt({});
export const money = v => cents.format(v), money0 = v => v >= 100000 ? short.format(v) : dollars.format(v), int = v => whole.format(Math.round(v));
export const pct = (v, d = 1) => Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '–';
export const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;

// All times are the simulator's clock, shown in UTC.
const time = o => { const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }); return ts => f.format(ts * 1000); };
export const clockTime = time({ hour: '2-digit', minute: '2-digit' });
export const dayName = time({ weekday: 'short', day: 'numeric', month: 'short' });
export const when = time({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export function ago(ts) {
  const m = Math.max(0, Math.round((state.clock.now - ts) / 60));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

const SHAPES = {
  approve: html`<circle cx="6.5" cy="6.5" r="4.7" fill="none" stroke="currentColor" stroke-width="1.8"/>`,
  review: html`<path d="M6.5 1 12.5 12H.5Z" fill="currentColor"/>`,
  decline: html`<path d="M6.5 0 13 6.5 6.5 13 0 6.5Z" fill="currentColor"/>`,
};
const WORDS = { approve: 'Approved', review: 'Review', decline: 'Declined', fraud: 'Fraud', legit: 'Genuine' };
export const mark = (kind, word = WORDS[kind]) => html`<span class="mark ${kind}"><svg viewBox="0 0 13 13" aria-hidden="true">${SHAPES[{ fraud: 'decline', legit: 'approve' }[kind] || kind]}</svg>${word}</span>`;
export const tone = s => s >= state.meta.thresholds.decline ? 'hazard' : s >= state.meta.thresholds.review ? 'caution' : 'clear';
export const score = s => html`<span class="score" title="Risk score ${s.toFixed(1)} of 100"><i style="--w:${s}%;--c:var(--${tone(s)})"></i>${Math.round(s)}</span>`;

/** Plain words for a probability. */
export const likely = p => p < .001 ? 'under 0.1% likely to be fraud' : `about ${pct(p, p < .1 ? 1 : 0)} likely to be fraud`;

export const scale = s => html`<div class="scale" role="img" aria-label="Risk score ${Math.round(s)} of 100. Review starts at ${state.meta.thresholds.review}, decline at ${state.meta.thresholds.decline}.">
  <div class="bar"></div><div class="pin" style="left:${s}%"></div>
  <span class="at end" style="right:${100 - state.meta.thresholds.review}%">review ${state.meta.thresholds.review}</span>
  <span class="at" style="left:${state.meta.thresholds.decline}%">decline ${state.meta.thresholds.decline}</span></div>`;

export function reasons(explain, count = 8) {
  const list = explain.features.filter(f => Math.abs(f.impact) >= .5).slice(0, count);
  const top = Math.max(...list.map(f => Math.abs(f.impact)), 1);
  const rest = explain.features.filter(f => !list.includes(f)).reduce((a, f) => a + f.impact, 0);
  const signed = v => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(Math.abs(v) < 9.95 ? 1 : 0)}`;
  return html`<ul class="reasons ${list.every(f => f.impact > 0) ? 'one' : ''}">${list.map(f => html`<li class="${f.impact > 0 ? 'up' : 'down'}"><div class="what">${f.label}: <span>${f.value}</span></div>
    <div class="beam"><b style="--w:${(Math.abs(f.impact) / top * 49).toFixed(1)}%"></b></div><div class="pts">${signed(f.impact)}</div></li>`)}</ul>
    <p class="small dim" style="margin-top:8px">Points added to or taken off a starting score of ${explain.base.toFixed(0).replace('-', '−')}. Everything else nets ${signed(rest)}. The total is held between 0 and 100.</p>`;
}

export const channelName = { chip: 'Chip', contactless: 'Contactless', swipe: 'Swipe', online: 'Online' };
export const options = (list, chosen) => list.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return html`<option value="${v}" ${v === chosen ? html`selected` : ''}>${t}</option>`; });
export const table = (heads, rows, empty = 'Nothing here yet.') => rows.length
  ? html`<div class="scroll" tabindex="0" role="group" aria-label="Table"><table><thead><tr>${heads.map(h => Array.isArray(h) ? html`<th class="${h[1]}">${h[0]}</th>` : h ? html`<th>${h}</th>` : html`<td></td>`)}</tr></thead><tbody>${rows}</tbody></table></div>`
  : html`<p class="dim">${empty}</p>`;
export const pager = (page, total, size = 50) => total <= size ? html`<p class="pager dim">${plural(total, 'result')}</p>` : html`<div class="pager">
  <button class="btn sm" data-page="${page - 1}" ${page < 2 ? html`disabled` : ''}>Previous</button>
  <span class="num">${int((page - 1) * size + 1)}–${int(Math.min(page * size, total))} of ${int(total)}</span>
  <button class="btn sm" data-page="${page + 1}" ${page * size >= total ? html`disabled` : ''}>Next</button></div>`;
export const debounce = (f, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };

export function dialog(kind, content) {
  const d = document.createElement('dialog');
  d.className = kind;
  fill(d, content);
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.showModal();
  return d;
}
