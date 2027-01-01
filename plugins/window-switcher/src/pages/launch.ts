// The page of the panel at the bottom right: how far each window of a workspace is that is being launched, and what is left for the user.
import { channel } from '@one2x/medeo-plugin-sdk';
import { texts } from '../i18n.ts';
import type { FromLaunch, LaunchRow, LaunchView, ToAll, ToLaunch } from '../messages.ts';
import { button, el, iconOf, icons, send, steady } from './dom.ts';

const card = document.getElementById('launch')!, t = texts(), tr = t.tr, TROUBLE = ['unsure', 'late', 'failed', 'absent', 'strange', 'elevated'];
type Said = FromLaunch extends infer M ? M extends FromLaunch ? Omit<M, 'from'> : never : never;
const tell = (m: Said) => send({ from: 'launch', ...m });
let view: LaunchView | undefined, told = 0;

function rowOf(r: LaunchRow): HTMLElement {
  const words = r.stage === 'unsure' ? tr('launch.unsure', { title: r.wanted ?? '' }) : r.stage === 'strange' ? tr(`launch.strange.${view!.system ?? 'mac'}`) : tr(`launch.${r.stage}`), trouble = TROUBLE.includes(r.stage);
  const e = el('div', { class: `row ${r.stage}${trouble ? ' trouble' : ''}`, testid: 'launch-row' }, iconOf(r.icon, r.icon ? '' : r.name), el('span', { class: 't' }, el('b', {}, r.name), r.title && ` ${r.title}`), el('span', { class: 'stage' }, words));
  e.title = [[r.name, r.title].filter(Boolean).join(' — '), words].join('\n');
  // A second click changes nothing: the answer is on its way.
  if (r.actions.length) e.append(el('span', { class: 'does' }, ...r.actions.map(what => { const b = button(tr(`launch.do.${what}`), `launch-${what}`, () => { b.disabled = true; tell({ type: 'press', id: r.id, what, ...(r.window ? { window: r.window } : {}) }); setTimeout(() => { b.disabled = false; }, 1500); }); return b; })));
  return e;
}
function draw(): void {
  const v = view;
  if (!v) return;
  const at = card.querySelector('.rows')?.scrollTop ?? 0, rows = el('div', { class: 'rows' }, ...v.rows.map(rowOf));
  card.replaceChildren(
    el('header', {}, el('span', { class: 't' }, v.over ? tr('launch.over', { name: v.name, n: v.left }) : tr('launch.title', { name: v.name })), !v.over && el('span', { class: 'count' }, `${v.done} / ${v.total}`)), rows,
    el('footer', {}, v.over ? button(tr('launch.later'), 'launch-later', () => tell({ type: 'later' })) : button(tr('launch.stop'), 'launch-stop', () => tell({ type: 'stop' }))));
  rows.scrollTop = at;
  const height = Math.ceil(card.getBoundingClientRect().height + rows.scrollHeight - rows.clientHeight);
  if (height !== told) { told = height; tell({ type: 'size', height }); }
}
const redraw = steady(draw);
document.addEventListener('contextmenu', e => e.preventDefault());
channel.onMessage<ToLaunch | ToAll>(m => {
  if (m?.to === 'all') { if (m.type === 'icons') { for (const [id, src] of Object.entries(m.icons)) icons.set(id, src); redraw(); } return; }
  if (m?.to === 'launch') { view = m.view; redraw(); }
});
t.onChange(() => void t.load().then(draw).catch(() => {}));
void t.load().catch(() => {}).finally(() => tell({ type: 'hello' }));
