// The page of a sidebar. It draws what the worker sends and says what the user does; it keeps only what is under way in it: an open
// menu, and a row that is being dragged.
import { capabilities, channel } from '@one2x/medeo-plugin-sdk';
import { STASH } from '../data/types.ts';
import { SWIPE_AWAY } from '../defaults.ts';
import { texts } from '../i18n.ts';
import type { Deed, FromSide, GroupView, Place, RowView, SideView, SpaceView, ToAll, ToSide, Zone } from '../messages.ts';
import { button, chevron, el, iconOf, icons, send, steady } from './dom.ts';
import { face, shape } from './shapes.ts';

const n = Number(document.documentElement.dataset.n), me = `side-${n}`, t = texts(), tr = t.tr;
const card = document.getElementById('side')!, top = el('header', { class: 'top' }), list = el('div', { class: 'list', testid: 'list' }), foot = el('footer', { class: 'foot' });
card.append(top, list, foot);
type Said = FromSide extends infer M ? M extends FromSide ? Omit<M, 'from' | 'n'> : never : never;
const tell = (m: Said) => send({ from: 'side', n, ...m });
let view: SideView | undefined, later: SideView | undefined, menu: { box: HTMLElement; row?: string } | undefined, over = false;

// ---------------------------------------------------------------- drawing
const count = (group: GroupView) => group.span ?? (group.kind === 'rest' || group.kind === 'stash' || group.rows.length > 1 ? tr('side.count', { n: group.rows.length }) : '');
function rowOf(row: RowView, group: GroupView): HTMLElement {
  // In the stash all of them are out of sight.
  const tail = row.state === 'away' && row.stash ? '' : row.state === 'away' && row.place ? row.place : row.state ? tr(`state.${row.state}`) : '', e = el('div', { class: 'row', role: 'button', testid: 'row' });
  e.dataset.id = row.id; e.dataset.group = group.id;
  e.classList.toggle('current', !!row.current); e.classList.toggle('dim', !!row.state); e.classList.toggle('hit', !!row.hit);
  if (row.state) e.dataset.state = row.state;
  if (row.number) e.append(el('kbd', { class: 'number' }, row.number));
  // Of what is not open: a click opens it, and there is nothing else to do with it.
  if (wanted(row)) e.dataset.want = '1';
  e.append(iconOf(row.icon, row.icon ? '' : row.name), el('span', { class: 't' }, el('b', {}, row.name), row.title && ` ${row.title}`));
  if (row.fresh) e.classList.add('fresh');
  if (row.fresh || tail) e.append(el('span', { class: 'tail' }, row.fresh ? tr('side.fresh') : tail));
  if (row.get) e.append(button(tr('side.get'), 'row-get', event => { event.stopPropagation(); tell({ type: 'get', id: row.id }); }, 'get'));
  if (!tail && !row.fresh && row.unread) e.append(el('span', { class: 'unread', label: tr('side.unread', { n: row.unread }) }, row.unread));
  if (can('close', row)) e.append(button(tr('side.close'), 'row-close', event => { event.stopPropagation(); tell({ type: 'do', id: row.id, deed: 'close' }); }, 'shut'));
  const why = row.why ? tr(row.why === 'away' && !row.place ? 'why.away.nowhere' : `why.${row.why}`, { place: row.place ?? '' }) : '';
  e.title = [[row.name, row.title].filter(Boolean).join(' — '), why].filter(Boolean).join('\n');
  e.setAttribute('aria-label', [row.number, row.name, row.title, tail, row.unread && tr('side.unread', { n: row.unread })].filter(Boolean).join(' '));
  if (row.current) e.setAttribute('aria-current', 'true');
  return e;
}
const wanted = (row: RowView) => row.state === 'missing' || row.state === 'tried' || row.state === 'absent' || row.state === 'strange';
/** A workspace, where they come first of all: a click launches it (WF-4). */
function spaceRow(w: SpaceView, i: number): HTMLElement {
  const count = w.count === undefined ? '' : tr('side.windows', { n: w.count }), e = el('div', { class: 'row space', role: 'button', testid: 'space' }, face(w, i), el('span', { class: 't' }, el('b', {}, w.name), count && ` ${count}`), w.keys && el('span', { class: 'tail' }, w.keys));
  e.dataset.space = w.id; e.setAttribute('aria-label', [w.name, count, w.keys].filter(Boolean).join(' '));
  return e;
}
const can = (deed: Deed, row: RowView) => !!view?.deeds.includes(deed) && !row.no?.includes(deed);
function draw(): void {
  const v = view;
  if (!v) return;
  if (v.mode === 'denied') {
    top.replaceChildren(el('b', { class: 'title' }, tr('side.title')));
    list.replaceChildren(el('div', { class: 'denied', role: 'alert', testid: 'denied' }, el('b', {}, tr('denied.title')), el('p', {}, tr('denied.detail')), button(tr('denied.allow'), 'allow', () => void capabilities.invoke('window_management.request').catch(() => {}), 'primary')));
    foot.replaceChildren();
    return;
  }
  const shown = v.workspaces.find(w => w.id === v.workspace), what = [tr(`group.${v.group}`), ...(v.range === 'all' ? [] : [tr(v.range === 'space' ? `range.space.${v.system}.short` : 'range.display.short')])].join(' · ');
  const title = shown ? button('', 'workspaces', e => workspaces(e.currentTarget as HTMLElement), 'title') : el('b', { class: 'title' }, tr('side.title'));
  if (shown) { title.append(el('span', { class: 't' }, shown.name), chevron()); title.setAttribute('aria-haspopup', 'menu'); }
  const grouping = button(what, 'grouping', e => groupMenu(e.currentTarget as HTMLElement), 'plain'), pin = button(tr(v.pinned ? 'side.pinned' : 'side.pin'), 'pin', () => tell({ type: 'pin', on: !view!.pinned }), 'plain');
  grouping.append(chevron()); grouping.setAttribute('aria-haspopup', 'menu'); pin.setAttribute('aria-pressed', String(v.pinned));
  top.replaceChildren(title, ...(v.chip ? [chipOf(v)] : []), el('span', { class: 'space' }), grouping, pin);
  const at = list.scrollTop;
  const spaces = v.launch ? [el('div', { class: 'head spaces', testid: 'spaces' }, el('span', { class: 't' }, tr('side.workspaces'))), ...v.workspaces.map(spaceRow)] : [];
  list.replaceChildren(...spaces, ...v.groups.flatMap(g => {
    const rows = g.rows.map(r => rowOf(r, g));
    if (!g.name) return rows;
    const drawing = g.icon ? shape(g.icon) : undefined, head = el('div', { class: `head ${g.kind}`, testid: 'group' }, drawing, el('span', { class: 't' }, g.name), el('span', { class: 'note' }, count(g)));
    head.dataset.group = g.id; head.classList.toggle('move', g.kind === 'app' || g.kind === 'use');
    return [head, ...rows];
  }));
  if (v.mode === 'starting') list.replaceChildren(el('p', { class: 'empty' }, tr('side.starting'))); else if (!v.groups.length) list.append(el('p', { class: 'empty' }, tr('side.empty')));
  list.scrollTop = at;
  const drag = v.group === 'use' && v.groups.some(g => g.kind === 'rest') && !v.missing && !v.first;
  foot.replaceChildren(...(v.missing ? [el('span', { class: 'note' }, tr('side.missing', { n: v.missing })), button(tr('side.all'), 'all', () => tell({ type: 'range', range: 'all' }), 'plain')] : v.first ? [el('span', { class: 'note' }, tr('side.first'))] : drag ? [el('span', { class: 'note' }, tr('side.drag'))] : []), ...(v.save ? [button(tr('side.save'), 'save', () => tell({ type: 'save' }), v.workspaces.length ? 'save' : 'primary save')] : []));
  if (menu?.row && !v.groups.some(g => g.rows.some(r => r.id === menu!.row)) && !v.workspaces.some(w => w.id === menu!.row)) shut();
  mark(); light(under_); zonesSoon();
}
const redraw = steady(draw);
/** The row a menu is about stands out. */
const mark = () => { for (const r of list.querySelectorAll<HTMLElement>('.row')) r.classList.toggle('about', !!menu?.row && (r.dataset.id ?? r.dataset.space) === menu.row); };

