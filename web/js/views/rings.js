import { $, $$, ago, api, busy, emit, fill, html, money0, plural, toast } from '../ui.js';
import { go } from '../main.js';

const W = 860, H = 440;
let list = [], picked = 0;

export default async function (main) {
  list = await api('rings');
  picked = 0;
  if (!list.length) return void fill(main, html`<section class="band paper"><h1>Rings</h1></section><div class="empty"><strong>No linked cards</strong><p>When one device pays with three or more cards and any of it is flagged, the group appears here.</p></div>`);
  fill(main, html`<section class="band paper"><h1>${plural(list.length, 'group')} of cards linked by device</h1><p class="dim" style="margin-top:8px">Each group shares devices across at least three cards, with flagged spending in the last 21 days. IP addresses are left out: phone networks give strangers the same one.</p></section>
    <section class="rings" style="border-top:1px solid var(--line-2)"><div class="pick band paper" style="padding:0">${list.map((r, i) => html`<button data-ring="${i}"><b>${plural(r.cards.length, 'card')} on ${plural(r.devices.length, 'device')}</b><span class="small dim">${money0(r.amount)} on flagged links, ${ago(r.last)}</span></button>`)}</div>
    <div class="band" id="ring"></div></section>`);
  draw();
  main.onclick = e => {
    const b = e.target.closest('[data-ring]'), row = e.target.closest('[data-go]');
    if (b) { picked = +b.dataset.ring; draw(); }
    if (row && !e.target.closest('a')) go(row.dataset.go);
    if (e.target.id === 'freeze') freeze(e.target);
  };
  return () => { main.onclick = null; };
}

function freeze(button) {
  const live = list[picked].cards.filter(c => !c.frozen);
  if (!confirm(`Freeze ${plural(live.length, 'card')}? Their holders can't pay until you unfreeze them.`)) return;
  busy(button, async () => {
    for (const c of live) { await api(`cards/${c.id}/freeze`, { frozen: true }); c.frozen = 1; }
    toast(`${plural(live.length, 'card')} frozen.`);
    emit('queue');
    draw();
  });
}

