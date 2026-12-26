import { $, api, bus, busy, fill, html, int, money0, pct, state, table, toast } from '../ui.js';
import { bars, figure, legend, lines } from '../charts.js';

const COLORS = { LightGBM: 'var(--hazard)', 'Logistic regression': 'var(--clear)', 'Isolation forest': 'var(--caution)' };
let m, live, days = 14;

export default async function (main) {
  const load = async () => { m = await api('model'); live = m.versions.find(v => v.live); paint(main, load); };
  await load();
  bus.addEventListener('trained', load);
  return () => { bus.removeEventListener('trained', load); main.onclick = null; };
}

/** Same sum as threshold_cost() in model.py, over the held-out test days. */
function price(h, review, decline, c) {
  const o = { caught: 0, fraud: 0, saved: 0, lost: 0, reviews: 0, wrong: 0, cost: 0 };
  for (let s = 0; s <= 100; s++) {
    const f = h.fraud[s], g = h.legit[s], a = h.fraud_amount[s];
    o.fraud += f;
    if (s < review) { o.lost += a; o.cost += a; continue; }
    o.caught += f;
    if (s < decline) { o.reviews += f + g; o.lost += (1 - c.review_catch) * a; o.cost += (1 - c.review_catch) * a + c.review * (f + g); } else { o.wrong += g; o.cost += c.false_decline * g; }
  }
  return o;
}

/** For each score, the share of the class at or above it. */
function above(counts) {
  let left = counts.reduce((a, b) => a + b, 0);
  const all = left;
  return counts.map((n, s) => { const p = [s, left / all]; left -= n; return p; });
}

