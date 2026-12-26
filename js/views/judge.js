import { $, api, busy, channelName, emit, fill, html, int, money, money0, plural, reasons, scale, state, when } from '../ui.js';
import { scene, sea, settle, shelter, shoal, wide } from '../main.js';
import { CAUGHT, CLEARED, WAITING } from '../sea.js';
import { kmBetween, localHour } from '../brain.js';

const FISH = 'M0 7C6 0 20 0 29 6l8-6-2.5 8L37 15l-8-5C20 15 6 14 0 7Z', TIN = 12, BLANK = { you: 0, model: 0, of: 0, tin: 0, run: 0 };
const stored = () => { try { return { ...BLANK, ...JSON.parse(localStorage.getItem('shoal-judge')) }; } catch { return { ...BLANK }; } };
const store = t => { try { localStorage.setItem('shoal-judge', JSON.stringify(t)); } catch {} };

/** The reward: every thief you call correctly goes in the tin. */
const tin = n => { const full = n && n % TIN === 0 ? TIN : n % TIN; return html`<div class="sardines" role="img" aria-label="${full} of ${TIN} thieves in this tin"><svg viewBox="0 0 236 128"><rect class="rim" x="3" y="3" width="230" height="122" rx="38"/><rect class="oil" x="13" y="13" width="210" height="102" rx="29"/>
  ${Array.from({ length: TIN }, (_, i) => html`<g class="${i < full ? 'in' : ''}" transform="translate(${32 + i * 15.6} ${i % 2 ? 102 : 26}) rotate(${i % 2 ? -90 : 90}) scale(2.05 1) translate(0 -7)"><path d="${FISH}"/><circle cx="5" cy="6" r="1"/></g>`)}</svg></div>`; };

