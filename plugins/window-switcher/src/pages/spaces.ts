// The page "Workspaces" of the settings (figure 9 of the additions): the workspaces next to each other, and of the one that is chosen its
// name, its drawing, its key and its groups. There is no button to save: everything counts as it is done.
import { capabilities } from '@one2x/medeo-plugin-sdk';
import { address } from '../data/targets.ts';
import type { Overflow, Priority, Target } from '../data/types.ts';
import type { BoxView, FromHome, SettingsView, SpaceChange, ToHome } from '../messages.ts';
import { actions, field, input, name, pick, row, small, toggle } from './controls.ts';
import type { Gone } from '../trash.ts';
import { button, el, iconOf } from './dom.ts';
import { NAMES, face, shape } from './shapes.ts';

type Said = FromHome extends infer M ? M extends FromHome ? Omit<M, 'from'> : never : never;
interface Ports {
  tr(key: string, values?: Record<string, string | number>): string; locale(): string;
  tell(m: Said): void; paint(): void;
  /** Something is dragged: until it is let go nothing is drawn anew. */
  hold(on: boolean): void;
  /** The page is being drawn anew: fields lose the focus and get it back, and the user has not done that. */
  drawing(): boolean;
  /** What a key is, with what changes it; what is wrong with one that was pressed. */
  keys(id: string, shown: string, changed: boolean): HTMLElement[]; fault(id: string): HTMLElement[];
  /** Into this field, with all of it selected. */
  choose(id: string): void;
}
/** A window is found, or an app, a moment after the last letter; a name counts then. */
const ASK_MS = 120, NAME_MS = 300;
/** For so long a button that asks once more waits for the answer. */
const SURE_MS = 5000;
/** As many apps as are offered before somebody types. */
const OFFERED = 12, CAPACITY = [1, 2, 3, 4, 5, 6];
const SIGNS = { folder: '▤', file: '▯', address: '⌁' } as const;
type App = { id: string; name: string; icon: string };
type Adding = { kind: 'app'; text: string; found?: App[] } | { kind: 'title'; app: string; text: string; windows?: string[] } | { kind: 'address'; text: string; wrong?: true };

