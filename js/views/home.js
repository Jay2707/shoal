import { $, $$, api, bus, busy, channelName, clockTime, dayName, fill, html, int, likely, money, money0, plural, reasons, state, toast } from '../ui.js';
import { scene, sea, shelf, shoal, wide } from '../main.js';
import { CAUGHT, MISSED, WAITING } from '../sea.js';

// scene: formation, water, dark?, place on a wide screen, place on a phone
const SCENES = {
  hero: ['shoal', 'noon', false, { x: .9, y: -.1, s: 1 }, { x: 0, y: 2.95, s: .5 }],
  hours: ['hours', 'night', true, { x: 3.5, y: -.3, s: 1.12 }, { x: 0, y: 1.45, s: .5 }],
  places: ['places', 'dawn', false, { x: 3, y: -.5, s: .8 }, { x: -.08, y: 1.5, s: .37 }],
  risk: ['risk', 'mint', false, { x: .5, y: -1.5, s: 1.38 }, { x: .1, y: .35, s: .43 }],
  steal: ['thief', 'dusk', true, { x: 3.2, y: 0, s: .95 }, { x: 0, y: 1.7, s: .5 }],
  judge: ['queue', 'dawn', false, { x: .6, y: .3, s: 1 }, { x: -2.6, y: 2.4, s: 1 }],
  office: ['band', 'noon', false, { x: 0, y: 0, s: 1 }, { x: 0, y: 0, s: 1 }],
};
const DRILLS = [['card_testing', 'Card testing', 'Tiny charges to find a live card, then a big one'], ['account_takeover', 'Account takeover', 'New phone, foreign internet address, large orders'], ['cloned_card', 'Cloned card', 'Swiped far away while the owner is at home'],
  ['stolen_card', 'Stolen card', 'A quick spree near home'], ['stealth_cnp', 'Low and slow', 'Small online orders, spaced out to look normal'], ['ring', 'Fraud ring', 'One phone working through many cards']];
let now = 'hero';

