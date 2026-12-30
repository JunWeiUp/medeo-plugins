// What a key means while the list has the keyboard. Plain functions, tested as such.
export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'keyCode' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>;
export type Act = { move: 1 | -1 } | { text: string } | 'erase' | 'commit' | 'cancel' | undefined;

/** The key belongs to an input method: its Return puts a word into the field and must not switch to a window. 229 is how
 * the browser marks such a key, also where it says the composition is over already. */
export const composing = (e: Press) => e.isComposing || e.keyCode === 229;
/** The letter or digit on the key itself. With ⌥ macOS makes `√` or a dead key of it. */
const engraved = (code: string) => /^(?:Key([A-Z])|Digit(\d))$/.exec(code)?.slice(1).find(Boolean)?.toLowerCase();

/** `list` has a field that takes the letters by itself; while ⌥ is held (`switch`) nothing does. */
export function act(e: Press, mode: 'switch' | 'list'): Act {
  const letter = engraved(e.code);
  if (letter && e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) return { text: letter };
  if (composing(e)) return undefined;
  switch (e.key) {
    case 'ArrowDown': return { move: 1 };
    case 'ArrowUp': return { move: -1 };
    case 'Tab': return { move: e.shiftKey ? -1 : 1 };
    case 'Enter': return 'commit';
    case 'Escape': return 'cancel';
    case 'Backspace': return mode === 'switch' ? 'erase' : undefined;
  }
  return undefined;
}

/** The field has the caret. At the side only after a click on it (`finding`): until then the app in use has the keyboard. Never while
 * ⌥ is held: there ⌥E, ⌥I, ⌥N and ⌥U would put an accent into it that waits for the next letter, so `act` writes the letters. */
export const writing = (v: { mode: 'edge' | 'switch' | 'list'; finding?: boolean }, held: boolean) => !held && (v.mode === 'list' || !!v.finding);

// ---------------------------------------------------------------- a shortcut the user presses
const ORDER = ['Command', 'Control', 'Alt', 'Shift'] as const;
/** As Medeo takes it, `Control+Alt+1`; undefined for one that would take a plain key from every app. */
export function chordOf(e: Press): string | undefined {
  const key = engraved(e.code)?.toUpperCase() ?? (/^F([1-9]|1\d|2[0-4])$/.test(e.code) ? e.code : undefined);
  const held = ORDER.filter(m => ({ Command: e.metaKey, Control: e.ctrlKey, Alt: e.altKey, Shift: e.shiftKey })[m]);
  return key && held.some(m => m !== 'Shift') ? [...held, key].join('+') : undefined;
}
export const isChord = (value: unknown): value is string => typeof value === 'string' && /^(?=.*(?:Command|Control|Alt)\+)(?:(?:Command|Control|Alt|Shift)\+){1,4}(?:[A-Z0-9]|F\d{1,2})$/.test(value);
/** As the user reads it. */
export function label(keys: string, windows: boolean): string {
  const parts = keys.split('+'), key = parts.pop()!;
  if (windows) return [...parts.map(p => p === 'Control' ? 'Ctrl' : p === 'Command' ? 'Win' : p), key].join('+');
  const signs: Record<string, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' };
  return Object.keys(signs).filter(m => parts.includes(m)).map(m => signs[m]).join('') + key;
}
