// Apps that need to be treated in a way of their own. The list is data (`quirks.json`) and comes with the plugin; an entry
// says where it is known from, so that it can be checked and taken out again.
import { appKey, identify } from './apps.ts';
import list from './quirks.json' with { type: 'json' };
import { fold } from './text.ts';

export interface Traits {
  /** No window to work in: a panel, a splash screen, a film over everything else. It is neither moved, hidden nor gone to. */
  float?: boolean;
  /** Known again by its full title only, never for being the only window of its app. */
  exact?: boolean;
  /** Look after so many milliseconds whether the window is still where it was put, and put it there once more. */
  again?: number;
  /** How many pixels off still counts as being there. */
  loose?: number;
  /** Neither moved nor hidden. */
  leave?: boolean;
}
interface Quirk { apps: string[]; float?: string[]; main?: string[]; exact?: boolean; again?: number; loose?: number; leave?: boolean; why: string }
const byApp = new Map((list.quirks as Quirk[]).flatMap(quirk => quirk.apps.map(id => [appKey(id), quirk] as const)));

export function traits(window: { application_id: string; title: string; class_name?: string }): Traits {
  const quirk = byApp.get(identify(window.application_id).key);
  if (!quirk) return {};
  const { exact, again, loose, leave } = quirk, title = fold(window.title), kind = window.class_name;
  const float = !!quirk.float?.some(name => fold(name) === title) || (!!kind && !!quirk.main && !quirk.main.includes(kind));
  return { float, exact, again, loose, leave };
}
