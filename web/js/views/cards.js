import { $, api, busy, dayName, debounce, fill, html, int, mark, money, money0, pager, plural, score, table, toast, when } from '../ui.js';
import { bars, columns, figure } from '../charts.js';
import { go } from '../main.js';

let page = 1;
export default (main, id) => id ? one(main, id) : all(main);

async function all(main) {
  page = 1;
  fill(main, html`<section class="band paper"><h1>Cards</h1><p class="dim" style="margin-top:6px">Highest recent risk first. Activity covers the last 14 days.</p>
    <form class="row" style="margin-top:16px"><label class="field" style="flex:0 1 340px">Search<input type="search" id="q" placeholder="Holder, city or last four"></label><label class="check" style="align-self:end"><input type="checkbox" id="frozen">Frozen only</label></form></section><section class="band" id="rows"></section>`);
  const load = async () => {
    const { rows, total } = await api(`cards?q=${encodeURIComponent($('#q').value)}&frozen=${$('#frozen').checked}&page=${page}`);
    fill($('#rows'), html`${table(['Holder', 'Lives in', ['Payments', 'r'], ['Spent', 'r'], ['Flagged', 'r'], 'Top score', ''], rows.map(c => html`<tr data-go="cards/${c.id}"><td><a href="#/cards/${c.id}">${c.holder}</a><div class="small dim">•• ${c.last4}</div></td>
      <td>${c.city}</td><td class="r">${int(c.txns)}</td><td class="r">${money0(c.spend)}</td><td class="r">${c.flagged || ''}</td><td>${c.peak == null ? html`<span class="dim">Not used</span>` : score(c.peak)}</td><td>${c.frozen ? html`<span class="tag clear">Frozen</span>` : ''}</td></tr>`), 'No cards match. Try part of a name, a city or the last four digits.')}${pager(page, total)}`);
  };
  await load();
  $('form').onsubmit = e => e.preventDefault();
  $('form').oninput = debounce(() => { page = 1; load().catch(() => {}); });
  main.onclick = e => {
    const p = e.target.closest('[data-page]'), r = e.target.closest('[data-go]');
    if (p) { page = +p.dataset.page; busy(p, load); } else if (r && !e.target.closest('a')) go(r.dataset.go);
  };
  return () => { main.onclick = null; };
}

async function one(main, id) {
  const { card: c, profile: p, devices, daily, cases, txns, now } = await api(`cards/${encodeURIComponent(id)}`);
  const days = Array.from({ length: 30 }, (_, i) => { const t = (Math.floor(now / 86400) - 29 + i) * 86400; return { t, spend: 0, flagged: 0, ...daily.find(d => d.t === t) }; });
  const total = p.hours.reduce((a, b) => a + b, 0) || 1;
  fill(main, html`<section class="band paper"><a class="small" href="#/cards">All cards</a><div class="head" style="margin-top:8px"><div><h1>${c.holder} •• ${c.last4}</h1><p>${c.city}, ${c.country}. Card ${c.id}, held for ${plural(Math.round(c.age_days / 30), 'month')}.</p></div>
      <div class="row">${c.frozen ? html`<span class="tag clear">Frozen: every payment is declined</span>` : ''}<button class="btn ${c.frozen ? '' : 'hazard'}" id="freeze">${c.frozen ? 'Unfreeze card' : 'Freeze card'}</button></div></div>
      <dl class="kpis"><div><dt>Typical payment</dt><dd class="v">${p.typical ? money(p.typical) : '–'}</dd></div><div><dt>Payments on record</dt><dd class="v">${int(p.txns)}</dd></div><div><dt>Spent in 30 days</dt><dd class="v">${money0(days.reduce((a, d) => a + d.spend, 0))}</dd></div><div><dt>Credit limit</dt><dd class="v">${money0(c.credit_limit)}</dd></div><div><dt>Cases</dt><dd class="v">${cases.length}</dd></div></dl></section>
    <section class="band paper"><div class="grid3"><div id="a">${figure('Daily spending', 'Last 30 days', html`<div id="c1" aria-label="Daily spending"></div>`)}</div>
      <div>${figure('Usual hours', 'Share of payments by local hour', html`<div id="c2" aria-label="Payments by local hour"></div>`)}</div>
      <div>${figure('Usual categories', 'Payments on record', bars(p.categories.map(([label, n]) => ({ label, parts: [{ v: n, color: 'var(--clear)', name: 'payments' }], end: int(n) }))))}</div></div></section>
    <section class="band paper"><div class="grid2"><div class="stack"><h2>Devices</h2>${table(['Device', 'First seen', ['Other cards', 'r'], ''], devices.map(d => html`<tr><td class="num">${d.device}</td><td class="nw">${when(d.first)}</td><td class="r">${d.others || ''}</td><td>${d.blocked ? html`<span class="tag hazard">Blocked</span>` : ''}</td></tr>`), 'This card has never been used online.')}</div>
      <div class="stack"><h2>Cases</h2>${table(['Case', 'Opened', ['At stake', 'r'], 'Outcome'], cases.map(k => html`<tr data-go="cases/${k.id}"><td><a href="#/cases/${k.id}">${k.reason}</a></td><td class="nw">${when(k.opened)}</td><td class="r">${money(k.exposure)}</td><td>${k.verdict ? mark(k.verdict) : 'Open'}</td></tr>`), 'No cases on this card.')}</div></div></section>
    <section class="band paper stack"><h2>Latest payments</h2>${table(['When', 'Merchant', 'Where', ['Amount', 'r'], 'Score', 'Decision'], txns.map(t => html`<tr data-go="payments/${t.id}"><td class="nw num">${when(t.ts)}</td><td><a href="#/payments/${t.id}">${t.merchant}</a></td><td>${t.city}</td><td class="r">${money(t.amount)}</td><td>${score(t.score)}</td><td>${mark(t.decision)}</td></tr>`))}</section>`);
  columns($('#c1'), days, [{ key: 'spend', label: 'spent', color: 'var(--clear)' }], { x: d => dayName(d.t).split(' ').slice(1).join(' ').replace(',', ''), title: d => `${dayName(d.t)}${d.flagged ? `, ${d.flagged} flagged` : ''}`, y: money0, height: 200 });
  columns($('#c2'), p.hours.map((n, h) => ({ h, n: 100 * n / total })), [{ key: 'n', label: 'of payments', color: 'var(--clear)' }], { x: r => `${r.h}:00`, title: r => `${r.h}:00 to ${r.h + 1}:00`, y: v => `${Math.round(v)}%`, height: 200 });
  main.onclick = e => {
    if (e.target.id === 'freeze') busy(e.target, async () => { await api(`cards/${c.id}/freeze`, { frozen: !c.frozen }); toast(c.frozen ? 'Card is active again.' : 'Card frozen.'); await one(main, id); });
    const r = e.target.closest('[data-go]');
    if (r && !e.target.closest('a')) go(r.dataset.go);
  };
  return () => { main.onclick = null; };
}
