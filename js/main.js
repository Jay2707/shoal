import { $, $$, api, bus, busy, emit, fill, html, state, toast } from './ui.js';
import { CAUGHT, CLEARED, HONEST, MISSED, Sea, WAITING } from './sea.js';
import { HEIGHT, LAND, WIDTH } from '../vendor/world.js';

export const OFFICE = [
  ['cases', 'Cases', 'Decide on flagged payments'], ['payments', 'Payments', 'Search every payment'], ['cards', 'Cards', 'Holders, habits, freezes'], ['rings', 'Rings', 'Cards that share a device'],
  ['rules', 'Rules', 'Write and backtest rules'], ['model', 'Model', 'Accuracy, cost, retraining'], ['score', 'Try a payment', 'Score one or a whole file'], ['log', 'Log', 'Who did what'],
];
/** The back office as tins on a shelf. notes replaces a tin's small print with a live figure. */
export const shelf = notes => html`<div class="shelf">${OFFICE.map(([k, t, s], i) => html`<a class="can c${i % 4}" href="#/${k}"><span class="lid" aria-hidden="true"></span><b>${t}</b><span>${notes?.[k] || s}</span></a>`)}</div>`;
const PLAY = { home: 'Shoal', steal: 'Be the thief', judge: 'Judge', office: 'Back office' };
const app = $('#app');
let leave = null, source = null, turn = 0, signedOut = false;

export const sea = new Sea($('#sea'));
const params = new URLSearchParams(location.search), asked = +params.get('fish') || 0;
sea.fixed = asked > 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let still = null;
try { still = localStorage.getItem('shoal-still'); } catch {}
sea.still = still ? still === 'yes' : calm.matches;
export function setStill(on) { sea.still = on; sea.dirty = true; document.documentElement.classList.toggle('still', on); try { localStorage.setItem('shoal-still', on ? 'yes' : 'no'); } catch {} }
document.documentElement.classList.toggle('still', sea.still);

/** Put the sea into a scene. deep: dark water, so words on it turn light. */
export function scene(form, mood, deep, at) {
  Object.assign(sea, { form, at, avoid: [], focus: null }); sea.mood(mood);
  document.body.classList.toggle('deep', deep); document.body.dataset.form = form;
}
export const wide = () => innerWidth >= 860;
/** Fish swim round this element while its page is open. Returns the undo. */
export function shelter(find) {
  const keep = () => { const r = find()?.getBoundingClientRect(); sea.avoid = r && r.bottom > 0 ? [{ x: -40, y: r.y, w: r.right + 40, h: r.height }] : []; };
  sea.frames.add(keep); return () => { sea.frames.delete(keep); sea.avoid = []; };
}

let shoalData = null;
/** Seven days of payments from the server, turned into fish. */
export async function shoal(fresh) {
  if (shoalData && !fresh) return shoalData;
  const d = await api('shoal'), [id, ts, city, home, hour, cat, channel, amount, score, tone] = d.fish;
  const fish = id.map((v, i) => ({ id: v, ts: d.since + ts[i], city: city[i], home: home[i], lat: d.cities[city[i]][1], lon: d.cities[city[i]][2], hour: hour[i], category: cat[i], channel: channel[i], amount: amount[i], score: score[i], tone: tone[i] }));
  sea.load(fish, asked || (wide() ? 16000 : 5000));
  return shoalData = { ...d, fish };
}

function floorMap() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
  const x = c.getContext('2d'); x.scale(2048 / WIDTH, 1024 / HEIGHT); x.fill(new Path2D(LAND)); sea.land(c);
}

