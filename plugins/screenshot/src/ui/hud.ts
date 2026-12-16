// Non-activating floating Recording HUD pill: live timer, real FPS / drop badge,
// Mic VU meter + mute toggle, System Audio mute toggle, Pause/Resume, Stop & Cancel.
import { channel, i18n } from '@one2x/medeo-plugin-sdk';
import type { FromHud, HudState, ToHud } from '../protocol.ts';
import { detectFpsHealth, formatDuration } from '../recording.ts';
import { svgIcon } from './icons.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const post = (m: FromHud) => channel.post(m);
let t: Record<string, string> = {};
const tr = (key: string, params: Record<string, string | number> = {}) =>
  (t[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''));
let state: HudState | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

interface HudRefs {
  layoutKey: string;
  dot: HTMLSpanElement;
  time: HTMLSpanElement;
  fpsPill: HTMLSpanElement;
  codecPill: HTMLSpanElement | null;
  micBtn: HTMLButtonElement | null;
  micIconWrap: HTMLSpanElement | null;
  micFill: HTMLSpanElement | null;
  micMuted?: boolean;
  sysBtn: HTMLButtonElement | null;
  sysMuted?: boolean;
  camTag: HTMLSpanElement | null;
  camFallback?: boolean;
  pauseBtn: HTMLButtonElement;
  paused?: boolean;
  stopBtn: HTMLButtonElement;
  stopLabel: HTMLSpanElement;
  cancelBtn: HTMLButtonElement;
}
let refs: HudRefs | null = null;

function buildHud(root: HTMLElement, s: HudState, layoutKey: string): HudRefs {
  root.replaceChildren();
  const statusWrap = el('div', 'hud-status');
  const dot = el('span', 'hud-dot');
  const time = el('span', 'hud-time');
  time.dataset.testid = 'recorder.hud.time';
  statusWrap.append(dot, time);
  if (s.issueMode) statusWrap.append(el('span', 'hud-pill issue', 'ISSUE'));
  const fpsPill = el('span', 'hud-pill fps');
  fpsPill.dataset.testid = 'recorder.hud.fps';
  statusWrap.append(fpsPill);
  let codecPill: HTMLSpanElement | null = null;
  if (s.codec) {
    codecPill = el('span', 'hud-pill codec', s.codec.toUpperCase());
    statusWrap.append(codecPill);
  }

  const meters = el('div', 'hud-meters');
  let micBtn: HTMLButtonElement | null = null;
  let micIconWrap: HTMLSpanElement | null = null;
  let micFill: HTMLSpanElement | null = null;
  if (s.micEnabled) {
    micBtn = el('button', 'hud-icon-btn');
    micBtn.dataset.testid = 'recorder.hud.mic';
    micIconWrap = el('span', 'hud-ic-wrap');
    const vu = el('span', 'hud-vu');
    micFill = el('span', 'hud-vu-fill');
    vu.append(micFill);
    micBtn.append(micIconWrap, vu);
    micBtn.addEventListener('click', () => void post({ type: 'hud-toggle-mic' }));
    meters.append(micBtn);
  }
  let sysBtn: HTMLButtonElement | null = null;
  if (s.sysEnabled) {
    sysBtn = el('button', 'hud-icon-btn');
    sysBtn.dataset.testid = 'recorder.hud.sys';
    sysBtn.addEventListener('click', () => void post({ type: 'hud-toggle-sys' }));
    meters.append(sysBtn);
  }
  let camTag: HTMLSpanElement | null = null;
  if (s.cameraEnabled) {
    camTag = el('span', 'hud-pill hud-cam-pill');
    meters.append(camTag);
  }

  const controls = el('div', 'hud-controls');
  const pauseBtn = el('button', 'hud-btn');
  pauseBtn.dataset.testid = 'recorder.hud.pause';
  pauseBtn.addEventListener('click', () => {
    if (state) void post({ type: state.paused ? 'hud-resume' : 'hud-pause' });
  });

  const stopBtn = el('button', 'hud-stop');
  stopBtn.dataset.testid = 'recorder.hud.stop';
  const stopLabel = el('span', 'hud-stop-label');
  stopBtn.append(svgIcon('stop', 11), stopLabel);
  stopBtn.addEventListener('click', () => void post({ type: 'hud-stop' }));

  const cancelBtn = el('button', 'hud-btn ghost');
  cancelBtn.dataset.testid = 'recorder.hud.cancel';
  cancelBtn.append(svgIcon('close', 13));
  cancelBtn.addEventListener('click', () => void post({ type: 'hud-cancel' }));

  controls.append(pauseBtn, stopBtn, cancelBtn);
  if (meters.childElementCount > 0) {
    root.append(statusWrap, el('span', 'hud-sep'), meters, el('span', 'hud-sep'), controls);
  } else {
    root.append(statusWrap, el('span', 'hud-sep'), controls);
  }
  return { layoutKey, dot, time, fpsPill, codecPill, micBtn, micIconWrap, micFill, sysBtn, camTag, pauseBtn, stopBtn, stopLabel, cancelBtn };
}