function paint(main, load) {
  const x = live.metrics, admin = state.meta.user.role === 'admin', real = m.real_data;
  let { review, decline } = m.thresholds, costs = { ...m.costs };
  const point = (r, name) => html`<tr><td class="nw">${name}</td><td class="r"><b>${r.pr_auc.toFixed(3)}</b></td><td class="r">${r.pr_auc_ci.map(v => v.toFixed(2)).join('–')}</td><td class="r">${pct(r['recall_at_fpr_0.1%'], 0)}</td><td class="r">${r.roc_auc.toFixed(3)}</td></tr>`;
  const scores = list => table(['Model', ['PR-AUC', 'r'], ['95% range', 'r'], ['Caught at 0.1% false alarms', 'r'], ['ROC-AUC', 'r']], list.map(r => point(r, r.name)));
  fill(main, html`<section class="band paper"><div class="head"><div><h1>Model ${live.version} catches ${pct(x.scenarios.reduce((a, s) => a + s[2], 0) / x.rows.test[1], 0)} of fraud it has never seen</h1>
      <p>Measured on the newest ${days} days, ${int(x.rows.test[0])} payments held back from training, at the review line it was built with. LightGBM, ${x.trees} trees, ${Object.keys(state.meta.features).length} features.</p></div></div></section>

    <section class="band paper"><div class="grid2"><div>${figure('Where to draw the lines', 'Share of payments flagged if the line sits at each score, on the held-out days', html`${legend([{ label: 'Fraud', color: 'var(--hazard)' }, { label: 'Genuine', color: 'var(--clear)' }], true)}<div id="hist" aria-label="Share of fraud and genuine payments at or above each score"></div>`)}
        <div class="stack" style="margin-top:14px;gap:6px"><label class="field"><span>Send to review from <b class="num" id="rv"></b></span><input type="range" id="review" min="1" max="99" value="${review}"></label><label class="field"><span>Decline from <b class="num" id="dv"></b></span><input type="range" id="decline" min="2" max="100" value="${decline}"></label></div></div>
      <div class="stack" style="gap:18px"><h2>What those lines would cost</h2><dl class="facts" id="price"></dl>
        <div class="form"><label class="field">One review costs $<input type="number" id="creview" min="0" max="1000" step="0.5" value="${costs.review}"></label><label class="field">One wrong decline costs $<input type="number" id="cdecline" min="0" max="10000" step="1" value="${costs.false_decline}"></label>
        <label class="field wide">Fraud an analyst recognises, %<input type="number" id="ccatch" min="0" max="100" step="1" value="${Math.round(costs.review_catch * 100)}"></label></div>
        <div class="row"><button class="btn" id="best">Find the cheapest lines</button><button class="btn main" id="save" ${admin ? '' : html`disabled`}>Use these lines</button>${admin ? '' : html`<span class="small dim">Only an admin can apply them.</span>`}</div></div></div></section>

    <section class="band paper"><div class="grid2"><div>${figure('Against simpler models', 'Simulated payments, same held-out days. Higher and further right is better.', html`${legend(x.models.map(r => ({ label: r.name, color: COLORS[r.name] })), true)}<div id="pr1" aria-label="Precision and recall, simulated data"></div>`)}${scores(x.models)}</div>
      <div>${real ? html`${figure('The same recipe on real card data', `ULB benchmark: ${int(real.rows)} European payments from 2013, ${real.frauds} frauds, tested on the last 30%`, html`${legend(real.models.map(r => ({ label: r.name, color: COLORS[r.name] })), true)}<div id="pr2" aria-label="Precision and recall, real data"></div>`)}${scores(real.models)}
        <p class="small dim" style="margin-top:10px">With only ${real.test_frauds} frauds in this test, the top two overlap: here LightGBM is not clearly better than logistic regression.</p>` : ''}</div></div></section>

    <section class="band paper"><div class="grid3"><div>${figure('What it pays attention to', 'Average pull on the score, in points', bars(x.importance.slice(0, 11).map(([n, v]) => ({ label: state.meta.features[n].label, parts: [{ v: v * 100 / state.meta.scale[1], show: (v * 100 / state.meta.scale[1]).toFixed(1), color: 'var(--clear)', name: 'points on average' }], end: (v * 100 / state.meta.scale[1]).toFixed(1) })), x.importance[0][1] * 100 / state.meta.scale[1]))}</div>
      <div>${figure('Can the odds be trusted?', 'Predicted chance of fraud against what happened. On the dashed line is perfect.', html`<div id="cal" aria-label="Calibration"></div>`, ['Predicted', 'Happened', 'Payments'], x.calibration.map(c => [pct(c[0]), pct(c[1]), int(c[2])]))}</div>
      <div>${figure('Caught by attack type', 'Held-out days, by the model alone', html`${legend([{ label: 'Caught', color: 'var(--hazard)' }, { label: 'Missed', color: 'var(--ink)' }])}${bars([...x.scenarios].sort((a, b) => b[1] - a[1]).map(([k, n, c]) => ({ label: state.meta.scenarios[k], parts: [{ v: c, color: 'var(--hazard)', name: 'caught' }, { v: n - c, color: 'var(--ink)', name: 'missed' }], end: `${c} of ${n}` })))}`)}</div></div></section>

    <section class="band paper"><div class="grid2"><div class="stack"><div class="head"><div><h2>Versions</h2><p class="small">A new model trains on every payment and analyst verdict so far. It scores nothing until you put it live.</p></div>
        ${admin ? html`<button class="btn main" id="train" ${m.training === 'running' ? html`disabled` : ''}>${m.training === 'running' ? 'Training…' : 'Train a challenger'}</button>` : ''}</div>
        ${table(['Version', ['PR-AUC', 'r'], ['Live model, same days', 'r'], ['Trained on', 'r'], ''], m.versions.map(v => { const h = v.metrics, c = h.champion; return html`<tr><td>Model ${v.version}<div class="small dim">${new Date(v.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div></td><td class="r"><b>${h.headline.pr_auc.toFixed(3)}</b></td><td class="r">${c ? `${c.pr_auc.toFixed(3)} (model ${c.version})` : ''}</td><td class="r">${int(h.rows.train[0])}</td><td class="r">${v.live ? html`<span class="tag clear">Live</span>` : admin ? html`<button class="btn sm" data-promote="${v.version}">Put live</button>` : ''}</td></tr>`; }))}
        ${m.training && m.training !== 'running' ? html`<p class="error">Training ${m.training}</p>` : ''}</div>
      <div class="stack"><div><h2>Has the world moved?</h2><p class="dim small">Drift of the last 5,000 payments from the training data. Under 0.1 is steady, over 0.25 means retrain.</p></div>
        ${table(['Feature', ['Drift', 'r'], ''], m.drift.slice(0, 8).map(d => html`<tr><td>${state.meta.features[d.name].label}</td><td class="r">${d.psi.toFixed(3)}</td><td>${d.psi > .25 ? html`<span class="tag hazard">Moved</span>` : d.psi > .1 ? html`<span class="tag caution">Watch</span>` : html`<span class="tag clear">Steady</span>`}</td></tr>`))}</div></div></section>`);

  const h = x.hist, show = () => {
    $('#rv').textContent = review; $('#dv').textContent = decline;
    lines($('#hist'), [{ label: 'of fraud', color: 'var(--hazard)', points: above(h.fraud) }, { label: 'of genuine', color: 'var(--clear)', points: above(h.legit) }],
      { xMax: 100, xLabel: 'Score', x: v => Math.round(v), y: v => pct(v, v > 0 && v < .02 ? 1 : 0), refs: [{ x: review, label: `review ${review}` }, { x: decline, label: `decline ${decline}` }], height: 250 });
    const p = price(h, review, decline, costs), now = price(h, m.thresholds.review, m.thresholds.decline, costs), diff = (p.cost - now.cost) / days;
    fill($('#price'), [['Fraud caught', `${pct(p.caught / p.fraud, 0)} (${p.caught} of ${p.fraud})`], ['Fraud lost per day', money0(p.lost / days)], ['Reviews per day', int(p.reviews / days)], ['Wrong declines per day', (p.wrong / days).toFixed(1)],
      ['Total cost per day', html`${money0(p.cost / days)}${Math.abs(diff) >= .5 ? html` <span class="dim small">${money0(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} than now</span>` : ''}`]].map(([k, v]) => html`<div><dt>${k}</dt><dd style="font-size:19px">${v}</dd></div>`));
  };
  show();
  const prs = (el, list) => el && lines(el, list.map(r => ({ label: r.name, color: COLORS[r.name], points: [...r.pr_curve].sort((a, b) => a[0] - b[0]) })), { xLabel: 'Share of fraud caught', yLabel: 'precision', x: v => pct(v, 0), y: v => pct(v, 0), height: 270 });
  prs($('#pr1'), x.models); prs($('#pr2'), real?.models);
  lines($('#cal'), [{ label: 'were fraud', color: 'var(--clear)', points: x.calibration.map(c => [c[0], c[1]]) }], { xLabel: 'Predicted', x: v => pct(v, 0), y: v => pct(v, 0), diagonal: true, dots: true, height: 270 });

  main.oninput = e => {
    const v = +e.target.value;
    if (e.target.id === 'review') { review = v; if (decline <= v) { decline = v + 1; $('#decline').value = decline; } }
    else if (e.target.id === 'decline') { decline = v; if (review >= v) { review = v - 1; $('#review').value = review; } }
    else if (e.target.id === 'creview') costs.review = v; else if (e.target.id === 'cdecline') costs.false_decline = v; else if (e.target.id === 'ccatch') costs.review_catch = v / 100;
    show();
  };
  main.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'best') {
      let best = [Infinity];
      for (let r = 1; r < 100; r++) for (let d = r + 1; d <= 100; d++) { const c = price(h, r, d, costs).cost; if (c < best[0]) best = [c, r, d]; }
      [, review, decline] = best; $('#review').value = review; $('#decline').value = decline; show();
    }
    if (b.id === 'save') busy(b, async () => { await api('settings', { review, decline, costs }, 'PUT'); state.meta.thresholds = { review, decline }; toast(`Now reviewing from ${review} and declining from ${decline}.`); await load(); });
    if (b.id === 'train') busy(b, async () => { await api('model/retrain', {}); toast('Training a challenger. This takes about half a minute.'); m.training = 'running'; }).then(() => { if (m.training === 'running') { b.disabled = true; b.textContent = 'Training…'; } });
    if (b.dataset.promote) busy(b, async () => { await api(`model/${b.dataset.promote}/promote`, {}); toast(`Model ${b.dataset.promote} is live.`); await load(); });
  };
}
