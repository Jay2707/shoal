import { $, $$, api, busy, channelName, debounce, dialog, fill, html, likely, mark, money, money0, options, pager, plural, reasons, scale, score, state, when } from '../ui.js';
import { go } from '../main.js';

const FIELDS = ['q', 'decision', 'category', 'channel', 'hours', 'min_amount', 'max_amount', 'min_score'];
let sort = 'ts', dir = 'desc', page = 1, sheet = null;

export default async function (main, id, params) {
  fill(main, html`<section class="band paper"><div class="head"><div><h1>Payments</h1><p id="count">Loading</p></div><a class="btn" id="csv" download>Download CSV</a></div>
    <form id="filters" class="row" style="margin-top:16px;align-items:end">
      <label class="field" style="flex:1 1 180px">Search<input type="search" id="q" name="q" placeholder="Merchant, holder, city, last four, device" value="${params.get('q') || ''}"></label>
      <label class="field">Decision<select id="decision" name="decision">${options([['', 'Any'], ['flagged', 'Flagged'], ['review', 'Review'], ['decline', 'Declined'], ['approve', 'Approved']], params.get('decision') || '')}</select></label>
      <label class="field">Period<select id="hours" name="hours">${options([['', 'All time'], ['24', '24 hours'], ['168', '7 days'], ['336', '14 days']], params.get('hours') || '')}</select></label>
      <label class="field">Category<select id="category" name="category">${options([['', 'Any'], ...state.meta.categories.map(c => [c, c])], params.get('category') || '')}</select></label>
      <label class="field">Paid by<select id="channel" name="channel">${options([['', 'Any'], ...state.meta.channels.map(c => [c, channelName[c]])], '')}</select></label>
      <label class="field" style="width:88px">From $<input id="min_amount" name="min_amount" type="number" min="0" inputmode="decimal"></label>
      <label class="field" style="width:88px">To $<input id="max_amount" name="max_amount" type="number" min="0" inputmode="decimal"></label>
      <label class="field" style="width:88px">Min score<input id="min_score" name="min_score" type="number" min="0" max="100"></label>
      <button class="btn quiet" type="reset">Clear</button></form></section>
    <section class="band" id="rows"></section>`);
  page = 1;
  await load();
  const again = debounce(() => { page = 1; load().catch(() => {}); });
  $('#filters').oninput = again;
  $('#filters').onsubmit = e => e.preventDefault();
  $('#filters').onreset = () => setTimeout(() => { $$('#filters input').forEach(i => { i.value = ''; }); $$('#filters select').forEach(s => { s.value = ''; }); again(); });
  main.onclick = e => {
    const s = e.target.closest('[data-sort]'), p = e.target.closest('[data-page]'), r = e.target.closest('[data-go]');
    if (s) { dir = sort === s.dataset.sort && dir === 'desc' ? 'asc' : 'desc'; sort = s.dataset.sort; busy(s, load); }
    else if (p) { page = +p.dataset.page; busy(p, async () => { await load(); scrollTo(0, 0); }); }
    else if (r && !e.target.closest('a')) go(r.dataset.go);
  };
  await show(id);
  return () => { main.onclick = null; sheet?.close(); sheet = null; };
}

export async function update(id, params) {
  if (params.size) return false;
  await show(id);
  return true;
}

const query = () => { const q = new URLSearchParams({ sort, dir }); for (const f of FIELDS) { const v = $(`#${f}`).value.trim(); if (v) q.set(f, v); } return q; };