function signIn(message = '', demo = false) {
  source?.close(); source = null; leave?.(); leave = null; shoalData = null; state.meta = null;
  document.title = 'Sign in · Shoal';
  sea.load(Array.from({ length: 2500 }, (_, i) => ({ id: -i, tone: HONEST, hour: i % 24, city: 0, lat: 0, lon: 0, score: 0 })));
  scene('shoal', 'noon', false, wide() ? { x: 1.6, y: 0, s: 1 } : { x: 0, y: 2.4, s: .7 });
  fill(app, html`<main class="gate"><h1 class="logo">Shoal</h1><p>Card fraud detection you can swim through.</p>
    <form><label class="field">Name<input id="name" name="name" autocomplete="username" required value="${demo ? 'admin' : ''}"></label>
    <label class="field">Password<input id="password" name="password" type="password" autocomplete="current-password" required value="${demo ? 'shoal-admin' : ''}"></label>
    <p class="error" role="alert">${message}</p><button class="tagbtn">Sign in</button></form>
    ${demo && html`<p class="small">Demo server, simulated payments. Use <b>admin</b> / shoal-admin, or <b>analyst</b> / shoal-analyst for the view without admin rights.</p>`}</main>`);
  leave = shelter(() => $('.gate'));
  $('form').onsubmit = async e => {
    e.preventDefault();
    const b = $('.tagbtn');
    b.disabled = true;
    try { await api('login', Object.fromEntries(new FormData(e.target))); signedOut = false; await start(); } catch (err) { $('.error').textContent = err.message; b.disabled = false; }
  };
}

function shell() {
  const { user } = state.meta;
  fill(app, html`<header class="top"><a class="logo" href="#/" aria-label="Shoal, home"><img src="icon.svg" alt="" width="34" height="34">Shoal</a>
    <nav aria-label="Main"><a href="#/steal" data-nav="steal">Be the thief</a><a href="#/judge" data-nav="judge">Judge <span class="badge" id="queue" hidden></span></a><a href="#/office" data-nav="office">Back office</a></nav>
    <details class="menu"><summary aria-label="Settings"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="19" cy="12" r="2.2"/></svg></summary>
      <ul><li><button id="still"></button></li><li><button id="theme">Light or dark office</button></li><li><button id="signout">Sign out ${user.name}</button></li></ul></details></header>
    <main id="main" tabindex="-1"></main>`);
  const label = () => { $('#still').textContent = sea.still ? 'Let the sea move' : 'Hold the sea still'; };
  label();
  $('#still').onclick = () => { setStill(!sea.still); label(); };
  $('#theme').onclick = () => {
    const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('shoal-theme', root.dataset.theme); } catch {}
    emit('theme');
  };
  $('#signout').onclick = e => busy(e.target, async () => { await api('logout', {}); signedOut = true; history.replaceState(null, '', location.pathname + location.search); signIn('', (await api('health')).demo); });
}

export async function refreshQueue() {
  const { counts } = await api('cases?status=open').catch(() => ({ counts: {} })), n = (counts.open || 0) + (counts.investigating || 0), el = $('#queue');
  if (el) { el.textContent = n; el.hidden = !n; el.title = `${n} waiting`; }
  return n;
}

function listen() {
  source = new EventSource('api/stream');
  for (const type of ['clock', 'txn']) source.addEventListener(type, e => {
    const data = JSON.parse(e.data);
    if (type === 'clock') {
      const was = state.clock;
      state.clock = data;
      if (was?.training === 'running' && data.training !== 'running') { toast(data.training ? `Training ${data.training}` : 'Challenger model is ready to compare.', !!data.training); emit('trained'); }
    } else arrive(data);
    emit(type, data);
  });
  // EventSource reconnects by itself unless the server refused it, which means the session has gone
  source.onerror = () => source?.readyState === EventSource.CLOSED && api('meta').catch(() => {});
}

/** A live payment joins the sea. Flagged ones stay yellow until somebody decides. */
function arrive(t) {
  if (!shoalData) return;
  const at = shoalData.cities.findIndex(c => c[0] === t.city), hour = ((Math.floor(t.ts / 3600 + Math.round(t.lon / 15)) % 24) + 24) % 24;
  t.fish = sea.add({ id: t.id, ts: t.ts, city: at, home: at, lat: t.lat, lon: t.lon, hour, category: state.meta.categories.indexOf(t.category), channel: state.meta.channels.indexOf(t.channel), amount: t.amount, score: t.score, tone: t.decision === 'approve' ? HONEST : WAITING });
}
/** Colour a decided case's payments by what they turned out to be. */
export function settle(txns) {
  for (const t of txns) { const i = sea.byId?.get(t.id); if (i != null && t.truth != null) sea.set(i, t.truth ? t.decision === 'approve' ? MISSED : CAUGHT : CLEARED); }
}