function draw() {
  const r = list[picked];
  $$('[data-ring]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.ring === picked));
  const nodes = new Map();
  r.devices.forEach(d => nodes.set(d.id, { ...d, kind: 'dev', bad: r.edges.some(e => e.device === d.id && e.flagged) }));
  r.cards.forEach(c => nodes.set(c.id, { ...c, kind: 'card', bad: r.edges.some(e => e.card_id === c.id && e.flagged) }));
  const N = [...nodes.values()], links = r.edges.map(e => ({ a: nodes.get(e.device), b: nodes.get(e.card_id), e }));
  layout(N, links);
  const active = r.cards.filter(c => !c.frozen).length;
  fill($('#ring'), html`<div class="head" style="margin-bottom:14px"><div><h2>${plural(r.cards.length, 'card')}, ${plural(r.flagged, 'flagged payment')}</h2><p>Red lines carried flagged payments. Drag anything to untangle it; select a card to open it.</p></div>
      ${active ? html`<button class="btn hazard" id="freeze">Freeze ${active === r.cards.length ? 'all' : 'the other'} ${plural(active, 'card')}</button>` : html`<span class="tag clear">All cards are frozen</span>`}</div>
    <div class="scroll"><svg class="net" viewBox="0 0 ${W} ${H}" role="group" aria-label="Cards and the devices that paid with them"><g class="ls">${links.map((l, i) => html`<line data-l="${i}" class="${l.e.flagged ? 'bad' : ''}"/>`)}</g>
      ${N.map((n, i) => html`<g class="n ${n.kind === 'dev' ? 'dev' : ''} ${n.bad ? 'bad' : ''}" data-n="${i}" ${n.kind === 'card' ? html`tabindex="0" role="link"` : ''}>
        ${n.kind === 'dev' ? html`<circle r="19"/><path d="M-6-10H6V10H-6ZM-1.5 6.5H1.5"/><text y="36">${n.id.slice(4)}${n.blocked ? ' (blocked)' : ''}</text>` : html`<rect x="-52" y="-19" width="104" height="38" rx="6"/><text y="-2">${n.holder.split(' ')[0]} •• ${n.last4}</text><text y="12" style="font-weight:400;font-size:11.5px">${n.frozen ? 'frozen' : n.city}</text>`}</g>`)}</svg></div>
    <div class="scroll" style="margin-top:18px"><table><thead><tr><th>Card</th><th>Device</th><th class="r">Payments</th><th class="r">Flagged</th><th class="r">Spent</th><th>Last used</th></tr></thead><tbody>
      ${[...r.edges].sort((a, b) => b.flagged - a.flagged).map(e => { const c = nodes.get(e.card_id); return html`<tr data-go="cards/${c.id}"><td class="nw"><a href="#/cards/${c.id}">${c.holder} •• ${c.last4}</a></td><td class="num">${e.device}</td><td class="r">${e.n}</td><td class="r">${e.flagged}</td><td class="r">${money0(e.amount)}</td><td class="nw">${ago(e.last)}</td></tr>`; })}</tbody></table></div>`);
  const svg = $('.net'), gs = $$('.n', svg), ls = $$('line', svg);
  const place = () => {
    N.forEach((n, i) => gs[i].setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`));
    links.forEach((l, i) => { for (const [k, v] of [['x1', l.a.x], ['y1', l.a.y], ['x2', l.b.x], ['y2', l.b.y]]) ls[i].setAttribute(k, v.toFixed(1)); });
  };
  place();
  let held = null, moved = 0;
  const at = e => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()); return p; };
  svg.onpointerdown = e => { const g = e.target.closest('.n'); if (g) { held = N[g.dataset.n]; moved = 0; svg.setPointerCapture(e.pointerId); } };
  svg.onpointermove = e => { if (!held) return; const p = at(e); moved += Math.abs(p.x - held.x) + Math.abs(p.y - held.y); if (moved > 4) { held.x = Math.max(56, Math.min(W - 56, p.x)); held.y = Math.max(24, Math.min(H - 40, p.y)); place(); } };
  svg.onpointerup = () => { if (held && moved <= 4 && held.kind === 'card') go(`cards/${held.id}`); held = null; };
  svg.onpointercancel = () => { held = null; };
  svg.onkeydown = e => { const n = N[e.target.closest('.n')?.dataset.n]; if (e.key === 'Enter' && n?.kind === 'card') go(`cards/${n.id}`); };
}

/** Plain force layout: links pull, everything else pushes, 400 rounds. Groups are small, so all pairs is fine. */
function layout(N, links) {
  N.forEach((n, i) => { const a = i * 2.399963, d = n.kind === 'dev' ? 60 : 200; n.x = W / 2 + d * Math.cos(a); n.y = H / 2 + d * .7 * Math.sin(a); });
  for (let k = 0; k < 400; k++) {
    const heat = 1 - k / 400;
    N.forEach(n => { n.dx = (W / 2 - n.x) * .012; n.dy = (H / 2 - n.y) * .022; });
    for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
      const a = N[i], b = N[j], dx = (a.x - b.x) || .1, dy = ((a.y - b.y) || .1) * 1.9, d2 = Math.max(100, dx * dx + dy * dy), f = 26000 / d2, d = Math.sqrt(d2);
      a.dx += dx / d * f; a.dy += dy / d * f; b.dx -= dx / d * f; b.dy -= dy / d * f;
    }
    links.forEach(({ a, b }) => { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - 150) * .06; a.dx += dx / d * f; a.dy += dy / d * f; b.dx -= dx / d * f; b.dy -= dy / d * f; });
    N.forEach(n => { const s = Math.min(1, 24 * heat / (Math.hypot(n.dx, n.dy) || 1)); n.x += n.dx * s; n.y += n.dy * s; });
  }
  for (const [k, lo, hi] of [['x', 90, W - 90], ['y', 44, H - 60]]) {  // stretch to use the whole sheet
    const v = N.map(n => n[k]), a = Math.min(...v), b = Math.max(...v);
    N.forEach(n => { n[k] = b > a ? lo + (n[k] - a) / (b - a) * (hi - lo) : (lo + hi) / 2; });
  }
}