export default async function (main) {
  const d = await shoal(), { thieves, caught, night, away, fish } = d, waiting = fish.filter(f => f.tone === WAITING).length, honest = fish.length - thieves;
  const share = (a, b) => `${Math.round(100 * a / Math.max(b, 1))}%`, busiest = Object.entries(fish.filter(f => f.tone === CAUGHT || f.tone === MISSED).reduce((o, f) => (o[f.city] = (o[f.city] || 0) + 1, o), {})).sort((a, b) => b[1] - a[1]).slice(0, wide() ? 9 : 4).map(e => +e[0]);
  fill(main, html`<div class="story">
    <section data-scene="hero" class="hero"><div class="say"><h1>${thieves} of these fish are thieves</h1>
      <div class="lead"><p>Every fish is a card payment from the last seven days, ${int(fish.length)} in all. Red ones are fraud, swimming against the shoal. The model stopped ${caught} of them.</p>
      <div class="go"><a class="tagbtn" href="#/steal">Be the thief</a><a class="ghost" href="#/judge">Judge ${waiting ? 'the yellow ones' : 'a payment'}</a></div><p class="cue">Tap a fish to see the payment, or scroll to sort the shoal.</p></div></div></section>
    <section data-scene="hours"><div class="say"><h2>Thieves work while the owner sleeps</h2><p>${share(night[1], thieves)} of the thefts fell between one and five in the morning, local time. Only ${share(night[0], honest)} of honest payments did.</p><p>The ring is a day. It is thick where people shop, and the thieves swim inside it.</p></div></section>
    <section data-scene="places"><div class="say"><h2>${away} of ${thieves} thefts happened away from home</h2><p>Each fish hangs over the city where its card was used, and the red ones float to the top. Distance from home, impossible travel times and a foreign internet address all count against a payment.</p></div></section>
    <section data-scene="risk" class="tall"><div class="stage"><div class="say"><h2>Now set the nets</h2><p>The model lines up every payment by risk. Drag the two nets. Right of the red one is refused, and between them a person takes a look.</p></div><div class="slip bill" id="bill"></div></div></section>
    <section data-scene="steal"><div class="say"><h2>Could you get past it?</h2><p>You get a stolen card and 48 hours. Every purchase you try is scored by the same model that sorted these fish, running here in your browser.</p><div class="go"><a class="tagbtn" href="#/steal">Take the card</a></div></div></section>
    <section data-scene="judge"><div class="say"><h2>${waiting ? `${waiting} fish need a verdict` : 'Nothing is waiting'}</h2><p>The model stopped these payments but cannot be sure. Compare each one with how the card is usually used, then call it: the owner, or a thief.</p><div class="go"><a class="tagbtn" href="#/judge">Start judging</a></div></div></section>
    <section data-scene="office" class="pantry"><h2>Open the back office</h2>${shelf()}
      <p class="fine">Shoal is a demo. All payments, cards and people in it are simulated. Hold the sea still from the menu if you prefer less motion.</p></section>
  </div><div class="marks" id="marks" aria-hidden="true"></div>
  <div class="nets" id="nets"><div class="mesh loose"></div><div class="mesh tight"></div>
    ${[['review', 'Ask a person'], ['decline', 'Refuse']].map(([k, t]) => html`<div class="hook ${k}" data-net="${k}" role="slider" tabindex="0" aria-label="${t} from this risk score" aria-valuemin="1" aria-valuemax="100"><span></span></div>`)}</div>
  <div class="dock"><div class="now"><b id="day"></b><span id="last" aria-live="off">Waiting for the next payment</span></div>
    <div class="speeds" role="group" aria-label="Speed of the live sea">${[[0, 'Pause'], [60, '1×'], [300, '5×'], [900, '15×']].map(([v, t]) => html`<button data-speed="${v}">${t}</button>`)}</div>
    <details class="menu up"><summary class="alarm">Release thieves</summary><ul>${DRILLS.map(([k, t, s]) => html`<li><button data-drill="${k}">${t}<span>${s}</span></button></li>`)}</ul></details></div>`);

  // ---- which scene is on screen --------------------------------------------------------------------------
  const sections = $$('[data-scene]', main), marks = $('#marks'), netBox = $('#nets');
  const labels = {
    hours: () => [[0, 'midnight'], [6, '6 am'], [12, 'noon'], [18, '6 pm']].filter(([h]) => h !== 12 || wide() || innerHeight > 700).map(([h, t]) => ({ t, at: () => { const a = h / 24 * Math.PI * 2, r = (Math.sqrt(2.96 + sea.hours[h] / Math.max(...sea.hours) * 9.2)) * sea.at.s; return [sea.at.x + Math.sin(a) * r, sea.at.y + Math.cos(a) * r, 0, Math.sin(a) * 40, -Math.cos(a) * 20]; } })),
    places: () => busiest.filter((c, i) => { const p = k => sea.screen(...sea.chart(d.cities[k][1], d.cities[k][2])), a = p(c); return busiest.slice(0, i).every(k => { const b = p(k); return Math.abs(a.x - b.x) > 100 || Math.abs(a.y - b.y) > 24; }); }).map(c => ({ t: d.cities[c][0], at: () => sea.chart(d.cities[c][1], d.cities[c][2], -.12 * sea.at.s) })),
    risk: () => [[0, 'Harmless'], [100, 'Theft']].map(([v, t]) => ({ t, at: () => [sea.axis(v), sea.at.y - (v ? 1 : 2.6) * Math.min(sea.at.s, 1.15), 0] })),
  };
  let tags = [];
  const enter = (key, force) => {
    if (key === now && !force) return;
    now = key; const [form, mood, deep, big, small] = SCENES[key];
    const at = { ...(wide() ? big : small) }; if (!wide()) at.s *= Math.min(1.35, sea.asp / .49);
    scene(form, mood, deep, at); sea.gap = 1.1; closeFish();
    netBox.hidden = key !== 'risk'; $('#bill').hidden = false;
    fill(marks, (labels[key]?.() || []).map(l => html`<span>${l.t}</span>`)); tags = (labels[key]?.() || []).map((l, i) => ({ ...l, w: marks.children[i].offsetWidth }));
    if (key === 'risk') price();
  };
  const watch = () => { const mid = innerHeight * .55; enter((sections.find(s => { const r = s.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; }) || sections[0]).dataset.scene); };
  // the words of a scene, as tight as their longest lines, so that fish can swim round them
  const text = Object.fromEntries(['hero', 'steal', 'judge'].map(k => { const say = $(`[data-scene=${k}] .say`, main), head = document.createRange(); head.selectNodeContents(say.firstElementChild); return [k, [head, ...$$('p, .go', say)]]; }));
  const words = k => { const r = text[k].map(e => e.getBoundingClientRect()).filter(b => b.height), y = Math.min(...r.map(b => b.top)); return { x: -40, y, w: Math.max(...r.map(b => b.right)) + 40, h: Math.max(...r.map(b => b.bottom)) - y + (k === 'hero' ? 80 : 0) }; };
  const frame = () => {
    sea.avoid = text[now] ? [words(now)] : [];
    tags.forEach((l, i) => { const [x, y, z, dx = 0, dy = 0] = l.at(), s = sea.screen(x, y, z), edge = l.w / 2 + 10; marks.children[i].style.transform = `translate(${Math.min(Math.max(s.x + dx, edge), innerWidth - edge)}px,${s.y + dy}px) translate(-50%,-50%)`; });
    if (now === 'risk') hang();
    if (held) { const s = sea.whereIs(held.i); held.x = s.x; held.y = s.y; }
  };

  // ---- the two nets --------------------------------------------------------------------------------------
  const nets = { ...state.meta.thresholds }, h = d.hist, c = d.costs, sum = (a, i, j) => { let t = 0; for (let k = i; k < j; k++) t += a[k]; return t; };
  const cost = (r, x) => sum(h.fraud_amount, 0, r) + (1 - c.review_catch) * sum(h.fraud_amount, r, x) + c.review * (sum(h.legit, r, x) + sum(h.fraud, r, x)) + c.false_decline * sum(h.legit, x, 101);
  let best = [Infinity]; for (let r = 1; r < 100; r++) for (let x = r + 1; x <= 100; x++) { const v = cost(r, x); if (v < best[0]) best = [v, r, x]; }
  const pos = v => sea.screen(sea.axis(v), sea.at.y, 0).x;
  const hang = () => {
    const y = sea.screen(0, sea.at.y + 1.75 * Math.min(sea.at.s, 1.15), 0).y, b = sea.screen(0, sea.at.y - 1.75 * Math.min(sea.at.s, 1.15), 0).y, r = pos(nets.review), x = pos(nets.decline), end = pos(104);
    netBox.style.cssText = `top:${y}px;height:${b - y}px`;
    for (const [sel, l, w] of [['.loose', r, x - r], ['.tight', x, end - x]]) Object.assign($(sel, netBox).style, { left: `${l}px`, width: `${Math.max(0, w)}px` });
    $('.hook.review', netBox).style.left = `${r}px`; $('.hook.decline', netBox).style.left = `${x}px`;
  };
  const price = () => {
    const { review: r, decline: x } = nets, through = sum(h.fraud, 0, r), lost = sum(h.fraud_amount, 0, r), wrong = sum(h.legit, x, 101), asked = sum(h.legit, r, x) + sum(h.fraud, r, x), v = cost(r, x), over = v - best[0], admin = state.meta.user.role === 'admin';
    fill($('#bill'), html`<h3>This week with your nets</h3><dl><div class="bad"><dt>Thieves who get through</dt><dd>${through}<small>taking ${money0(lost)}</small></dd></div><div><dt>Honest payments refused</dt><dd>${wrong}<small>${money0(c.false_decline)} each in goodwill</small></dd></div><div><dt>Payments a person checks</dt><dd>${asked}<small>${money0(c.review)} each</small></dd></div></dl>
      <p class="total"><b>${money0(v)}</b> ${over < 1 ? 'is the lowest cost possible' : html`total, ${money0(over)} above the best nets`}</p>
      <div class="go"><button class="ghost" data-do="best" ${over < 1 ? html`disabled` : ''}>Show the best nets</button>${admin && html`<button class="tagbtn sm" data-do="use" ${r === state.meta.thresholds.review && x === state.meta.thresholds.decline ? html`disabled` : ''}>Use these nets</button>`}</div>`);
    for (const k of ['review', 'decline']) { const el = $(`[data-net=${k}]`, netBox); el.setAttribute('aria-valuenow', nets[k]); $('span', el).textContent = `${k === 'review' ? 'Check' : 'Refuse'} ${nets[k]}`; }
  };
  const move = (k, v) => { nets[k] = Math.round(Math.max(k === 'review' ? 1 : nets.review + 1, Math.min(k === 'review' ? nets.decline - 1 : 100, v))); price(); };
  let drag = null;
  netBox.onpointerdown = e => { const n = e.target.closest('[data-net]'); if (n) { drag = n.dataset.net; n.setPointerCapture(e.pointerId); e.preventDefault(); n.focus(); } };
  netBox.onpointermove = e => { if (drag) { const a = pos(0), b = pos(100); move(drag, (e.clientX - a) / (b - a) * 100); } };
  netBox.onpointerup = netBox.onpointercancel = () => { drag = null; };
  netBox.onkeydown = e => { const n = e.target.dataset.net, step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 }[e.key]; if (n && step) { e.preventDefault(); move(n, nets[n] + step); } };

  // ---- tapping a fish -----------------------------------------------------------------------------------
  let held = null, asked = 0;
  const closeFish = () => { if (!held) return; held.card.remove(); held = null; sea.focus = null; };
  const openFish = async i => {
    closeFish(); hint?.remove(); const f = sea.fish[i], card = document.createElement('div'), mine = ++asked, big = wide(); card.className = 'slip fishcard'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Payment');
    held = { i, card }; sea.focus = { i, ...(big ? sea.world(innerWidth * .5, innerHeight * .74, 3) : { x: 0, y: 1.2 }), z: 3, size: big ? 2.1 : 1.3 };
    fill(card, html`<p>Looking it up…</p>`); main.append(card);
    try {
      const { txn: t, card: k, probability } = await api(`txns/${f.id}`); if (mine !== asked) return;
      const said = f.tone === CAUGHT ? 'Theft. The model stopped it.' : f.tone === MISSED ? 'Theft, and it got through.' : f.tone === WAITING ? 'Stopped. Nobody has decided yet.' : t.decision === 'approve' ? 'An honest payment.' : 'Honest, but the model stopped it.';
      fill(card, html`<button class="x" aria-label="Close">×</button><h3>${money(t.amount)}</h3><p><b>${t.merchant}</b>, ${t.category.toLowerCase()}<br>${t.city}, ${channelName[t.channel].toLowerCase()}, ${dayName(t.ts)} ${clockTime(t.ts)} UTC<br>${k.holder}, card ending ${k.last4}</p>
        <p class="said t${f.tone}">${said}</p><p>Risk score ${Math.round(t.score)} of 100, ${likely(probability)}.</p>${reasons(t.explain, 4)}
        <div class="go">${f.tone === WAITING && t.case_id ? html`<a class="tagbtn sm" href="#/judge/${t.case_id}">Judge it</a>` : ''}<a class="ghost sm" href="#/payments/${t.id}">Open in the back office</a></div>`);
      $('.x', card).focus({ preventScroll: true });
    } catch (e) { if (mine === asked) { closeFish(); toast(e.message, true); } }
  };
  const overSea = e => !e.target.closest('a,button,summary,.slip,.hook,.dock,.top,dialog,h1,h2,p');
  const press = e => { if (e.target.closest('.fishcard .x')) return closeFish(); if (!main.isConnected || !overSea(e)) return; const i = sea.pick(e.clientX, e.clientY, wide() ? 14 : 24); if (i >= 0) openFish(i); else closeFish(); };
  const esc = e => { if (e.key === 'Escape') closeFish(); };
  let hoverAt = 0, hint = null;
  const hover = e => {
    if (e.pointerType !== 'mouse' || e.timeStamp - hoverAt < 90) return; hoverAt = e.timeStamp;
    const i = overSea(e) && !held && !drag ? sea.pick(e.clientX, e.clientY, 6) : -1; document.body.style.cursor = i >= 0 ? 'pointer' : '';
    hint?.remove(); hint = null; if (i < 0) return;
    const f = sea.fish[i]; hint = document.createElement('div'); hint.className = 'hint'; hint.textContent = `${money(f.amount)}, ${state.meta.categories[f.category].toLowerCase()}, ${d.cities[f.city][0]}`;
    hint.style.cssText = `left:${Math.min(e.clientX + 16, innerWidth - 230)}px;top:${e.clientY + 18}px`; main.append(hint);
  };

  // ---- live payments and drills ------------------------------------------------------------------------
  const tick = () => { $('#day').textContent = `${dayName(state.clock.now)}, ${clockTime(state.clock.now)}`; $$('[data-speed]', main).forEach(b => b.setAttribute('aria-pressed', +b.dataset.speed === state.clock.speed)); };
  const seen = e => {
    const t = e.detail, bad = t.decision !== 'approve', el = $('#last');
    fill(el, html`${bad && html`<i class="spot"></i>`}${money(t.amount)}, ${t.merchant}, ${t.city}${bad ? t.decision === 'decline' ? ': refused' : ': held for a person' : ''}`);
    if (bad && !sea.still && t.fish >= 0) splash(t);
  };
  const splash = t => {
    const el = document.createElement('div'); el.className = 'splash'; el.textContent = `${money0(t.amount)} ${t.decision === 'decline' ? 'refused' : 'held'}`; marks.after(el);
    const follow = () => { if (sea.fish[t.fish]?.id !== t.id) return; const s = sea.whereIs(t.fish); el.style.transform = `translate(${Math.min(Math.max(s.x, 60), innerWidth - 90)}px,${Math.max(s.y - 30, wide() ? 110 : 160)}px) translate(-50%,-100%)`; };
    sea.frames.add(follow); setTimeout(() => { sea.frames.delete(follow); el.remove(); }, 3600);
  };
  main.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.do === 'best') { nets.review = best[1]; nets.decline = best[2]; price(); }
    if (b.dataset.do === 'use') busy(b, async () => { await api('settings', { ...nets, costs: c }, 'PUT'); state.meta.thresholds = { ...nets }; toast(`Checking from ${nets.review}, refusing from ${nets.decline}.`); price(); });
    if (b.dataset.speed) busy(b, async () => { state.clock = await api('live', { speed: +b.dataset.speed }); tick(); });
    if (b.dataset.drill) busy(b, async () => {
      b.closest('details').open = false;
      if (!state.clock.speed) state.clock = await api('live', { speed: 60 });
      const out = await api('live/attack', { scenario: b.dataset.drill }); tick(); if (now !== 'hero') scrollTo({ top: 0, behavior: sea.still ? 'auto' : 'smooth' });
      toast(`${plural(out.txns, 'payment')} from ${plural(out.cards.length, 'stolen card')} on the way. Watch for yellow.`);
    });
  };

  const resize = () => enter(now, true);
  addEventListener('scroll', watch, { passive: true }); addEventListener('resize', resize); addEventListener('click', press); addEventListener('keydown', esc); addEventListener('pointermove', hover, { passive: true });
  bus.addEventListener('clock', tick); bus.addEventListener('txn', seen); sea.frames.add(frame);
  now = null; watch(); tick();
  return () => {
    removeEventListener('scroll', watch); removeEventListener('resize', resize); removeEventListener('click', press); removeEventListener('keydown', esc); removeEventListener('pointermove', hover);
    bus.removeEventListener('clock', tick); bus.removeEventListener('txn', seen); sea.frames.delete(frame); closeFish(); document.body.style.cursor = '';
  };
}