// ---------------------------------------------------------------- menus: they stay inside the card, which is all there is of the window
const box = () => card.getBoundingClientRect();
function shut(): void { if (!menu) return; menu.box.remove(); menu = undefined; for (const b of top.querySelectorAll('[aria-expanded]')) b.removeAttribute('aria-expanded'); mark(); if (!over) tell({ type: 'leave' }); }
function show(menuBox: HTMLElement, x: number, y: number, row?: string): void {
  if (menu) { menu.box.remove(); menu = undefined; }
  menu = { box: menuBox, ...(row ? { row } : {}) }; card.append(menuBox); mark();
  const { width, height } = menuBox.getBoundingClientRect(), all = box();
  menuBox.style.left = `${Math.max(8, Math.min(x - all.left, all.width - width - 8))}px`; menuBox.style.top = `${Math.max(8, Math.min(y - all.top, all.height - height - 8))}px`;
}
interface Item { text: string; id: string; run(): void; checked?: boolean; off?: boolean; note?: string; icon?: HTMLElement }
function menuOf(label: string, ...parts: (Item | { title: string } | { hint: string } | '-')[]): HTMLElement {
  return el('div', { class: 'menu', role: 'menu', label, testid: 'menu' }, ...parts.map(p => {
    if (p === '-') return el('hr');
    if ('title' in p) return el('div', { class: 'label' }, p.title);
    if ('hint' in p) return el('div', { class: 'label hint' }, p.hint);
    const e = button('', `menu-${p.id}`, () => { shut(); p.run(); }, 'item');
    e.setAttribute('role', p.checked === undefined ? 'menuitem' : 'menuitemradio'); e.disabled = !!p.off;
    if (p.checked !== undefined) e.setAttribute('aria-checked', String(p.checked));
    e.append(el('span', { class: 'check' }, p.checked ? '✓' : ''), ...(p.icon ? [p.icon] : []), el('span', { class: 't' }, p.text), ...(p.note ? [el('span', { class: 'note' }, p.note)] : []));
    return e;
  }));
}
const under = (e: HTMLElement): [number, number] => { const r = e.getBoundingClientRect(); return [r.left, r.bottom + 2]; };
const toggled = (e: HTMLElement) => { const was = e.hasAttribute('aria-expanded'); shut(); if (!was) e.setAttribute('aria-expanded', 'true'); return !was; };
function groupMenu(from: HTMLElement): void {
  if (!view || !toggled(from)) return;
  const v = view, group = (value: SideView['group']): Item => ({ id: `group-${value}`, text: tr(`group.${value}`), checked: v.group === value, run: () => tell({ type: 'group', group: value }) });
  const range = (value: SideView['range']): Item => ({ id: `range-${value}`, text: tr(value === 'space' ? `range.space.${v.system}` : `range.${value}`), checked: v.range === value, run: () => tell({ type: 'range', range: value }) });
  show(menuOf(tr('side.grouping'), { title: tr('side.grouping') }, group('app'), ...(v.workspaces.length ? [{ ...group('use'), ...(v.launch ? { off: true, note: tr('group.use.first') } : {}) }] : []), group('none'), '-', { title: tr('side.range') }, range('all'), range('display'), range('space'), '-', { hint: tr('side.only_here') }), ...under(from));
}
function workspaces(from: HTMLElement): void {
  if (!view || !toggled(from)) return;
  const v = view, n = v.missing_here;
  // The one that is checked, once more: what is not open is opened, and what was moved goes back (add. 8.1).
  show(menuOf(tr('side.workspaces'), ...v.workspaces.map((w, i): Item => ({ id: `workspace-${i + 1}`, text: w.name, icon: face(w, i), checked: w.id === v.workspace, note: w.keys, run: () => tell({ type: 'workspace', id: w.id }) })),
    '-', { id: 'again', text: tr(n ? 'side.again.open' : 'side.again', { n: n ?? 0 }), run: () => tell({ type: 'workspace', id: v.workspace! }) }, { id: 'layout', text: tr('side.layout'), run: () => tell({ type: 'layout' }) }, { id: 'edit', text: tr('side.edit'), run: () => tell({ type: 'edit', id: v.workspace! }) },
    '-', { id: 'workspace-none', text: tr('side.show_all'), run: () => tell({ type: 'workspace', id: null }) }, ...(v.restore ? [{ id: 'restore', text: tr('side.restore'), run: () => tell({ type: 'restore' }) }] : [])), ...under(from));
}
/** Of a workspace, where they come first of all (add. 8). */
function spaceMenu(id: string, x: number, y: number): void { const w = view?.workspaces.find(w => w.id === id); if (w) show(menuOf(w.name, { id: 'launch', text: tr('side.launch'), run: () => tell({ type: 'workspace', id }) }, { id: 'edit', text: tr('side.edit'), run: () => tell({ type: 'edit', id }) }, '-', { id: 'remove', text: tr('side.remove'), run: () => tell({ type: 'remove', id }) }), x, y, id); }
function rowMenu(id: string, x: number, y: number): void {
  const row = view?.groups.flatMap(g => g.rows).find(r => r.id === id);
  if (!view || !row) return;
  if (wanted(row)) return show(menuOf(row.name, row.get ? { id: 'get', text: tr('side.get'), run: () => tell({ type: 'get', id }) } : { id: 'open', text: tr(row.state === 'strange' ? 'launch.do.choose' : 'menu.open'), run: () => tell({ type: 'pick', id }) }), x, y, id);
  const deed = (d: Deed, text: string): Item[] => view!.deeds.includes(d) ? [{ id: d, text, off: !can(d, row), run: () => tell({ type: 'do', id, deed: d }) }] : [], back = (text: string): Item[] => [{ id: 'back', text, run: () => tell({ type: 'pick', id }) }];
  const parts = [...deed('close', tr('menu.close')), ...(row.state === 'minimized' ? back(tr('menu.restore')) : deed('minimize', tr('menu.minimize'))), ...(row.state === 'hidden' ? back(tr('menu.unhide')) : deed('hide', tr(`menu.hide.${view.system}`))), ...deed('quit', tr('menu.quit'))];
  const aside: Item[] = !view.aside ? [] : row.stash ? [{ id: 'unstash', text: tr('menu.unstash'), run: () => tell({ type: 'pick', id }) }] : [{ id: 'stash', text: tr('menu.stash'), off: !!row.stays, run: () => tell({ type: 'assign', id, container: STASH }) }];
  show(menuOf(row.name, ...parts, ...(parts.length ? ['-' as const] : []), ...aside, { id: 'ignore', text: tr('menu.ignore'), run: () => tell({ type: 'ignore', id }) }), x, y, id);
}
/** What is not as usual, and why (figure 6 of the additions). */
function chipOf(v: SideView): HTMLElement {
  const { kind } = v.chip!, e = button(tr(`chip.${kind}`), 'chip', event => about(event.currentTarget as HTMLElement), kind === 'still' ? 'chip quiet' : 'chip');
  e.setAttribute('aria-haspopup', 'dialog');
  return e;
}
function about(from: HTMLElement): void {
  const c = view?.chip;
  if (!c || !toggled(from)) return;
  const name = c.kind === 'paused' ? c.name ?? '' : '', key = c.kind === 'off' ? (c.contexts ? 'off.contexts' : 'off') : c.kind === 'paused' ? (!name && (c.reason === 'secure_input' || c.reason === 'other') ? `${c.reason}.nobody` : c.reason) : 'still', system = view!.system === 'windows' && tr(`about.${key}.detail.windows`) ? '.windows' : '';
  const act = (text: string, what: 'use' | 'go' | 'unpause' | 'reposition', cls = '') => button(text, `chip-${what}`, () => { shut(); tell({ type: 'chip', what }); }, cls);
  show(el('div', { class: 'menu about', role: 'dialog', label: tr(`chip.${c.kind}`), testid: 'about' }, el('b', {}, tr(`about.${key}`, { app: name })), el('p', {}, tr(`about.${key}.detail${system}`, { app: name })),
    c.kind === 'off' ? act(tr('about.use'), 'use', 'primary') : c.kind === 'still' ? act(tr('about.reposition'), 'reposition', 'primary') : c.reason === 'application' ? act(tr('about.unpause'), 'unpause') : c.reason === 'broken' ? act(tr('about.again'), 'use', 'primary') : c.window ? act(tr('about.go', { app: name }), 'go', 'primary') : undefined), ...under(from));
}

