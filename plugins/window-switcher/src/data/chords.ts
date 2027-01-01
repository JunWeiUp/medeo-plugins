// Shortcuts: as Medeo takes them (`Control+Alt+1`), as the user presses them, and as they are read (`⌃⌥1`). Plain functions.
export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;
const HELD = ['Command', 'Control', 'Alt', 'Shift'] as const;
type Held = typeof HELD[number];
/** What Medeo calls the keys that are no letter, digit or F key, by their place on the keyboard. */
const PLACES: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Tab: 'Tab', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
};
const NAMED = new Set(Object.values(PLACES));
/** The key itself, whatever ⌥ makes of it. */
export const keyAt = (code: string): string | undefined => /^(?:Key([A-Z])|Digit(\d))$/.exec(code)?.slice(1).find(Boolean) ?? (/^F([1-9]|1\d|2[0-4])$/.test(code) ? code : PLACES[code]);

/** Its parts in one order, or undefined for what Medeo would refuse: no key, or none held but Shift. */
export function parts(keys: unknown): { held: Held[]; key: string } | undefined {
  if (typeof keys !== 'string' || keys.length > 60) return undefined;
  // The key may be `+`'s neighbour only: nothing is called `+`.
  const list = keys.split('+'), key = list.pop()!, held = HELD.filter(h => list.includes(h));
  if (held.length !== list.length || !held.some(h => h !== 'Shift')) return undefined;
  return /^[A-Z0-9]$/.test(key) || /^F([1-9]|1\d|2[0-4])$/.test(key) || NAMED.has(key) ? { held, key } : undefined;
}
export const isChord = (keys: unknown): keys is string => parts(keys) !== undefined;
/** The same however it was written: `Alt+Control+1` is `Control+Alt+1`. */
export const tidyChord = (keys: string): string => { const p = parts(keys); return p ? [...p.held, p.key].join('+') : keys; };
/** What the user presses now; undefined while only the keys to hold are down, or for one that would take a plain key from every app. */
export function chordOf(e: Press): string | undefined {
  const key = keyAt(e.code), held = HELD.filter(h => ({ Command: e.metaKey, Control: e.ctrlKey, Alt: e.altKey, Shift: e.shiftKey })[h]);
  return key && held.some(h => h !== 'Shift') ? [...held, key].join('+') : undefined;
}

const SIGNS: Record<Held, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' }, WORDS: Record<Held, string> = { Control: 'Ctrl', Command: 'Win', Alt: 'Alt', Shift: 'Shift' };
/** What is held: `Fn`, `⌥`, or `right ⌥` in the words of `side`. */
export function holdName(key: string, windows: boolean, side: (which: 'left' | 'right', key: string) => string): string {
  const [, which, plain = key] = /^(Left|Right)(.+)$/.exec(key) ?? [], sign = plain === 'CapsLock' ? 'Caps Lock' : windows ? WORDS[plain as Held] ?? plain : SIGNS[plain as Held] ?? plain;
  // Medeo can only tell the right one of these.
  return which ? side(which === 'Left' ? 'left' : 'right', sign) : key === 'Control' ? side('right', sign) : sign;
}
/** `Control+Alt`, to be followed by another key. */
export const heldName = (keys: string, windows: boolean): string => chordName(`${keys}+`, windows).replace(/\+$/, '');
const ARROWS: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→', Enter: '↩', Backspace: '⌫' };
/** As the user reads it. `space`: what the long key is called in the user's language. */
export function chordName(keys: string, windows: boolean, space = 'Space'): string {
  const list = keys.split('+'), key = list.pop() ?? '', name = key === 'Space' ? space : ARROWS[key] ?? key;
  if (windows) return [...(['Control', 'Command', 'Alt', 'Shift'] as const).filter(h => list.includes(h)).map(h => WORDS[h]), name].filter(Boolean).join('+');
  return (Object.keys(SIGNS) as Held[]).filter(h => list.includes(h)).map(h => SIGNS[h]).join('') + name;
}
