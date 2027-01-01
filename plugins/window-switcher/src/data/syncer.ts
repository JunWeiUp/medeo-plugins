// Keeps the workspaces the same on every device: asks Medeo for the records of the account, has src/data/records.ts work out what changed
// on which side, and carries that out. It draws nothing; what it needs comes in through `Ports`.
//
// The order matters. Medeo gets what is new here first, then it is stored here, and only then is it noted that both agree: whoever
// is ended in between does the same again, and nothing is taken for removed that never arrived.
import { isObject, same } from '../text.ts';
import * as records from './records.ts';
import { partOf, type Disk } from './store.ts';
import type { Shared } from './types.ts';

/** As Medeo says it. `needs_confirmation`: this device would remove most of what the account has, and the user has to say so. */
export type Status = 'off' | 'signed_out' | 'waiting' | 'up_to_date' | 'needs_confirmation';
export interface State { enabled: boolean; status: Status; pending: boolean; last_synced_at: number | null }
export interface Ports {
  id(): string;
  call<T>(method: 'sync_state' | 'sync_list' | 'sync_put', args: Record<string, unknown>): Promise<T>;
  shared(): Shared; own(): records.Own;
  /** The records made out of the data of 0.3.0. */
  imported(): readonly string[];
  /** Stores what another device changed, all of it or nothing. */
  apply(next: Shared): Promise<void>;
}
export interface Now extends State { /** Not on this computer: there is no room for them. */ left: number; /** Not on the account, by name: too large, or too many. */ refused: string[] }
const PARTS = 4, KEY = (n: number) => `wm.synced.${n}`, OFF: Now = { enabled: false, status: 'off', pending: false, last_synced_at: null, left: 0, refused: [] };
const REFUSED = ['sync_record_too_large', 'sync_quota', 'invalid_argument'];
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const refusal = (error: unknown) => REFUSED.some(code => message(error).includes(code));

export function syncer(ports: Ports, disk: Disk) {
  let on = false, base = records.NONE, now = OFF, devices: records.Entry[] = [];
  async function send(items: records.Item[]): Promise<Set<string>> {
    const refused = new Set<string>();
    for (const part of records.parts(items)) {
      try { await ports.call('sync_put', { items: part }); }
      catch (error) {
        if (!refusal(error)) throw error;
        // It takes all of them or none: one that is too large must not keep the others here.
        for (const item of part) try { await ports.call('sync_put', { items: [item] }); } catch (error) { if (!refusal(error)) throw error; refused.add(item.id); }
      }
    }
    return refused;
  }
  async function all(): Promise<records.Entry[]> {
    const out: records.Entry[] = [];
    for (let after: string | null = null; ;) {
      const page: { items: records.Entry[]; next: string | null } = await ports.call('sync_list', after ? { after } : {});
      out.push(...page.items);
      if (!page.next || page.next === after) return out;
      after = page.next;
    }
  }
  async function keep(next: records.Base): Promise<void> {
    const part = (b: records.Base, n: number) => ({ format: 1, account: b.account, records: Object.fromEntries(Object.entries(b.records).filter(([id]) => partOf(id, PARTS) === n)) });
    for (let n = 0; n < PARTS; n++) if (!same(part(next, n), part(base, n))) await disk.set(KEY(n), part(next, n));
    base = next;
  }
  return {
    /** This Medeo can do it. */
    on: () => on,
    state: (): Now => now,
    /** The mark of the account that last synced, or empty when none has yet. */
    account: () => base.account,
    /** The other computers, as the account had them the last time. */
    devices: () => records.otherDevices(devices, ports.own().device.id),
    async load(able: boolean): Promise<void> {
      if (!able) return;
      try { now = { ...now, ...await ports.call<State>('sync_state', {}) }; } catch (error) { if (/invalid_argument|unknown_method|capability_unavailable/.test(message(error))) return; } // it does not know collections
      const found = await Promise.all(Array.from({ length: PARTS }, (_, n) => disk.get(KEY(n)))), good = found.filter(isObject), account = typeof good[0]?.account === 'string' ? good[0].account : '';
      // Written one after the other: parts that are of two accounts say nothing.
      base = good.length === PARTS && good.every(p => p.account === account && isObject(p.records)) ? { account, records: Object.assign({}, ...good.map(p => p.records)) } : records.NONE;
      on = true;
    },
    /** Brings both sides together. Nothing happens while it is off, or before the account was read for the first time: what is not
     * known yet would look as if it were not there. Resolves with whether something changed here. */
    async round(): Promise<boolean> {
      if (!on) return false;
      const state = await ports.call<State>('sync_state', {});
      now = { ...now, ...state };
      // The user turned it off, or another account was signed in since. What is removed here until
      // then may be somebody else's doing, so both sides are put together afterwards, as the first time.
      if (state.status === 'off' && base.account) await keep(records.NONE);
      if (!state.enabled || state.last_synced_at === null) { now = { ...now, left: 0, refused: [] }; return false; }
      const before = ports.shared(), remote = await all(), own = ports.own();
      const done = records.reconcile(records.toRecords(before, own), base, remote, { device: own.device.id, imported: ports.imported(), mark: ports.id() });
      const refused = await send(done.items), last = done.info(refused);
      if (last) for (const id of await send([last])) refused.add(id);
      // If the account changed or sync was turned off while this round was in flight, do not apply or advance `base`.
      const latest = await ports.call<State>('sync_state', {});
      now = { ...now, ...latest };
      if (latest.status === 'off' && base.account) await keep(records.NONE);
      if (!latest.enabled || latest.last_synced_at === null) { now = { ...now, left: 0, refused: [] }; return false; }
      const { shared, left } = records.fromRecords(done.merged, before), changed = shared.workspaces !== before.workspaces || shared.apps !== before.apps || shared.ignore !== before.ignore || shared.learned !== before.learned;
      // Somebody changed something here while the account was asked: the next round has both.
      if (ports.shared() !== before) return false;
      if (changed) await ports.apply(shared);
      devices = remote;
      await keep(done.base(records.toRecords(shared, own), refused));
      now = { ...now, left, refused: [...refused].map(id => records.nameOf(id, shared)).filter(Boolean) };
      return changed;
    },
  };
}
