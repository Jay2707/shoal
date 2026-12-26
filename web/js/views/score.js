import { $, $$, api, busy, channelName, debounce, fill, html, int, likely, mark, money, options, plural, reasons, scale, score, state, table } from '../ui.js';

const PRESETS = [
  ['Morning coffee', { amount: 5.4, category: 'Coffee', channel: 'contactless', city: 'home' }],
  ['New laptop, own phone', { amount: 1250, category: 'Electronics', channel: 'online', city: 'home', device: 'own' }],
  ['Gift cards from a new device', { amount: 320, category: 'Gift cards', channel: 'online', city: 'home', device: 'dev_never_seen' }],
  ['Swiped on another continent', { amount: 240, category: 'Electronics', channel: 'swipe', city: 'away' }],
  ['Wrong CVV, 49 cents', { amount: .49, category: 'Digital goods', channel: 'online', city: 'away', device: 'dev_never_seen', cvv_ok: false }],
];
let mode = 'one', card = null, batch = null;

export default async function (main, id) {
  if (!card || id) card = await api(`cards/${id || (await api('cards?q=London')).rows.find(c => !c.frozen && !c.flagged && c.txns > 8).id}`);
  fill(main, html`<section class="band paper"><div class="head"><div><h1>Score a payment</h1><p>A dry run against the card's real history. Nothing is stored, and the live feed is not affected.</p></div>
    <div class="seg" role="group" aria-label="How many"><button data-mode="one">One payment</button><button data-mode="many">CSV file</button></div></div></section><div id="body" style="border-top:1px solid var(--line-2)"></div>`);
  main.onclick = e => { const b = e.target.closest('[data-mode]'); if (b) { mode = b.dataset.mode; show(); } };
  const show = () => { $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === mode)); mode === 'one' ? single() : many(); };
  show();
  return () => { main.onclick = null; };
}

function single() {
  const m = state.meta, own = () => card.devices.at(-1)?.device || 'dev_first_phone';
  fill($('#body'), html`<div class="bench"><form class="stack" id="f" style="gap:18px"><div class="presets" role="group" aria-label="Examples">${PRESETS.map(([n], i) => html`<button type="button" class="btn sm" data-preset="${i}">${n}</button>`)}</div>
      <div class="form"><label class="field wide">Card<input id="who" list="found" value="${card.card.holder} •• ${card.card.last4}" autocomplete="off" placeholder="Type a name, city or last four"><datalist id="found"></datalist></label>
      <p class="wide small dim" id="about"></p>
      <label class="field">Amount in dollars<input id="amount" type="number" min="0.01" step="0.01" max="1000000" required value="42"></label>
      <label class="field">Category<select id="category">${options(m.categories, 'Groceries')}</select></label>
      <label class="field">Paid by<select id="channel">${options(m.channels.map(c => [c, channelName[c]]), 'chip')}</select></label>
      <label class="field">City<select id="city">${options([...m.cities].sort((a, b) => a.localeCompare(b)), card.card.city)}</select></label>
      <label class="field online">Device<input id="device" maxlength="60"></label><label class="field online">IP address<input id="ip" maxlength="45" value="10.20.30.40"></label>
      <label class="check wide online"><input type="checkbox" id="cvv" checked>CVV matched</label></div></form><div id="out" aria-live="polite"></div></div>`);
  const about = () => { $('#about').textContent = `Lives in ${card.card.city}. Usually pays about ${money(card.profile.typical)}, mostly on ${card.profile.categories.slice(0, 2).map(c => c[0].toLowerCase()).join(' and ')}.${card.card.frozen ? ' This card is frozen, so everything is declined.' : ''}`; };
  const sync = () => $$('.online').forEach(e => { e.hidden = $('#channel').value !== 'online'; });
  $('#device').value = own();
  let turn = 0;
  const run = async () => {
    if (!$('#f').checkValidity()) return;
    const mine = ++turn, online = $('#channel').value === 'online';
    try {
      const r = await api('score', { card_id: card.card.id, amount: +$('#amount').value, category: $('#category').value, channel: $('#channel').value, city: $('#city').value,
        merchant: 'Trial merchant', ...(online ? { device: $('#device').value || null, ip: $('#ip').value || null, cvv_ok: $('#cvv').checked } : {}) });
      if (mine !== turn || !$('#out')) return;
      const says = { approve: ['Let it through', 'clear-ink'], review: ['Hold for review', 'caution-ink'], decline: ['Decline it', 'hazard-ink'] }[r.decision];
      fill($('#out'), html`<div class="stack" style="gap:16px"><div class="verdict" style="color:var(--${says[1]})">${says[0]}</div><p>Score ${r.score.toFixed(0)}, ${likely(r.probability)}.</p>${scale(r.score)}
        ${r.rules.length ? html`<div>${r.rules.map(x => html`<span class="tag">Rule: ${x}</span> `)}</div>` : ''}<h2>What moved the score</h2>${reasons(r.explain, 9)}</div>`);
    } catch (e) { if (mine === turn) fill($('#out'), html`<p class="error">${e.message}</p>`); }
  };
  const soon = debounce(run, 180);
  const lookup = debounce(async () => {
    const q = $('#who').value, last = q.match(/•• (\d{4})$/), { rows } = await api(`cards?q=${encodeURIComponent(last ? last[1] : q)}`);
    const hit = rows.find(c => `${c.holder} •• ${c.last4}` === q);
    if (hit) { card = await api(`cards/${hit.id}`); $('#city').value = card.card.city; $('#device').value = own(); about(); run(); }
    else fill($('#found'), rows.slice(0, 12).map(c => html`<option value="${c.holder} •• ${c.last4}">${c.city}</option>`));
  });
  $('#f').onsubmit = e => { e.preventDefault(); run(); };
  $('#f').oninput = e => { if (e.target.id === 'who') return lookup(); sync(); soon(); };
  $('#f').onclick = e => {
    const b = e.target.closest('[data-preset]');
    if (!b) return;
    const p = PRESETS[b.dataset.preset][1], away = ['Lagos', 'Jakarta', 'São Paulo'].find(c => c !== card.card.city);
    $('#amount').value = p.amount; $('#category').value = p.category; $('#channel').value = p.channel;
    $('#city').value = p.city === 'home' ? card.card.city : away; $('#device').value = p.device === 'own' ? own() : p.device || own(); $('#cvv').checked = p.cvv_ok !== false;
    sync(); run();
  };
  about(); sync(); run();
}

