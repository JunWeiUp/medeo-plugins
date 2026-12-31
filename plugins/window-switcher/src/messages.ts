// What the worker and its windows say to each other. A message of the worker reaches every window, so each names the one it is for.
export interface Button { id: string; label: string }

/** The line at the bottom of the display (src/toast.ts). */
export type ToToast = { to: 'toast'; n: number } & ({ type: 'say'; text: string; buttons: Button[] } | { type: 'in' } | { type: 'out' });
export type FromToast = { from: 'toast' } & ({ type: 'hello' } | { type: 'size'; n: number; width: number; height: number } | { type: 'press'; n: number; id: string } | { type: 'over'; n: number; over: boolean });
