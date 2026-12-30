// Text as the user types it and as it is compared.
/** Upper and lower case, accents and full-width letters do not matter. */
export const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
export const tidy = (text: unknown, length: number) => typeof text === 'string' ? [...text.replace(/\s+/g, ' ').trim()].slice(0, length).join('').trim() : '';
export const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