const COLUMNS = 'card_id,amount,category,channel,city,merchant,device,ip,cvv_ok,ts';
function many() {
  fill($('#body'), html`<div class="band stack" style="gap:18px"><label class="drop" id="drop"><b>Drop a CSV here or choose one</b><span class="dim small">Up to 10,000 rows, 4 MB</span><input type="file" id="file" accept=".csv,text/csv" style="border:0;background:none"></label>
    <p class="small dim">Needed columns: card_id, amount, category, channel, city. Optional: merchant, device, ip, cvv_ok, ts. Use card tokens only; anything that looks like a full card number is refused. <button class="btn sm" id="sample">Download a sample</button></p><div id="result">${batch && results(batch)}</div></div>`);
  const send = file => file && busy($('#file'), async () => {
    const f = new FormData();
    f.append('file', file);
    fill($('#result'), html`<p class="dim">Scoring ${file.name}</p>`);
    try { batch = await api('score/batch', f); fill($('#result'), results(batch)); } catch (e) { fill($('#result'), html`<p class="error">${e.message}</p>`); }
  });
  $('#file').onchange = e => send(e.target.files[0]);
  const drop = $('#drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); send(e.dataTransfer.files[0]); };
  $('#sample').onclick = async () => {
    const { rows } = await api('txns?decision=flagged&hours=168');
    save('shoal-sample.csv', [COLUMNS, ...rows.slice(0, 25).map(t => [t.card_id, t.amount, t.category, t.channel, t.city, t.merchant, t.channel === 'online' ? 'dev_sample' : '', '', 'true', ''].join(','))].join('\n'));
  };
  $('#result').onclick = e => e.target.id === 'get' && save('shoal-scored.csv', ['line,card_id,amount,category,channel,city,score,decision,reason', ...batch.rows.map(r => [r.line, r.card_id, r.amount, r.category, r.channel, r.city, r.score, r.decision, `"${r.reason.replaceAll('"', '""')}"`].join(','))].join('\n'));
}

const results = b => html`<div class="stack"><div class="head"><h2>${plural(b.rows.length, 'payment')} scored: ${int(b.counts.approve || 0)} approved, ${int(b.counts.review || 0)} for review, ${int(b.counts.decline || 0)} declined</h2>${b.rows.length ? html`<button class="btn" id="get">Download results</button>` : ''}</div>
  ${b.errors.length ? html`<details class="data" open><summary>${plural(b.errors.length, 'row')} skipped</summary><div>${table(['Line', 'Problem'], b.errors.slice(0, 200).map(e => html`<tr><td>${e.line}</td><td>${e.error}</td></tr>`))}</div></details>` : ''}
  ${b.rows.length ? table(['Line', 'Card', 'Category', 'City', ['Amount', 'r'], 'Score', 'Decision', 'Main reasons'], [...b.rows].sort((x, y) => y.score - x.score).slice(0, 200).map(r => html`<tr><td>${r.line}</td><td>${r.card_id}</td><td>${r.category}</td><td>${r.city}</td><td class="r">${money(r.amount)}</td><td>${score(r.score)}</td><td>${mark(r.decision)}</td><td class="small">${r.reason}</td></tr>`)) : ''}
  ${b.rows.length > 200 ? html`<p class="small dim">Showing the 200 highest scores. The download has them all.</p>` : ''}</div>`;

function save(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