// ---------------------------------------------------------------- dragging: a row in its group, a group among the others, a row into another container
interface Drag { el: HTMLElement; x: number; y: number; id?: string; group: string; on: boolean; to?: Place | { container: string | null }; ghost?: HTMLElement; pointer: number }
let drag: Drag | undefined, dropped = 0;
const rowIn = (id: string) => view?.groups.flatMap(g => g.rows).find(r => r.id === id);
const parts = (selector: string) => [...list.querySelectorAll<HTMLElement>(selector)], line = el('div', { class: 'line' });
function clean(): void { line.remove(); light(null); }
/** Where a window can be put aside: the group of those that are, and as long as that is not in view a place at the bottom, over the list. It is
 * there only while something is dragged (add. 10.1). */
const shelf = el('div', { class: 'shelf', testid: 'shelf' }, el('span', { class: 't' }), el('span', { class: 'note' })), SHELF = 40;
const seen = (e: HTMLElement | undefined) => { const a = list.getBoundingClientRect(), b = e?.getBoundingClientRect(); return !!b && b.top >= a.top && b.bottom <= a.bottom; }, stashHead = () => parts('.head.stash')[0];
function shelve(on: boolean): void {
  if (!on || !view?.aside || seen(stashHead())) { shelf.remove(); shelf.classList.remove('drop'); return; }
  if (shelf.isConnected) return;
  shelf.querySelector('.t')!.textContent = tr('group.stash'); shelf.querySelector('.note')!.textContent = tr('side.drop'); shelf.style.bottom = `${foot.offsetHeight}px`; card.append(shelf);
}
/** What is dragged can be put into this group: its head stands out and says so. */
function light(group: string | null): void {
  for (const h of parts('.head.drop')) if (h.dataset.group !== group) { h.classList.remove('drop'); h.querySelector('.note')!.textContent = h.dataset.note ?? ''; }
  shelf.classList.toggle('drop', group === STASH);
  const head = group === null ? undefined : parts('.head.use, .head.rest, .head.stash').find(h => h.dataset.group === group), note = head?.querySelector('.note');
  if (head && !head.classList.contains('drop')) { head.dataset.note = note!.textContent!; note!.textContent = tr('side.drop'); head.classList.add('drop'); }
}
/** The group a window itself is dragged over now: Medeo says so, the page does not hear of it. */
let under_: string | null = null, told = '', zoning: ReturnType<typeof setTimeout> | undefined;
/** Where the groups are on screen now, so that a window can be dropped there. */
function zones(): Zone[] {
  if (!view || view.mode !== 'list') return [];
  const area = list.getBoundingClientRect(), heads = parts('.head'), below = view.aside && !seen(stashHead()), bottom = area.bottom - (below ? SHELF : 0), own = ['use', 'rest', 'stash'];
  const all = heads.flatMap((h, i) => { const top = Math.max(area.top, h.getBoundingClientRect().top), end = Math.min(bottom, heads[i + 1]?.getBoundingClientRect().top ?? bottom); return own.some(k => h.classList.contains(k)) && end - top >= 12 ? [{ group: h.dataset.group!, top: Math.round(top), height: Math.round(end - top) }] : []; });
  return below ? [...all, { group: STASH, top: Math.round(bottom), height: SHELF }] : all;
}
function zonesSoon(): void { clearTimeout(zoning); zoning = setTimeout(() => { const all = zones(), text = JSON.stringify(all); if (text !== told) { told = text; tell({ type: 'zones', zones: all }); } }, 120); }
list.addEventListener('scroll', zonesSoon, { passive: true }); window.addEventListener('resize', zonesSoon);
/** While a row is dragged there is a place to take it out of its group as well, also when nothing is unassigned. */
function offer(): void { if (view?.group === 'use' && !parts('.head.rest').length) { const e = el('div', { class: 'head rest offer' }, el('span', { class: 't' }, tr('group.rest')), el('span', { class: 'note' })), after = parts('.head.use').at(-1); e.dataset.group = 'rest'; if (after) (parts('.row').filter(r => r.dataset.group === after.dataset.group).at(-1) ?? after).after(e); } }
function stop(): void {
  if (!drag) return;
  clean(); shelve(false); for (const e of parts('.offer')) e.remove(); drag.el.classList.remove('dragged'); drag.ghost?.remove(); if (card.hasPointerCapture(drag.pointer)) card.releasePointerCapture(drag.pointer);
  drag = undefined; card.classList.remove('dragging');
  if (later) { view = later; later = undefined; draw(); }
}
list.addEventListener('pointerdown', e => {
  const target = e.target as HTMLElement, from = target.closest<HTMLElement>('.row, .head.move');
  if (e.button !== 0 || !from || target.closest('button') || from.dataset.want || from.dataset.space) return;
  drag = { el: from, x: e.clientX, y: e.clientY, id: from.dataset.id, group: from.dataset.group!, on: false, pointer: e.pointerId };
});
document.addEventListener('pointermove', e => {
  const d = drag;
  if (!d) return;
  if (!d.on) {
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) < 6) return;
    d.on = true; card.setPointerCapture(d.pointer); card.classList.add('dragging'); d.el.classList.add('dragged');
    d.ghost = el('div', { class: 'ghost' }, d.el.querySelector('.t')!.textContent!); card.append(d.ghost); if (menu) shut(); if (d.id) { offer(); if (d.group !== STASH && !rowIn(d.id)?.stays) shelve(true); }
  }
  const all = box(), area = list.getBoundingClientRect(), y = e.clientY, wide = d.ghost!.getBoundingClientRect().width;
  d.ghost!.style.left = `${Math.max(4, Math.min(e.clientX - all.left + 12, all.width - wide - 4))}px`; d.ghost!.style.top = `${y - all.top + 8}px`;
  if (y < area.top + 18) list.scrollTop -= 7; else if (y > area.bottom - 18) list.scrollTop += 7;
  clean(); d.to = undefined;
  const put = (at: number) => { list.append(line); line.style.top = `${at - 1}px`; }, own = (e: HTMLElement) => e.dataset.group === d.group && !e.dataset.want;
  if (e.clientX < all.left - 20 || e.clientX > all.right + 60) return;
  const under = (e: HTMLElement | undefined, to = e) => { const a = e?.getBoundingClientRect(), b = to?.getBoundingClientRect(); return !!a && !!b && y >= a.top && y <= b.bottom; };
  if (d.id && d.group !== STASH && !rowIn(d.id)?.stays && view?.aside && (shelf.isConnected ? under(shelf) : under(stashHead(), parts(`.row[data-group=${STASH}]`).at(-1)))) { light(STASH); d.to = { container: STASH }; }
  else if (d.id) {
    const rows = parts('.row').filter(own), first = rows[0].getBoundingClientRect(), last = rows.at(-1)!.getBoundingClientRect();
    if (y > first.top - 12 && y < last.bottom + 12) {
      const next = rows.find(r => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
      put(next ? next.offsetTop : rows.at(-1)!.offsetTop + rows.at(-1)!.offsetHeight);
      d.to = next ? { before: next.dataset.id } : { after: rows.at(-1)!.dataset.id };
    } else if (view?.group === 'use') {
      const at = parts('.head, .row').filter(r => r.getBoundingClientRect().top <= y).at(-1), head = at && parts('.head.use, .head.rest').find(h => h.dataset.group === at.dataset.group);
      if (head && !own(head)) { light(head.dataset.group!); d.to = { container: head.classList.contains('rest') ? null : head.dataset.group! }; }
    }
  } else {
    const heads = parts('.head.move'), end = (i: number) => heads[i + 1]?.getBoundingClientRect().top ?? (parts('.row').filter(r => r.dataset.group === heads[i].dataset.group).at(-1) ?? heads[i]).getBoundingClientRect().bottom;
    const next = heads.findIndex((h, i) => y < (h.getBoundingClientRect().top + end(i)) / 2), last = heads.at(-1)!, bottom = (parts('.row').filter(r => r.dataset.group === last.dataset.group).at(-1) ?? last);
    put(next >= 0 ? heads[next].offsetTop : bottom.offsetTop + bottom.offsetHeight);
    d.to = next >= 0 ? { before: heads[next].dataset.group } : { after: last.dataset.group };
  }
});
document.addEventListener('pointerup', () => {
  const d = drag;
  if (!d) return;
  const { on, to, id, group } = d;
  stop();
  if (!on) return;
  dropped = performance.now();
  const same = (key: string) => !to || ('before' in to && to.before === key) || ('after' in to && to.after === key);
  if (to && 'container' in to) tell({ type: 'assign', id: id!, container: to.container });
  else if (id && !same(id)) tell({ type: 'move', id, ...to });
  else if (!id && !same(group)) tell({ type: 'move-group', id: group, ...to });
  // The pointer may have been let go outside.
  if (!over) tell({ type: 'leave' });
});
document.addEventListener('pointercancel', stop);

