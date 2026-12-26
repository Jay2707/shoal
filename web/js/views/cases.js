import { $, $$, ago, api, bus, busy, channelName, emit, fill, html, mark, money, plural, reasons, scale, score, state, table, toast, when } from '../ui.js';
import { go } from '../main.js';

const TABS = [['active', 'Waiting'], ['mine', 'Mine'], ['resolved', 'Closed']];
let tab = 'active', list = [], openId = null, detail = null;

export default async function (main, id) {
  fill(main, html`<div class="desk" data-open="${!!id}"><div class="queue"><div class="qtop"><h1>Cases</h1>
    <div class="seg" role="group" aria-label="Which cases">${TABS.map(([v, t]) => html`<button data-tab="${v}">${t}</button>`)}</div>
    <p class="small dim" id="say"></p></div><ul id="list"></ul></div><div class="case" id="case" tabindex="-1"></div></div>`);
  await loadList();
  await open(id);
  main.onclick = onClick;
  main.onsubmit = onNote;
  const keys = e => {
    if (e.target.closest('input, textarea, select, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
    const act = { c: 'claim', f: 'fraud', g: 'legit' }[e.key];
    if (act) $(`[data-act=${act}]`)?.click();
    if (e.key === 'j' || e.key === 'k') {
      const i = list.findIndex(c => c.id === openId), next = list[i + (e.key === 'j' ? 1 : -1)];
      if (next) go(`cases/${next.id}`);
    }
  };
  const fresh = e => e.detail.case_id && tab === 'active' && loadList().catch(() => {});
  addEventListener('keydown', keys);
  bus.addEventListener('txn', fresh);
  return () => { removeEventListener('keydown', keys); bus.removeEventListener('txn', fresh); main.onclick = main.onsubmit = null; openId = null; };
}

export async function update(id) { await open(id); return true; }

async function loadList() {
  const r = await api(`cases?status=${tab === 'resolved' ? 'resolved' : 'active'}${tab === 'mine' ? '&mine=true' : ''}`);
  list = r.rows;
  $$('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  $('#say').textContent = tab === 'resolved' ? 'Latest first' : 'Largest expected loss first: chance of fraud times money at stake';
  fill($('#list'), list.length ? list.map(c => html`<li><a href="#/cases/${c.id}" data-case="${c.id}"><strong class="clip">${c.reason}</strong><strong class="num">${money(c.exposure)}</strong>
    <span class="small dim clip">${c.holder} •• ${c.last4}, ${plural(c.txns, 'payment')}</span><span>${c.verdict ? mark(c.verdict) : score(c.score)}</span>
    <span class="small dim">${ago(c.updated)}${c.assignee && !c.verdict ? `, with ${c.assignee}` : ''}</span></a></li>`)
    : html`<li class="empty"><strong>${tab === 'active' ? 'Nothing waiting' : tab === 'mine' ? 'No cases with you' : 'No closed cases'}</strong><p>${tab === 'active' ? 'New cases appear here as payments are flagged.' : tab === 'mine' ? 'Claim a case from the Waiting list and it shows up here.' : 'Cases you decide on are kept here.'}</p></li>`);
  current();
}

const current = () => $$('[data-case]').forEach(a => +a.dataset.case === openId ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));

async function open(id) {
  $('.desk').dataset.open = !!id;
  const wide = matchMedia('(min-width: 901px)').matches;
  openId = +id || (wide && list[0]?.id) || null;
  current();
  if (!openId) return fill($('#case'), wide ? html`<div class="empty" style="margin-top:20vh"><strong>All clear</strong><p>There is no case to show. Release some thieves on the front page to create one.</p></div>` : '');
  detail = await api(`cases/${openId}`);
  const { case: k, txns, context, linked, events, home } = detail, closed = k.status === 'resolved', worst = txns.reduce((a, t) => t.score > a.score ? t : a);
  const others = context.filter(t => t.case_id !== k.id);
  fill($('#case'), html`<div class="verdicts"><a class="btn quiet sm back" href="#/cases">All cases</a>
      ${closed ? html`<span>${mark(k.verdict, k.verdict === 'fraud' ? 'Closed as fraud' : 'Closed as genuine')}</span><span class="grow"></span><button class="btn" data-act="reopen">Reopen</button>`
        : html`<button class="btn hazard" data-act="fraud">Confirm fraud <kbd>F</kbd></button><button class="btn" data-act="legit">It's genuine <kbd>G</kbd></button><span class="grow"></span>
          ${k.assignee ? html`<span class="small dim">With ${k.assignee}</span><button class="btn quiet" data-act="release">Release</button>` : html`<button class="btn quiet" data-act="claim">Claim <kbd>C</kbd></button>`}`}</div>
    <section class="band"><div class="head"><div><h1>${k.reason}</h1><p>Case ${k.id}. <a href="#/cards/${k.card_id}">${k.holder} •• ${k.last4}</a>, lives in ${home.city}. Opened ${when(k.opened)}.</p></div>
      ${k.frozen ? html`<span class="tag clear">Card is frozen</span>` : html`<span class="tag caution">Card is still active</span>`}</div>
      ${scale(k.score)}
      <dl class="facts"><div><dt>Money at stake</dt><dd>${money(k.exposure)}</dd></div><div><dt>Flagged payments</dt><dd>${k.txns}</dd></div>
        <div><dt>First to last</dt><dd>${k.updated - k.opened < 60 ? 'One moment' : k.updated - k.opened < 7200 ? `${Math.round((k.updated - k.opened) / 60)} min` : `${Math.round((k.updated - k.opened) / 3600)} h`}</dd></div>
        <div><dt>Other cards on the device</dt><dd>${linked.length ? new Set(linked.map(l => l.id)).size : 'None'}</dd></div></dl></section>
    <section class="band paper stack"><h2>Why ${txns.length === 1 ? 'it was' : 'they were'} flagged</h2>
      ${txns.map(t => html`<details class="flagged" ${t.id === worst.id ? html`open` : ''}><summary><div><b>${money(t.amount)}</b> at ${t.merchant}<div class="small dim">${when(t.ts)}, ${t.city}, ${channelName[t.channel]}</div></div>${score(t.score)}${mark(t.decision)}</summary>
        <div>${reasons(t.explain, 6)}${t.rules.length ? html`<p style="margin-top:10px">${t.rules.map(r => html`<span class="tag">Rule: ${r}</span> `)}</p>` : ''}${truth(t)}</div></details>`)}</section>
    ${linked.length ? html`<section class="band paper stack"><h2>Same device, other cards</h2>${table(['Card', 'Holder', 'Device', ''], linked.map(l => html`<tr data-go="cards/${l.id}"><td><a href="#/cards/${l.id}">•• ${l.last4}</a></td><td>${l.holder}</td><td class="num">${l.device}</td><td>${l.frozen ? html`<span class="tag clear">Frozen</span>` : ''}</td></tr>`))}</section>` : ''}
    <section class="band paper"><div class="grid2"><div class="stack"><h2>Notes and history</h2>
        <form class="stack" style="gap:8px"><label class="field">Add a note<textarea id="note" rows="2" maxlength="2000" required placeholder="What did you check, and what did you find?"></textarea></label><div><button class="btn sm">Save note</button></div></form>
        <ul class="notes">${events.length ? events.map(e => html`<li>${e.action === 'note' ? html`<b>${e.user}</b><div>${e.detail}</div>` : html`<b>${e.user}</b> ${e.action}`}<div class="small dim">${new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div></li>`) : html`<li class="dim">No notes yet.</li>`}</ul></div>
      <div class="stack"><h2>What else this card did</h2>${table(['When', 'Merchant', ['Amount', 'r'], ''], others.slice(0, 12).map(t => html`<tr data-go="payments/${t.id}"><td class="nw">${when(t.ts)}</td><td>${t.merchant}<div class="small dim">${t.city}</div></td><td class="r">${money(t.amount)}</td><td>${mark(t.decision)}</td></tr>`), 'No other payments around that time.')}</div></div></section>`);
  $('#case').scrollTop = 0;
}

const truth = t => t.label == null ? '' : html`<p class="small" style="margin-top:10px"><b>Simulator's answer:</b> ${t.truth == null ? 'unknown, this came through the API' : t.truth ? `this was fraud (${t.scenario})` : 'this was genuine'}.</p>`;

async function onClick(e) {
  const b = e.target.closest('button'), row = e.target.closest('[data-go]');
  if (!b) return row && !e.target.closest('a') && go(row.dataset.go);
  if (b.dataset.tab) return busy(b, async () => { tab = b.dataset.tab; await loadList(); });
  const act = b.dataset.act;
  if (!act) return;
  busy(b, async () => {
    const at = list.findIndex(c => c.id === openId), was = openId, r = await api(`cases/${openId}`, { action: act });
    if (act === 'fraud') toast(`Fraud confirmed. The card is frozen${r.blocked.length ? ` and ${plural(r.blocked.length, 'device')} blocked` : ''}.`);
    if (act === 'legit') toast('Closed as genuine.');
    emit('queue');
    await loadList();
    await open(was);
    if ((act === 'fraud' || act === 'legit') && tab !== 'resolved' && list.length) {
      const next = list[Math.min(at, list.length - 1)];
      const nudge = document.createElement('a');
      nudge.className = 'btn main sm'; nudge.href = `#/cases/${next.id}`; nudge.textContent = 'Next case';
      $('.verdicts').append(nudge);
      nudge.focus({ preventScroll: true });
    }
  });
}

function onNote(e) {
  e.preventDefault();
  busy($('button', e.target), async () => { await api(`cases/${openId}`, { action: 'note', text: $('#note').value }); await open(openId); });
}