async function load() {
  const q = query(), { rows, total, volume } = await api(`txns?${q}&page=${page}`);
  $('#csv').href = `api/txns.csv?${q}`;
  $('#count').textContent = `${plural(total, 'payment')}, ${money0(volume)}`;
  const head = (key, name, cls = '') => html`<th class="${cls}" aria-sort="${sort === key ? dir === 'desc' ? 'descending' : 'ascending' : 'none'}"><button data-sort="${key}">${name}${sort === key ? dir === 'desc' ? ' ↓' : ' ↑' : ''}</button></th>`;
  fill($('#rows'), rows.length ? html`<div class="scroll"><table><thead><tr>${head('ts', 'When')}<th>Merchant</th><th>Card</th><th>Where</th><th>Paid by</th>${head('amount', 'Amount', 'r')}${head('score', 'Score')}<th>Decision</th></tr></thead>
    <tbody>${rows.map(t => html`<tr data-go="payments/${t.id}"><td class="nw num">${when(t.ts)}</td><td><a href="#/payments/${t.id}">${t.merchant}</a><div class="small dim">${t.category}</div></td>
      <td class="nw">${t.holder}<div class="small dim">•• ${t.last4}</div></td><td class="nw">${t.city}<div class="small dim">${t.country}</div></td><td>${channelName[t.channel]}</td><td class="r">${money(t.amount)}</td><td>${score(t.score)}</td><td>${mark(t.decision)}</td></tr>`)}</tbody></table></div>${pager(page, total)}`
    : html`<div class="empty"><strong>No payments match</strong><p>Loosen a filter or clear them all.</p></div>`);
}

async function show(id) {
  if (!id) { if (sheet) { const s = sheet; sheet = null; s.close(); } return; }
  const { txn: t, card: c, probability, nearby, shared } = await api(`txns/${encodeURIComponent(id)}`);
  const old = sheet;
  sheet = null; old?.close();
  const d = sheet = dialog('drawer', html`<div class="bar1"><b>Payment ${t.id}</b><button class="btn sm" data-close>Close</button></div>
    <div class="pad stack" style="gap:20px"><div><div class="verdict">${money(t.amount)}</div><p style="font-size:17px;margin-top:4px">${t.merchant}, ${t.city}</p></div>
      <div><div class="row">${mark(t.decision)}<span class="dim">Score ${t.score.toFixed(0)}, ${likely(probability)}</span></div>${scale(t.score)}</div>
      ${t.rules.length ? html`<div>${t.rules.map(r => html`<span class="tag">Rule: ${r}</span> `)}</div>` : ''}
      ${t.case_id ? html`<div><a class="btn main" href="#/cases/${t.case_id}">Open case ${t.case_id}</a></div>` : ''}
      <div class="stack"><h2>What moved the score</h2>${reasons(t.explain)}</div>
      <dl class="facts"><div><dt>When</dt><dd>${when(t.ts)} UTC</dd></div><div><dt>Category</dt><dd>${t.category}</dd></div><div><dt>Paid by</dt><dd>${channelName[t.channel]}</dd></div>
        <div><dt>Card</dt><dd><a href="#/cards/${c.id}">${c.holder} •• ${c.last4}</a></dd></div><div><dt>Lives in</dt><dd>${c.city}</dd></div><div><dt>Credit limit</dt><dd>${money0(c.credit_limit)}</dd></div>
        ${t.device ? html`<div><dt>Device</dt><dd>${t.device}</dd></div><div><dt>IP address</dt><dd>${t.ip}</dd></div>` : ''}<div><dt>CVV</dt><dd>${t.cvv_ok ? 'Matched' : 'Did not match'}</dd></div></dl>
      ${shared.length ? html`<div class="stack"><h2>${plural(shared.length, 'other card')} on this device</h2><div class="row">${shared.map(s => html`<a class="tag ${s.frozen ? 'clear' : ''}" href="#/cards/${s.id}">${s.holder} •• ${s.last4}${s.frozen ? ' (frozen)' : ''}</a>`)}</div></div>` : ''}
      <div class="stack"><h2>Around the same time</h2><div class="scroll"><table><tbody>${nearby.map(n => html`<tr data-go="payments/${n.id}" aria-selected="${n.id === t.id}"><td class="nw num">${when(n.ts)}</td><td>${n.merchant}<div class="small dim">${n.city}</div></td><td class="r">${money(n.amount)}</td><td>${mark(n.decision)}</td></tr>`)}</tbody></table></div></div></div>`);
  d.addEventListener('click', e => { const r = e.target.closest('[data-go]'); if (r) go(r.dataset.go); });
  d.addEventListener('close', () => { if (sheet === d) { sheet = null; if (location.hash.startsWith('#/payments/')) go('payments'); } });
}
