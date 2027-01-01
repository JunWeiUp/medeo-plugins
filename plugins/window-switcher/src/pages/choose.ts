// Which app is used here in place of one there is none of for this system (figure 12 of the additions): a list to search, those of the same
// kind first. The field stays the same one while the list changes, so that an input method is not disturbed.
import type { ChooseView } from '../messages.ts';
import type { Offer } from '../offers.ts';
import { button, el, iconOf } from './dom.ts';

const ASK_MS = 100;
interface Ports { tr(key: string, values?: Record<string, string | number>): string; title(text: string): HTMLElement; tell(m: { type: 'seek'; text: string } | { type: 'use'; app: string } | { type: 'cancel' }): void; measure(): void; card: HTMLElement }
export function choose({ tr, title, tell, card }: Ports) {
  let view: ChooseView | undefined, about = '', picked: string | undefined, asking: ReturnType<typeof setTimeout> | undefined;
  const list = el('div', { class: 'offers', role: 'listbox', testid: 'offers' }), field = el('input', { testid: 'choose-seek' }), all = (): Offer[] => view ? [...view.same, ...view.others] : [];
  const uses = button('', 'choose-use', () => { if (picked) tell({ type: 'use', app: picked }); }, 'primary');
  field.type = 'text'; field.autocomplete = 'off'; field.spellcheck = false; field.maxLength = 80;
  function pick(id: string | undefined, scroll = false): void {
    picked = id; uses.disabled = !id;
    for (const e of list.querySelectorAll<HTMLElement>('.offer')) { const on = e.dataset.id === id; e.setAttribute('aria-selected', String(on)); if (on && scroll) e.scrollIntoView({ block: 'nearest' }); }
  }
  function offer(o: Offer): HTMLElement { const e = el('div', { class: 'offer', role: 'option', testid: 'offer' }, iconOf(o.icon, o.name), el('span', { class: 't' }, o.name)); e.dataset.id = o.id; return e; }
  function fill(): void {
    const v = view!, at = list.scrollTop, head = (text: string) => el('div', { class: 'label' }, text);
    list.replaceChildren(...(v.same.length ? [head(tr('choose.same', { kind: v.of ?? '' })), ...v.same.map(offer)] : []), ...(v.others.length ? [head(tr(v.of ? 'choose.others' : 'choose.all')), ...v.others.map(offer)] : []), ...(all().length ? [] : [el('p', { class: 'note' }, tr('box.seek.none'))]));
    // What was typed means the first of them, as long as nothing else is chosen.
    pick(all().some(o => o.id === picked) ? picked : v.query.trim() ? all()[0]?.id : undefined); list.scrollTop = at;
  }
  field.addEventListener('input', () => { clearTimeout(asking); asking = setTimeout(() => { picked = undefined; tell({ type: 'seek', text: field.value }); }, ASK_MS); });
  field.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], ids = all().map(o => o.id);
    if (by && ids.length) { e.preventDefault(); const at = picked === undefined ? (by > 0 ? 0 : ids.length - 1) : (ids.indexOf(picked) + by + ids.length) % ids.length; pick(ids[at], true); }
    else if (e.key === 'Enter') { e.preventDefault(); if (picked) tell({ type: 'use', app: picked }); }
  });
  const idAt = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>('.offer')?.dataset.id;
  list.addEventListener('mousedown', e => e.preventDefault()); // the field keeps the keyboard
  list.addEventListener('click', e => { const id = idAt(e); if (id) pick(id); });
  list.addEventListener('dblclick', e => { const id = idAt(e); if (id) tell({ type: 'use', app: id }); });
  return {
    draw(v: ChooseView): void {
      const fresh = about !== v.app || !field.isConnected;
      view = v;
      if (!fresh) { fill(); return; }
      about = v.app; picked = v.now; field.value = v.query; field.placeholder = tr('box.seek'); field.setAttribute('aria-label', tr('box.seek')); uses.textContent = tr('choose.use'); list.scrollTop = 0;
      card.replaceChildren(title(tr(`choose.title.${v.system}`, { app: v.app })), el('div', { class: 'body' }, field, list,
        el('div', { class: 'actions' }, uses, button(tr('choose.not'), 'choose-not', () => tell({ type: 'use', app: '' })), el('span', { class: 'space' }), button(tr('form.cancel'), 'cancel', () => tell({ type: 'cancel' }))),
        el('p', { class: 'note' }, tr(`choose.once.${v.system}`))));
      fill(); pick(picked, true); field.focus();
    },
    /** Another dialog is shown, or this one is closed: the next time it begins anew. */
    forget(): void { about = ''; clearTimeout(asking); },
  };
}
