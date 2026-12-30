// Takes out of a list of windows everything that says what somebody was doing, before it is kept anywhere. What stays is what
// the tests need: which titles are the same, how they are put together, which app it is if it is a common one, and places.
import { KNOWN, appKey, identify } from '../../plugins/window-switcher/src/apps.ts';
import quirks from '../../plugins/window-switcher/src/quirks.json' with { type: 'json' };
import { fold } from '../../plugins/window-switcher/src/text.ts';

export interface Seen {
  id: string; title: string; application: string; application_id: string; frame: { x: number; y: number; width: number; height: number };
  display_id: string; minimized: boolean; fullscreen: boolean; hidden: boolean; focused: boolean; parked?: boolean; role?: string; document_key?: string; class_name?: string;
}
export interface Screen { id: string; uuid: string; name: string; primary: boolean; scale: number; frame: Seen['frame']; visible_frame: Seen['frame'] }
const common = new Map(KNOWN.flatMap(app => [...app.mac, ...app.windows].map(id => [appKey(id), app] as const)));
/** Titles that are the same on every computer. */
const fixed = new Map(quirks.quirks.flatMap(q => 'float' in q && q.float ? q.float.map(title => [fold(title), title] as const) : []));

export function anonymizer() {
  const numbers = new Map<string, Map<string, number>>();
  const number = (kind: string, value: string) => { const all = numbers.get(kind) ?? numbers.set(kind, new Map()).get(kind)!; return all.get(value) ?? all.set(value, all.size + 1).get(value)!; };
  const name = (w: Seen) => { const { system, key } = identify(w.application_id), app = common.get(key), n = app ? 0 : number('app', key); return {
    application: app ? app.names[0] : `App ${n}`, names: [w.application, ...app?.names ?? []].map(fold),
    // The number of a program on Windows is made from its folder, which may have the user's name in it.
    application_id: app ? (/!/.test(w.application_id) ? w.application_id : system === 'windows' ? `${key.replace(/\.exe$/, '')}-${String(number('folder', w.application_id)).padStart(8, '0')}` : w.application_id) : system === 'windows' ? `app${n}-00000000` : `com.example.app${n}`,
  }; };
  function title(text: string, names: string[], shown: string): string {
    const same = fixed.get(fold(text));
    if (!text.trim() || same) return same ?? '';
    const [, mark = '', rest] = /^((?:\(\d+\+?\)|\[\d+\+?\]|[●•*])\s*)?(.*)$/su.exec(text)!;
    return mark.replace(/\d+/, '1') + rest.split(/(\s+[-–—|·]\s+)/).map((part, i) => i % 2 ? part : names.includes(fold(part)) ? shown : `Title ${number('title', part)}`).join('');
  }
  return {
    window(w: Seen): Seen {
      const { application, application_id, names } = name(w);
      return {
        id: `w${number('window', w.id)}`, title: title(w.title, names, application), application, application_id, frame: w.frame, display_id: w.display_id && `d${number('display', w.display_id)}`,
        minimized: w.minimized, fullscreen: w.fullscreen, hidden: w.hidden, focused: w.focused,
        ...(w.parked === undefined ? {} : { parked: w.parked }), ...(w.role === undefined ? {} : { role: w.role }), ...(w.document_key ? { document_key: `doc${number('document', w.document_key)}` } : {}),
        // A class belongs to a program, not to a person; some have the number of a process in it.
        ...(w.class_name ? { class_name: w.class_name.replace(/[\d-]{4,}/g, '0') } : {}),
      };
    },
    screen(s: Screen): Screen {
      const n = number('display', s.id);
      return { id: `d${n}`, uuid: s.uuid && `u${number('uuid', s.uuid)}`, name: `Display ${n}`, primary: s.primary, scale: s.scale, frame: s.frame, visible_frame: s.visible_frame };
    },
  };
}

/** One change. Only what is different from before is written down. */
export interface Event { at: number; windows?: Seen[]; gone?: string[]; order?: string[]; screens?: Screen[]; restart?: true }
export function recorder(now: () => number) {
  const start = now(), plain = anonymizer(), events: Event[] = [];
  let before = new Map<string, string>(), order = '', screens = '';
  return {
    events,
    see(windows: Seen[], displays?: Screen[]): void {
      const list = windows.map(plain.window), next = new Map(list.map(w => [w.id, JSON.stringify(w)])), event: Event = { at: now() - start };
      const changed = list.filter(w => before.get(w.id) !== next.get(w.id)), gone = [...before.keys()].filter(id => !next.has(id)), ids = list.map(w => w.id).join();
      if (changed.length) event.windows = changed;
      if (gone.length) event.gone = gone;
      if (ids !== order) event.order = list.map(w => w.id);
      const shown = displays && JSON.stringify(displays.map(plain.screen));
      if (shown && shown !== screens) { event.screens = displays!.map(plain.screen); screens = shown; }
      before = next; order = ids;
      if (Object.keys(event).length > 1) events.push(event);
    },
  };
}
