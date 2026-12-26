// Small SVG charts. Each one redraws to its own width, has a hover readout and carries its numbers as a table.
import { html, fill, $, int } from './ui.js';

const tip = $('#tip');
export function showTip(e, content) {
  fill(tip, content);
  tip.hidden = false;
  const r = tip.getBoundingClientRect(), pad = 14;
  tip.style.left = `${Math.min(Math.max(8, e.clientX + pad), innerWidth - r.width - 8)}px`;
  tip.style.top = `${e.clientY + r.height + pad > innerHeight ? e.clientY - r.height - pad : e.clientY + pad}px`;
}
export const hideTip = () => { tip.hidden = true; };
addEventListener('scroll', hideTip, true);
addEventListener('hashchange', hideTip);

export const legend = (keys, line) => html`<div class="legend">${keys.map(k => html`<span><i class="${line ? 'ln' : ''}" style="--c:${k.color}"></i>${k.label}</span>`)}</div>`;
export const figure = (title, note, inner, heads, rows) => html`<figure><figcaption><h2>${title}</h2>${note && html`<p>${note}</p>`}</figcaption>${inner}
  ${rows && html`<details class="data"><summary>Show the numbers</summary><div><table><thead><tr>${heads.map(h => html`<th>${h}</th>`)}</tr></thead>
  <tbody>${rows.map(r => html`<tr>${r.map(c => html`<td class="num">${c}</td>`)}</tr>`)}</tbody></table></div></details>`}</figure>`;

function sized(el, height, draw) {
  const paint = () => { const w = el.clientWidth; if (w) { fill(el, html`<svg viewBox="0 0 ${w} ${height}" height="${height}" role="img" aria-label="${el.getAttribute('aria-label') || ''}">${draw(w, height)}</svg>`); } };
  if (el._sized) el._sized.disconnect();
  el._sized = new ResizeObserver(paint);
  el._sized.observe(el);
  paint();
}

export function ticks(max, n = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw * .999);
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => +(i * step).toPrecision(6));
}

const top = (x, y, w, h, r = 4) => { r = Math.min(r, w / 2, h); return `M${x} ${y + h}V${y + r}q0 ${-r} ${r} ${-r}H${x + w - r}q${r} 0 ${r} ${r}V${y + h}Z`; };

/** Stacked columns. rows: data objects; keys: [{key,label,color}] bottom to top. */
export function columns(el, rows, keys, { x, title, height = 220, y = int, tick = () => true }) {
  const max = Math.max(1, ...rows.map(r => keys.reduce((a, k) => a + r[k.key], 0)));
  const marks = ticks(max), hi = marks.at(-1), L = 8 + 7.5 * Math.max(...marks.map(m => y(m).length)), B = 24, T = 8;
  sized(el, height, w => {
    const step = (w - L) / rows.length, bw = Math.min(24, step - 2), Y = v => T + (height - T - B) * (1 - v / hi);
    const can = rows.map((r, i) => i).filter(i => tick(rows[i])), every = Math.ceil(can.length / Math.max(2, Math.floor((w - L) / 74)));
    return html`<g class="axis">${marks.map(m => html`<line x1="${L}" x2="${w}" y1="${Y(m)}" y2="${Y(m)}"/><text x="${L - 8}" y="${Y(m) + 4}" text-anchor="end">${y(m)}</text>`)}
      ${can.filter((_, n) => n % every === 0).map(i => html`<text x="${L + step * (i + .5)}" y="${height - 6}" text-anchor="middle">${x(rows[i])}</text>`)}</g>
      ${rows.map((r, i) => {
        let at = Y(0);
        const live = keys.filter(k => r[k.key] > 0);
        return live.map((k, j) => {
          const h = Math.max(1, Y(0) - Y(r[k.key])), gap = j ? 2 : 0;
          at -= h;
          const X = L + step * i + (step - bw) / 2, H = Math.max(1, h - gap);
          return html`<path d="${j === live.length - 1 ? top(X, at, bw, H) : `M${X} ${at + H}V${at}H${X + bw}V${at + H}Z`}" fill="${k.color}"/>`;
        });
      })}
      ${rows.map((_, i) => html`<rect data-i="${i}" x="${L + step * i}" y="0" width="${step}" height="${height - B}" fill="transparent"/>`)}`;
  });
  hover(el, i => html`<div>${title(rows[i])}</div>${[...keys].reverse().map(k => html`<div><i style="--c:${k.color}"></i><b>${y(rows[i][k.key])}</b> ${k.label}</div>`)}`);
}

