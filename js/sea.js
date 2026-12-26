// The shoal: one fish per payment, simulated here and drawn with WebGL2. Every page shares this one canvas.
import { HEIGHT, TOP, WIDTH } from '../vendor/world.js';
const TAU = Math.PI * 2, EYE = 14, LENS = 2.8, F = 9;
export const HONEST = 0, CAUGHT = 1, MISSED = 2, CLEARED = 3, WAITING = 4;
const MOODS = { // surface, deep, honest back, honest belly
  noon: ['#a6f5e4', '#12b4b8', '#06323a', '#f2fff6'], night: ['#0d5a66', '#03222b', '#03191f', '#a9efe0'],
  dawn: ['#ffe98a', '#ffb93c', '#0c3a41', '#fffdf0'], mint: ['#e9fff4', '#7fe3d0', '#06323a', '#ffffff'], dusk: ['#167a80', '#063741', '#03191f', '#b9f7e6'],
};
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

const BG_VS = `#version 300 es
out vec2 uv; void main(){ uv=vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.); gl_Position=vec4(uv,.9999,1.); }`;
const BG_FS = `#version 300 es
precision highp float; in vec2 uv; uniform vec3 top, deep, top0, deep0; uniform float t, asp, tide; out vec4 c;
void main(){ vec2 q=vec2(uv.x*asp, uv.y); float y=.5+.5*uv.y+.022*sin(q.x*2.1+t*.16)+.014*sin(q.x*4.7-t*.11+uv.y*3.);
  float edge=mix(-1.3,1.3,tide)+.07*sin(q.x*3.+t*2.)+.03*sin(q.x*8.-t*3.); bool in1=uv.y<edge; vec3 T=in1?top:top0, D=in1?deep:deep0;
  vec3 col=mix(D, T, pow(clamp(floor(y*9.)/8.,0.,1.),1.25));
  vec2 d=q-vec2(asp*.35,1.9); float a=atan(d.x,-d.y), ray=smoothstep(.35,.42,sin(a*17.+t*.06)*.5+sin(a*7.3-t*.04)*.5);
  col+=ray*.085*smoothstep(-1.1,1.2,uv.y); if(tide<1.&&abs(uv.y-edge+.012)<.012) col=vec3(1.); c=vec4(col,1.); }`;
