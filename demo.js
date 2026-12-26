/* Stands in for the server: answers the app's requests from a recording of the real one (data/*.json), and keeps
   what you do in memory until you reload. The app's own files are unchanged. */
{
  const real = window.fetch.bind(window), files = {}, HOUR = 3600;
  const load = name => files[name] ??= real(`data/${name}.json`).then(r => { if (!r.ok) throw new Error('The recording did not load. Reload the page.'); return r.json(); });
  const say = text => { const d = document.createElement('div'); d.textContent = text; document.getElementById('toasts').append(d); setTimeout(() => d.remove(), 6000); };
  const needsServer = what => { throw new Error(`${what} needs the running app. This demo is a recording.`); };
  const LIST = ['id', 'ts', 'amount', 'merchant', 'category', 'channel', 'city', 'country', 'score', 'decision', 'case_id', 'label'];
  const named = a => Object.fromEntries(LIST.map((k, i) => [k, a[i]]));
  const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
  let base, now, speed = 60, nextLive = 0, waiting = [], log = [], blocked = null;
  const byId = new Map(), cases = new Map(), cards = new Map(), arrived = [];

  const ready = Promise.all(['base', 'payments', 'cases'].map(load)).then(([b, p, k]) => {
    base = b; now = b.start; log = b.audit; blocked = b.rules.blocklist;
    for (const t of p) { byId.set(t.id, t); if (!t.later) arrived.push(t); }
    for (const c of k) cases.set(c.id, c);
    arrived.sort((a, z) => z.id - a.id);
  });
  // the week's quiet payments, fetched only when somebody taps one
  let quiet = null;
  const others7 = async () => quiet ||= new Map((await load('fish')).map(([id, ts, card_id, amount, merchant, category, channel, city, country, score, decision, start, why]) => [id, { id, ts, card_id, amount, merchant, category, channel, city, country, score, decision, base: start, why, case_id: null, label: null }]));
  const people = async () => { if (!cards.size) for (const c of await load('cards')) if (!cards.has(c.id)) cards.set(c.id, c); return cards; };
  const clock = () => ({ ...base.meta.clock, now: Math.floor(now), speed });
  const note = (action, target, detail = '') => log.unshift({ id: log.length + 1, at: new Date().toISOString().slice(0, 19) + 'Z', user: 'admin', action, target, detail });
  const chance = s => 1 / (1 + Math.exp(-(s * base.meta.scale[1] / 100 - base.meta.scale[0])));

  function show(t) {  // a payment as the API sends it: the simulator's answer stays hidden until its case is closed
    const { base: start, why, truth, scenario, later, ...r } = t, about = base.meta.features;
    return { ...r, ...(t.label == null ? {} : { truth, scenario }), explain: { base: start, features: why.map(([i, value, impact]) => ({ name: base.names[i], label: about[base.names[i]].label, value, impact })) } };
  }

  function find(q) {
    const g = k => q.get(k) || '', text = g('q').trim().toLowerCase(), key = g('sort') || 'ts', sign = g('dir') === 'asc' ? 1 : -1, from = g('hours') ? now - g('hours') * HOUR : 0;
    return arrived.filter(t => t.ts > from && (!g('decision') || (g('decision') === 'flagged' ? t.decision !== 'approve' : t.decision === g('decision')))
      && (!g('category') || t.category === g('category')) && (!g('channel') || t.channel === g('channel')) && (!g('min_amount') || t.amount >= +g('min_amount')) && (!g('max_amount') || t.amount <= +g('max_amount'))
      && (!g('min_score') || t.score >= +g('min_score')) && (!text || [t.merchant, t.holder, t.city].some(v => v.toLowerCase().includes(text)) || [t.card_id, t.last4, t.device, String(t.id)].includes(text.replace(/^#/, ''))))
      .sort((a, z) => sign * (a[key] - z[key] || a.id - z.id));
  }

  function overview(h) {
    const o = structuredClone(base.overview[h]), T = o.totals, last = o.series.at(-1);
    for (const t of arrived) if (t.later && t.ts > base.start) {
      const flagged = t.decision !== 'approve';
      T.txns++; T.volume += t.amount;
      if (flagged) { T.flagged++; last[t.decision]++; if (t.decision === 'decline') T.declined++; if (t.truth) { T.caught++; T.caught_amount += t.amount; } else { T.false_alarms++; if (t.decision === 'decline') T.false_declines++; } } else { last.approve++; if (t.truth) { T.missed++; T.missed_amount += t.amount; } }
    }
    const open = [...cases.values()].filter(k => !k.later && k.status !== 'resolved');
    return { ...o, now: Math.floor(now), queue: { cases: open.length, exposure: open.reduce((a, k) => a + k.exposure, 0) }, feed: arrived.slice(0, 14) };
  }

  async function freeze(id, on, why = '') {
    const c = (await people()).get(id);
    c.frozen = +on;
    for (const k of cases.values()) { if (k.card_id === id) k.frozen = +on; for (const l of k.linked) if (l.id === id) l.frozen = +on; }
    for (const r of base.rings) for (const x of r.cards) if (x.id === id) x.frozen = +on;
    note(on ? 'froze card' : 'unfroze card', `card:${id}`, why);
  }

  async function act(k, { action, text }) {
    const stamp = (what, detail) => { note(what, `case:${k.id}`, detail); k.events.unshift(log[0]); };
    if (action === 'note') stamp('note', text.trim());
    else if (action === 'claim') { k.status = 'investigating'; k.assignee = 'admin'; stamp('claimed case'); }
    else if (action === 'release') { k.status = 'open'; k.assignee = null; stamp('released case'); }
    else if (action === 'reopen') {
      k.status = 'open'; k.verdict = k.assignee = null; stamp('reopened case');
      for (const i of k.ids) byId.get(i).label = null;
      blocked = blocked.filter(b => b.case_id !== k.id);
    } else {
      k.status = 'resolved'; k.verdict = action; k.assignee ||= 'admin'; k.updated = Math.max(k.updated, 0); stamp(`resolved as ${action}`);
      const fresh = new Set();
      for (const i of k.ids) {
        const t = byId.get(i), age = t.why.find(w => base.names[w[0]] === 'device_age_h')?.[1] || '';
        t.label = +(action === 'fraud');
        if (t.device && (age === 'new' || age === 'under 1 h' || (age.endsWith(' h') && parseInt(age) < 72)) && !blocked.some(b => b.device === t.device)) fresh.add(t.device);
      }
      if (action !== 'fraud') return { blocked: [] };
      for (const device of fresh) blocked.unshift({ device, case_id: k.id, ts: Math.floor(now) });
      await freeze(k.card_id, true, `case ${k.id}`);
      return { blocked: [...fresh] };
    }
    return {};
  }

  async function answer(path, method, body) {
    await ready;
    const [route, query] = path.split('?'), [root, id, sub] = route.split('/').map(decodeURIComponent), q = new URLSearchParams(query), page = Math.max(1, +q.get('page') || 1);
    const slice = rows => rows.slice((page - 1) * 50, page * 50), or404 = (x, what) => x || needsServer(`That ${what} isn't in this sample. Seeing it`);
    if (root === 'meta') return { ...base.meta, clock: clock() };
    if (root === 'shoal') return load('sea');
    if (root === 'brain') return { ...await load('brain'), thresholds: base.meta.thresholds };
    if (root === 'health') return { ok: true, demo: true };
    if (root === 'overview') return overview(q.get('hours'));
    if (root === 'live' && id === 'attack') {
      const d = base.drills.find(d => d.kind === body.scenario);
      for (const i of d.ids) { const t = byId.get(i); if (!t.seen) t.ts = Math.floor(now + t.ts - d.from), t.seen = true; else t.ts = Math.floor(now + 60 + Math.random() * 60 * Math.max(1, d.minutes - 1)); waiting.push(t); }
      waiting.sort((a, z) => a.ts - z.ts);
      note('launched drill', '', `${d.scenario}, ${d.txns} payments`);
      return pick(d, ['scenario', 'cards', 'txns', 'minutes']);
    }
    if (root === 'live') { speed = body.speed; return clock(); }
    if (root === 'txns' && id) {
      const t = byId.get(+id) || or404((await others7()).get(+id), 'payment'), all = await people(), others = new Set([...byId.values()].filter(o => o.device && o.device === t.device && o.card_id !== t.card_id).map(o => o.card_id));
      return { txn: show(t), card: all.get(t.card_id), probability: chance(t.score), nearby: arrived.filter(o => o.card_id === t.card_id && o.ts > t.ts - 3 * 24 * HOUR && o.ts < t.ts + 24 * HOUR).slice(0, 25), shared: [...others].slice(0, 12).map(c => all.get(c)) };
    }
    if (root === 'txns') { const rows = find(q); return { total: rows.length, volume: rows.reduce((a, t) => a + t.amount, 0), rows: slice(rows) }; }
    if (root === 'cases' && id) {
      const k = or404(cases.get(+id), 'case');
      if (method === 'POST') return act(k, body);
      const { context, linked, events, ids, ...rest } = k, c = (await people()).get(k.card_id);
      return { case: rest, txns: ids.map(i => show(byId.get(i))), home: c, context: context.map(named), linked, events };
    }
    if (root === 'cases') {
      const all = [...cases.values()].filter(k => !k.later), want = q.get('status') || 'active';
      const rows = all.filter(k => (want === 'active' ? k.status !== 'resolved' : k.status === want) && (!q.get('mine') || k.assignee === 'admin'));
      const counts = {}; for (const k of all) counts[k.status] = (counts[k.status] || 0) + 1;
      return { rows: rows.sort(want === 'resolved' ? (a, z) => z.updated - a.updated : (a, z) => z.expected_loss - a.expected_loss), counts };
    }
    if (root === 'cards' && sub) { await freeze(id, body.frozen); return {}; }
    if (root === 'cards' && id) {
      const c = or404((await people()).get(id), 'card');
      return { card: c, profile: c.profile, now: Math.floor(now), devices: c.devices.map(d => ({ ...d, blocked: blocked.some(b => b.device === d.device) })), daily: c.daily.map(([t, spend, flagged]) => ({ t, spend, flagged })),
        cases: c.cases.map(k => ({ ...k, ...pick(cases.get(k.id) || k, ['status', 'verdict']) })), txns: c.recent.map(named) };
    }
    if (root === 'cards') {
      const text = (q.get('q') || '').trim().toLowerCase(), rows = [...(await people()).values()].filter(c => (q.get('frozen') !== 'true' || c.frozen) && (!text || c.id === text || c.last4 === text || c.holder.toLowerCase().includes(text) || c.city.toLowerCase().includes(text)));
      return { rows: slice(rows), total: rows.length };
    }
    if (root === 'rings') return base.rings;
    if (root === 'rules' && id === 'backtest') return base.backtests.find(b => JSON.stringify(b[0]) === JSON.stringify(body.conditions))?.[1] || needsServer('Testing new conditions on past payments');
    if (root === 'rules' && id) {
      const r = base.rules.rules.find(r => r.id === +id);
      if (method === 'DELETE') base.rules.rules = base.rules.rules.filter(x => x !== r);
      else if (JSON.stringify(r.conditions) !== JSON.stringify(body.conditions)) needsServer('Changing conditions');
      else Object.assign(r, pick(body, ['name', 'action']), { enabled: +body.enabled });
      note(method === 'DELETE' ? 'deleted rule' : 'changed rule', `rule:${id}`, r.name);
      return {};
    }
    if (root === 'rules') return method === 'POST' ? needsServer('Adding a rule') : { rules: base.rules.rules, blocklist: blocked };
    if (root === 'blocklist') { blocked = blocked.filter(b => b.device !== id); note('unblocked device', `device:${id}`); return {}; }
    if (root === 'model' && id) return needsServer('Training a model');
    if (root === 'model') return base.model;
    if (root === 'settings') { Object.assign(base.model, { thresholds: pick(body, ['review', 'decline']), costs: body.costs }); base.meta.thresholds = base.model.thresholds; note('changed thresholds', 'settings', `review ${body.review}, decline ${body.decline}`); return {}; }
    if (root === 'score' && !id) return base.scores.find(([k]) => Object.entries(k).every(([f, v]) => (body[f] ?? null) === v))?.[1] || needsServer('Only the five examples above are recorded. Scoring anything else');
    if (root === 'score') return needsServer('Scoring a file');
    if (root === 'audit') return { rows: slice(log), total: log.length };
    return needsServer('This');
  }

  window.fetch = async (url, options = {}) => {
    if (!String(url).startsWith('api/')) return real(url, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    try { return Response.json(structuredClone(await answer(String(url).slice(4), options.method || 'GET', body)) ?? {}); } catch (e) { return Response.json({ detail: e.message }, { status: 422 }); }
  };

  window.EventSource = class extends EventTarget {
    static CLOSED = 2;
    readyState = 1;
    constructor() {
      super();
      const send = (type, data) => this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
      let last = performance.now(), offset = 0;
      ready.then(() => { this.timer = setInterval(() => {
        const t = performance.now(), gone = Math.min(1, (t - last) / 1000);
        last = t;
        if (!speed || document.hidden) return;
        now += gone * speed;
        const due = [];
        while (nextLive < base.live.length && byId.get(base.live[nextLive]).ts + offset <= now) due.push(byId.get(base.live[nextLive++]));
        while (waiting.length && waiting[0].ts <= now) due.push(waiting.shift());
        for (const p of due) {
          if (!arrived.includes(p)) arrived.unshift(p);
          const k = cases.get(p.case_id);
          if (k?.later) k.later = false;
          send('txn', { ...pick(p, ['id', 'ts', 'card_id', 'amount', 'merchant', 'category', 'channel', 'city', 'country', 'lat', 'lon', 'score', 'decision', 'case_id', 'last4']), home: [p.home_lat, p.home_lon] });
        }
        if (nextLive >= base.live.length && !waiting.length && !this.told) { this.told = true; say('The recorded feed ends here. Drills still work, or reload to start over.'); }
        send('clock', clock());
      }, 250); });
    }
    close() { this.readyState = 2; clearInterval(this.timer); }
  };

  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { this.hasAttribute('download') ? say('Downloads need the running app.') : click.call(this); };
  document.addEventListener('click', e => { if (e.target.closest?.('a[download]')) { e.preventDefault(); say('Downloads need the running app.'); } }, true);
  ready.then(() => say('A recording of the app, with simulated payments. What you change is forgotten on reload.'));
}
