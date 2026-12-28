// Agent Monitor worker: live multi-AAA telemetry, Dynamic Island floating pill, menu-bar status,
// Launcher Protocol v1 provider, and official Medeo plugin ecosystem orchestrator.
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  appWindows,
  channel,
  config,
  definePlugin,
  events,
  i18n,
  launcher,
  notifications,
  shortcuts,
  storage,
  system,
  tray,
  type LauncherActionResult,
  type TrayItem,
} from '@one2x/medeo-plugin-sdk';
import {
  buildTrayTitle,
  countTrayDangerAlerts,
  DEFAULT_SETTINGS,
  evaluateAlerts,
  formatBytes,
  isOneTimeRiskAlert,
  normalizeSettings,
  parseNotifiedRiskAlerts,
  riskAlertKindsToResetOnSettingsChange,
  selectAlertsToNotify,
} from './src/alerts.ts';
import { collectSessions } from './src/agents.ts';
import { collectDiskGovernance, EMPTY_DISK } from './src/disk.ts';
import {
  emptyEcosystem,
  invokeMacCleaner,
  invokeOpenPlugin,
  invokeScreenshotRecordIssue,
  invokeWindowRingLayout,
  refreshEcosystem,
  type EcosystemResult,
} from './src/ecosystem.ts';
import { DEFAULT_LAUNCHER_LABELS, matchInspectTarget, searchLauncherItems, type LauncherLabels } from './src/launcher.ts';
import { collectNetworkGuard, EMPTY_NETWORK } from './src/network.ts';
import { collectProcesses, flattenGroupPids, type RawProcess } from './src/processes.ts';
import { computePopoverBounds, type PointerSnapshot } from './src/popover-bounds.ts';
import { collectRemoteHosts, probeRemoteHost } from './src/remote.ts';
import { collectSchedules, toggleLaunchAgent } from './src/schedules.ts';
import { collectUsage, EMPTY_USAGE, formatUsd } from './src/usage.ts';
import type { AlertKind, FromWindow, MonitorSnapshot, OfficialPluginId, Settings, SystemSummary, TabId, ToWindow, WindowRingAction } from './src/types.ts';

const DASHBOARD_WIN = 'dashboard';
const ISLAND_WIN = 'island';
const SHORTCUT_OPEN = 'monitor.open';
const SHORTCUT_ISLAND = 'monitor.island';
const TRAY_ICON = 'resources/trayTemplate.png';
const POPOVER_SIZE = { width: 468, height: 544 };
const DEEP_SCAN_INTERVAL_MS = 75_000;
const ECO_REFRESH_INTERVAL_MS = 45_000;
const NOTIFY_COOLDOWN_MS = 10 * 60_000;
const BLUR_TOGGLE_DEBOUNCE_MS = 280;
const NOTIFIED_RISK_ALERTS_KEY = 'notified_risk_alerts';

const home = os.homedir();
let exited = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let refreshInFlight: Promise<void> | null = null;
let lastDeepScan = 0;
let lastEcoRefresh = 0;
let lastTraySignature = '';
let lastRawProcesses: RawProcess[] = [];
let pendingOpenSettings = false;
let lastPopoverBlurAt = 0;
let lastTrayPointer: PointerSnapshot | null = null;
let postQueue = Promise.resolve();
let trayQueue = Promise.resolve();
const notifiedAt = new Map<string, number>();
/** One-time risk alert kinds already attempted/prompted in this run (prevents repeat spam even if OS denies). */
const notifiedRiskAlerts = new Set<AlertKind>();
/** One-time risk alert kinds confirmed delivered and persisted across restarts in plugin storage. */
const persistedRiskAlerts = new Set<AlertKind>();
let settingsInitialized = false;
let initPromise: Promise<void> | null = null;
let riskAlertLoadPromise: Promise<void> | null = null;
let riskAlertPersistQueue = Promise.resolve();
/** Tracks the latest `updatedAt` timestamp the user has read for each session id. */
const readMarks = new Map<string, number>();

const emptySummary = (): SystemSummary => {
  const total = os.totalmem();
  const free = os.freemem();
  const [l1, l5] = os.loadavg();
  return {
    cpuCores: Math.max(1, os.cpus().length),
    loadAvg1m: l1,
    loadAvg5m: l5,
    memTotalBytes: total,
    memFreeBytes: free,
    memUsedPercent: total > 0 ? Math.round(((total - free) / total) * 100) : 0,
    agentCpuTotal: 0,
    agentMemBytes: 0,
    agentProcessCount: 0,
    waitingCount: 0,
    runningCount: 0,
    stalledCount: 0,
    alertCount: 0,
    dangerCount: 0,
    todayCostUsd: 0,
    weekCostUsd: 0,
  };
};

let snapshot: MonitorSnapshot = {
  updatedAt: 0,
  scanning: false,
  islandVisible: false,
  islandExpanded: false,
  activeTab: 'overview',
  focusFilter: '',
  system: emptySummary(),
  usage: { ...EMPTY_USAGE },
  sessions: [],
  processGroups: [],
  network: { ...EMPTY_NETWORK },
  disk: { ...EMPTY_DISK },
  schedules: [],
  remotes: [],
  alerts: [],
  ecosystem: emptyEcosystem(),
  settings: { ...DEFAULT_SETTINGS },
};

const post = (msg: ToWindow) => {
  if (exited) return;
  postQueue = postQueue.then(() => {
    if (exited) return;
    return channel.post(msg);
  }).catch(() => {});
};

const toast = (message: string, tone: 'info' | 'success' | 'warning' | 'danger' = 'info') => {
  post({ type: 'toast', message, tone });
};

