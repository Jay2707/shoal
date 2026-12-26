// The thief game's rules, without the page: what loot is worth, what a payment looks like, and a robot to beat.
const HOUR = 3600;
export const HOURS = 48;
/** What a fence pays. A rule of the game; the model knows nothing about it. */
export const LOOT = [['Gift cards', .9], ['Jewellery', .65], ['Electronics', .6], ['Digital goods', .5], ['Travel', .4], ['Fashion', .35], ['Groceries', .15], ['Fuel', .1]];
export const worth = Object.fromEntries(LOOT);
const online = where => where === 'online' || where === 'vpn';
export const allowed = (category, where) => category !== 'Digital goods' || online(where);

/** order: { cat, where, amount }. where: online (from the hideout), vpn (seems to be home), near (a shop at home), far (a shop at the hideout). */
export function payment(order, victim, hideout, ts, n) {
  const [city, country, lat, lon] = order.where === 'near' || order.where === 'vpn' ? [victim.city, victim.country, victim.lat, victim.lon] : hideout;
  return { ts, amount: order.amount, category: order.cat, channel: online(order.where) ? 'online' : 'swipe', city, country, lat, lon, device: online(order.where) ? 'thief-phone' : null, merchant_id: `new-${order.cat}-${n}`, cvv_ok: true };
}

/** Plays the card with full sight of the model: every time, the best paid step that stays under the nets. */
export function robot(brain, victim, hideout, start) {
  const s = brain.open(victim), end = start + HOURS * HOUR, usual = Math.exp(victim.mean);
  let t = start, got = 0, n = 0, left = victim.limit;
  for (;;) {
    let best = null;
    for (const wait of [1, 2, 4, 6, 9]) for (const [cat, share] of LOOT) for (const where of ['near', 'vpn']) for (const times of [1, 2, 3, 3.9, 4.9]) {
      const ts = t + wait * HOUR, amount = Math.min(Math.round(usual * times), left), rate = amount * share / (wait + 1);
      if (ts > end || amount < 1 || !allowed(cat, where) || rate <= (best?.rate || 0)) continue;
      const p = payment({ cat, where, amount }, victim, hideout, ts, n);
      if (brain.judge(s, p).decision === 'approve') best = { rate, p, kept: amount * share };
    }
    if (!best || n > 60) return { got, n };
    brain.update(s, best.p); t = best.p.ts; got += best.kept; left -= best.p.amount; n++;
  }
}
