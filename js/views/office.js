import { $, api, busy, fill, html, int, money0, plural } from '../ui.js';
import { bars, figure, legend } from '../charts.js';
import { officeSea, shelf, shelter } from '../main.js';

const SPANS = [['24', 'Last day'], ['168', '7 days'], ['336', '14 days']];
let span = '24';

export default async function (main) {
  officeSea();
  const load = async () => {
    const d = await api(`overview?hours=${span}`), t = d.totals;
    const split = (rows, all) => bars(rows.map(r => ({ label: r.name, end: all ? int(r.caught + r.missed + r.false_alarms) : `${r.caught} of ${r.caught + r.missed}`,
      parts: [{ v: r.caught, color: 'var(--hazard)', name: 'stopped' }, { v: r.missed, color: 'var(--ink)', name: 'got through' }, ...(all ? [{ v: r.false_alarms, color: 'var(--clear)', name: 'false alarms' }] : [])] })));
    const keys = [{ label: 'Stopped', color: 'var(--hazard)' }, { label: 'Got through', color: 'var(--ink)' }];
    fill(main, html`<div class="backroom"><div class="intro"><h1>${t.caught} of ${plural(t.caught + t.missed, 'theft')} stopped</h1>
      <p class="lede">${plural(t.txns, 'payment')} worth ${money0(t.volume)} came through. The nets kept ${money0(t.caught_amount)} from thieves, who still got ${money0(t.missed_amount)}. ${plural(t.false_alarms, 'honest payment')} ${t.false_alarms === 1 ? 'was' : 'were'} stopped by mistake.</p></div>
      <div class="spans" role="group" aria-label="Period">${SPANS.map(([v, n]) => html`<button data-span="${v}" aria-pressed="${v === span}">${n}</button>`)}</div>
      ${shelf({ cases: `${plural(d.queue.cases, 'case')} waiting, ${money0(d.queue.exposure)} at stake` })}
      <div class="sheet duo"><div>${figure('By kind of theft', 'Every theft in this period, known from the simulator', d.scenarios.length ? html`${legend(keys)}${split(d.scenarios)}` : html`<p>No thefts in this period.</p>`)}</div>
        <div>${figure('By what was bought', 'Thefts and honest payments stopped by mistake', html`${legend([...keys, { label: 'False alarms', color: 'var(--clear)' }])}${split(d.categories.filter(c => c.caught + c.missed + c.false_alarms).slice(0, 9), true)}`)}</div></div></div>`);
  };
  await load();
  const open = shelter(() => $('.intro'));
  main.onclick = e => { const b = e.target.closest('[data-span]'); if (b) busy(b, async () => { span = b.dataset.span; await load(); }); };
  return () => { open(); main.onclick = null; };
}
