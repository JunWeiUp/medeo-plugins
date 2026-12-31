// The page of the line at the bottom of the display. It says how large its text is, and shows it once its window has that size.
import { channel } from '@one2x/medeo-plugin-sdk';
import type { FromToast, ToToast } from '../messages.ts';
import { button, el, rich, send } from './dom.ts';

const card = document.getElementById('toast')!, tell = (m: FromToast) => send(m);
let n = 0;
channel.onMessage<ToToast>(m => {
  if (m?.to !== 'toast') return;
  if (m.type === 'say') {
    n = m.n; card.classList.remove('in');
    card.replaceChildren(el('span', { class: 'text' }, ...rich(m.text)), ...m.buttons.map(b => button(b.label, `toast-${b.id}`, () => tell({ from: 'toast', type: 'press', n: m.n, id: b.id }))));
    // The window may be small still; the card takes the width of its text whatever that is.
    const { width, height } = card.getBoundingClientRect(), { marginLeft, marginTop } = getComputedStyle(card);
    tell({ from: 'toast', type: 'size', n, width: width + 2 * parseFloat(marginLeft), height: height + 2 * parseFloat(marginTop) });
  } else if (m.n === n) card.classList.toggle('in', m.type === 'in');
});
card.addEventListener('pointerenter', () => tell({ from: 'toast', type: 'over', n, over: true }));
card.addEventListener('pointerleave', () => tell({ from: 'toast', type: 'over', n, over: false }));
document.fonts.ready.finally(() => tell({ from: 'toast', type: 'hello' }));