function render(forceLabels = false) {
  const root = $('hud');
  if (!state) return;
  const s = state;
  const layoutKey = `${s.issueMode}:${Boolean(s.codec)}:${s.micEnabled}:${s.sysEnabled}:${s.cameraEnabled}`;
  if (!refs || refs.layoutKey !== layoutKey) {
    refs = buildHud(root, s, layoutKey);
    forceLabels = true;
  }

  refs.dot.className = `hud-dot${s.paused ? ' paused' : ''}`;
  refs.time.textContent = formatDuration(s.durationMs);

  const fpsHealth = detectFpsHealth(s.targetFps, s.actualFps, s.droppedFrames);
  const fpsLabel = s.actualFps && s.actualFps > 0
    ? `${Math.round(s.actualFps)}/${s.targetFps}fps`
    : `${s.targetFps}Hz`;
  refs.fpsPill.className = `hud-pill fps ${fpsHealth}`;
  refs.fpsPill.textContent = fpsLabel;
  refs.fpsPill.title = s.droppedFrames > 0
    ? tr('hud.dropped', { n: s.droppedFrames })
    : `${s.codec ? s.codec.toUpperCase() + ' · ' : ''}${fpsLabel}`;
  if (refs.codecPill && s.codec) refs.codecPill.textContent = s.codec.toUpperCase();

  if (refs.micBtn && refs.micIconWrap && refs.micFill) {
    refs.micFill.style.width = `${Math.round(Math.min(1, Math.max(0, s.micMuted ? 0 : s.micLevel * 2.2)) * 100)}%`;
    if (forceLabels || refs.micMuted !== s.micMuted) {
      refs.micMuted = s.micMuted;
      refs.micBtn.className = `hud-icon-btn${s.micMuted ? ' muted' : ' active'}`;
      refs.micBtn.title = tr(s.micMuted ? 'hud.mic.unmute' : 'hud.mic.mute');
      refs.micBtn.setAttribute('aria-label', refs.micBtn.title);
      refs.micIconWrap.replaceChildren(svgIcon(s.micMuted ? 'mic-off' : 'mic', 14));
    }
  }
  if (refs.sysBtn && (forceLabels || refs.sysMuted !== s.sysMuted)) {
    refs.sysMuted = s.sysMuted;
    refs.sysBtn.className = `hud-icon-btn${s.sysMuted ? ' muted' : ' active'}`;
    refs.sysBtn.title = tr(s.sysMuted ? 'hud.sys.unmute' : 'hud.sys.mute');
    refs.sysBtn.setAttribute('aria-label', refs.sysBtn.title);
    refs.sysBtn.replaceChildren(svgIcon(s.sysMuted ? 'volume-off' : 'volume', 14));
  }
  if (refs.camTag && (forceLabels || refs.camFallback !== s.cameraFallback)) {
    refs.camFallback = s.cameraFallback;
    refs.camTag.className = `hud-pill hud-cam-pill${s.cameraFallback ? ' warn' : ' ok'}`;
    refs.camTag.title = tr(s.cameraFallback ? 'hud.camera.fallback' : 'hud.camera.active');
    refs.camTag.replaceChildren(svgIcon(s.cameraFallback ? 'camera-off' : 'camera', 12), el('span', '', s.cameraFallback ? 'CAM!' : 'CAM'));
  }
  if (forceLabels || refs.paused !== s.paused) {
    refs.paused = s.paused;
    refs.pauseBtn.title = tr(s.paused ? 'hud.resume' : 'hud.pause');
    refs.pauseBtn.setAttribute('aria-label', refs.pauseBtn.title);
    refs.pauseBtn.replaceChildren(svgIcon(s.paused ? 'play' : 'pause', 13));
  }
  if (forceLabels) {
    refs.stopBtn.title = tr('hud.stop');
    refs.stopBtn.setAttribute('aria-label', tr('hud.stop'));
    refs.stopLabel.textContent = tr('hud.stop');
    refs.cancelBtn.title = tr('hud.cancel');
    refs.cancelBtn.setAttribute('aria-label', tr('hud.cancel'));
  }
}

export async function startHud() {
  t = await i18n.catalog().catch(() => ({}));
  i18n.onDidChangeLocale(async () => {
    t = await i18n.catalog().catch(() => t);
    render(true);
  });
  channel.onMessage<ToHud>(m => {
    if (m?.type === 'hud-state') {
      state = m.state;
      render();
    }
  });
  await post({ type: 'hud-ready' });
}
