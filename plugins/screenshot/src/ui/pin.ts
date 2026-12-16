// Floating always-on-top Pin-to-Screen screenshot window.
// Scroll wheel adjusts opacity via `windows.setOpacity`; double-click or Esc closes.
import { channel, i18n } from '@one2x/medeo-plugin-sdk';
import { windowsV2 } from '../platform.ts';
import type { FromPin, PinPayload, ToPin } from '../protocol.ts';
import { svgIcon } from './icons.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export async function startPin() {
  const t = await i18n.catalog().catch(() => ({} as Record<string, string>));
  const tr = (k: string) => t[k] ?? k;
  const params = new URLSearchParams(location.search);
  let pinId = params.get('id') || '';
  let opacity = 1.0;
  let expectedParts = 0;
  let receivedParts: string[] = [];
  let loaded = false;

  const copyBtn = $('pin-copy');
  copyBtn.replaceChildren(svgIcon('copy', 12), document.createTextNode(tr('action.copy').replace(/\s*\(.*\)$/, '')));
  const saveBtn = $('pin-save');
  saveBtn.replaceChildren(svgIcon('save', 12), document.createTextNode(tr('action.save').replace(/\s*\(.*\)$/, '')));
  const closeBtn = $('pin-close');
  closeBtn.replaceChildren(svgIcon('close', 12));
  closeBtn.title = tr('action.close');
  closeBtn.setAttribute('aria-label', tr('action.close'));

  const post = (m: FromPin) => channel.post(m);
  $('pin-copy').addEventListener('click', () => { if (pinId) void post({ type: 'pin-copy', id: pinId }); });
  $('pin-save').addEventListener('click', () => { if (pinId) void post({ type: 'pin-save', id: pinId }); });
  $('pin-close').addEventListener('click', () => { if (pinId) void post({ type: 'pin-close', id: pinId }); });
  $('pin-img').addEventListener('dblclick', () => { if (pinId) void post({ type: 'pin-close', id: pinId }); });
  addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (pinId) void post({ type: 'pin-close', id: pinId });
    }
  });
  addEventListener('wheel', e => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.06 : 0.06;
    opacity = Math.min(1, Math.max(0.2, Math.round((opacity + delta) * 100) / 100));
    $('pin-opacity').textContent = `${Math.round(opacity * 100)}%`;
    if (pinId) void windowsV2.setOpacity(pinId, opacity).catch(() => {});
  }, { passive: false });

  channel.onMessage<ToPin>(m => {
    if (!m) return;
    if (m.type === 'pin-start') {
      const p: PinPayload = m.pin;
      if (loaded && p.id !== pinId) return;
      if (pinId && p.id !== pinId) return;
      pinId = p.id;
      expectedParts = Math.max(1, p.parts);
      receivedParts = new Array<string>(expectedParts);
      return;
    }
    if (m.type === 'pin-chunk' && m.id === pinId && m.i >= 0 && m.i < expectedParts) {
      receivedParts[m.i] = m.data;
      if (receivedParts.every(part => typeof part === 'string')) {
        loaded = true;
        ($('pin-img') as HTMLImageElement).src = `data:image/png;base64,${receivedParts.join('')}`;
        receivedParts = [];
      }
    }
  });
  await post(pinId ? { type: 'pin-ready', id: pinId } : { type: 'pin-ready' });
}
