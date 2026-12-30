// The window in which files, folders and addresses are attached to a container. It is a window of its own: the panel goes
// when it loses the keyboard, and with it the system's dialog. It draws what the worker sends.
import { capabilities, channel, i18n } from '@one2x/medeo-plugin-sdk';
import { composing } from './keys.ts';
import type { Attached, FromPage, FromWorker } from './protocol.ts';
import { MOST, type Target } from './targets.ts';

const root = document.getElementById('targets')!, send = (message: FromPage) => { void channel.post(message); };
let now: Attached | undefined, strings: Record<string, string> = {}, typed = '', note = '';
const tr = (key: string, values: Record<string, string> = {}) => Object.entries(values).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), strings[key] ?? '');
const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
function button(text: string, testid: string, run: () => void, cls = ''): HTMLButtonElement {
  const e = el('button', cls, text) as HTMLButtonElement;
  e.type = 'button'; e.dataset.testid = `window-switcher.${testid}`; e.addEventListener('click', run);
  return e;
}
async function pick(kind: Target['kind']): Promise<void> {
  const container = now?.container;
  if (!container) return;
  try { send({ type: 'target-add', container, target: await capabilities.invoke<Target>('applications.pick', { kind }) }); }
  catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    if (code.endsWith('cancelled')) return;
    note = tr(code.endsWith('target_refused') ? 'target.refused' : code.endsWith('target_missing') ? 'target.missing' : 'target.failed');
    draw();
  }
}
function draw(): void {
  if (!now) return;
  const { container, name, app, items } = now, full = items.length >= MOST;
  document.title = `${tr('target.title')} · ${name}`;
  const list = el('div', 'items');
  for (const { kind, name, target } of items) {
    const line = el('div', 'item'), text = el('span', 't', name), drop = button('×', 'target-drop', () => send({ type: 'target-drop', container, target }), 'drop');
    line.dataset.testid = 'window-switcher.target'; text.title = name; drop.title = tr('target.drop'); drop.setAttribute('aria-label', `${drop.title}: ${name}`);
    line.append(el('span', 'kind', tr(`target.${kind}`)), text, drop); list.append(line);
  }
  if (!items.length) list.append(el('div', 'none', tr('target.none')));
  const field = el('input') as HTMLInputElement, add = () => { if (field.value.trim()) { typed = field.value; send({ type: 'target-add', container, address: field.value }); } else field.focus(); };
  Object.assign(field, { type: 'text', value: typed, maxLength: 2048, placeholder: 'https://', disabled: full }); field.dataset.testid = 'window-switcher.target-address'; field.setAttribute('aria-label', tr('target.address'));
  field.addEventListener('input', () => { typed = field.value; });
  field.addEventListener('keydown', event => { if (event.key === 'Enter' && !composing(event)) add(); });
  const files = el('div', 'line'), address = el('div', 'line'), word = el('p', 'note', note || (full ? tr('target.full', { n: String(MOST) }) : ''));
  for (const kind of ['file', 'folder'] as const) { const b = button(tr(`target.add_${kind}`), `target-${kind}`, () => { note = ''; void pick(kind); }, 'grow'); b.disabled = full; files.append(b); }
  const enter = button(tr('app.add'), 'target-add', add); enter.disabled = full; address.append(field, enter);
  const open = button(tr('target.open'), 'target-open', () => send({ type: 'target-open', container }), 'primary'); open.disabled = !app;
  word.setAttribute('role', 'status'); word.dataset.testid = 'window-switcher.target-note';
  root.replaceChildren(el('p', '', app ? tr('target.with', { app }) : tr('target.no_app')), list, files, address, word, open);
}
channel.onMessage<FromWorker>(m => {
  if (m?.type !== 'targets') return;
  if (m.container !== now?.container || (!m.note && m.items.length > now.items.length)) typed = '';
  now = m; note = m.note ? tr(m.note) : '';
  draw();
});
const load = async () => { strings = await i18n.catalog(); document.title = tr('target.title'); draw(); };
i18n.onDidChangeLocale(() => void load().catch(() => {}));
void load().catch(() => {}).finally(() => send({ type: 'hello-targets' }));
