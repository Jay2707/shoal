// The live LightGBM model, run in the browser. Mirrors features.py, model.py and rules.py; tests/test_shoal.py checks that they agree.
const HOUR = 3600, DAY = 86400, rad = Math.PI / 180;
export const kmBetween = (a, b, c, d) => {
  const h = Math.sin((c - a) * rad / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin((d - b) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const zone = lon => Math.round(lon / 15);
export const localHour = (ts, lon) => ((Math.floor(ts / HOUR + zone(lon)) % 24) + 24) % 24;
const OPS = { '>': (a, b) => a > b, '≥': (a, b) => a >= b, '<': (a, b) => a < b, '≤': (a, b) => a <= b, '=': (a, b) => a === b, '≠': (a, b) => a !== b };
const goesLeft = (node, x) => Array.isArray(node[1]) ? node[1].includes(x[node[0]]) : x[node[0]] <= node[1];
const isLeaf = node => node.length === 2, rows = node => node[node.length - 1];

export class Brain {
  /** data: /api/brain. meta: /api/meta, for feature labels and category names. */
  constructor(data, meta) {
    Object.assign(this, { ...data, meta });
    this.at = Object.fromEntries(data.names.map((n, i) => [n, i]));
    this.base = this.trees.reduce((sum, t) => sum + this.mean(t, 0), 0);
  }

  mean(t, i) { const n = t[i]; return isLeaf(n) ? n[0] : (this.mean(t, n[2]) * rows(t[n[2]]) + this.mean(t, n[3]) * rows(t[n[3]])) / (rows(t[n[2]]) + rows(t[n[3]])); }

  /** A private copy of a card's history. deviceCards: how many other cards the thief's phone has been used on. */
  open(victim, deviceCards = 0) { return { ...structuredClone(victim), merchants: new Set(victim.merchants), deviceCards }; }

  features(s, t) {
    const online = t.channel === 'online', cat = this.meta.categories.indexOf(t.category);
    let c10 = 0, c1 = 0, c24 = 0, small = 0, fails = 0, spend = 0;
    for (const [when, amount, ok] of s.recent) {
      const age = t.ts - when;
      if (age >= DAY) continue;
      c24++; spend += amount;
      if (age < HOUR) { c1++; small += amount < 5; fails += !ok; c10 += age < 600; }
    }
    const log = Math.log(t.amount), std = Math.max(s.n > 1 ? Math.sqrt(s.m2 / s.n) : 0, .5), hour = localHour(t.ts, t.lon);
    let speed = 0;
    if (s.last_pos && !online) {
      const km = kmBetween(s.last_pos[1], s.last_pos[2], t.lat, t.lon);
      if (km > 50) speed = Math.min(km / Math.max((t.ts - s.last_pos[0]) / HOUR, .1), 20000);
    }
    const first = s.devices[t.device];
    return Float32Array.from([
      t.amount, s.n ? Math.exp(log - s.mean) : 1, s.n ? (log - s.mean) / std : 0, c10, c1, c24, 100 * (spend + t.amount) / s.limit, small, t.cvv_ok === false, fails,
      s.last_ts ? Math.min((t.ts - s.last_ts) / 60, 43200) : 43200, kmBetween(s.lat, s.lon, t.lat, t.lon), speed, online, t.channel === 'swipe',
      online ? first == null ? 0 : Math.min((t.ts - first) / HOUR, 720) : -1, online ? s.deviceCards : 0, 0, online && t.country !== s.country, !s.merchants.has(t.merchant_id),
      s.n ? 100 * s.cats[cat] / s.n : 0, s.n ? 100 * [-1, 0, 1].reduce((a, d) => a + s.hours[(hour + d + 24) % 24], 0) / s.n : 0, hour, cat]);
  }

  update(s, t) {
    const log = Math.log(t.amount), delta = log - s.mean;
    s.n++; s.mean += delta / s.n; s.m2 += delta * (log - s.mean);
    s.recent = [...s.recent.filter(r => t.ts - r[0] < DAY), [t.ts, t.amount, t.cvv_ok !== false]];
    s.last_ts = t.ts;
    if (t.channel !== 'online') s.last_pos = [t.ts, t.lat, t.lon]; else s.devices[t.device] ??= t.ts;
    s.merchants.add(t.merchant_id);
    s.cats[this.meta.categories.indexOf(t.category)]++; s.hours[localHour(t.ts, t.lon)]++;
  }

  odds(x) { let sum = 0; for (const t of this.trees) { let n = t[0]; while (!isLeaf(n)) n = t[goesLeft(n, x) ? n[2] : n[3]]; sum += n[0]; } return sum; }
  points(odds) { return Math.min(100, Math.max(0, (odds + this.scale[0]) * 100 / this.scale[1])); }
  chance(score) { return 1 / (1 + Math.exp(this.scale[0] - score * this.scale[1] / 100)); }

  judge(s, t) {
    const x = this.features(s, t), score = this.points(this.odds(x));
    const hits = this.rules.filter(r => r.conditions.every(([f, op, v]) => OPS[op](x[this.at[f]], Math.fround(f === 'category' ? this.meta.categories.indexOf(v) : v))));
    const has = a => hits.some(r => r.action === a), { review, decline } = this.thresholds;
    const decision = has('decline') ? 'decline' : has('approve') ? 'approve' : score >= decline ? 'decline' : score >= review || has('review') ? 'review' : 'approve';
    return { x, score, decision, rules: hits.map(r => r.name) };
  }

  /** Exact TreeSHAP, in score points: what each feature added or took away, largest first. */
  explain(x) {
    const phi = new Float64Array(this.names.length);
    for (const t of this.trees) shap(t, x, phi);
    const k = 100 / this.scale[1];
    return { base: (this.base + this.scale[0]) * k, features: [...phi].map((v, i) => ({ name: this.names[i], label: this.meta.features[this.names[i]].label, value: this.show(this.names[i], x[i]), impact: v * k })).sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact)) };
  }

  show(name, v) {
    const { unit } = this.meta.features[name], n = (d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    if (unit === 'bool') return v ? 'yes' : 'no';
    if (unit === 'cat') return this.meta.categories[v];
    if (name === 'device_age_h') return v < 0 ? 'none, paid in person' : v >= 720 ? '30 days or more' : v === 0 ? 'new' : v < 1 ? 'under 1 h' : `${n()} h`;
    if (name === 'mins_since_last') return v >= 43200 ? 'first use' : v < 120 ? `${n()} min` : `${(v / 60).toLocaleString('en-US', { maximumFractionDigits: 0 })} h`;
    if (name === 'local_hour') return `${String(v).padStart(2, '0')}:00`;
    if (unit === '$') return `$${n(2)}`;
    return ['×', '%'].includes(unit) ? n(1) + unit : unit === 'σ' ? `${n(1)} σ` : n() + (unit && ` ${unit}`);
  }
}

/** Lundberg's path-dependent TreeSHAP for one tree. path rows: [feature, share when absent, share when present, weight]. */
function shap(t, x, phi) {
  const walk = (i, path, zero, one, feature) => {
    path = path.map(p => [...p]);
    const d = path.length;
    path.push([feature, zero, one, d === 0 ? 1 : 0]);
    for (let k = d - 1; k >= 0; k--) { path[k + 1][3] += one * path[k][3] * (k + 1) / (d + 1); path[k][3] = zero * path[k][3] * (d - k) / (d + 1); }
    const n = t[i];
    if (isLeaf(n)) { for (let k = 1; k < path.length; k++) phi[path[k][0]] += unwound(path, k) * (path[k][2] - path[k][1]) * n[0]; return; }
    const [hot, cold] = goesLeft(n, x) ? [n[2], n[3]] : [n[3], n[2]], seen = path.findIndex((p, k) => k > 0 && p[0] === n[0]);
    let z = 1, o = 1;
    if (seen > 0) { [, z, o] = path[seen]; unwind(path, seen); }
    walk(hot, path, z * rows(t[hot]) / rows(n), o, n[0]);
    walk(cold, path, z * rows(t[cold]) / rows(n), 0, n[0]);
  };
  walk(0, [], 1, 1, -1);
}
function unwind(path, i) {
  const d = path.length - 1, [, zero, one] = path[i];
  let next = path[d][3];
  for (let k = d - 1; k >= 0; k--) {
    if (one) { const w = path[k][3]; path[k][3] = next * (d + 1) / ((k + 1) * one); next = w - path[k][3] * zero * (d - k) / (d + 1); } else path[k][3] = path[k][3] * (d + 1) / (zero * (d - k));
  }
  for (let k = i; k < d; k++) for (let j = 0; j < 3; j++) path[k][j] = path[k + 1][j];
  path.pop();
}
function unwound(path, i) {
  const d = path.length - 1, [, zero, one] = path[i];
  let next = path[d][3], total = 0;
  for (let k = d - 1; k >= 0; k--) {
    if (one) { const w = next * (d + 1) / ((k + 1) * one); total += w; next = path[k][3] - w * zero * (d - k) / (d + 1); } else total += path[k][3] * (d + 1) / (zero * (d - k));
  }
  return total;
}