function hover(el, content) {
  el.onpointermove = e => { const i = e.target.dataset?.i; i == null ? hideTip() : showTip(e, content(+i)); };
  el.onpointerleave = hideTip;
}

/** Lines over a shared x. series: [{label,color,points:[[x,y]]}]; refs: [{x,label}] vertical, or diagonal:true. */
export function lines(el, series, { xMax = 1, yMax = 1, xLabel, yLabel, x = v => v, y = v => v, height = 260, diagonal, refs = [], dots } = {}) {
  const L = 44, B = 40, T = 10, R = 10, xm = ticks(xMax, 4), ym = ticks(yMax, 4);
  sized(el, height, w => {
    const X = v => L + (w - L - R) * v / xMax, Y = v => T + (height - T - B) * (1 - v / yMax);
    el._x = px => (px - L) / (w - L - R) * xMax;
    return html`<g class="axis">${ym.filter(m => m <= yMax * 1.001).map(m => html`<line x1="${L}" x2="${w - R}" y1="${Y(m)}" y2="${Y(m)}"/><text x="${L - 8}" y="${Y(m) + 4}" text-anchor="end">${y(m)}</text>`)}
      ${xm.filter(m => m <= xMax * 1.001).map(m => html`<text x="${X(m)}" y="${height - 22}" text-anchor="middle">${x(m)}</text>`)}</g>
      <text class="lab" x="${L}" y="${height - 4}">${xLabel}</text>
      ${diagonal && html`<path d="M${X(0)} ${Y(0)}L${X(xMax)} ${Y(yMax)}" stroke="var(--ink-2)" stroke-width="1.5" stroke-dasharray="6 4" fill="none"/>`}
      ${refs.map(r => html`<path d="M${X(r.x)} ${T}V${Y(0)}" stroke="var(--ink-2)" stroke-width="1.5" stroke-dasharray="6 4"/><text class="lab" x="${X(r.x) + 5}" y="${T + 11}">${r.label}</text>`)}
      ${series.map(s => html`<path d="${s.points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        ${dots && s.points.map(p => html`<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4.5" fill="${s.color}" stroke="var(--paper)" stroke-width="2"/>`)}`)}
      <path class="cross" d="" data-h="${Y(0)}" stroke="var(--ink-2)"/><rect x="${L}" y="0" width="${w - L - R}" height="${height - B}" fill="transparent"/>`;
  });
  el.onpointermove = e => {
    const box = el.getBoundingClientRect(), at = el._x(e.clientX - box.left);
    if (at < 0 || at > xMax) return el.onpointerleave();
    const near = series.map(s => s.points.reduce((a, p) => Math.abs(p[0] - at) < Math.abs(a[0] - at) ? p : a));
    $('.cross', el)?.setAttribute('d', `M${e.clientX - box.left} ${T}V${height - B}`);
    showTip(e, html`<div>${xLabel} ${x(near[0][0])}</div>${series.map((s, i) => html`<div><i style="--c:${s.color}"></i><b>${y(near[i][1])}</b> ${s.label || yLabel}</div>`)}`);
  };
  el.onpointerleave = () => { hideTip(); $('.cross', el)?.setAttribute('d', ''); };
}

/** Horizontal bars as HTML. rows: [{label, parts:[{v,color,name}], end}] */
export function bars(rows, max = Math.max(1, ...rows.map(r => r.parts.reduce((a, p) => a + p.v, 0)))) {
  return html`<div class="bars">${rows.map(r => html`<div>${r.label}</div><div class="track" data-tip="${JSON.stringify({ t: r.label, p: r.parts.map(p => [p.show ?? int(p.v), p.name, p.color]) })}">
    ${r.parts.map(p => p.v > 0 && html`<b style="width:${(p.v / max * 78).toFixed(2)}%;min-width:2px;--c:${p.color}"></b>`)}<span>${r.end}</span></div>`)}</div>`;
}
document.addEventListener('pointermove', e => {
  const t = e.target.closest?.('[data-tip]');
  if (t) { const d = JSON.parse(t.dataset.tip); showTip(e, html`<div>${d.t}</div>${d.p.map(([v, n, c]) => html`<div><i style="--c:${c}"></i><b>${v}</b> ${n}</div>`)}`); t._on = true; document._tip = t; }
  else if (document._tip) { document._tip = null; hideTip(); }
});