export default async function (main, id) {
  await shoal();
  let list = (await api('cases?status=active')).rows, now = null, done = false, tally = stored(), turn = 0;

  const place = () => {
    const i = now && !done ? sea.byId.get(now.t.id) : sea.focus?.i, big = wide(), p = big ? sea.world(innerWidth * .27, innerHeight * .36, 2.5) : { x: 0, y: sea.world(0, 200, 2.5).y }; scene('line', done === 'fraud' ? 'dusk' : done ? 'noon' : 'dawn', done === 'fraud', { ...p, s: 1 });
    if (i != null) sea.focus = { i, ...p, z: 2.5, size: big ? 3.3 : 1.5, face: 1 };
  };

  async function show(caseId) {
    const mine = ++turn; done = false;
    if (!caseId) { now = null; sea.focus = null; scene('shoal', 'noon', false, { x: 0, y: 1, s: 1 }); fill(main, html`<div class="slip oops"><h1>The queue is empty</h1><p>Every stopped payment has a verdict. Release some thieves and new ones will turn up here.</p><a class="tagbtn" href="#/">Back to the shoal</a></div>`); return; }
    const d = await api(`cases/${caseId}`), card = await api(`cards/${d.case.card_id}`); if (mine !== turn) return;
    now = { ...d, card, t: d.txns.reduce((a, t) => t.score > a.score ? t : a) };
    if (!sea.byId.has(now.t.id)) { const c = state.meta.cities.indexOf(now.t.city); sea.add({ id: now.t.id, ts: now.t.ts, city: c, home: c, lat: now.t.lat, lon: now.t.lon, hour: 0, category: 0, channel: 0, amount: now.t.amount, score: now.t.score, tone: WAITING }); }
    place(); paint();
  }

  const feature = n => now.t.explain.features.find(f => f.name === n)?.value;
  function evidence() {
    const { t, home, card } = now, p = card.profile, hour = localHour(t.ts, t.lon), most = Math.max(...p.hours, 1), km = Math.round(kmBetween(home.lat, home.lon, t.lat, t.lon)), n = Math.max(p.txns, 1);
    const past = card.txns.filter(x => x.id !== t.id && x.case_id !== now.case.id).map(x => x.amount), hi = Math.log(Math.max(t.amount, ...past, 60) * 1.25), x = a => Math.max(1.5, Math.min(98.5, 100 * Math.log(Math.max(a, 1)) / hi));
    const what = t.category.toLowerCase(), cat = p.categories.find(c => c[0] === t.category), dev = feature('device_age_h'), others = new Set(now.linked.map(l => l.id)).size, usual = (p.hours[(hour + 23) % 24] + p.hours[hour] + p.hours[(hour + 1) % 24]) / n;
    return html`<div class="ev"><h3>${String(hour).padStart(2, '0')}:00, ${usual < .03 ? 'when this card is almost never used' : usual < .1 ? 'an odd hour for this card' : 'a normal hour for this card'}</h3>
        <svg viewBox="0 0 240 46" preserveAspectRatio="none" aria-hidden="true">${p.hours.map((v, h) => html`<rect class="${h === hour ? 'on' : ''}" x="${h * 10 + 1}" width="8" y="${(44 - 40 * v / most).toFixed(1)}" height="${(40 * v / most + 2).toFixed(1)}"/>`)}</svg></div>
      <div class="ev"><h3>${money(t.amount)}, against ${money0(p.typical)} typically</h3><div class="dots" aria-hidden="true">${past.slice(0, 36).map(a => html`<i style="left:${x(a).toFixed(1)}%"></i>`)}<i class="on" style="left:${x(t.amount).toFixed(1)}%"></i></div></div>
      <div class="ev"><h3>${km < 60 ? `In ${t.city}, where the owner lives` : `${int(km)} km from home`}</h3>${km >= 60 ? html`<div class="trip" aria-hidden="true"><i></i><span>${home.city}</span><b style="flex:${Math.max(.12, Math.min(1, km / 12000)).toFixed(2)}"></b><i class="on"></i><span>${t.city}</span></div>` : ''}</div>
      <ul class="facts2"><li>${cat ? `${Math.round(100 * cat[1] / n)}% of this card's payments are for ${what}` : `This card rarely buys ${what}`}</li>
        <li>${t.channel === 'online' ? `Online, from a device ${dev === 'new' ? 'never seen before' : dev === '30 days or more' ? 'the card has used for over a month' : `first seen ${dev} earlier`}` : `Paid in person, ${channelName[t.channel].toLowerCase()}`}</li>
        ${t.cvv_ok ? '' : html`<li>The security code was wrong</li>`}${others ? html`<li>The same device used ${plural(others, 'other card')}</li>` : ''}${now.txns.length > 1 ? html`<li>${now.txns.length} payments were stopped on this card, ${money0(now.case.exposure)} in all</li>` : ''}</ul>`;
  }
  const score = () => html`<p class="tally">You ${tally.you} of ${tally.of}. The model ${tally.model} of ${tally.of}.${tally.run > 2 ? ` ${tally.run} right in a row.` : ''}</p>`;

  function paint() {
    const { t, case: k } = now, left = list.filter(c => c.id !== k.id).length;
    fill(main, html`<div class="bench2"><section class="suspect" id="suspect"><p class="count">${left ? `${left} more waiting` : 'The last one waiting'}</p><h1>${money(t.amount)}</h1><p><b>${t.merchant}</b>, ${t.city}<br>${k.holder}'s card, ${when(t.ts)} UTC</p>${tally.of ? score() : html`<p class="tally">The model stopped this one. Is it right?</p>`}${tin(tally.tin)}</section>
      <section class="slip case2" id="side"><h2>Does this look like ${k.holder.split(' ')[0]}?</h2>${evidence()}
        <div class="calls"><button class="owner" data-call="legit">It's the owner</button><button class="thief" data-call="fraud">It's a thief</button></div><p class="fine2">Your verdict counts: a thief's card is frozen, an owner's is left alone.</p></section></div>`);
  }

  async function call(verdict, button) {
    if (!now || done) return;
    await busy(button, async () => {
      const k = now.case.id; await api(`cases/${k}`, { action: verdict });
      const d = await api(`cases/${k}`), t = d.txns.find(x => x.id === now.t.id), known = t.truth != null, theft = t.truth === 1, right = known && theft === (verdict === 'fraud'), modelSays = t.score >= 62 /* even odds on the score's scale */, modelRight = known && modelSays === theft;
      const run = tally.run, count = by => { if (known) { tally = { you: tally.you + by * right, model: tally.model + by * modelRight, of: tally.of + by, tin: tally.tin + by * (right && theft), run: by < 0 ? run : right ? run + 1 : 0 }; store(tally); } };
      count(1); list = list.filter(c => c.id !== k); emit('queue'); settle(d.txns); now.t = t; done = theft ? 'fraud' : 'legit'; const i = sea.byId.get(t.id); if (i != null && known) sea.set(i, theft ? CAUGHT : CLEARED);
      place(); if (theft && sea.focus) { const s = sea.whereIs(sea.focus.i); sea.scatter(s.x, s.y, 8); }
      fill($('#suspect'), html`<p class="count">${list.length ? `${list.length} more waiting` : 'That was the last one'}</p><h1>${known ? theft ? 'A thief' : 'The owner' : 'Noted'}</h1><p>${known ? theft ? `Kind of theft: ${t.scenario.toLowerCase()}.` : 'An honest payment that only looked strange.' : 'This payment came in from outside, so nobody knows the answer.'}</p>${score()}${tin(tally.tin)}`);
      fill($('#side'), html`<h2>${!known ? 'Verdict saved' : right ? theft ? 'Into the tin' : 'Good call' : theft ? 'That one got away' : 'You froze an honest card'}</h2>
        <p>The model gave it ${Math.round(t.score)} of 100, so its bet was ${modelSays ? 'a thief' : 'the owner, though worth asking'}. ${known ? modelRight ? 'It was right.' : 'It was wrong.' : ''}</p>${scale(t.score)}<h3>What the model weighed</h3>${reasons(t.explain, 5)}
        <div class="go"><button class="tagbtn" id="next">${list.length ? 'Next fish' : 'Finish'}</button><button class="ghost" id="undo">Undo</button><a class="ghost" href="#/cases/${k}">Case file</a></div>`);
      $('#next').focus({ preventScroll: true }); if (!wide()) scrollTo({ top: 0, behavior: sea.still ? 'auto' : 'smooth' });
      $('#undo').onclick = e => busy(e.target, async () => {
        await api(`cases/${k}`, { action: 'reopen' }); count(-1); d.txns.forEach(x => { const j = sea.byId.get(x.id); if (j != null) sea.set(j, WAITING); });
        emit('queue'); list = (await api('cases?status=active')).rows; await show(k);
      });
    });
  }

  main.onclick = e => { const b = e.target.closest('button'); if (b?.dataset.call) call(b.dataset.call, b); if (b?.id === 'next') show(list[0]?.id); };
  const keys = e => { if (e.target.closest('input,textarea,select,dialog') || e.metaKey || e.ctrlKey || e.altKey) return; const c = { ArrowLeft: 'legit', ArrowRight: 'fraud' }[e.key]; if (c && now && !done) { e.preventDefault(); call(c, $(`[data-call=${c}]`)); } };
  addEventListener('keydown', keys); addEventListener('resize', place);
  const open = shelter(() => $('#suspect'));
  await show(+id || list[0]?.id);
  return () => { open(); removeEventListener('keydown', keys); removeEventListener('resize', place); main.onclick = null; turn++; };
}
