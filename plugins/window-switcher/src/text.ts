// Text as the user types it and as it is compared.
/** Upper and lower case, accents, full-width letters and characters nobody sees do not matter. */
export const fold = (text: string) => text.normalize('NFKD').replace(/[\p{M}\u200b-\u200f\u2060\ufeff]/gu, '').toLowerCase().trim();
export const tidy = (text: unknown, length: number) => typeof text === 'string' ? [...text.replace(/\s+/g, ' ').trim()].slice(0, length).join('').trim() : '';
export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const isId = (value: unknown, most = 24): value is string => typeof value === 'string' && value.length <= most && /^[a-z0-9]+$/.test(value);

/** Key order says nothing: what comes back from the account may be ordered otherwise. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export const same = (a: unknown, b: unknown) => a === b || canonical(a ?? null) === canonical(b ?? null);
/** 53 bits, in up to 11 letters and digits: the same everywhere for the same text. Not for secrets. */
export function digest(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of text) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** A new id: twelve letters and digits. */
export function freshId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map(b => (b % 36).toString(36)).join('');
}
/** A salted hash of a title, as 0.3.0 kept it. */
export async function printed(salt: string, title: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}\0${title}`)));
  return [...bytes.slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('');
}
