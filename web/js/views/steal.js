import { $, $$, api, fill, html, money, money0, reasons, scale, state } from '../ui.js';
import { scene, sea, shelter, shoal, wide } from '../main.js';
import { CAUGHT } from '../sea.js';
import { Brain, kmBetween, localHour } from '../brain.js';
import { HOURS, LOOT, allowed, payment, robot, worth } from '../heist.js';

const HOUR = 3600, PEEKS = 2;
// rank by share of what the robot takes from the same card
const RANKS = [[0, 'Shrimp'], [.04, 'Sardine'], [.12, 'Mackerel'], [.25, 'Barracuda'], [.5, 'Shark']];
const HIDEOUTS = ['Lagos', 'Bucharest', 'Jakarta', 'São Paulo', 'Istanbul', 'Miami', 'Manila', 'Warsaw'];
const best = () => { try { return +localStorage.getItem('shoal-best') || 0; } catch { return 0; } };
const keepBest = v => { try { if (v > best()) localStorage.setItem('shoal-best', Math.round(v)); } catch {} };
const pad = h => `${String(h).padStart(2, '0')}:00`;
const pick = list => list[Math.floor(Math.random() * list.length)];

export default async function (main) {
  const [data] = await Promise.all([api('brain'), shoal()]), brain = new Brain(data, state.meta), city = Object.fromEntries(data.cities.map(c => [c[0], c]));
  let g, order, busyNow = false;

  const place = () => {
    scene('thief', 'dusk', true, wide() ? { x: innerWidth > 1180 ? -.35 : -1.6, y: -.1, s: .95 } : { x: 0, y: sea.world(0, 318).y, s: .4 });
    const i = sea.fish.findIndex(f => f.tone === CAUGHT); sea.gap = gap();
    sea.focus = { i: Math.max(i, 0), x: sea.at.x, y: sea.at.y, z: 3.6, size: wide() ? 1.45 : .8 };
  };
  const gap = () => { const r = g?.last?.score ?? 0; return (g?.over === 'caught' ? 6 : .55 + r / 100 * 3.3) * (wide() ? 1 : .5); };

  function deal() {
    const v = pick(data.victims.filter(v => v.id !== g?.v.id)), far = city[pick(HIDEOUTS.filter(c => kmBetween(v.lat, v.lon, city[c][2], city[c][3]) > 900))];
    g = { v, far, s: brain.open(v), t: data.now, end: data.now + HOURS * HOUR, pocket: 0, spent: 0, holds: 0, peeks: PEEKS, log: [], last: null, over: null };
    order = { cat: 'Gift cards', where: 'online', wait: .1, amount: Math.round(Math.exp(v.mean) * 2) };
    place(); paint();
  }

  const at = () => g.t + order.wait * HOUR;
  const attempt = () => payment(order, g.v, g.far, at(), g.log.length);

  // ---- drawing ------------------------------------------------------------------------------------------
  const places = () => [['online', 'Online', `from your phone in ${g.far[0]}`], ['vpn', 'Online with a VPN', `looks like ${g.v.city}`], ['near', `A shop in ${g.v.city}`, 'with a cloned stripe'], ['far', `A shop in ${g.far[0]}`, 'with a cloned stripe']];
  const top = () => Math.max(Math.min(g.v.limit - g.spent, 5000), 10), toSlide = a => Math.log(a / 2) / Math.log(top() / 2) * 100, fromSlide = p => { const a = 2 * Math.exp(p / 100 * Math.log(top() / 2)); return a < 50 ? Math.round(a) : a < 500 ? Math.round(a / 5) * 5 : Math.round(a / 25) * 25; };

  function bell() {
    const sd = Math.max(Math.sqrt(g.v.m2 / g.v.n), .3), hi = Math.log(top() / 2), pts = Array.from({ length: 51 }, (_, i) => { const x = Math.log(2) + hi * i / 50, z = (x - g.v.mean) / sd; return `${i * 2} ${(40 - 38 * Math.exp(-z * z / 2)).toFixed(1)}`; });
    return html`<svg class="habit" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40L${pts.join('L')}L100 40Z"/></svg>`;
  }
  function hours() {
    const span = Math.min(24, Math.max(1, (g.end - g.t) / HOUR)), most = Math.max(...g.s.hours, 1), n = Math.ceil(span);
    return html`<svg class="habit" viewBox="0 0 ${n} 40" preserveAspectRatio="none" aria-hidden="true">${Array.from({ length: n }, (_, i) => { const h = 38 * g.s.hours[localHour(g.t + i * HOUR, g.v.lon)] / most + 1; return html`<rect x="${i + .08}" width=".84" y="${(40 - h).toFixed(1)}" height="${h.toFixed(1)}"/>`; })}</svg>`;
  }
  const entries = () => g.log.map((l, i) => html`<li class="${l.decision}"><b>${money0(l.amount)}</b> ${l.category.toLowerCase()}<span>${l.decision === 'approve' ? `kept ${money0(l.kept)}` : l.decision === 'review' && !(g.over === 'caught' && !i) ? 'held' : 'refused'}, risk ${Math.round(l.score)}</span></li>`);

  function paint() {
    const { v } = g, first = v.holder.split(' ')[0], total = v.cats.reduce((a, b) => a + b, 0);
    fill(main, html`<div class="game"><section class="mine"><div class="plastic"><span class="chip"></span><b>${v.holder}</b><span>•••• •••• •••• ${v.last4}</span><span>Lives in ${v.city}, limit ${money0(v.limit)}</span></div>
        <div class="purse"><h1><span class="sr">In your pocket: </span><span id="pocket">${money0(g.pocket)}</span></h1><p id="status"></p><div class="time" role="img" id="time"><i></i></div></div>
        <ol class="log" id="log"></ol></section>
      <section class="slip order" id="order"><h2>What will you try?</h2>
        <div class="loot" role="group" aria-label="What to buy">${LOOT.map(([c, k]) => html`<button data-cat="${c}"><b>${c.split(' ')[0] === 'Gift' ? c : c.split(' ')[0]}</b><span>sells for ${Math.round(k * 100)}%</span><i style="--w:${Math.round(100 * v.cats[state.meta.categories.indexOf(c)] / Math.max(...v.cats))}%" title="${Math.round(100 * v.cats[state.meta.categories.indexOf(c)] / total)}% of ${first}'s payments"></i></button>`)}</div>
        <div class="loot where" role="group" aria-label="Where to buy">${places().map(([k, t, s]) => html`<button data-where="${k}"><b>${t}</b><span>${s}</span></button>`)}</div>
        <div class="dials"><label>How much <output id="amt"></output>${bell()}<input type="range" id="amount" min="0" max="100" step="0.5"></label>
          <label>When <output id="hr"></output><span id="hbars"></span><input type="range" id="wait" min="0" step="0.25"></label></div>
        <p class="tip">The shaded shapes are ${first}'s habits. Blend in, and the shoal stays close.</p>
        <div class="go"><button class="tagbtn" id="pay"></button><button class="ghost" id="peek"></button><button class="ghost" id="walk">Walk away</button></div>
        <div id="peeked" aria-live="polite"></div></section></div>`);
    refresh();
  }

  function refresh() {
    if (!allowed(order.cat, order.where)) order.where = order.cat === 'Digital goods' ? 'online' : 'near';
    const left = (g.end - g.t) / HOUR, slot = $('#wait'), h = localHour(at(), g.v.lon);
    $$('[data-cat]', main).forEach(b => b.setAttribute('aria-pressed', b.dataset.cat === order.cat));
    $$('[data-where]', main).forEach(b => { b.setAttribute('aria-pressed', b.dataset.where === order.where); b.disabled = !allowed(order.cat, b.dataset.where); });
    $('#amount').value = toSlide(order.amount); $('#amt').textContent = money0(order.amount);
    slot.max = Math.min(24, Math.floor(left * 4) / 4); slot.value = order.wait; order.wait = Math.max(+slot.value, .05); fill($('#hbars'), hours());
    const hrs = Math.floor(order.wait), min = Math.round(order.wait % 1 * 60);
    $('#hr').textContent = `${order.wait < .2 ? 'now' : `in ${[hrs && `${hrs} h`, min && `${min} min`].filter(Boolean).join(' ')}`}, ${pad(h)} their time`;
    $('#amount').setAttribute('aria-valuetext', $('#amt').textContent); slot.setAttribute('aria-valuetext', $('#hr').textContent);
    $('#pay').textContent = `Try ${money0(order.amount)}`; $('#peek').textContent = `Peek at the score, ${g.peeks} left`; $('#peek').disabled = !g.peeks; $('#walk').hidden = !g.pocket;
    $('#pocket').textContent = money0(g.pocket); $('#status').textContent = `${Math.round(left)} hours until the statement arrives.${g.holds ? ' The bank is already nervous: one more hold and the card is dead.' : ''}`;
    $('#time').setAttribute('aria-label', `${Math.round(left)} of 48 hours left`); $('#time i').style.width = `${left / 48 * 100}%`;
    fill($('#log'), entries());
  }

  function shout(text, tone) {
    const el = document.createElement('div'); el.className = `shout ${tone}`; el.textContent = text; main.append(el);
    const s = sea.screen(sea.at.x, sea.at.y, 3.6); el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; setTimeout(() => el.remove(), 1700);
  }

  function pay() {
    if (busyNow || g.over) return;
    busyNow = true; $('#pay').disabled = true;
    const t = attempt(), r = brain.judge(g.s, t), kept = r.decision === 'approve' ? t.amount * worth[t.category] : 0;
    // the shoal answers first: it parts by how much the payment stands out, then the verdict lands
    g.last = r; sea.gap = gap(); fill($('#peeked'), '');
    setTimeout(() => {
      busyNow = false; if (!main.isConnected || g.over) return;
      g.t = t.ts; g.log.unshift({ ...t, ...r, kept });
      const s = sea.screen(sea.at.x, sea.at.y, 0);
      if (r.decision === 'approve') { brain.update(g.s, t); g.pocket += kept; g.spent += t.amount; order.amount = Math.min(order.amount, Math.floor(top())); shout(`+${money0(kept)}`, 'good'); }
      else if (r.decision === 'review' && !g.holds) { g.holds = 1; brain.update(g.s, t); shout('Held', 'held'); sea.scatter(s.x, s.y, 5); }
      else return finish('caught', r, t);
      if (g.end - g.t < HOUR / 2) return finish('time');
      order.wait = Math.min(order.wait, (g.end - g.t) / HOUR); refresh(); $('#pay').disabled = false; $('#pay').focus({ preventScroll: true });
    }, sea.still ? 0 : 650);
  }

  function finish(how, r, t) {
    g.over = how; const got = how === 'caught' ? 0 : g.pocket, was = best(), { v } = g, first = v.holder.split(' ')[0]; keepBest(got); sea.gap = gap();
    if (how === 'caught') { shout('Frozen', 'bad'); const s = sea.screen(sea.at.x, sea.at.y, 3.6); sea.scatter(s.x, s.y, 16); const net = document.createElement('div'); net.className = 'trap'; net.style.left = `${s.x}px`; net.style.top = `${s.y}px`; main.append(net); }
    const bot = robot(brain, v, g.far, data.now), level = RANKS.findLastIndex(r => got >= r[0] * bot.got), rank = RANKS[level], next = RANKS[got ? level + 1 : 1];
    const tries = g.log.length, rule = r?.rules.filter(n => brain.rules.find(x => x.name === n)?.action !== 'approve'), close = g.log.reduce((a, l) => l.score > a.score ? l : a), said = `${tries} ${tries === 1 ? 'payment' : 'payments'}`;
    fill($('#order'), html`<h2>${how === 'caught' ? `Caught on payment ${tries}` : `You got away with ${money0(got)}`}</h2>
      <p>${how === 'caught' ? `${money(t.amount)} of ${t.category.toLowerCase()} was one too many. The card is frozen${g.pocket ? `, and the ${money0(g.pocket)} you had is clawed back` : ''}.` : how === 'time' ? `The statement reached ${first}, but you were done. That is ${Math.round(100 * got / v.limit)}% of the limit.` : `You walked off after ${said} with ${Math.round(100 * got / v.limit)}% of the limit, and ${first} hasn't noticed yet.`}</p>
      ${how === 'caught' ? html`<h3>What gave you away</h3>${scale(r.score)}${rule.length ? html`<p class="said t4">Rule: ${rule.join(', ')}</p>` : ''}${reasons(brain.explain(r.x), 5)}`
        : html`<h3>Your closest call</h3><p>${money0(close.amount)} of ${close.category.toLowerCase()} scored ${Math.round(close.score)}. The nets start at ${brain.thresholds.review}.</p>${reasons(brain.explain(close.x), 5)}`}
      ${best() ? html`<p class="record">${got ? `Rank: ${rank[1]}. ` : ''}${got > was ? 'New best.' : `Your best is ${money0(best())}.`}</p>` : ''}
      <p>A robot that can read the model's mind took ${money0(bot.got)} from this card in ${bot.n} payments.${next ? ` Take ${money0(Math.ceil(next[0] * bot.got))} and you are a ${next[1].toLowerCase()}.` : ' You are close.'}</p>
      <div class="go"><button class="tagbtn" id="again">Take another card</button><a class="ghost" href="#/judge">Switch sides and judge</a></div>`);
    $('#again').focus({ preventScroll: true }); if (!wide()) setTimeout(() => $('#again')?.closest('.order').scrollIntoView({ behavior: sea.still ? 'auto' : 'smooth', block: 'start' }), sea.still ? 0 : 1100);
    $('#pocket').textContent = money0(got); $('#status').textContent = how === 'caught' ? 'All of it taken back.' : 'Banked.'; fill($('#log'), entries());
  }

  main.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cat) order.cat = b.dataset.cat;
    if (b.dataset.where) order.where = b.dataset.where;
    if (b.dataset.cat || b.dataset.where) { refresh(); fill($('#peeked'), ''); }
    if (b.id === 'pay') pay();
    if (b.id === 'walk') finish('walk');
    if (b.id === 'again') { deal(); if (!wide()) scrollTo(0, 0); }
    if (b.id === 'peek') {
      g.peeks--; const r = brain.judge(g.s, attempt()), odd = brain.explain(r.x).features.filter(f => f.impact > 1).slice(0, 2); refresh();
      fill($('#peeked'), html`<p class="said ${r.decision === 'approve' ? '' : 't4'}">Risk ${Math.round(r.score)}: ${{ approve: 'it would go through', review: 'it would be held', decline: 'it would be refused' }[r.decision]}.</p>${odd.length ? html`<p>Standing out: ${odd.map(f => `${f.label.toLowerCase()} (${f.value})`).join(', ')}.</p>` : ''}`);
    }
  };
  main.oninput = e => { if (e.target.id === 'amount') order.amount = fromSlide(+e.target.value); if (e.target.id === 'wait') order.wait = +e.target.value; refresh(); fill($('#peeked'), ''); };
  addEventListener('resize', place);
  const open = shelter(() => $('.purse'));
  deal();
  return () => { open(); removeEventListener('resize', place); main.onclick = main.oninput = null; };
}
