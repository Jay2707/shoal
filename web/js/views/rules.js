import { $, api, busy, debounce, dialog, fill, html, int, money0, options, pct, plural, state, table, toast, when } from '../ui.js';

const VERB = { decline: ['Decline', 'hazard'], review: ['Send to review', 'caution'], approve: ['Always approve', 'clear'] };
const say = ([f, op, v]) => { const m = state.meta.features[f]; return m.unit === 'bool' ? `${m.label}: ${(v ? 1 : 0) === (op === '=' ? 1 : 0) ? 'yes' : 'no'}` : `${m.label} ${op} ${m.unit === '$' ? '$' : ''}${v}${['', 'cat', '$'].includes(m.unit) ? '' : ` ${m.unit}`}`; };
let data, admin;

export default async function (main) {
  admin = state.meta.user.role === 'admin';
  const load = async () => { data = await api('rules'); paint(main, load); };
  await load();
  return () => { main.onclick = main.onchange = null; };
}

const proof = b => b.hits ? html`<b>${pct(b.fraud / b.hits, 0)}</b> of ${plural(b.hits, 'match', 'matches')} were fraud${b.fraud ? html`<div class="small dim">${b.fraud} of all ${b.all_fraud} frauds, ${money0(b.fraud_amount)}</div>` : ''}` : html`<span class="dim">No matches in 14 days</span>`;

function paint(main, load) {
  fill(main, html`<section class="band paper"><div class="head"><div><h1>Rules</h1><p>Rules run beside the model. Declines win over everything, then approvals, then whichever of the model and review rules is stricter. Figures come from the last 14 days.</p></div>
      ${admin ? html`<button class="btn main" id="new">Add a rule</button>` : html`<span class="tag">Only an admin can change rules</span>`}</div>
      <div style="margin-top:10px">${data.rules.length ? data.rules.map(r => html`<div class="rule ${r.enabled ? '' : 'off'}"><label class="switch" title="${r.enabled ? 'On' : 'Off'}"><input type="checkbox" data-toggle="${r.id}" aria-label="${r.name} is on" ${r.enabled ? html`checked` : ''} ${admin ? '' : html`disabled`}><span></span></label>
        <div><h2>${r.name} <span class="tag ${VERB[r.action][1]}">${VERB[r.action][0]}</span></h2><p class="dim small" style="margin-top:3px">${r.conditions.map(say).join(', and ')}</p></div>
        <div class="proof">${r.action === 'approve' && r.backtest.hits ? html`<b>${int(r.backtest.hits)}</b> matches, ${r.backtest.fraud ? html`<b>${plural(r.backtest.fraud, 'fraud')}</b> let through` : 'none of them fraud'}` : proof(r.backtest)}</div>
        ${admin ? html`<button class="btn sm" data-edit="${r.id}">Edit</button>` : html`<span></span>`}</div>`) : html`<div class="empty"><strong>No rules</strong><p>The model decides alone until you add one.</p></div>`}</div></section>
    <section class="band paper stack cap"><div><h2>Blocked devices</h2><p class="dim small">Added when a case is confirmed as fraud. Any payment from one is declined, whatever its score.</p></div>
      ${table(['Device', 'Blocked', 'From case', ''], data.blocklist.map(b => html`<tr><td class="num">${b.device}</td><td class="nw">${when(b.ts)}</td><td><a href="#/cases/${b.case_id}">${b.case_id}</a></td><td class="r">${admin ? html`<button class="btn sm quiet" data-unblock="${b.device}">Unblock</button>` : ''}</td></tr>`), 'No devices are blocked.')}</section>`);
  main.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'new') edit(null, load);
    if (b.dataset.edit) edit(data.rules.find(r => r.id === +b.dataset.edit), load);
    if (b.dataset.unblock) busy(b, async () => { await api(`blocklist/${encodeURIComponent(b.dataset.unblock)}`, null, 'DELETE'); toast('Device unblocked.'); await load(); });
  };
  main.onchange = e => {
    const r = data.rules.find(r => r.id === +e.target.dataset.toggle);
    if (r) busy(e.target, async () => { try { await api(`rules/${r.id}`, { ...r, enabled: e.target.checked }, 'PUT'); toast(`${r.name} is ${e.target.checked ? 'on' : 'off'}.`); } finally { await load(); } });
  };
}

