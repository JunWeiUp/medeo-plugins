// Keeps the containers the same on every device: asks Medeo for the records of the account, has src/sync.ts work out what
// changed on which side, and carries that out. It draws nothing; what it needs comes in through `Ports`.
//
// The order matters. Medeo gets what is new here first, then it is stored here, and only then is it noted that both agree: whoever
// is ended in between does the same again, and nothing is taken for removed that never arrived.
import type { Book } from './apps.ts';
import type { shelf } from './store.ts';
import * as sync from './sync.ts';

/** As Medeo says it. `needs_confirmation`: this device would remove most of what the account has, and the user has to say so. */
export type Status = 'off' | 'signed_out' | 'waiting' | 'up_to_date' | 'needs_confirmation';
export interface State { enabled: boolean; status: Status; pending: boolean; last_synced_at: number | null }
export interface Ports {
  now(): number; id(): string;
  call<T>(method: 'sync_state' | 'sync_list' | 'sync_put', args: Record<string, unknown>): Promise<T>;
  local(): sync.Local;
  book(): Book;
  /** Stores what is different now, all of it or nothing. */
  apply(done: sync.Outcome): Promise<void>;
}
export interface Now extends State { /** Not on this computer: there is no number or no room for them. */ left: number; /** Not on the account: too large, or too many. */ refused: number }
const KEY = 'synced', OFF: Now = { enabled: false, status: 'off', pending: false, last_synced_at: null, left: 0, refused: 0 };
const REFUSED = ['sync_record_too_large', 'sync_quota', 'invalid_argument'];
const refusal = (error: unknown) => { const text = error instanceof Error ? error.message : String(error); return REFUSED.some(code => text.includes(code)); };

export function syncer(ports: Ports, disk: ReturnType<typeof shelf>) {
  let on = false, base = sync.NONE, now = OFF;
  async function send(items: sync.Item[]): Promise<Set<string>> {
    const refused = new Set<string>();
    for (const part of sync.parts(items)) {
      try { await ports.call('sync_put', { items: part }); }
      catch (error) {
        if (!refusal(error)) throw error;
        // It takes all of them or none: one that is too large must not keep the others here.
        for (const item of part) try { await ports.call('sync_put', { items: [item] }); } catch (error) { if (!refusal(error)) throw error; refused.add(item.id); }
      }
    }
    return refused;
  }
  async function all(): Promise<sync.Entry[]> {
    const out: sync.Entry[] = [];
    for (let after: string | null = null; ;) {
      const page: { items: sync.Entry[]; next: string | null } = await ports.call('sync_list', after ? { after } : {});
      out.push(...page.items);
      if (!page.next || page.next === after) return out;
      after = page.next;
    }
  }
  return {
    /** This Medeo can do it. */
    on: () => on,
    state: (): Now => now,
    async load(able: boolean): Promise<void> {
      if (!able) return;
      const stored = await disk.load(KEY, sync.parse, sync.NONE);
      base = stored.value; on = stored.usable;
    },
    /** Brings both sides together. Nothing happens while it is off, or before the account was read for the first time: what is not
     * known yet would look as if it were not there. */
    async round(): Promise<sync.Outcome | undefined> {
      if (!on) return undefined;
      const state = await ports.call<State>('sync_state', {});
      now = { ...now, ...state };
      // The user turned it off, or another account was signed in since: Medeo asks again before it is on. What is removed here until
      // then may be somebody else's doing, so both sides are put together afterwards, as the first time.
      if (state.status === 'off' && (base.account || Object.keys(base.records).length)) {
        const none = { ...base, account: '', records: {}, order: [] };
        await disk.save(KEY, none); base = none;
      }
      if (!state.enabled || state.last_synced_at === null) { now = { ...now, left: 0, refused: 0 }; return undefined; }
      const done = sync.reconcile(ports.local(), base, await all(), { now: ports.now(), newId: ports.id, book: ports.book() });
      const refused = await send(done.items);
      await ports.apply(done);
      const next = done.base(refused);
      if (sync.canonical(next) !== sync.canonical(base)) { await disk.save(KEY, next); base = next; }
      now = { ...now, ...(done.items.length ? await ports.call<State>('sync_state', {}) : {}), left: done.left, refused: refused.size };
      return done;
    },
  };
}