export function spacesPage({ tr, locale, tell, paint, hold, drawing, keys, fault, choose }: Ports) {
  /** The group that is open, what is added to it just now, whose drawings are shown, and why something was not taken. */
  let open: string | undefined, adding: Adding | undefined, drawings: string | undefined, problem = '', asking: ReturnType<typeof setTimeout> | undefined, saving: ReturnType<typeof setTimeout> | undefined;
  /** Names as they are typed: a name that came back from the worker must not get in the way. */
  const typed = new Map<string, string>(), join = (all: string[]) => all.join(locale().startsWith('zh') ? '、' : ', ');
  const add = (next: Adding | undefined) => { adding = next; problem = ''; clearTimeout(asking); };
  const show = (box: string | undefined) => { open = box; add(undefined); drawings = undefined; paint(); };

  // ---------------------------------------------------------------- a name, and its drawing
  /** All of it is selected when the user goes into it, so that typing replaces it (R21). An empty one is none: the old one is there again. */
  function nameField(id: string, label: string, now: string, put: (text: string) => void): HTMLElement {
    const save = () => { clearTimeout(saving); const text = typed.get(id)?.trim(); if (text && text !== now) put(text); };
    const e = input(id, label, typed.get(id) ?? now, now, text => { typed.set(id, text); clearTimeout(saving); saving = setTimeout(save, NAME_MS); }, () => e.blur(), () => { typed.delete(id); clearTimeout(saving); e.value = now; e.blur(); });
    e.maxLength = 40;
    e.addEventListener('focus', () => { if (!drawing()) e.select(); });
    e.addEventListener('blur', () => { if (drawing() || !typed.has(id)) return; save(); typed.delete(id); setTimeout(paint, NAME_MS); });
    return e;
  }
  /** The first character of the name, or one of the drawings (add. 9.2). */
  const drawingsOf = (now: string, text: string, put: (icon: string) => void): HTMLElement => el('div', { class: 'drawings', role: 'radiogroup', label: tr('space.icon') }, ...['', ...NAMES].map(icon => {
    const e = name(button('', `icon-${icon || 'letter'}`, () => { drawings = undefined; put(icon); paint(); }), `icon-${icon}`);
    e.append(shape(icon) ?? ([...text][0]?.toUpperCase() ?? '')); e.setAttribute('role', 'radio'); e.setAttribute('aria-checked', String(icon === now)); e.setAttribute('aria-label', icon || tr('space.icon.letter')); if (!icon) e.title = tr('space.icon.letter');
    return e;
  }));
  function drawer(of: string, shows: Node | undefined): HTMLElement {
    const e = small('', `icons-${of}`, () => { drawings = drawings === of ? undefined : of; paint(); }, 'drawer');
    e.append(...(shows ? [shows] : []), tr('space.icon')); e.setAttribute('aria-expanded', String(drawings === of));
    return e;
  }

  // ---------------------------------------------------------------- another order
  /** Its handle is dragged, or moved with the arrow keys; `across`: next to each other, and then with ⌥, as the arrows alone go from one to the next. */
  function movable(handle: HTMLElement, id: string, all: readonly string[], items: () => HTMLElement[], across: boolean, put: (before: string | null) => void): void {
    const at = all.indexOf(id);
    handle.addEventListener('keydown', e => {
      const by = across ? (e.altKey ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : undefined) : { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!by) return;
      e.preventDefault(); e.stopPropagation();
      if (at + by >= 0 && at + by < all.length) put(by < 0 ? all[at - 1] : all[at + 2] ?? null);
    });
    handle.addEventListener('pointerdown', from => {
      if (from.button !== 0) return;
      const line = el('div', { class: across ? 'insert across' : 'insert' });
      let on = false, before: string | null | undefined;
      const move = (e: PointerEvent) => {
        if (e.pointerId !== from.pointerId) return;
        const list = items();
        if (!on) { if (Math.abs(e.clientX - from.clientX) + Math.abs(e.clientY - from.clientY) < 6) return; on = true; hold(true); document.body.classList.add('dragging'); list[at]?.classList.add('dragged'); }
        const box = (o: HTMLElement) => o.getBoundingClientRect(), next = list.find(o => { const b = box(o); return across ? e.clientY < b.top || (e.clientY <= b.bottom && e.clientX < b.left + b.width / 2) : e.clientY < b.top + b.height / 2; });
        before = next ? next.dataset.id! : null;
        const beside = next ?? list.at(-1)!, b = box(beside), o = box(beside.offsetParent as HTMLElement);
        beside.parentElement!.append(line);
        Object.assign(line.style, across ? { left: `${(next ? b.left - 5 : b.right + 3) - o.left}px`, top: `${b.top - o.top}px`, height: `${b.height}px` } : { top: `${(next ? b.top : b.bottom) - o.top - 1}px` });
      };
      const end = (e: PointerEvent) => {
        if (e.pointerId !== from.pointerId) return;
        for (const [type, run] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]] as const) document.removeEventListener(type, run as (e: Event) => void);
        line.remove(); document.body.classList.remove('dragging'); items()[at]?.classList.remove('dragged');
        if (!on) return;
        // Letting go of it is no click on it.
        const click = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener('click', click, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', click, true), 0);
        if (e.type === 'pointerup' && before !== undefined && before !== id && before !== (all[at + 1] ?? null)) put(before);
        hold(false);
      };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
    });
  }

  // ---------------------------------------------------------------- one group
  const tag = (id: string, key: string, put: (key: string) => void, ...inside: (Node | string | false | undefined)[]) => {
    const e = el('span', { class: 'tag', testid: id }, ...inside), gone = name(button('✕', `${id}-gone`, () => put(key)), `gone-${key}`);
    gone.setAttribute('aria-label', tr('box.drop', { what: e.textContent ?? '' })); e.append(gone);
    return e;
  };
  const quote = (text: string) => el('em', {}, tr('box.titled', { text }));
  function chip(text: string, id: string, run: () => void, icon?: Node, more?: string): HTMLElement { const e = small('', id, run, 'chip'); e.append(...(icon ? [icon] : []), text, ...(more ? [el('em', {}, more)] : [])); return e; }
  function line(b: BoxView, all: readonly BoxView[], put: (change: SpaceChange) => void): HTMLElement {
    const handle = name(button('⠿', 'box-move', () => {}, 'handle'), `move-${b.id}`), what = join([...new Set(b.takes.map(t => t.name))]), drawing = shape(b.icon);
    const e = el('div', { class: 'box', testid: 'box' }, handle, el('span', { class: 't' }, drawing, el('b', {}, b.name), el('small', {}, what || tr('box.empty'))), el('span', { class: 'note' }, b.span), small(tr('key.change'), `box-${b.id}`, () => show(b.id)));
    e.dataset.id = b.id; handle.setAttribute('aria-label', tr('box.move', { name: b.name })); handle.title = tr('space.groups.drag');
    movable(handle, b.id, all.map(o => o.id), () => [...document.querySelectorAll<HTMLElement>('.boxes > [data-id]')], false, before => put({ what: 'move', before }));
    return e;
  }
  function form(b: BoxView, v: SettingsView, put: (change: SpaceChange) => void): HTMLElement {
    const whole = (id: string) => b.takes.some(t => t.key === `rule:${id}:`), running = v.apps.map(({ id, name, icon }) => ({ id, name, icon })), a = adding, text = a?.text.trim() ?? '';
    const start = (next: Adding, id: string) => { add(a?.kind === next.kind ? undefined : next); paint(); if (adding) choose(id); }, take = (rule: { app?: string; kind?: string; title?: string }) => { add(undefined); put({ what: 'take', ...rule }); paint(); }, close = () => { add(undefined); paint(); };
    // A title is looked for in an app of this group first.
    const first = (running.find(r => b.takes.some(k => k.key.startsWith(`rule:${r.id}:`))) ?? running[0])?.id ?? '';
    const later = (job: () => void) => { clearTimeout(asking); asking = setTimeout(job, ASK_MS); };
    const adds = (kind: Adding['kind'], label: string, next: Adding, id: string, off = false) => { const e = small(label, `add-${kind}`, () => start(next, id)); e.setAttribute('aria-expanded', String(a?.kind === kind)); e.disabled = off; return e; };
    const parts: (Node | false | undefined)[] = [
      field(tr('form.name'), nameField('box-name', tr('save.group'), b.name, name => put({ what: 'name', text: name })), drawer(b.id, shape(b.icon))),
      drawings === b.id && field('', drawingsOf(b.icon, b.name, icon => put({ what: 'icon', icon }))),
      field(tr('box.takes'), ...b.takes.map(t => tag('take', t.key, key => put({ what: 'drop', key }), t.icon !== '' && iconOf(t.icon), t.name, t.kind && el('em', {}, tr('box.kind')), t.window ? el('em', {}, t.title || tr('box.window')) : t.title !== undefined && quote(t.title), t.here !== undefined && el('em', { class: 'here' }, t.here), t.choose && small(tr('key.change'), `choose-${t.key}`, () => put({ what: 'choose', key: t.key }), 'other'))),
        adds('app', tr('box.add_app'), { kind: 'app', text: '' }, 'box-seek'), adds('title', tr('box.add_title'), { kind: 'title', app: first, text: '' }, 'box-title', !running.length)),
    ];
    if (a?.kind === 'app') {
      const found = (text ? a.found ?? [] : running.filter(r => !whole(r.id)).slice(0, OFFERED)).filter(r => !whole(r.id)), kinds = v.spaces.kinds.filter(k => !whole(`kind ${k.id}`) && (!text || k.name.toLowerCase().includes(text.toLowerCase()))), one = found[0];
      parts.push(el('div', { class: 'adding' }, input('box-seek', tr('box.seek'), a.text, tr('box.seek'), value => { a.text = value; if (!value.trim()) { a.found = undefined; clearTimeout(asking); paint(); } else later(() => { if (adding === a) tell({ type: 'seek', text: a.text }); }); }, () => { if (text && one) take({ app: one.id }); }, close),
        el('div', { class: 'chips', testid: 'offers' }, ...kinds.map(k => chip(k.name, 'offer', () => take({ kind: k.id }), undefined, tr('box.kind'))), ...found.map(r => chip(r.name, 'offer', () => take({ app: r.id }), iconOf(r.icon, r.name))), text && a.found && !found.length && !kinds.length ? el('span', { class: 'note' }, tr('box.seek.none')) : '')));
    }
    if (a?.kind === 'title') {
      const save = () => { if (a.text.trim()) take({ app: a.app, title: a.text }); }, look = () => { a.windows = undefined; later(() => { if (adding === a && a.text.trim()) tell({ type: 'preview', app: a.app, text: a.text, into: b.id }); else paint(); }); }, saves = button(tr('box.add_this'), 'box-title-save', save, 'primary small');
      saves.disabled = !text;
      parts.push(el('div', { class: 'adding' }, el('span', { class: 'inside' }, pick('box-title-app', tr('apps.app'), a.app, running.map(r => [r.id, r.name]), id => { a.app = id; look(); }), input('box-title', tr('ignored.text'), a.text, tr('box.title.hint'), value => { a.text = value; saves.disabled = !value.trim(); look(); }, save, close), saves),
        el('p', { class: 'preview', role: 'status', testid: 'preview' }, ...(!text ? [tr('box.preview.empty')] : [a.windows === undefined ? '…' : a.windows.length ? tr('box.preview', { n: a.windows.length, windows: join(a.windows.slice(0, 6)) + (a.windows.length > 6 ? ' …' : '') }) : tr('box.preview.none'), el('br'), tr('ignored.syncs', { text })]))));
    }
    const capacity: [string, string][] = [['', tr('box.capacity.any')], ...[...new Set([...CAPACITY, ...(b.capacity ? [b.capacity] : [])])].sort((x, y) => x - y).map((n): [string, string] => [String(n), tr('box.capacity.n', { n })])];
    const priorities = el('span', { class: 'segments', role: 'radiogroup', label: tr('box.priority') }, ...(['main', 'side', 'stack'] as Priority[]).map(p => { const e = name(button(tr(`priority.${p}`), `priority-${p}`, () => put({ what: 'priority', priority: p })), `priority-${p}`); e.setAttribute('role', 'radio'); e.setAttribute('aria-checked', String(p === b.priority)); return e; }));
    const kindsOf = [...new Map(b.opens.filter(o => o.with).map(o => [`${o.kind} ${o.with}`, tr('box.opens.with', { what: tr(`box.opens.${o.kind}`), app: o.with! })])).values()];
    parts.push(
      field(tr('box.priority'), priorities, el('small', {}, tr(`priority.${b.priority}.detail`))),
      field(tr('box.capacity'), pick('capacity', tr('box.capacity'), b.capacity ? String(b.capacity) : '', capacity, n => put({ what: 'limit', capacity: n ? Number(n) : null, overflow: b.overflow })),
        ...(b.capacity ? [el('span', { class: 'note' }, tr('box.overflow')), pick('overflow', tr('box.overflow'), b.overflow, (['stack', 'stash', 'unassigned'] as Overflow[]).map(o => [o, tr(`overflow.${o}`)]), o => put({ what: 'limit', capacity: b.capacity, overflow: o as Overflow }))] : [])),
      field(tr('box.opens'), ...b.opens.map(o => { const sign = el('span', { class: 'sign' }, SIGNS[o.kind]); sign.setAttribute('aria-hidden', 'true'); return tag('open', o.key, key => put({ what: 'detach', key }), sign, o.name); }),
        ...(['folder', 'file'] as const).map(kind => { const e = small(tr('box.opens.add', { what: tr(`box.opens.${kind}`) }), `add-${kind}`, () => void attach(kind, put)); e.disabled = !b.can.includes(kind); return e; }), adds('address', tr('box.opens.add', { what: tr('box.opens.address') }), { kind: 'address', text: '' }, 'box-address', !b.can.includes('address'))),
    );
    if (a?.kind === 'address') {
      const save = () => { const url = address(a.text); if (!url) { if (a.text.trim()) { a.wrong = true; paint(); } return; } add(undefined); put({ what: 'address', url }); paint(); };
      parts.push(el('div', { class: 'adding' }, el('span', { class: 'inside' }, input('box-address', tr('box.opens.address'), a.text, 'https://', value => { a.text = value; if (a.wrong) { delete a.wrong; paint(); } }, save, close), button(tr('box.add_this'), 'box-address-save', save, 'primary small')), a.wrong && el('p', { class: 'wrong', role: 'alert' }, tr('box.address.wrong'))));
    }
    parts.push(problem !== '' && el('p', { class: 'wrong hint', role: 'alert' }, problem), el('p', { class: 'note hint' }, [...kindsOf, tr(b.can.length || !b.takes.length ? 'box.opens.here' : 'box.opens.none')].join(locale().startsWith('zh') ? '' : ' ')),
      actions(small(tr('box.done'), 'box-done', () => { show(undefined); document.querySelector<HTMLElement>(`[data-f="box-${CSS.escape(b.id)}"]`)?.focus(); }), el('span', { class: 'space' }), small(tr('box.remove'), 'box-remove', () => { show(undefined); put({ what: 'remove' }); }, 'danger')));
    const e = el('div', { class: 'form group', role: 'group', label: b.name, testid: 'box-form' }, ...parts.filter((p): p is Node => !!p));
    e.dataset.id = b.id;
    return e;
  }
  /** Only a window may ask for it: the user picks in the dialog of the system. Medeo refuses what would run something. */
  async function attach(kind: 'file' | 'folder', put: (change: SpaceChange) => void): Promise<void> {
    add(undefined);
    try { put({ what: 'attach', target: await capabilities.invoke<Target>('applications.pick', { kind }) }); } catch (error) { if (!/cancelled/.test(String(error))) { console.warn('pick', error); problem = tr('box.opens.refused'); } }
    paint();
  }

  // ---------------------------------------------------------------- what was deleted
  /** This one is about to go for good: the button asks once more (add. 11.4). */
  let sure: string | undefined, unsure: ReturnType<typeof setTimeout> | undefined;
  function goneRow(g: Gone): HTMLElement {
    const purge = small(tr(sure === g.id ? 'trash.sure' : 'trash.purge'), `purge-${g.id}`, () => {
      clearTimeout(unsure);
      if (sure === g.id) { sure = undefined; tell({ type: 'purge', id: g.id }); return; }
      sure = g.id; unsure = setTimeout(() => { sure = undefined; paint(); }, SURE_MS); paint();
    }, 'danger');
    return row(el('b', {}, g.name), [[tr('trash.groups', { n: g.groups }), tr('trash.days', { n: g.days })].join(locale().startsWith('zh') ? '，' : ' · ')], small(tr('trash.restore'), `restore-${g.id}`, () => { show(undefined); tell({ type: 'restore', id: g.id }); }), purge);
  }
  const goneList = (all: Gone[]): Node[] => all.length ? [el('h2', {}, tr('trash.title')), ...all.map(goneRow)] : [];

  // ---------------------------------------------------------------- the page
  function draw(v: SettingsView): Node[] {
    const { list, at, full } = v.spaces;
    if (!at) return [el('p', { class: 'empty', testid: 'no-spaces' }, tr('space.none')), ...goneList(v.spaces.gone)];
    const i = list.findIndex(w => w.id === at.id), put = (change: SpaceChange, box?: string) => tell({ type: 'edit', id: at.id, ...(box ? { box } : {}), change }), ids = list.map(w => w.id);
    if (open && !at.boxes.some(b => b.id === open)) { open = undefined; add(undefined); }
    const tabs = el('div', { class: 'tabs', role: 'radiogroup', label: tr('side.workspaces') }, ...list.map((w, n) => {
      const e = name(button('', 'space', () => { if (w.id === at.id) return; open = undefined; add(undefined); drawings = undefined; typed.clear(); tell({ type: 'space', id: w.id }); }), `space-${w.id}`);
      e.append(face(w, n), el('span', { class: 't' }, w.name)); e.dataset.id = w.id; e.setAttribute('role', 'radio'); e.setAttribute('aria-checked', String(w.id === at.id)); e.title = tr('space.drag');
      movable(e, w.id, ids, () => [...document.querySelectorAll<HTMLElement>('.tabs > [data-id]')], true, before => tell({ type: 'edit', id: w.id, change: { what: 'move', before } }));
      return e;
    }));
    const adds = small(tr('box.add'), 'box-add', () => put({ what: 'add' }));
    adds.disabled = !!full;
    return [
      tabs, field(tr('form.name'), nameField(`space-name`, tr('form.name'), at.name, text => put({ what: 'name', text })), drawer(at.id, face(at, i))),
      ...(drawings === at.id ? [field('', drawingsOf(at.icon, at.name, icon => put({ what: 'icon', icon })))] : []),
      field(tr('form.keys'), ...keys(`space-${at.id}`, at.keys, !!at.own), ...(at.by ? [el('span', { class: 'wrong' }, tr('key.taken', { keys: at.keys, who: at.by }))] : []), ...fault(`space-${at.id}`), ...(at.own ? [] : [el('small', {}, tr('space.keys.usual'))])),
      row(tr('space.open'), tr(at.open ? 'space.open.on' : 'space.open.off'), toggle(at.open, 'space-open', tr('space.open'), on => put({ what: 'open', on }))),
      el('h2', {}, tr('space.groups'), el('small', {}, tr('space.groups.drag'))),
      el('div', { class: 'boxes', testid: 'boxes' }, ...at.boxes.map(b => b.id === open ? form(b, v, change => put(change, b.id)) : line(b, at.boxes, change => put(change, b.id)))),
      actions(adds, el('span', { class: 'space' }), small(tr('space.remove', { name: at.name }), 'space-remove', () => { show(undefined); put({ what: 'remove' }); }, 'danger')),
      ...goneList(v.spaces.gone),
    ];
  }
  return {
    draw,
    heard(m: Extract<ToHome, { type: 'added' | 'sought' | 'preview' }>): void {
      // A group that has only just come has a name already, and typing replaces it (R21).
      if (m.type === 'added') { open = m.id; drawings = undefined; add({ kind: 'app', text: '' }); paint(); choose('box-name'); }
      else if (m.type === 'sought') { if (adding?.kind === 'app' && adding.text === m.text) { adding.found = m.apps; paint(); } }
      else if (adding?.kind === 'title' && adding.text === m.text && adding.app === m.app) { adding.windows = m.windows; paint(); }
    },
    /** Another page is shown. */
    leave(): void { open = undefined; drawings = undefined; sure = undefined; add(undefined); typed.clear(); },
  };
}
export type SpacesPage = ReturnType<typeof spacesPage>;