function edit(rule, done) {
  const m = state.meta, fields = Object.entries(m.features).map(([k, v]) => [k, v.label]);
  let conds = structuredClone(rule?.conditions || [['amount', '>', 500]]);
  const d = dialog('modal', html`<form class="pad stack" style="gap:16px"><h2>${rule ? 'Edit rule' : 'Add a rule'}</h2><label class="field">Name<input id="rname" maxlength="80" required value="${rule?.name || ''}" placeholder="Large gift cards at night"></label>
    <label class="field">When it matches<select id="raction">${options(Object.entries(VERB).map(([k, v]) => [k, v[0]]), rule?.action || 'review')}</select></label>
    <div class="stack" style="gap:8px"><h3>All of these must be true</h3><div id="conds" class="stack" style="gap:8px"></div><div><button type="button" class="btn sm" id="more">Add a condition</button></div></div>
    <div class="tag" style="white-space:normal;padding:12px 14px;font-weight:400;font-size:14px" id="proof" aria-live="polite"></div><p class="error" id="bad" role="alert"></p>
    <div class="row"><button class="btn main">${rule ? 'Save changes' : 'Add rule'}</button><button type="button" class="btn quiet" data-close>Cancel</button><span class="grow"></span>${rule ? html`<button type="button" class="btn quiet" id="gone" style="color:var(--hazard-ink)">Delete rule</button>` : ''}</div></form>`);
  const value = ([f, , v], i) => {
    const u = m.features[f].unit, label = `Value ${i + 1}`;
    if (u === 'cat') return html`<select data-v="${i}" aria-label="${label}">${options(m.categories, v)}</select>`;
    if (u === 'bool') return html`<select data-v="${i}" aria-label="${label}">${options([['1', 'yes'], ['0', 'no']], String(+v))}</select>`;
    return html`<input data-v="${i}" type="number" step="any" required aria-label="${label}" value="${v}">`;
  };
  const show = () => fill($('#conds', d), conds.map((c, i) => html`<div class="cond"><select data-f="${i}" aria-label="Field ${i + 1}">${options(fields, c[0])}</select>
    <select data-o="${i}" aria-label="Comparison ${i + 1}">${options(['bool', 'cat'].includes(m.features[c[0]].unit) ? ['=', '≠'] : m.ops, c[1])}</select>${value(c, i)}<button type="button" class="btn quiet" data-del="${i}" aria-label="Remove condition ${i + 1}" style="padding:0" ${conds.length === 1 ? html`disabled` : ''}>✕</button></div>`));
  const body = () => ({ name: $('#rname', d).value || 'Draft', action: $('#raction', d).value, enabled: rule ? !!rule.enabled : true, conditions: conds });
  const test = debounce(async () => {
    if (conds.some(c => c[2] === '' || Number.isNaN(c[2]))) return;
    try {
      const b = await api('rules/backtest', body());
      if (!d.open) return;
      const wrong = b.hits - b.fraud, approve = $('#raction', d).value === 'approve';
      fill($('#proof', d), b.hits ? html`Over the last 14 days this matches <b>${plural(b.hits, 'payment')}</b> of ${int(b.of)}: ${plural(b.fraud, 'fraud')} and ${plural(wrong, 'genuine one')}. ${approve ? b.fraud ? html`<b>It would wave that fraud through.</b>` : '' : b.new_fraud ? html`<b>${b.new_fraud} of those frauds were missed before.</b>` : 'It catches nothing the current setup misses.'}` : 'Matches nothing in the last 14 days.');
    } catch (e) { fill($('#proof', d), e.message); }
  }, 200);
  d.oninput = e => {
    const { f, o, v } = e.target.dataset;
    if (f != null) { const u = m.features[e.target.value].unit; conds[f] = [e.target.value, u === 'cat' || u === 'bool' ? '=' : '>', u === 'cat' ? m.categories[0] : u === 'bool' ? 1 : 0]; show(); }
    if (o != null) conds[o][1] = e.target.value;
    if (v != null) conds[v][2] = m.features[conds[v][0]].unit === 'cat' ? e.target.value : e.target.value === '' ? '' : +e.target.value;
    test();
  };
  d.addEventListener('click', e => {
    if (e.target.id === 'more' && conds.length < 8) { conds.push(['amount', '>', 100]); show(); test(); }
    if (e.target.dataset.del) { conds.splice(+e.target.dataset.del, 1); show(); test(); }
    if (e.target.id === 'gone' && confirm(`Delete "${rule.name}"? This can't be undone.`)) busy(e.target, async () => { await api(`rules/${rule.id}`, null, 'DELETE'); d.close(); toast('Rule deleted.'); await done(); });
  });
  $('form', d).onsubmit = async e => {
    e.preventDefault();
    try { await api(rule ? `rules/${rule.id}` : 'rules', body(), rule ? 'PUT' : 'POST'); d.close(); toast(rule ? 'Rule saved. It applies from the next payment.' : 'Rule added. It applies from the next payment.'); await done(); } catch (err) { $('#bad', d).textContent = err.message; }
  };
  show(); test();
}