const FISH_VS = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec4 a; layout(location=3) in vec4 b; layout(location=4) in float tone;
uniform float t, asp; uniform vec2 look; out vec3 o, nn; out vec2 at; flat out float k, near;
vec3 turn(vec3 v){ v=vec3(v.x*cos(look.x)+v.z*sin(look.x), v.y, v.z*cos(look.x)-v.x*sin(look.x)); return vec3(v.x, v.y*cos(look.y)-v.z*sin(look.y), v.z*cos(look.y)+v.y*sin(look.y)); }
void main(){ vec3 f=normalize(b.xyz+vec3(1e-4,0,0)), r=normalize(cross(f,vec3(0,1,0))+vec3(0,0,1e-4)), u=cross(r,f);
  float bend=smoothstep(.4,-.6,p.x), sway=sin(b.w+t*(7.+mod(b.w,3.))+p.x*5.)*.17*bend*bend;
  vec3 w=turn(a.xyz+a.w*(f*p.x+u*p.y+r*(p.z+sway))); float d=${EYE}.-w.z;
  gl_Position=vec4(${LENS}*w.x/asp, ${LENS}*w.y, d*1.0168-1.0084, d); o=p; nn=turn(f*n.x+u*n.y+r*n.z); k=tone; near=smoothstep(26.,9.,d); at=gl_Position.xy/d; }`;
const FISH_FS = `#version 300 es
precision highp float; in vec3 o, nn; in vec2 at; flat in float k, near; uniform vec3 top, deep, top0, deep0, back, belly; uniform float t, asp, tide; out vec4 c;
void main(){ int i=int(k+.5); vec3 B=back, L=belly; if(i==1||i==2){B=vec3(.86,.11,.04);L=vec3(1.,.42,.27);} else if(i==3){B=vec3(.04,.42,.44);L=vec3(1.);} else if(i==4){B=vec3(.93,.62,.0);L=vec3(1.,.89,.3);}
  float light=dot(normalize(nn),vec3(-.25,.85,.45)); vec3 col=o.y>.018+.02*sin(o.x*9.)?B:L; if(o.x<-.31||abs(o.y)>.152) col=mix(B,L,.25);
  col*=light>.05?1.:.8; if(o.y>.018&&light>.72) col=mix(col,vec3(1.),.16);
  float e=length((o.xy-vec2(.335,.03))*vec2(1.,1.1)); if(abs(o.z)>.012){ if(e<.042) col=vec3(1.); if(e<.025) col=vec3(.02,.06,.07); }
  float edge=mix(-1.3,1.3,tide)+.07*sin(at.x*asp*3.+t*2.)+.03*sin(at.x*asp*8.-t*3.); bool in1=at.y<edge; vec3 T=in1?top:top0, D=in1?deep:deep0;
  vec3 fog=mix(D,T,pow(clamp(.5+.5*at.y,0.,1.),1.25)); c=vec4(mix(fog,col,(i==0?.12:.55)+(i==0?.88:.45)*near),1.); }`;
const LAND_VS = `#version 300 es
uniform vec3 m[4]; uniform float asp; uniform vec2 look; out vec2 uv;
vec3 turn(vec3 v){ v=vec3(v.x*cos(look.x)+v.z*sin(look.x), v.y, v.z*cos(look.x)-v.x*sin(look.x)); return vec3(v.x, v.y*cos(look.y)-v.z*sin(look.y), v.z*cos(look.y)+v.y*sin(look.y)); }
void main(){ vec3 w=turn(m[gl_VertexID]); float d=${EYE}.-w.z; uv=vec2(gl_VertexID%2, gl_VertexID/2); gl_Position=vec4(${LENS}*w.x/asp, ${LENS}*w.y, d*1.0168-1.0084, d); }`;
const LAND_FS = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D pic; uniform vec4 tint; out vec4 c; void main(){ float a=texture(pic,uv).a*tint.a*step(.035+.012*sin(uv.x*90.),uv.y); if(a<.01) discard; c=vec4(tint.rgb,a); }`;

/** A sardine, 1 long, nose at +x: six-sided rings, a forked tail and a back fin. Returns interleaved positions and normals. */
function sardine() {
  const rings = [[.5, .008, .006], [.4, .085, .05], [.2, .145, .078], [-.06, .14, .07], [-.24, .075, .036], [-.35, .03, .014]], out = [];
  const at = ([x, h, w], k) => { const a = k / 6 * TAU; return [x, Math.cos(a) * h, Math.sin(a) * w, 0, Math.cos(a) * w * 8, Math.sin(a) * h * 5]; };
  for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) { const a = at(rings[i], k), b = at(rings[i], k + 1), c = at(rings[i + 1], k), d = at(rings[i + 1], k + 1); out.push(...a, ...b, ...c, ...b, ...d, ...c); }
  const fin = (...pts) => pts.forEach(([x, y]) => out.push(x, y, 0, 0, .5, 1));
  fin([-.31, 0], [-.58, .19], [-.46, 0]); fin([-.31, 0], [-.58, -.17], [-.46, 0]); fin([.1, .135], [-.09, .225], [-.12, .125]); fin([.02, -.14], [-.1, -.2], [-.12, -.12]);
  return new Float32Array(out);
}