export const go = path => { location.hash = `#/${path}`; };

async function route() {
  if (!state.meta) return;
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?'), [page, id] = path.split('/');
  const tool = OFFICE.find(p => p[0] === page), name = tool ? page : PLAY[page] ? page : 'home', mine = ++turn;
  $$('[data-nav]').forEach(a => (tool ? 'office' : name) === a.dataset.nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('.menu').open = false;
  document.body.dataset.view = name;
  document.title = name === 'home' ? 'Shoal' : `${tool?.[1] || PLAY[name]} · Shoal`;
  const main = $('#main'), same = main.dataset.view === name;
  try {
    const view = await import(`./views/${name}.js`);
    if (mine !== turn) return;
    if (same && view.update && await view.update(id, new URLSearchParams(query))) return;
    leave?.(); leave = null;
    main.dataset.view = name; main.className = tool ? 'tool' : 'play';
    const el = document.createElement('div');
    if (tool) {
      fill(main, html`<div class="sheet"><nav class="tabs" aria-label="Back office">${OFFICE.map(([k, t]) => html`<a href="#/${k}" ${k === name ? html`aria-current="page"` : ''}>${t}</a>`)}</nav></div>`);
      $('.sheet', main).append(el);
      const nav = $('.tabs'), on = $('[aria-current]', nav); nav.scrollTo({ left: on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2 });
      officeSea();
    } else main.replaceChildren(el);
    const done = await view.default(el, id, new URLSearchParams(query));
    if (mine === turn) { leave = done; if (!same) { scrollTo(0, 0); main.focus({ preventScroll: true }); } } else done?.();
  } catch (e) {
    if (mine !== turn || !state.meta) return;
    console.error(e);
    fill(main, html`<div class="slip oops"><h1>This page didn't load</h1><p>${e.message}</p><button class="tagbtn" id="retry">Try again</button></div>`);
    delete main.dataset.view;
    $('#retry').onclick = route;
  }
}
export function officeSea() {
  const t = document.documentElement.dataset.theme, dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  scene('band', dark ? 'night' : 'noon', dark, { x: 0, y: 0, s: 1 });
}

async function start() {
  state.meta = await api('meta');
  state.clock = state.meta.clock;
  shell(); await shoal(true); listen(); refreshQueue();
  await route();
}

bus.addEventListener('signed-out', () => { if (state.meta) signIn('Your session has ended. Sign in again.'); });
bus.addEventListener('txn', e => e.detail.case_id && refreshQueue());
bus.addEventListener('queue', refreshQueue);
bus.addEventListener('theme', () => document.body.dataset.form === 'band' && officeSea());
addEventListener('hashchange', route);
addEventListener('click', e => { const m = $('.menu[open]'); if (m && !m.contains(e.target)) m.open = false; });
addEventListener('pointermove', e => { if (e.pointerType === 'mouse') sea.pointer = { x: e.clientX, y: e.clientY }; sea.aim = [(e.clientX / innerWidth - .5) * .16, (e.clientY / innerHeight - .5) * .1]; }, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { sea.pointer = null; });

floorMap();
start().catch(async first => {
  const health = await api('health').catch(() => null);
  if (!health) { fill(app, html`<main class="gate"><h1 class="logo">Shoal</h1><p>${first.message}</p></main>`); return; }
  // the demo's passwords are printed on its own sign-in page, so walk visitors straight in
  if (health.demo && !signedOut) try { await api('login', { name: 'admin', password: 'shoal-admin' }); return await start(); } catch {}
  signIn('', health.demo);
});
