// The keys that came after `containers`. That one stays as version 1 for whoever goes back to an older plugin, which would
// drop every field it does not know. What is new has keys of its own, and none of them is written before a copy of the
// containers was put aside, nor over something this version cannot read.
import { isObject } from './text.ts';

export const BACKUP = 'containers.backup';
const CONTAINERS = 'containers', VERSION = 2;
export interface Disk { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }
export interface Loaded<T> { value: T; /** What belongs to it is off, and it is never written. */ usable: boolean }

export function shelf(disk: Disk) {
  const locked = new Set<string>();
  let copied = false;
  return {
    async load<T>(key: string, read: (stored: Record<string, unknown>) => T | undefined, empty: T): Promise<Loaded<T>> {
      const found = await disk.get(key).then(value => value ?? null, () => undefined);
      const value = found === null ? empty : isObject(found) && found.version === VERSION ? read(found) : undefined;
      if (value === undefined) locked.add(key); else locked.delete(key);
      return { value: value ?? empty, usable: value !== undefined };
    },
    /** Once, as the containers are before anything new is written. */
    async copy(): Promise<void> {
      if (copied) return;
      const [there, now] = [await disk.get(BACKUP), await disk.get(CONTAINERS)];
      if ((there ?? null) === null && (now ?? null) !== null) await disk.set(BACKUP, now);
      copied = true;
    },
    async save(key: string, value: { version: number }): Promise<void> {
      if (locked.has(key)) throw Error('storage_failed');
      await this.copy();
      await disk.set(key, value);
    },
  };
}