export class Sea {
  constructor(canvas) {
    Object.assign(this, { canvas, n: 0, shown: 0, form: 'shoal', time: 0, gap: .8, map: 0, look: [0, 0], aim: [0, 0], avoid: [], pointer: null, focus: null, frames: new Set(), still: false,
      at: { x: 0, y: 0, s: 1 }, slow: 0, ticks: 0, ratio: Math.min(devicePixelRatio || 1, 2) });
    this.old = this.goal = MOODS.noon.map(rgb); this.tide = 1;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (gl) this.setup(gl); else this.ctx = canvas.getContext('2d');
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.setup(gl); if (this.picture) this.land(this.picture); });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    let last = performance.now();
    const loop = now => {
      requestAnimationFrame(loop);
      if (document.hidden) { last = now; return; }
      const dt = Math.min((now - last) / 1000, .05); this.pace(now - last); last = now;
      if (this.n && !(this.still && !this.dirty)) { this.step(this.still ? 0 : dt); if (this.still) this.step(0); /* the second step sees where the first put them */ this.draw(); this.dirty = false; }
      this.frames.forEach(f => f(now));
      if (this.still) { const kept = JSON.stringify(this.avoid); if (kept !== this.kept) { this.kept = kept; this.dirty = true; } }
    };
    requestAnimationFrame(loop);
  }

  setup(gl) {
    const make = (vs, fs) => { const p = gl.createProgram(); for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const at = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); at[n] = gl.getUniformLocation(p, n); } return { p, at }; };
    this.prog = { bg: make(BG_VS, BG_FS), fish: make(FISH_VS, FISH_FS), land: make(LAND_VS, LAND_FS) };
    const mesh = sardine(); this.corners = mesh.length / 6; this.empty = gl.createVertexArray();
    gl.bindVertexArray(this.vao = gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    for (const [i, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 24, o); }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer = gl.createBuffer());
    if (this.body) gl.bufferData(gl.ARRAY_BUFFER, this.body, gl.DYNAMIC_DRAW);
    for (const [i, size, o] of [[2, 4, 0], [3, 4, 16], [4, 1, 32]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, F * 4, o); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas; this.w = w || 1; this.h = h || 1; this.asp = this.w / this.h;
    this.canvas.width = Math.round(this.w * this.ratio); this.canvas.height = Math.round(this.h * this.ratio); this.dirty = true; this.measure?.();
  }

  /** Drop resolution, then fish, when the machine can't keep up. A given limit (?fish=) is kept as asked. */
  pace(ms) {
    if (this.fixed || ms > 400 || !this.n) return;
    this.slow += ms; if (++this.ticks < 45) return;
    const mean = this.slow / this.ticks; this.slow = this.ticks = 0;
    if (mean < 26) return;
    if (this.ratio > 1) { this.ratio = Math.max(1, this.ratio - .5); this.resize(); } else if (this.shown > 1500) this.shown = Math.max(1500, Math.round(this.shown * .7));
  }

  /** list: [{ id, tone, hour, lat, lon, score }]. The order is shuffled with every non-honest fish first, so showing fewer still shows them all. */
  load(list, limit = Infinity) {
    let x = 20261; const seed = () => { x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    this.fish = list.map(f => [f, f.tone ? -1 : seed()]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
    const n = this.n = this.fish.length; this.shown = Math.min(n, Math.max(limit, 1)); this.body = new Float32Array(n * F); this.v = new Float32Array(n * 3); this.r = new Float32Array(n * 4); this.g = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) this.r[i] = seed();
    for (let i = 0; i < n * 4; i += 2) { const a = Math.sqrt(-2 * Math.log(seed() || .5)), b = seed() * TAU; this.g[i] = a * Math.cos(b); this.g[i + 1] = a * Math.sin(b); }
    if (this.gl) { this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer); this.gl.bufferData(this.gl.ARRAY_BUFFER, this.body, this.gl.DYNAMIC_DRAW); }
    this.byId = new Map(this.fish.map((f, i) => [f.id, i])); this.rank(); this.step(0, true);
  }

  /** Precompute each fish's place in the sorted formations. Drawn fish only, so shapes stay true when fewer are shown. */
  rank() {
    const hour = new Array(24).fill(0), city = {}, risk = new Array(51).fill(0), p = this.place = new Float32Array(this.n * 4); let queue = 0; this.ranked = this.shown;
    for (let i = 0; i < this.shown; i++) { const f = this.fish[i], bad = f.tone === CAUGHT || f.tone === MISSED; p[i * 4] = bad ? this.r[i * 4] * 60 : hour[f.hour]++; p[i * 4 + 1] = city[f.city] = (city[f.city] || 0) + 1; risk[f.score >> 1]++; p[i * 4 + 3] = f.tone === WAITING ? queue++ : 0; }
    this.hours = hour; this.cities = city; this.risk = risk; this.dirty = true;
  }

  set(i, tone) { this.fish[i].tone = tone; this.dirty = true; }
  /** A payment that just arrived. It takes over an honest fish and swims in from the right. */
  add(f) {
    if (!this.n) return -1;
    let i; do i = this.shown - 1 - Math.floor(Math.random() * Math.min(this.shown * .8, this.shown - 1)); while (this.fish[i].tone && Math.random() < .98);
    this.byId.delete(this.fish[i].id); this.fish[i] = f; this.byId.set(f.id, i);
    this.body.set([this.asp * 5 + 2, 1 + Math.random() * 3, 2.5], i * F); this.v.set([-6, 0, 0], i * 3); this.dirty = true;
    return i;
  }

  /** New water comes in from below, like a tide. */
  mood(name) { const next = MOODS[name].map(rgb); if (`${next}` === `${this.goal}`) return; this.old = this.goal; this.goal = next; this.tide = this.still ? 1 : 0; this.dirty = true; }
  /** Water old and new, and the fish's own two colours part way between them. */
  get colors() { const k = this.tide, mix = i => this.old[i].map((c, j) => c + (this.goal[i][j] - c) * k); return [this.goal[0], this.goal[1], mix(2), mix(3)]; }
  scatter(x, y, force = 9) { this.scare = { ...this.world(x, y), force }; }
  world(px, py, z = 0) { const d = (EYE - z) / LENS; return { x: (px / this.w * 2 - 1) * this.asp * d, y: (1 - py / this.h * 2) * d }; }
  turn(x, y, z) { const [a, b] = this.look, X = x * Math.cos(a) + z * Math.sin(a), Z = z * Math.cos(a) - x * Math.sin(a); return [X, y * Math.cos(b) - Z * Math.sin(b), Z * Math.cos(b) + y * Math.sin(b)]; }
  screen(x, y, z) { const p = this.turn(x, y, z), d = EYE - p[2]; return { x: (LENS * p[0] / this.asp / d + 1) / 2 * this.w, y: (1 - LENS * p[1] / d) / 2 * this.h, d }; }
  whereIs(i) { return this.screen(this.body[i * F], this.body[i * F + 1], this.body[i * F + 2]); }
  pick(px, py, reach = 18) {
    let best = -1, near = reach;
    for (let i = 0; i < this.shown; i++) { const s = this.whereIs(i), d = Math.hypot(s.x - px, s.y - py) - (this.fish[i].tone ? 8 : 0) - LENS * this.body[i * F + 3] / s.d * this.h / 6; if (d < near && s.d > 1) { near = d; best = i; } }
    return best;
  }

  /** Where the world map lies: u and v run 0 to 1 across the Mercator picture, tilted away like a sea floor; up lifts off it. */
  floor(u, v, up = 0) { const { x, y, s } = this.at, h = (.62 - v) * 13 * HEIGHT / WIDTH * s; return [x + (u - .5) * 13 * s, y - .4 * s + h * .86 + up * .5, -h * .51 + up * .86]; }
  chart(lat, lon, up) { return this.floor((lon + 180) / 360, (TOP - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))) * WIDTH / (TAU * HEIGHT), up); }
  /** Risk 0 to 100 along x. */
  axis(score) { return this.at.x + (score / 100 - .5) * this.at.s * 10; }

  step(dt, jump = false) {
    const { body: B, v: V, r: R, g: G, place: P, form, at: { x: cx, y: cy, s: S }, gap, focus, pointer, avoid, fish, asp } = this;
    if (this.ranked !== this.shown) this.rank();
    this.time += dt; const t = this.time, wide = Math.min(asp, 1.9) / 1.6, ease = 1 - Math.exp(-dt * 3.2), snap = jump || this.still;
    this.tide = snap ? 1 : Math.min(1, this.tide + dt * 1.1);
    this.map += ((form === 'places' ? 1 : 0) - this.map) * (snap ? 1 : ease);
    for (const k of [0, 1]) this.look[k] += (this.aim[k] - this.look[k]) * (snap ? 1 : ease);
    const mouse = pointer && this.world(pointer.x, pointer.y), scare = this.scare; this.scare = null;
    const zone = avoid.map(a => { const c = this.world(a.x + a.w / 2, a.y + a.h / 2), k = EYE / LENS * 2 / this.h; return [c.x, c.y, a.w / 2 * k + .35, a.h / 2 * k + .5, a.w > this.w * .8]; });
    const big = Math.max(...this.hours, 1);
    for (let i = 0; i < this.shown; i++) {
      const j = i * F, q = i * 4, m = i * 3, f = fish[i], tone = f.tone, bad = tone === CAUGHT || tone === MISSED, r0 = R[q], r1 = R[q + 1], r2 = R[q + 2], g0 = G[q], g1 = G[q + 1], g2 = G[q + 2], ph = r1 * TAU;
      let x, y, z, fx = 1, fy = 0, fz = 0, size = .3 + r2 * .1, pull = 2.2 + r0 * 2.6;
      if (focus?.i === i) {
        x = focus.x + Math.sin(t * .7) * .12; y = focus.y + Math.sin(t * 1.1) * .1; z = focus.z ?? 3; size = focus.size; fx = focus.face || 1; fy = Math.sin(t * 1.1 + 1) * .08; fz = .35; pull = 5;
      } else if (form === 'hours') {
        const n = this.hours[f.hour], a = TAU * (f.hour + .06 + r0 * .88) / 24, orbit = Math.sin(t * .5 + ph) * .05;
        const inner = 1.72, rad = bad ? .55 + r2 * .85 : Math.sqrt(inner * inner + (P[q] + .5) / big * 9.2);
        const s = Math.sin(a + orbit * .5), c = Math.cos(a + orbit * .5);
        x = cx + s * rad * S; y = cy + c * rad * S; z = g2 * .16 * S + (bad ? .5 : 0); fx = c; fy = -s; size = (bad ? .4 : .17) * S;
      } else if (form === 'places') {
        const n = this.cities[f.city], w = Math.cbrt(n) * .04 * S, turn = t * (.25 + r0 * .3) + ph, rad = Math.sqrt(r2) * w * 1.3 + .02, up = bad ? w * 2.4 + .2 + r2 * .4 : r0 * w * 2.4;
        [x, y, z] = this.chart(f.lat, f.lon, up * S + .06); x += Math.cos(turn) * rad; z += Math.sin(turn) * rad; fx = -Math.sin(turn); fz = Math.cos(turn); size = (bad ? .32 : .125) * S;
      } else if (form === 'risk') {
        const b = f.score / 2, k = b | 0, n = this.risk[k] + (this.risk[Math.min(k + 1, 50)] - this.risk[k]) * (b - k), rad = Math.sqrt(r1) * (.1 + Math.min(Math.sqrt(n) * .05, 2.25)) * Math.min(S, 1.15), a = r2 * TAU + t * .06;
        x = this.axis(f.score) + Math.sin(t * .8 + ph) * .04; y = cy + Math.sin(a) * rad; z = Math.cos(a) * rad - .4; size = (bad ? .42 : tone ? .3 : .24) * Math.max(S, .62);
      } else if (form === 'thief') {
        const a = ph + t * (.16 + r0 * .12), el = Math.asin(Math.max(-1, Math.min(1, r2 * 2 - 1))) * .8, rad = gap + (.4 + Math.abs(g2) * 1.15 + r0 * .9) * S;
        x = cx + Math.cos(a) * Math.cos(el) * rad * 1.25; y = cy + Math.sin(el) * rad * .82 + Math.sin(t * .4 + ph) * .1; z = Math.sin(a) * Math.cos(el) * rad - 1; fx = -Math.sin(a); fz = Math.cos(a); size = .3; pull = 1.4 + r0 * 1.5;
        if (tone) size = 0;
      } else if (form === 'queue' || form === 'line') {
        if (tone === WAITING && form === 'line') { const row = P[q + 3]; x = cx - 2.1 - row * .8; y = cy + .25 + row * .07 + Math.sin(t * .9 + ph) * .1; z = -1 - row * .55; size = .8; }
        else if (tone === WAITING) { const row = P[q + 3]; x = cx + .9 + row % 7 * .85 + Math.sin(t * .6 + ph) * .08; y = cy + 1.3 - (row / 7 | 0) * .55 + Math.sin(t + ph) * .06; z = -2.5 - (row / 7 | 0) * .8; size = .62; fx = -1; }
        else { const u = (r0 + t * (.012 + r1 * .008)) % 1; x = (u - .5) * 34 * wide; y = -3.4 + g1 * .5 + Math.sin(u * 14 + t * .2) * .5; z = -7 + g2 * 1.6; size = .3; }
      } else if (form === 'band') {
        const u = (r0 + t * (.014 + r1 * .01)) % 1; x = (u - .5) * 30 * wide; y = 3.9 + g1 * .33 + Math.sin(u * 16 + t * .25) * .3; z = -2.4 + g2 * .9; size = bad ? .42 : .27;
      } else {
        // the loose shoal: a river of fish round a closed curve; thieves swim it backwards
        const u = ((bad ? r0 - t * .022 : r0 + t * (.017 + r1 * .004)) % 1 + 1) % 1, a = u * TAU, w = (.62 + .3 * Math.sin(a * 3 + t * .23) + .16 * Math.sin(a * 5 - t * .31)) * S;
        const ca = Math.cos(a), sa = Math.sin(a), s2 = Math.sin(a * 2 + .5), c2 = Math.cos(a * 2 + .5);
        x = cx + ca * 5.4 * wide * S + g0 * w * .75; y = cy + s2 * 1.75 * S + g1 * w; z = -1.6 + sa * 4.6 * S + g2 * w * .9; size *= .5 + .5 * S;
        fx = -sa * 5.4 * wide; fy = c2 * 3.5; fz = ca * 4.6; if (bad) { fx = -fx; fy = -fy; fz = -fz; z += w * 1.2; size = .62 * (.35 + .65 * S); } else if (tone === WAITING) size = .5 * (.35 + .65 * S);
      }
      const px = B[j], py = B[j + 1], pz = B[j + 2];
      if (focus?.i !== i) {
        const near = EYE / Math.max(EYE - pz, 1), sx = px * near, sy = py * near;
        if (mouse) { const dx = sx - mouse.x, dy = sy - mouse.y, d = dx * dx + dy * dy; if (d < 1.7) { const k = (1.7 - d) * 1.1 / (Math.sqrt(d) + .15); x += dx * k; y += dy * k; } }
        for (const [zx, zy, zw, zh, full] of zone) { if (Math.abs(sx - zx) < zw * .95 && Math.abs(sy - zy) < zh * .9) size = 0; // crossing behind the words: fade out, never swim over them
          const dx = (x * near - zx) / zw, dy = (y * near - zy) / zh, d = Math.max(Math.abs(dx), Math.abs(dy)); if (full ? dy < 1.2 : d < 1) { if (full) { if (dy > -1) y = (zy + zh * (1.02 + r1 * .3)) / near; } else if (Math.abs(dy) >= Math.abs(dx) * .55) y = (zy + Math.sign(dy || 1) * zh * (1 + (1 - Math.abs(dy)) * .28 + r1 * .16)) / near; else x = (zx + Math.sign(dx) * zw * (1 + (1 - Math.abs(dx)) * .2)) / near; } }
        if (scare) { const dx = sx - scare.x, dy = sy - scare.y, d = Math.hypot(dx, dy) + .2, k = scare.force / (d * d + .4); V[m] += dx / d * k; V[m + 1] += dy / d * k; V[m + 2] += (r2 - .6) * k; }
      }
      if (snap) { B[j] = x; B[j + 1] = y; B[j + 2] = z; B[j + 4] = fx; B[j + 5] = fy; B[j + 6] = fz; B[j + 3] = size; }
      else {
        // a spring toward the place in the formation, damped; the fish turns to face where it is really going
        const c = 2 * Math.sqrt(pull) * .9; let vx = V[m] + ((x - px) * pull - V[m] * c) * dt, vy = V[m + 1] + ((y - py) * pull - V[m + 1] * c) * dt, vz = V[m + 2] + ((z - pz) * pull - V[m + 2] * c) * dt;
        const sp = Math.hypot(vx, vy, vz), cap = 11; if (sp > cap) { vx *= cap / sp; vy *= cap / sp; vz *= cap / sp; }
        V[m] = vx; V[m + 1] = vy; V[m + 2] = vz; B[j] = px + vx * dt; B[j + 1] = py + vy * dt; B[j + 2] = pz + vz * dt;
        const fl = Math.hypot(fx, fy, fz) || 1, go = Math.min(sp * .8, 3), hx = fx / fl * .7 + vx / (sp + .01) * go, hy = fy / fl * .7 + vy / (sp + .01) * go, hz = fz / fl * .7 + vz / (sp + .01) * go, hl = Math.hypot(hx, hy, hz) || 1, k = Math.min(1, dt * 7);
        B[j + 4] += (hx / hl - B[j + 4]) * k; B[j + 5] += (hy / hl - B[j + 5]) * k; B[j + 6] += (hz / hl - B[j + 6]) * k; B[j + 3] += (size - B[j + 3]) * Math.min(1, dt * 4);
      }
      B[j + 7] = ph; B[j + 8] = tone;
    }
  }

  /** The sea floor map: a picture of the whole chart, opaque where there is land. */
  land(picture) {
    this.picture = picture; const { gl } = this; if (!gl) return;
    gl.bindTexture(gl.TEXTURE_2D, this.texture = gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  }

  draw() {
    const { gl, colors: [top, deep, back, belly] } = this;
    if (this.ctx) return this.paint();
    if (this.lost) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clear(gl.DEPTH_BUFFER_BIT);
    const use = ({ p, at }) => { gl.useProgram(p); gl.uniform1f(at.asp, this.asp); at.t && gl.uniform1f(at.t, this.time); at.look && gl.uniform2fv(at.look, this.look); at.top && gl.uniform3fv(at.top, top); at.deep && gl.uniform3fv(at.deep, deep); at.top0 && gl.uniform3fv(at.top0, this.old[0]); at.deep0 && gl.uniform3fv(at.deep0, this.old[1]); at.tide && gl.uniform1f(at.tide, this.tide * this.tide * (3 - 2 * this.tide)); at.back && gl.uniform3fv(at.back, back); at.belly && gl.uniform3fv(at.belly, belly); return at; };
    gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(this.empty); use(this.prog.bg); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.map > .01 && this.texture) {
      const at = use(this.prog.land); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.uniform3fv(at.m, [[0, 0], [1, 0], [0, 1], [1, 1]].flatMap(([u, v]) => this.floor(u, v))); gl.uniform4f(at.tint, .98, .56, .12, this.map * .85); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disable(gl.BLEND);
    }
    gl.enable(gl.DEPTH_TEST); use(this.prog.fish); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.body.subarray(0, this.shown * F));
    gl.drawArraysInstanced(gl.TRIANGLES, 0, this.corners, this.shown); gl.bindVertexArray(null);
  }

  /** Without WebGL: the same fish as flat shapes, fewer of them. */
  paint() {
    const { ctx, colors: [top, deep, back, belly], ratio } = this, css = c => `rgb(${c.map(v => v * 255 | 0)})`, sky = ctx.createLinearGradient(0, 0, 0, this.canvas.height);
    if (this.shown > 1200) this.shown = 1200;
    sky.addColorStop(0, css(top)); sky.addColorStop(1, css(deep)); ctx.fillStyle = sky; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.map > .5 && this.picture) { const a = this.screen(...this.floor(0, 0)), b = this.screen(...this.floor(1, 1)); ctx.globalAlpha = .4; ctx.drawImage(this.picture, a.x * ratio, a.y * ratio, (b.x - a.x) * ratio, (b.y - a.y) * ratio); ctx.globalAlpha = 1; }
    for (let i = 0; i < this.shown; i++) {
      const j = i * F, s = this.whereIs(i), l = LENS * this.body[j + 3] / s.d * this.h / 2 * ratio, tone = this.fish[i].tone; if (s.d < 1) continue;
      ctx.save(); ctx.translate(s.x * ratio, s.y * ratio); ctx.rotate(Math.atan2(-this.body[j + 5], this.body[j + 4])); ctx.fillStyle = tone === CAUGHT || tone === MISSED ? '#ff3a20' : tone === WAITING ? '#ffd93b' : i % 3 ? css(back) : css(belly);
      ctx.beginPath(); ctx.ellipse(l * .08, 0, l * .42, l * .15, 0, 0, TAU); ctx.moveTo(-l * .28, 0); ctx.lineTo(-l * .55, l * .18); ctx.lineTo(-l * .55, -l * .18); ctx.fill(); ctx.restore();
    }
  }
}