const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

const t = async (key: string, params: Record<string, string | number> = {}, fallback?: string): Promise<string> => {
  const catalog = await i18n.catalog().catch(() => ({} as Record<string, string>));
  let text = catalog[key] ?? fallback ?? key;
  for (const [k, v] of Object.entries(params)) {
    text = text.replaceAll(`{${k}}`, String(v));
  }
  return text;
};

// ------------------------------------------------------------------ Safe OS helpers (macOS)

function execOk(cmd: string, args: string[], timeout = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, err => resolve(!err));
  });
}

function pbcopy(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => resolve(false));
    child.on('close', code => resolve(code === 0));
    child.stdin.end(text, 'utf8');
  });
}

async function focusApp(appName: string, targetPath?: string): Promise<boolean> {
  const cleanApp = appName.trim();
  if (!cleanApp || /[\r\n\0]/.test(cleanApp)) return false;
  if (cleanApp === 'Terminal' && targetPath && path.isAbsolute(targetPath)) {
    return openInTerminal(targetPath);
  }
  const ok = await execOk('/usr/bin/open', ['-a', cleanApp]);
  if (!ok && targetPath && path.isAbsolute(targetPath)) {
    return execOk('/usr/bin/open', ['-R', targetPath]);
  }
  return ok;
}

async function revealPath(targetPath: string): Promise<boolean> {
  if (!targetPath || !path.isAbsolute(targetPath)) return false;
  return execOk('/usr/bin/open', ['-R', targetPath]);
}

