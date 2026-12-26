import { api, fill, html, pager, table } from '../ui.js';

const LINKS = { case: 'cases', card: 'cards' };
export default async function (main) {
  let page = 1;
  const load = async () => {
    const { rows, total } = await api(`audit?page=${page}`);
    fill(main, html`<section class="band paper"><h1>Log</h1><p class="dim" style="margin-top:6px">Every decision people made here, newest first. Entries can't be edited or removed from the app.</p></section>
      <section class="band">${table(['When', 'Who', 'What', 'On', 'Detail'], rows.map(r => { const [kind, id] = r.target.split(':'); return html`<tr><td class="nw num">${new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td><td>${r.user}</td><td>${r.action}</td>
        <td>${LINKS[kind] ? html`<a href="#/${LINKS[kind]}/${id}">${kind} ${id}</a>` : r.target.replace(':', ' ')}</td><td>${r.detail}</td></tr>`; }))}${pager(page, total)}</section>`);
  };
  await load();
  main.onclick = e => { const p = e.target.closest('[data-page]'); if (p) { page = +p.dataset.page; load(); } };
  return () => { main.onclick = null; };
}
