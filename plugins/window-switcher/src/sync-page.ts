// The window to use the same containers on every device. It is a window of its own: Medeo asks over the window that turned it on,
// and the panel goes when it loses the keyboard. It draws what the worker sends.
import { appWindows, capabilities, channel, i18n } from '@one2x/medeo-plugin-sdk';
import type { FromPage, FromWorker, Synced } from './protocol.ts';

const root = document.getElementById('sync')!, send = (message: FromPage) => { void channel.post(message); };
let now: Synced | undefined, strings: Record<string, string> = {}, note = '', busy = false;
const tr = (key: string, values: Record<string, string> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), strings[key] ?? '');
const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
/** Only a window may ask for it. With removals waiting, Medeo asks about those instead. */
async function turn(enabled: boolean): Promise<void> {
  if (busy) return;
  busy = true; note = ''; draw();
  try { await capabilities.invoke('storage.sync_enable', { enabled }); }
  catch (error) { note = tr((error instanceof Error ? error.message : String(error)).includes('sync_signed_out') ? 'sync.signed_out' : 'sync.failed'); }
  busy = false; draw();
  send({ type: 'sync-changed' });
}
function status({ enabled, status, pending, last_synced_at: at, left, refused }: Synced): string[] {
  if (status === 'signed_out') return [tr('sync.signed_out')];
  if (!enabled) return [tr('sync.off')];
  const first = status === 'needs_confirmation' ? tr('sync.asks') : status === 'waiting' || pending || at === null ? tr('sync.waiting') : tr('sync.done', { time: new Date(at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) });
  return [first, ...(left ? [tr('sync.left', { n: String(left) })] : []), ...(refused ? [tr('sync.refused', { n: String(refused) })] : [])];
}
function button(text: string, testid: string, cls: string, run: () => void): HTMLButtonElement {
  const e = el('button', cls, text) as HTMLButtonElement;
  e.type = 'button'; e.disabled = busy; e.dataset.testid = `window-switcher.${testid}`; e.addEventListener('click', run);
  return e;
}
function draw(): void {
  if (!now) return;
  const word = el('div', 'status'), { enabled, status: is } = now;
  for (const text of note ? [note] : status(now)) word.append(el('p', '', text));
  word.setAttribute('role', 'status'); word.dataset.testid = 'window-switcher.sync-status'; word.dataset.status = is;
  const buttons = [
    ...(is === 'needs_confirmation' ? [button(tr('sync.confirm'), 'sync-confirm', 'primary', () => void turn(true))] : []),
    ...(enabled ? [button(tr('sync.turn_off'), 'sync-off', '', () => void turn(false))] : is === 'signed_out' ? [] : [button(tr('sync.turn_on'), 'sync-on', 'primary', () => void turn(true))]),
  ];
  root.replaceChildren(el('p', '', tr('sync.what')), el('p', '', tr('sync.stays')), word, ...buttons);
  fit();
}
/** The window is as high as what it says, in whatever language. It stays on the display. */
function fit(): void {
  const height = Math.ceil(root.getBoundingClientRect().height) + window.outerHeight - window.innerHeight;
  if (!now || !Object.keys(strings).length || Math.abs(height - window.outerHeight) < 2) return;
  const { availTop = 0 } = screen as Screen & { availTop?: number }, bottom = availTop + screen.availHeight;
  const y = Math.max(availTop, Math.min(window.screenY, bottom - height));
  void appWindows.setBounds('sync', { x: window.screenX, y, width: window.outerWidth, height: Math.min(height, screen.availHeight) }).catch(() => {});
}
// The font may come later, and the user may make the window wider.
new ResizeObserver(fit).observe(root);
channel.onMessage<FromWorker>(m => { if (m?.type === 'sync') { now = m; draw(); } });
const load = async () => { strings = await i18n.catalog(); document.title = tr('sync.title'); draw(); };
i18n.onDidChangeLocale(() => void load().catch(() => {}));
void load().catch(() => {}).finally(() => send({ type: 'hello-sync' }));