function escapeAppleScript(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeShellArg(str: string): string {
  return `'${str.replace(/'/g, `'\\''`)}'`;
}

async function openInTerminal(cwd: string, command?: string): Promise<boolean> {
  const dir = path.isAbsolute(cwd) ? cwd : home;
  const shellCmd = command ? `cd ${escapeShellArg(dir)} && ${command}` : `cd ${escapeShellArg(dir)}`;
  const script = [
    'tell application "Terminal"',
    '  activate',
    `  do script "${escapeAppleScript(shellCmd)}"`,
    'end tell',
  ].join('\n');
  return execOk('/usr/bin/osascript', ['-e', script], 5000);
}

// ------------------------------------------------------------------ Windows & Menu-Bar Popover

const JXA_POINTER_SCRIPT = [
  'ObjC.import("AppKit");',
  'const pt = $.NSEvent.mouseLocation;',
  'const screens = $.NSScreen.screens;',
  'const primaryH = screens.count > 0 ? screens.objectAtIndex(0).frame.size.height : 900;',
  'const out = [];',
  'for (let i = 0; i < screens.count; i++) {',
  '  const s = screens.objectAtIndex(i);',
  '  const f = s.frame; const v = s.visibleFrame;',
  '  out.push({',
  '    x: f.origin.x, y: primaryH - (f.origin.y + f.size.height), width: f.size.width, height: f.size.height,',
  '    vx: v.origin.x, vy: primaryH - (v.origin.y + v.size.height), vw: v.size.width, vh: v.size.height,',
  '  });',
  '}',
  'JSON.stringify({ x: pt.x, y: primaryH - pt.y, screens: out });',
].join('\n');

/** Reads macOS pointer + display frames via AppKit (zero TCC permissions required). */
function queryMacPointerAndScreens(): Promise<PointerSnapshot | null> {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise(resolve => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA_POINTER_SCRIPT], { timeout: 1200 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve(null);
      try {
        const parsed = JSON.parse(stdout.trim()) as PointerSnapshot;
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number' && Array.isArray(parsed.screens)) {
          return resolve(parsed);
        }
      } catch { /* fall back to default placement */ }
      resolve(null);
    });
  });
}

async function computePopoverHeight(): Promise<number> {
  const info = await system.info().catch(() => null);
  const display = info?.displays?.[0]?.bounds;
  if (!display) return POPOVER_SIZE.height;
  return Math.max(360, Math.min(POPOVER_SIZE.height, Math.round(display.height - 96)));
}

async function openDashboard(tab?: TabId, query?: string, openSettings = false) {
  if (exited) return;
  if (tab) snapshot.activeTab = tab;
  if (query !== undefined) snapshot.focusFilter = query;
  pendingOpenSettings = openSettings;
  const title = await t('plugin.name', {}, 'Agent Monitor');
  if (exited) return;
  await appWindows.open({
    id: DASHBOARD_WIN,
    entry: 'ui/index.html',
    title,
    width: 1120,
    height: 760,
  });
  await appWindows.focus(DASHBOARD_WIN).catch(() => {});
  if (tab || query !== undefined) {
    post({ type: 'focus-tab', tab: snapshot.activeTab, query: snapshot.focusFilter });
  }
  post({ type: 'snapshot', snapshot });
  if (openSettings) {
    post({ type: 'open-settings' });
  }
}

async function openIsland(fromTrayClick = false) {
  if (exited) return;
  snapshot.islandVisible = true;
  snapshot.islandExpanded = true;

  const [pointer, title] = await Promise.all([
    queryMacPointerAndScreens(),
    t('island.title', {}, 'Agent Monitor'),
  ]);
  if (exited) return;

  if (fromTrayClick && pointer) {
    lastTrayPointer = pointer;
  }

  // Center the popover horizontally underneath the clicked menu-bar icon.
  // When summoned via global shortcut, reuse the last menu-bar icon anchor if known,
  // or center beneath the active screen's menu bar.
  const anchor = fromTrayClick ? pointer : (lastTrayPointer ?? pointer);
  const bounds = computePopoverBounds(anchor, POPOVER_SIZE.width, POPOVER_SIZE.height, {
    centerOnScreen: !fromTrayClick && !lastTrayPointer,
  });
  const height = bounds?.height ?? (await computePopoverHeight());
  if (exited) return;

  await globalThis.medeoPlugin.invoke('windows.open', {
    id: ISLAND_WIN,
    entry: 'ui/island.html',
    title,
    width: bounds?.width ?? POPOVER_SIZE.width,
    height,
    ...(bounds ? { bounds } : {}),
    panel: true,
    hide_on_blur: true,
    focusable: true,
    transparent: true,
    movable: true,
    resizable: false,
  });
  post({ type: 'snapshot', snapshot });
  if (!snapshot.updatedAt) void runTelemetry(true);
}

async function hideIsland() {
  if (exited) return;
  snapshot.islandVisible = false;
  snapshot.islandExpanded = false;
  await appWindows.hide(ISLAND_WIN).catch(() => {});
  post({ type: 'snapshot', snapshot });
}

async function toggleIsland(explicit?: boolean, fromTrayClick = false) {
  if (exited) return;
  const list = await appWindows.list().catch(() => []);
  if (exited) return;
  const currentlyVisible = list.some(w => w.id === ISLAND_WIN && w.visible);
  // On macOS, clicking the menu-bar icon while the panel is open triggers blur-hide a moment
  // before the tray click arrives. Suppress immediate reopen so the click acts as a clean toggle.
  if (explicit === undefined && fromTrayClick && !currentlyVisible && Date.now() - lastPopoverBlurAt < BLUR_TOGGLE_DEBOUNCE_MS) {
    snapshot.islandVisible = false;
    return;
  }
  const next = explicit !== undefined ? explicit : !currentlyVisible;
  if (next) await openIsland(fromTrayClick);
  else await hideIsland();
}

// ------------------------------------------------------------------ Menu-Bar Tray

/** Truncates a string to fit within `maxBytes` UTF-8 bytes (platform-host validates byte length). */
function clampUtf8(input: string, maxBytes: number): string {
  const clean = input.replace(/\0/g, '');
  if (Buffer.byteLength(clean, 'utf8') <= maxBytes) return clean;
  const suffix = '…';
  const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let out = '';
  let used = 0;
  for (const ch of clean) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (used + b > budget) break;
    out += ch;
    used += b;
  }
  return out + suffix;
}

/** Escape `&` in Electron menu item labels so it is never swallowed as an accelerator mnemonic. */
function menuLabel(text: string): string {
  return clampUtf8(text.replace(/&/g, '&&'), 80);
}

/** Sanitizes an id to satisfy platform-host `[a-zA-Z0-9._-]{1,80}` constraint. */
function safeHostId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 72);
  return cleaned || 'alert';
}

async function updateTray(force = false, options?: { throwOnError?: boolean }): Promise<boolean> {
  if (exited) return false;
  const trayDangerCount = countTrayDangerAlerts(snapshot.alerts, persistedRiskAlerts);
  const title = clampUtf8(buildTrayTitle({ ...snapshot.system, dangerCount: trayDangerCount }, { hasIcon: true }), 40);
  const s = snapshot.system;
  const topAlerts = snapshot.alerts.slice(0, 3);
  const signature = [
    title,
    formatUsd(s.todayCostUsd),
    s.waitingCount,
    s.runningCount,
    topAlerts.map(a => a.id).join(','),
    snapshot.network.country ?? '',
    snapshot.network.ipv6Exposed ? '1' : '0',
  ].join('|');
  if (!force && signature === lastTraySignature) return true;

  // Left click on the menu-bar icon toggles the unified Popover panel;
  // right click opens this concise native context menu (including Quit).
  const items: TrayItem[] = [
    {
      id: 'tray.popover',
      title: menuLabel(await t('tray.popover', {}, 'Show / Hide Quick Panel')),
    },
    {
      id: 'tray.open',
      title: menuLabel(await t('tray.open', {}, 'Open Agent Monitor')),
    },
    {
      id: 'tray.summary',
      title: menuLabel(await t('tray.summary', {
        cost: formatUsd(s.todayCostUsd),
        waiting: s.waitingCount,
        running: s.runningCount,
      }, `Today ${formatUsd(s.todayCostUsd)} · ${s.waitingCount} waiting · ${s.runningCount} active`)),
    },
    { separator: true },
  ];

  if (topAlerts.length > 0) {
    for (let i = 0; i < topAlerts.length; i++) {
      const a = topAlerts[i];
      const alertText = a.titleKey ? await t(a.titleKey, a.params ?? {}, a.title) : a.title;
      items.push({
        id: `tray.alert.${i}`,
        title: menuLabel(`${a.severity === 'danger' ? '● ' : '○ '}${alertText}`),
      });
    }
    items.push({ separator: true });
  }

  items.push(
    { id: 'tray.refresh', title: menuLabel(await t('tray.refresh', {}, 'Refresh Telemetry')) },
    { id: 'tray.clean', title: menuLabel(await t('tray.clean', {}, 'Clean Agent Caches (Mac Cleaner)')) },
    { id: 'tray.record', title: menuLabel(await t('tray.record', {}, 'Record Issue (Screenshot)')) },
    { separator: true },
    { id: 'tray.settings', title: menuLabel(await t('tray.settings', {}, 'Settings…')) },
    { separator: true },
    { id: 'tray.quit', title: menuLabel(await t('tray.quit', {}, 'Quit Agent Monitor')) },
  );

  if (exited) return false;
  try {
    await tray.set(title, items, { icon: TRAY_ICON, click: 'tray.popover' });
    if (!exited) lastTraySignature = signature;
    return true;
  } catch (err) {
    if (options?.throwOnError) throw err;
    return false;
  }
}

async function mountTrayWithRetry() {
  for (let attempt = 0; attempt < 20 && !exited; attempt++) {
    await pause(attempt ? 1000 : 50);
    if (exited) return;
    try {
      if (await updateTray(true, { throwOnError: true })) return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/denied|invalid|unsupported/.test(msg)) return;
    }
  }
}

/** Stop polling, close windows, release shortcuts and tray, then exit cleanly. */
async function quitAgentMonitor() {
  if (exited) return;
  exited = true;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pendingOpenSettings = false;
  snapshot.islandVisible = false;
  snapshot.islandExpanded = false;
  // Attempt every cleanup even if one platform permission has been revoked.
  const results = await Promise.allSettled([
    appWindows.close(DASHBOARD_WIN),
    appWindows.close(ISLAND_WIN),
    shortcuts.unregister(SHORTCUT_OPEN),
    shortcuts.unregister(SHORTCUT_ISLAND),
    tray.remove(),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') {
      const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
      if (!/resource_missing/.test(msg)) console.error('agent-monitor quit cleanup failed:', result.reason);
    }
  }
  // Host observes a normal exit, stops this instance via instance_quit, keeps user preferences,
  // and refreshes the Plugin Center. Reopening starts a fresh worker.
  process.exit(0);
}

async function processTrayEvents() {
  if (exited) return;
  const pressed = (await tray.events().catch(() => [])) as { id?: string }[];
  for (const ev of pressed) {
    if (exited) return;
    const id = ev?.id ?? '';
    if (id === 'tray.quit') { await quitAgentMonitor(); return; }
    if (id === 'tray.popover') await toggleIsland(undefined, true);
    else if (id === 'tray.open' || id === 'tray.summary') await openDashboard();
    else if (id === 'tray.settings') await openDashboard(undefined, undefined, true);
    else if (id === 'tray.refresh') void runTelemetry(true);
    else if (id === 'tray.clean') {
      const cat = snapshot.disk.agents.find(a => a.cleanerCategory)?.cleanerCategory ?? 'antigravity';
      await runEcosystemResult(await invokeMacCleaner(snapshot.ecosystem, { category: cat }));
    }
    else if (id === 'tray.record') await runEcosystemResult(await invokeScreenshotRecordIssue(snapshot.ecosystem));
    else if (id.startsWith('tray.alert.')) {
      const idx = Number(id.slice('tray.alert.'.length));
      const alert = snapshot.alerts[idx];
      await openDashboard(alert?.tab ?? 'overview');
    }
  }
}

function handleTrayEvents() {
  if (exited) return;
  trayQueue = trayQueue.then(processTrayEvents).catch(() => {});
}

// ------------------------------------------------------------------ Telemetry Loop

async function loadSettings(): Promise<Settings> {
  const raw = await config.all().catch(() => ({}));
  return normalizeSettings(raw);
}

function ensureNotifiedRiskAlertsLoaded(): Promise<void> {
  if (!riskAlertLoadPromise) {
    riskAlertLoadPromise = storage.get<unknown>(NOTIFIED_RISK_ALERTS_KEY)
      .then((raw) => {
        for (const kind of parseNotifiedRiskAlerts(raw)) {
          notifiedRiskAlerts.add(kind);
          persistedRiskAlerts.add(kind);
        }
      })
      .catch(() => {});
  }
  return riskAlertLoadPromise;
}

function persistNotifiedRiskAlerts(): Promise<void> {
  riskAlertPersistQueue = riskAlertPersistQueue
    .then(() => {
      if (exited) return;
      return storage.set(NOTIFIED_RISK_ALERTS_KEY, [...persistedRiskAlerts].sort());
    })
    .then(() => undefined, () => undefined);
  return riskAlertPersistQueue;
}

function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = Promise.all([
      loadSettings().then((loaded) => {
        if (!exited && !settingsInitialized) {
          snapshot.settings = loaded;
          settingsInitialized = true;
        }
      }),
      ensureNotifiedRiskAlertsLoaded(),
    ]).then(() => {});
  }
  return initPromise;
}

async function resetRiskAlertsForSettingsChange(prev: Settings, next: Settings): Promise<void> {
  const toReset = riskAlertKindsToResetOnSettingsChange(prev, next);
  if (toReset.length === 0) return;
  await ensureNotifiedRiskAlertsLoaded();
  let persistedChanged = false;
  for (const kind of toReset) {
    notifiedRiskAlerts.delete(kind);
    if (persistedRiskAlerts.delete(kind)) persistedChanged = true;
  }
  if (persistedChanged && !exited) {
    await persistNotifiedRiskAlerts();
  }
}

async function applyNormalizedSettings(next: Settings): Promise<void> {
  const prev = snapshot.settings;
  const wasInitialized = settingsInitialized;
  snapshot.settings = next;
  settingsInitialized = true;
  restartPolling();
  if (wasInitialized) {
    await resetRiskAlertsForSettingsChange(prev, next);
  }
  if (!exited) {
    await runTelemetry(true);
  }
}

async function maybeNotifyAlerts(): Promise<void> {
  await ensureNotifiedRiskAlertsLoaded();
  if (exited || !snapshot.settings.notifyWaiting) return;
  const now = Date.now();
  const pending = selectAlertsToNotify(snapshot.alerts, {
    now,
    cooldownMs: NOTIFY_COOLDOWN_MS,
    notifiedAt,
    notifiedRiskKinds: notifiedRiskAlerts,
  });
  if (pending.length === 0) return;

  // Claim slots synchronously before awaiting I/O so overlapping refreshes cannot double-notify.
  for (const alert of pending) {
    if (isOneTimeRiskAlert(alert.kind)) {
      notifiedRiskAlerts.add(alert.kind);
    } else {
      notifiedAt.set(alert.id, now);
    }
  }

  const catalog = await i18n.catalog().catch(() => ({} as Record<string, string>));
  if (exited) return;
  const localize = (
    key: string | undefined,
    params: Record<string, string | number> | undefined,
    fallback: string,
  ) => {
    let text = (key ? catalog[key] : undefined) ?? fallback;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };

  let persistedChanged = false;
  for (const alert of pending) {
    if (exited) break;
    const title = localize(alert.titleKey, alert.params, alert.title);
    const detail = localize(alert.detailKey, alert.params, alert.detail);
    const ok = await notifications.show(
      safeHostId(alert.id),
      clampUtf8(title, 156),
      clampUtf8(detail, 2000),
    ).then(() => true, () => false);
    if (ok && isOneTimeRiskAlert(alert.kind) && !persistedRiskAlerts.has(alert.kind)) {
      persistedRiskAlerts.add(alert.kind);
      persistedChanged = true;
    }
  }

  if (persistedChanged && !exited) {
    await persistNotifiedRiskAlerts();
  }
}

async function runTelemetry(deep = false): Promise<void> {
  if (exited) return;
  if (refreshInFlight) {
    if (!deep) return refreshInFlight;
    await refreshInFlight;
  }

  const task = (async () => {
    snapshot.scanning = true;
    post({ type: 'snapshot', snapshot });

    try {
      await ensureInitialized();
      if (exited) return;
      const now = Date.now();
      const needDeep = deep || now - lastDeepScan >= DEEP_SCAN_INTERVAL_MS || !snapshot.disk.scannedAt;
      const needEco = deep || now - lastEcoRefresh >= ECO_REFRESH_INTERVAL_MS;

      const { raw, groups } = await collectProcesses(snapshot.settings.stallMinutes);
      lastRawProcesses = raw;
      const pidMap = flattenGroupPids(groups);

      const [rawSessions, net, usage, eco] = await Promise.all([
        collectSessions({
          home,
          now,
          stallMinutes: snapshot.settings.stallMinutes,
          processGroups: groups,
        }),
        collectNetworkGuard({
          pidToFamily: pidMap,
          checkPublicIp: snapshot.settings.checkPublicIp,
          expectedCountry: snapshot.settings.expectedCountry,
          previous: snapshot.network,
          forceIpProbe: deep,
        }),
        collectUsage(home, now),
        needEco ? refreshEcosystem() : Promise.resolve(snapshot.ecosystem),
      ]);

      if (needEco) lastEcoRefresh = now;

      let disk = snapshot.disk;
      let schedules = snapshot.schedules;
      let remotes = snapshot.remotes;

      if (needDeep) {
        const activeCwds = [
          ...rawSessions.map(s => s.cwd).filter((c): c is string => Boolean(c)),
          ...groups.flatMap(g => g.roots.map(r => r.cwd)).filter((c): c is string => Boolean(c)),
        ];
        [disk, schedules, remotes] = await Promise.all([
          collectDiskGovernance({
            home,
            projectRoots: snapshot.settings.projectRoots,
            activeCwds,
            now,
          }),
          collectSchedules(home),
          collectRemoteHosts(home, raw, snapshot.remotes),
        ]);
        lastDeepScan = now;
      }

      const sessions = rawSessions.map(s => {
        const markedAt = readMarks.get(s.id);
        return markedAt !== undefined && s.updatedAt <= markedAt ? { ...s, unread: false } : s;
      });
      const alerts = evaluateAlerts(sessions, groups, net, disk, snapshot.settings);
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const [l1, l5] = os.loadavg();
      const agentCpuTotal = Math.round(groups.reduce((acc, g) => acc + g.totalCpu, 0) * 10) / 10;
      const agentMemBytes = groups.reduce((acc, g) => acc + g.totalRssKb * 1024, 0);
      const agentProcessCount = groups.reduce((acc, g) => acc + g.processCount, 0);

      if (exited) return;

      snapshot = {
        ...snapshot,
        updatedAt: now,
        scanning: false,
        system: {
          cpuCores: Math.max(1, os.cpus().length),
          loadAvg1m: l1,
          loadAvg5m: l5,
          memTotalBytes: totalMem,
          memFreeBytes: freeMem,
          memUsedPercent: totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0,
          agentCpuTotal,
          agentMemBytes,
          agentProcessCount,
          waitingCount: sessions.filter(s => s.state === 'waiting').length,
          runningCount: sessions.filter(s => s.state === 'running').length,
          stalledCount: sessions.filter(s => s.state === 'stalled').length + groups.reduce((n, g) => n + g.stalledCount, 0),
          alertCount: alerts.length,
          dangerCount: alerts.filter(a => a.severity === 'danger').length,
          todayCostUsd: usage.today.costUsd,
          weekCostUsd: usage.last7d.costUsd,
        },
        usage,
        sessions,
        processGroups: groups,
        network: net,
        disk,
        schedules,
        remotes,
        alerts,
        ecosystem: eco,
      };

      post({ type: 'snapshot', snapshot });
      await maybeNotifyAlerts();
      await updateTray();
    } catch (err) {
      console.error('agent-monitor telemetry failed:', err);
      snapshot.scanning = false;
      post({ type: 'snapshot', snapshot });
    }
  })();

  refreshInFlight = task.finally(() => { refreshInFlight = null; });
  return refreshInFlight;
}

function restartPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (exited) return;
  const ms = Math.max(3, snapshot.settings.pollIntervalSec) * 1000;
  pollTimer = setInterval(() => {
    if (!exited) void runTelemetry(false);
  }, ms);
}

// ------------------------------------------------------------------ Cross-Plugin & Action Helpers

async function runEcosystemResult(res: EcosystemResult, successKey?: string) {
  if (res.ok) {
    if (successKey) toast(await t(successKey, {}, 'Done'), 'success');
    return;
  }
  if (res.cancelled) return;
  if (res.missingPlugin) {
    const name = snapshot.ecosystem[res.missingPlugin]?.name ?? res.missingPlugin;
    toast(await t('toast.pluginMissing', { name }, `${name} is not installed — click its badge in the Ecosystem bar to install.`), 'warning');
    return;
  }
  toast(res.error || (await t('toast.actionFailed', {}, 'Action failed')), 'danger');
}

async function safeKillProcess(pid: number, force = false) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid) {
    toast(await t('toast.killRefused', {}, 'Refused to terminate non-Agent process'), 'danger');
    return;
  }
  const allowedPids = flattenGroupPids(snapshot.processGroups);
  if (!allowedPids.has(pid)) {
    toast(await t('toast.killRefused', {}, 'Refused: PID is no longer in an Agent process tree'), 'danger');
    return;
  }
  try {
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
    toast(await t('toast.killed', { pid, sig: force ? 'SIGKILL' : 'SIGTERM' }, `Sent ${force ? 'SIGKILL' : 'SIGTERM'} to PID ${pid}`), 'success');
    setTimeout(() => { if (!exited) void runTelemetry(false); }, 700);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), 'danger');
  }
}

async function applySettingsPatch(patch: Partial<Settings>) {
  const mapping: [keyof Settings, string, (v: unknown) => unknown][] = [
    ['pollIntervalSec', 'poll_interval_sec', v => Number(v)],
    ['showIslandOnStartup', 'show_island_on_startup', v => Boolean(v)],
    ['projectRoots', 'project_roots', v => (Array.isArray(v) ? v.join('\n') : String(v ?? ''))],
    ['checkPublicIp', 'check_public_ip', v => Boolean(v)],
    ['expectedCountry', 'expected_country', v => String(v ?? '').trim().toUpperCase()],
    ['warnIpv6Exposure', 'warn_ipv6_exposure', v => Boolean(v)],
    ['cpuAlertPercent', 'cpu_alert_percent', v => Number(v)],
    ['memoryAlertMb', 'memory_alert_mb', v => Number(v)],
    ['stallMinutes', 'stall_minutes', v => Number(v)],
    ['diskAlertGb', 'disk_alert_gb', v => Number(v)],
    ['notifyWaiting', 'notify_waiting', v => Boolean(v)],
  ];
  for (const [field, key, conv] of mapping) {
    if (patch[field] !== undefined) {
      await config.set(key, conv(patch[field])).catch(() => {});
    }
  }
  const loaded = await loadSettings();
  toast(await t('toast.settingsSaved', {}, 'Settings saved'), 'success');
  void applyNormalizedSettings(loaded);
}

// ------------------------------------------------------------------ Medeo Launcher Protocol v1

async function launcherLabels(): Promise<LauncherLabels> {
  const c = await i18n.catalog().catch(() => ({} as Record<string, string>));
  return {
    openDashboard: c['launcher.action.open'] ?? DEFAULT_LAUNCHER_LABELS.openDashboard,
    focusApp: c['launcher.action.focus'] ?? DEFAULT_LAUNCHER_LABELS.focusApp,
    copyPath: c['launcher.action.copyPath'] ?? DEFAULT_LAUNCHER_LABELS.copyPath,
    copySsh: c['launcher.action.copySsh'] ?? DEFAULT_LAUNCHER_LABELS.copySsh,
    revealFinder: c['launcher.action.reveal'] ?? DEFAULT_LAUNCHER_LABELS.revealFinder,
    stalled: c['state.stalled'] ?? DEFAULT_LAUNCHER_LABELS.stalled,
    waiting: c['state.waiting'] ?? DEFAULT_LAUNCHER_LABELS.waiting,
    running: c['state.running'] ?? DEFAULT_LAUNCHER_LABELS.running,
    idle: c['state.idle'] ?? DEFAULT_LAUNCHER_LABELS.idle,
    done: c['state.done'] ?? DEFAULT_LAUNCHER_LABELS.done,
  };
}

async function handleLauncherAction(itemId: string, action: string): Promise<LauncherActionResult> {
  if (itemId.startsWith('alert:')) {
    const alertId = itemId.slice('alert:'.length);
    const alert = snapshot.alerts.find(a => a.id === alertId);
    await openDashboard(alert?.tab ?? 'overview');
    return { close: true };
  }
  if (itemId.startsWith('session:')) {
    const sid = itemId.slice('session:'.length);
    const sess = snapshot.sessions.find(s => s.id === sid);
    if (!sess) return { refresh: true };
    if (action === 'focus-session') {
      await focusApp(sess.appName, sess.cwd ?? undefined);
      return { close: true };
    }
    if (action === 'reveal-path' && sess.cwd) {
      await revealPath(sess.cwd);
      return { close: true };
    }
    await openDashboard('overview', sess.project ?? sess.title);
    return { close: true };
  }
  if (itemId.startsWith('group:')) {
    const gid = itemId.slice('group:'.length);
    const group = snapshot.processGroups.find(g => g.id === gid);
    if (action === 'focus-group' && group) {
      await focusApp(group.appName);
      return { close: true };
    }
    await openDashboard('processes', group?.label ?? '');
    return { close: true };
  }
  if (itemId.startsWith('worktree:')) {
    const wtPath = itemId.slice('worktree:'.length);
    if (action === 'reveal-path') { await revealPath(wtPath); return { close: true }; }
    if (action === 'copy-path') { await pbcopy(wtPath); return { close: true, toast: wtPath }; }
    await openDashboard('disk');
    return { close: true };
  }
  if (itemId.startsWith('remote:')) {
    const rid = itemId.slice('remote:'.length);
    const r = snapshot.remotes.find(x => x.id === rid);
    if (action === 'copy-ssh' && r) {
      await pbcopy(r.sshCommand);
      return { close: true, toast: r.sshCommand };
    }
    await openDashboard('remotes', r?.name ?? '');
    return { close: true };
  }
  await openDashboard();
  return { close: true };
}

// ------------------------------------------------------------------ Window Message Handler

async function handleWindowMessage(msg: FromWindow) {
  if (!msg || typeof msg !== 'object' || exited) return;
  switch (msg.type) {
    case 'hello':
      post({ type: 'snapshot', snapshot });
      if (msg.page === 'dashboard' && pendingOpenSettings) {
        pendingOpenSettings = false;
        post({ type: 'open-settings' });
      }
      if (!snapshot.updatedAt) void runTelemetry(true);
      break;
    case 'refresh':
      void runTelemetry(msg.deep === true);
      break;
    case 'set-tab':
      snapshot.activeTab = msg.tab;
      break;
    case 'toggle-island':
      await toggleIsland(msg.visible);
      break;
    case 'island-expand':
      break;
    case 'popover-blur':
      lastPopoverBlurAt = Date.now();
      snapshot.islandVisible = false;
      break;
    case 'hide-popover':
      await hideIsland();
      break;
    case 'mark-read': {
      const target = snapshot.sessions.find(s => s.id === msg.id);
      if (target) {
        readMarks.set(target.id, target.updatedAt);
        snapshot = {
          ...snapshot,
          sessions: snapshot.sessions.map(s => (s.id === target.id ? { ...s, unread: false } : s)),
        };
        post({ type: 'snapshot', snapshot });
      }
      break;
    }
    case 'mark-all-read': {
      for (const s of snapshot.sessions) {
        if (s.unread) readMarks.set(s.id, s.updatedAt);
      }
      snapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map(s => (s.unread ? { ...s, unread: false } : s)),
      };
      post({ type: 'snapshot', snapshot });
      break;
    }
    case 'open-settings-panel':
      await hideIsland();
      await openDashboard(undefined, undefined, true);
      break;
    case 'quit-plugin':
      await quitAgentMonitor();
      break;
    case 'open-dashboard':
      await hideIsland();
      await openDashboard(msg.tab, msg.query);
      break;
    case 'focus-app':
      await focusApp(msg.appName, msg.path);
      break;
    case 'split-app': {
      const res = await invokeWindowRingLayout(snapshot.ecosystem, msg.layout as WindowRingAction, () => focusApp(msg.appName));
      await runEcosystemResult(res);
      break;
    }
    case 'reveal-path':
      await revealPath(msg.path);
      break;
    case 'open-terminal':
      await openInTerminal(msg.cwd, msg.command);
      break;
    case 'copy-text': {
      // Use native pbcopy so copying never auto-starts a stopped Clipboard plugin.
      const ok = await pbcopy(msg.text);
      toast(ok ? (msg.title || (await t('toast.copied', {}, 'Copied'))) : await t('toast.copyFailed', {}, 'Copy failed'), ok ? 'success' : 'danger');
      break;
    }
    case 'kill-process':
      await safeKillProcess(msg.pid, msg.force === true);
      break;
    case 'toggle-launchd': {
      const res = await toggleLaunchAgent(home, msg.label, msg.filePath, msg.enable);
      if (res.ok) {
        toast(await t(msg.enable ? 'toast.launchdEnabled' : 'toast.launchdDisabled', { name: msg.label }, `Updated ${msg.label}`), 'success');
        void runTelemetry(true);
      } else {
        toast(res.error || 'launchctl failed', 'danger');
      }
      break;
    }
    case 'probe-remote': {
      const host = snapshot.remotes.find(r => r.id === msg.id);
      if (!host) return;
      toast(await t('toast.probing', { name: host.name }, `Probing ${host.name}…`), 'info');
      const result = await probeRemoteHost(host);
      snapshot = {
        ...snapshot,
        remotes: snapshot.remotes.map(r => (r.id === host.id ? { ...r, online: result.reachable, probeResult: result } : r)),
      };
      post({ type: 'snapshot', snapshot });
      toast(
        result.reachable
          ? await t('toast.probeOk', { name: host.name, ms: result.latencyMs ?? 0, agents: result.agentCount ?? 0 }, `${host.name} reachable (${result.latencyMs}ms · ${result.agentCount ?? 0} agents)`)
          : `${host.name}: ${result.error ?? 'unreachable'}`,
        result.reachable ? 'success' : 'warning',
      );
      break;
    }
    case 'ecosystem-clean': {
      const res = await invokeMacCleaner(snapshot.ecosystem, { category: msg.category, path: msg.path });
      await runEcosystemResult(res, 'toast.openedCleaner');
      break;
    }
    case 'ecosystem-record-issue': {
      const res = await invokeScreenshotRecordIssue(snapshot.ecosystem);
      await runEcosystemResult(res);
      break;
    }
    case 'ecosystem-open-plugin': {
      const res = await invokeOpenPlugin(snapshot.ecosystem, msg.pluginId);
      await runEcosystemResult(res);
      break;
    }
    case 'ecosystem-installed': {
      snapshot.ecosystem = await refreshEcosystem();
      post({ type: 'snapshot', snapshot });
      const name = snapshot.ecosystem[msg.pluginId as OfficialPluginId]?.name ?? msg.pluginId;
      toast(await t('toast.pluginReady', { name }, `${name} is now connected`), 'success');
      break;
    }
    case 'save-settings':
      await applySettingsPatch(msg.patch);
      break;
  }
}

// ------------------------------------------------------------------ Lifecycle

async function registerShortcutsWithRetry() {
  for (let attempt = 0; attempt < 15 && !exited; attempt++) {
    await pause(attempt ? 1000 : 80);
    try {
      await shortcuts.register(SHORTCUT_OPEN, 'Alt+Shift+M', false);
      await shortcuts.register(SHORTCUT_ISLAND, 'Alt+Shift+I', false);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/denied|invalid/.test(msg)) return;
    }
  }
}

export const { activate, deactivate } = definePlugin({
  activate(context) {
    exited = false;
    lastTraySignature = '';
    pendingOpenSettings = false;
    lastPopoverBlurAt = 0;
    lastTrayPointer = null;
    readMarks.clear();
    notifiedAt.clear();
    notifiedRiskAlerts.clear();
    persistedRiskAlerts.clear();
    settingsInitialized = false;
    initPromise = null;
    riskAlertLoadPromise = null;
    riskAlertPersistQueue = Promise.resolve();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }

    context.commands.register('monitor.open', async () => {
      await openDashboard();
      return { ok: true };
    });

    context.commands.register('monitor.island', async () => {
      await toggleIsland();
      return { ok: true, visible: snapshot.islandVisible };
    });

    context.commands.register('monitor.refresh', async (args) => {
      const session = launcher.session(args);
      if (session) await session.progress(await t('launcher.refreshing', {}, 'Refreshing telemetry…')).catch(() => {});
      await runTelemetry(true);
      const s = snapshot.system;
      const summary = `${s.runningCount} running · ${s.waitingCount} waiting · CPU ${Math.round(s.agentCpuTotal)}% · Disk ${formatBytes(snapshot.disk.totalAgentBytes)}`;
      if (session) {
        await session.result({
          tone: s.dangerCount > 0 ? 'warning' : 'success',
          title: await t('launcher.refreshed', {}, 'Telemetry updated'),
          message: summary,
        }).catch(() => {});
      }
      return { ok: true, summary };
    });

    context.commands.register('monitor.inspect', async (args) => {
      const input = launcher.input(args);
      const rawValue = input?.value ?? (typeof (args as { query?: unknown } | undefined)?.query === 'string' ? (args as { query: string }).query : '');
      if (!snapshot.updatedAt) await runTelemetry(true);
      const match = matchInspectTarget(snapshot, rawValue);
      await openDashboard(match.tab, match.query);
      const session = launcher.session(args);
      if (session) {
        await session.result({ tone: 'info', title: match.summary }).catch(() => {});
      }
      return { ok: true, ...match };
    });

    context.subscriptions.push(launcher.provide({
      search: async (query, { scoped, limit }) => {
        if (!snapshot.updatedAt) await runTelemetry(false);
        return searchLauncherItems(snapshot, query, scoped, limit, await launcherLabels());
      },
      action: (item, action) => handleLauncherAction(item, action),
    }));

    context.subscriptions.push({
      dispose: channel.onMessage<FromWindow>(msg => { void handleWindowMessage(msg); }),
    });

    context.subscriptions.push({
      dispose: events.onSignal('tray', () => { handleTrayEvents(); }),
    });

    context.subscriptions.push({
      dispose: events.onSignal('shortcuts', async () => {
        if (exited) return;
        const pressed = (await shortcuts.events().catch(() => [])) as { id?: string }[];
        if (exited) return;
        if (pressed.some(e => e.id === SHORTCUT_OPEN)) await openDashboard();
        if (pressed.some(e => e.id === SHORTCUT_ISLAND)) await toggleIsland();
      }),
    });

    context.subscriptions.push({
      dispose: events.onSignal('permissions', () => {
        if (exited) return;
        void registerShortcutsWithRetry();
        void updateTray(true);
      }),
    });

    context.subscriptions.push({
      dispose: config.onDidChange(values => {
        if (exited) return;
        void applyNormalizedSettings(normalizeSettings(values));
      }),
    });

    context.subscriptions.push({
      dispose: i18n.onDidChangeLocale(() => {
        if (exited) return;
        void updateTray(true);
      }),
    });

    // Mount the menu-bar icon and global shortcuts immediately (with retry while Host finishes
    // activation handshake), without waiting for the initial deep telemetry/network/disk scan.
    void mountTrayWithRetry();
    void registerShortcutsWithRetry();
    void (async () => {
      await ensureInitialized();
      if (exited) return;
      restartPolling();
      await runTelemetry(true);
      if (!exited && snapshot.settings.showIslandOnStartup) {
        await openIsland().catch(() => {});
      }
      // Keep lastRawProcesses referenced for active SSH reconciliation.
      void lastRawProcesses;
    })();
  },
  deactivate() {
    exited = true;
    pendingOpenSettings = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    void tray.remove().catch(() => {});
  },
});
