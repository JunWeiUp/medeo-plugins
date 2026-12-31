// The layout of a workspace, drawn (WF-6, figure 13): each display as it is, with a block for each group. The line between two is dragged, or
// moved with the arrow keys; a block that is dropped on another changes places with it. Nothing is set before the user agrees. The layouts of
// other computers can be looked at and copied, not changed.
import { alike, behind, dividers, drag, shareOf, sideOf, swap, take, type Divider, type Regions, type Shape } from '../data/layout.ts';
import type { LayoutView, OtherSet } from '../messages.ts';
import { button, el } from './dom.ts';

/** How large all displays together are drawn, three or more of them wider where the window is (src/layouts.ts), and the gap between them.
 * `BESIDE`: what else is beside them. */
const WIDE = 420, WIDER = 620, HIGH = 200, GAP = 8, BESIDE = 260;
const STEP = 0.02;
interface Ports { tr(key: string, values?: Record<string, string | number>): string; locale(): string; tint(i: number): string; title(text: string): HTMLElement; tell(m: { type: 'layout'; regions: Regions } | { type: 'set-name'; name: string } | { type: 'cancel' }): void; measure(): void; card: HTMLElement }

export function layout({ tr, locale, tint, title, tell, measure, card }: Ports) {
  /** `away`: the layout of another computer that is looked at. */
  let view: LayoutView | undefined, regions: Regions = {}, about = '', naming = false, away: string | undefined, width = 0;
  const looked = (): { device: string; set: OtherSet } | undefined => view?.others?.flatMap(({ device, sets }) => sets.map(set => ({ device, set }))).find(o => o.set.id === away);
  const boxes = () => view!.boxes, nameOf = (id: string) => boxes().find(b => b.id === id)?.name ?? '', mark = (id: string) => tint(boxes().findIndex(b => b.id === id));
  const words = (r: Regions[string]) => { const side = sideOf(r.area); return side === 'all' ? tr('area.all') : `${tr(`area.${side}`)} ${shareOf(r.area)}`; };

  // ---------------------------------------------------------------- the displays
  let stage: HTMLElement;
  function drawn(): HTMLElement {
    width = card.clientWidth;
    const other = looked()?.set, shapes = other?.shapes ?? view!.shapes, wide = shapes.reduce((n, s) => n + s.width, 0), k = Math.min((Math.min(shapes.length > 2 ? WIDER : WIDE, width - BESIDE) - GAP * (shapes.length - 1)) / wide, HIGH / Math.max(...shapes.map(s => s.height))), places = other?.regions ?? regions, hidden = behind(boxes(), places);
    stage = el('div', { class: other ? 'stage only' : 'stage', testid: 'layout' }, ...shapes.map(s => displayOf(s, k, places, hidden, !!other)));
    return stage;
  }
  function displayOf(s: Shape, k: number, regions: Regions, hidden: Record<string, string>, only: boolean): HTMLElement {
    const e = el('div', { class: 'display' }), here = boxes().filter(b => regions[b.id]?.display === s.key), count = new Map<string, number>();
    e.dataset.display = s.key; Object.assign(e.style, { width: `${Math.round(s.width * k)}px`, height: `${Math.round(s.height * k)}px` });
    for (const b of here.filter(b => !hidden[b.id])) {
      const r = regions[b.id], [x, y, w, h] = r.area, block = el('div', { class: `block ${mark(b.id)}`, testid: 'block' }, el('b', {}, b.name), el('small', {}, words(r)));
      block.dataset.box = b.id; Object.assign(block.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
      e.append(block);
    }
    // Behind another one only its name shows, at the bottom of the one in front.
    for (const b of here.filter(b => hidden[b.id])) {
      const front = hidden[b.id], [x, y, , h] = regions[front].area, n = count.get(front) ?? 0, tag = el('div', { class: `block back ${mark(b.id)}`, testid: 'block' }, el('b', {}, b.name));
      count.set(front, n + 1); tag.dataset.box = b.id; Object.assign(tag.style, { left: `calc(${x * 100}% + 8px)`, bottom: `calc(${(1 - y - h) * 100}% + ${8 + n * 24}px)` });
      e.append(tag);
    }
    if (!only) for (const d of dividers(regions).filter(d => d.display === s.key)) {
      const line = el('div', { class: d.across ? 'divider across' : 'divider', role: 'separator', testid: 'divider', label: tr('layout.divider') });
      line.tabIndex = 0; line.setAttribute('aria-orientation', d.across ? 'horizontal' : 'vertical'); line.setAttribute('aria-valuenow', String(Math.round(d.at * 100))); line.dataset.at = `${d.display}:${d.across ? 'y' : 'x'}`;
      Object.assign(line.style, d.across ? { top: `${d.at * 100}%`, left: `${d.from * 100}%`, width: `${(d.to - d.from) * 100}%` } : { left: `${d.at * 100}%`, top: `${d.from * 100}%`, height: `${(d.to - d.from) * 100}%` });
      line.addEventListener('pointerdown', event => { if (event.button === 0) { event.preventDefault(); line.focus(); pull(d, e, event); } });
      line.addEventListener('keydown', event => { const by = { ArrowLeft: -STEP, ArrowUp: -STEP, ArrowRight: STEP, ArrowDown: STEP }[event.key]; if (by) { event.preventDefault(); regions = drag(regions, d, d.at + by); paint(); stage.querySelector<HTMLElement>(`[data-at="${CSS.escape(line.dataset.at!)}"]`)?.focus(); } });
      e.append(line);
    }
    return e;
  }

  // ---------------------------------------------------------------- what is dragged
  function pull(d: Divider, on: HTMLElement, from: PointerEvent): void {
    const start = regions, box = on.getBoundingClientRect();
    follow(from, event => { regions = drag(start, d, d.across ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width); paint(true); });
  }
  function follow(from: PointerEvent, move: (event: PointerEvent) => void, done?: (event: PointerEvent | undefined) => void): void {
    const { pointerId } = from, moved = (event: PointerEvent) => { if (event.pointerId === pointerId) move(event); };
    const end = (event?: PointerEvent) => { document.removeEventListener('pointermove', moved); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', gone); document.body.classList.remove('dragging'); done?.(event); paint(); }, up = (event: PointerEvent) => { if (event.pointerId === pointerId) end(event); }, gone = () => end();
    document.addEventListener('pointermove', moved); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', gone); document.body.classList.add('dragging');
  }
  card.addEventListener('pointerdown', event => {
    const block = (event.target as HTMLElement).closest<HTMLElement>('.stage .block'), id = block?.dataset.box;
    if (event.button !== 0 || !id || !view || looked()) return;
    let ghost: HTMLElement | undefined, on: string | undefined;
    const under = (e: PointerEvent) => document.elementsFromPoint(e.clientX, e.clientY).map(o => o.closest<HTMLElement>('.stage .block:not(.back)')?.dataset.box).find(o => o && o !== id);
    follow(event, e => {
      if (!ghost) { if (Math.abs(e.clientX - event.clientX) + Math.abs(e.clientY - event.clientY) < 6) return; ghost = el('div', { class: `ghost ${mark(id)}` }, nameOf(id)); document.body.append(ghost); }
      ghost.style.left = `${e.clientX + 10}px`; ghost.style.top = `${e.clientY + 6}px`; on = under(e);
      for (const o of stage.querySelectorAll<HTMLElement>('.block')) o.classList.toggle('over', o.dataset.box === on);
    }, e => { ghost?.remove(); if (e && ghost && on) regions = swap(boxes(), regions, id, on); });
  });

  // ---------------------------------------------------------------- what there is to start from, and the words
  /** `yesterday`, `last week`: when these displays were used the last time. */
  function when(at: number): string {
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400_000), f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
    return tr('layout.used', { when: days < 7 ? f.format(-Math.max(0, days), 'day') : days < 31 ? f.format(-Math.round(days / 7), 'week') : f.format(-Math.round(days / 30), 'month') });
  }
  function sources(v: LayoutView): HTMLElement {
    const other = looked(), own = !alike(regions, v.suggested, v.boxes), e = el('div', { class: 'from' }, el('h3', {}, tr('layout.here')));
    if (other) { const back = button('', 'layout-mine', () => { away = undefined; paint(); }, 'source'); back.append(el('span', { class: 't' }, v.set), el('small', {}, tr(own ? 'layout.own' : 'layout.suggested'))); e.append(back); } else if (naming) {
      const field = el('input', { testid: 'set-name', label: tr('layout.name') }), done = (keep: boolean) => { naming = false; if (keep && field.value.trim() && field.value.trim() !== v.set) tell({ type: 'set-name', name: field.value }); paint(); };
      field.type = 'text'; field.value = v.set; field.maxLength = 40; field.spellcheck = false; let over = false;
      field.addEventListener('keydown', event => { if (event.isComposing || event.keyCode === 229) return; if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); over = true; done(event.key === 'Enter'); } }); field.addEventListener('blur', () => { if (!over) { over = true; done(true); } });
      e.append(el('div', { class: 'source on' }, field)); queueMicrotask(() => { field.focus(); field.select(); });
    } else e.append(el('div', { class: 'source on' }, el('span', { class: 't' }, v.set), el('small', {}, tr(own ? 'layout.own' : 'layout.suggested')), button(tr('layout.rename'), 'rename-set', () => { naming = true; paint(); }, 'rename')));
    if (v.now) { const now = button('', 'layout-now', () => { regions = v.now!; away = undefined; paint(); }, 'source'); now.append(el('span', { class: 't' }, tr('layout.now')), el('small', {}, tr('layout.now.detail'))); e.append(el('h3', {}, tr('layout.from')), now); }
    for (const { device, sets } of v.others ?? []) e.append(el('h3', {}, device), ...sets.map(s => { const b = button('', 'layout-other', () => { away = s.id; naming = false; paint(); }, s.id === away ? 'source on' : 'source'); b.append(el('span', { class: 't' }, s.name), el('small', {}, when(s.used))); b.setAttribute('aria-pressed', String(s.id === away)); return b; }));
    return e;
  }
  function paint(moving = false): void {
    const v = view!, other = looked(), places = other?.set.regions ?? regions, hidden = behind(v.boxes, places), first = document.activeElement?.closest<HTMLElement>('[data-testid]')?.dataset.testid, lines = [...v.boxes.filter(b => hidden[b.id]).map(b => tr('layout.behind', { name: b.name, front: nameOf(hidden[b.id]) })), ...v.boxes.filter(b => !places[b.id]).map(b => tr('layout.none', { name: b.name })), ...(other ? [] : [tr(dividers(regions).length ? 'layout.hint' : 'layout.hint.only')])];
    if (moving) { const next = drawn(); card.querySelector('.stage')!.replaceWith(next); return; }
    if (other) {
      const { device, set } = other, takes = button(tr('layout.take'), 'layout-take', () => { regions = take(v.boxes, set.regions, set.shapes, v.shapes); away = undefined; paint(); }, 'primary'), head = title(tr('layout.title.other', { name: v.name, device }));
      head.append(el('span', { class: 'view-only' }, tr('layout.only')));
      card.replaceChildren(head, el('div', { class: 'body layout' }, sources(v), el('div', { class: 'what' }, drawn(), el('p', {}, [tr('layout.elsewhere', { device, set: set.name }), ...lines].join(locale().startsWith('zh') ? '' : ' ')), el('div', { class: 'actions' }, takes, button(tr('layout.mine'), 'layout-back', () => { away = undefined; paint(); })))));
      (first && first !== 'layout-other' && card.querySelector<HTMLElement>(`[data-testid="${CSS.escape(first)}"]`) || takes).focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      measure(); return;
    }
    const reset = button(tr('layout.reset'), 'layout-reset', () => { regions = v.suggested; paint(); }), go = button(tr(v.first ? 'layout.launch' : 'layout.go'), 'layout-go', () => tell({ type: 'layout', regions }), 'primary');
    reset.disabled = alike(regions, v.suggested, v.boxes);
    card.replaceChildren(title(tr('layout.title', { name: v.name, n: v.shapes.length })), el('div', { class: 'body layout' }, sources(v), el('div', { class: 'what' }, drawn(), el('p', {}, lines.join(locale().startsWith('zh') ? '' : ' ')), el('div', { class: 'actions' }, go, reset, el('span', { class: 'space' }), button(tr('form.cancel'), 'cancel', () => tell({ type: 'cancel' }))))));
    if (!naming) (first && card.querySelector<HTMLElement>(`[data-testid="${CSS.escape(first)}"]`) || go).focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    measure();
  }
  return {
    draw(v: LayoutView): void {
      const now = JSON.stringify([v.space, v.shapes, v.boxes.map(b => b.id)]);
      // What the user has dragged stays, unless this is about other displays.
      if (now !== about) { about = now; regions = v.regions; naming = false; away = undefined; }
      view = v; paint();
    },
    /** The window may have become wider or narrower: the displays are drawn to fit. What the user is in the middle of ends with drawing all of it. */
    resized(): void { if (about && !naming && card.clientWidth !== width && !document.body.classList.contains('dragging')) paint(); },
    /** Another dialog is shown: the next time it begins anew. */
    forget(): void { about = ''; },
  };
}