// ---------------------------------------------------------------- what else the user does
list.addEventListener('click', e => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.row');
  // Letting go of a dragged row is no click on it, and a click beside a menu only closes that.
  if (!row || performance.now() - dropped < 80) return;
  if (menu) { shut(); return; }
  tell(row.dataset.space ? { type: 'workspace', id: row.dataset.space } : { type: 'pick', id: row.dataset.id! });
});
card.addEventListener('pointerdown', e => { if (menu && !menu.box.contains(e.target as Node) && !(e.target as HTMLElement).closest('[aria-expanded]')) { const was = menu.row; shut(); if (was || (e.target as HTMLElement).closest('.row')) dropped = performance.now() + 200; } }, true);
list.addEventListener('contextmenu', e => { e.preventDefault(); const row = (e.target as HTMLElement).closest<HTMLElement>('.row'); if (row?.dataset.id) rowMenu(row.dataset.id, e.clientX, e.clientY); else if (row?.dataset.space) spaceMenu(row.dataset.space, e.clientX, e.clientY); });
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (drag?.on) stop(); else shut(); } });
let swiped = 0, still = 0;
/** Two fingers across. Which way they went: the page only hears which way its content would go. */
card.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  e.preventDefault();
  if (performance.now() < still) return;
  const natural = (e as WheelEvent & { webkitDirectionInvertedFromDevice?: boolean }).webkitDirectionInvertedFromDevice !== false, left = e.deltaX > 0 === natural;
  swiped = left === (SWIPE_AWAY === 'left') ? swiped + Math.abs(e.deltaX) : 0;
  if (swiped > 40) { swiped = 0; still = performance.now() + 600; shut(); tell({ type: 'away' }); }
}, { passive: false });
document.documentElement.addEventListener('pointerenter', () => { over = true; tell({ type: 'enter' }); });
document.documentElement.addEventListener('pointerleave', () => { over = false; if (!menu && !drag?.on) tell({ type: 'leave' }); });

channel.onMessage<ToSide | ToAll>(m => {
  if (m?.to === 'all') { if (m.type === 'icons') { for (const [id, src] of Object.entries(m.icons)) icons.set(id, src); if (!drag?.on) redraw(); } return; }
  if (m?.to !== me) return;
  if (m.type === 'over') { under_ = m.group; shelve(m.group !== null); light(m.group); return; }
  if (m.type === 'draw') { if (drag?.on) later = m.view; else { view = m.view; redraw(); } }
  else { if (m.type === 'in') { told = ''; zonesSoon(); } if (m.type === 'out') { under_ = null; shelve(false); stop(); if (menu) { menu.box.remove(); menu = undefined; } over = false; } requestAnimationFrame(() => card.classList.toggle('in', m.type === 'in')); }
});
t.onChange(() => void t.load().then(draw).catch(() => {}));
void t.load().catch(() => {}).finally(() => tell({ type: 'hello' }));
