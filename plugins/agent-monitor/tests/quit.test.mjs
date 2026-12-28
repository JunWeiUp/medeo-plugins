import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { withFakeHost } from '@one2x/medeo-plugin-sdk/testing';

const root = fileURLToPath(new URL('..', import.meta.url));
const waitFor = async (predicate, label = 'condition') => {
  for (let i = 0; i < 150; i++) {
    if (await predicate()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail(`timed out waiting for ${label}`);
};

function stubCollectorsPlugin(options = {}) {
  const { withThreeAlerts = false, delayDiskMs = 0, withRiskAlerts = false } = options;
  return {
    name: 'stub-agent-monitor-collectors',
    setup(builder) {
      builder.onLoad({ filter: /\/src\/processes\.ts$/ }, () => ({
        contents: `
          export async function collectProcesses() { return { raw: [], groups: [] }; }
          export function flattenGroupPids() { return new Map(); }
        `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/agents\.ts$/ }, () => ({
        contents: withThreeAlerts
          ? `export async function collectSessions() {
              const now = Date.now();
              return [1, 2, 3].map(n => ({
                id: 'claude:' + n, family: 'claude', appLabel: 'Claude Code', appName: 'Claude',
                title: 'Waiting task #' + n, project: 'demo', cwd: '/tmp/demo', state: 'waiting',
                stateReason: 'Waiting', updatedAt: now, idleMinutes: 1, sourcePath: '/tmp/x.jsonl',
                pid: 1000 + n, unread: true,
              }));
            }`
          : `export async function collectSessions() { return []; }`,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/network\.ts$/ }, () => ({
        contents: withRiskAlerts
          ? `
            export const EMPTY_NETWORK = { checkedAt: 0, proxyEnabled: false, proxyDetail: null, vpnInterfaces: [], ipv4: null, previousIpv4: null, ipChanged: false, ipv6: null, country: null, city: null, org: null, ipv6Exposed: false, countryMismatch: false, agentIpv6Connections: 0, connections: [], error: null };
            let probeIndex = 0;
            export async function collectNetworkGuard(opts) {
              probeIndex++;
              const ipv6 = probeIndex === 1 ? '2602:2b5:10::33' : '2602:2b5:10::' + (33 + probeIndex);
              const expected = (opts?.expectedCountry || '').trim().toUpperCase();
              return {
                ...EMPTY_NETWORK,
                checkedAt: Date.now(),
                proxyEnabled: true,
                proxyDetail: 'HTTP 127.0.0.1:7890',
                ipv4: '203.0.113.5',
                ipv6,
                country: 'CN',
                org: 'AS4134',
                ipv6Exposed: true,
                countryMismatch: Boolean(expected && expected !== 'CN'),
              };
            }
          `
          : `
            export const EMPTY_NETWORK = { checkedAt: 0, proxyEnabled: false, proxyDetail: null, vpnInterfaces: [], ipv4: null, previousIpv4: null, ipChanged: false, ipv6: null, city: null, country: null, org: null, ipv6Exposed: false, countryMismatch: false, agentIpv6Connections: 0, connections: [], error: null };
            export async function collectNetworkGuard() { return { ...EMPTY_NETWORK, checkedAt: Date.now() }; }
          `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/usage\.ts$/ }, () => ({
        contents: `
          export const EMPTY_USAGE = { updatedAt: 0, today: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, costUsd: 0, turns: 0, cacheHitRate: 0 }, last7d: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, costUsd: 0, turns: 0, cacheHitRate: 0 }, last30d: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, costUsd: 0, turns: 0, cacheHitRate: 0 }, daily7d: [], byFamily7d: [], byModel7d: [], byProject7d: [], byProject30d: [], quotas: [] };
          export async function collectUsage() { return { ...EMPTY_USAGE, updatedAt: Date.now() }; }
          export function formatUsd(v) { return '$' + Number(v || 0).toFixed(2); }
        `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/disk\.ts$/ }, () => ({
        contents: `
          export const EMPTY_DISK = { scannedAt: 0, totalAgentBytes: 0, totalWorktreeBytes: 0, totalArtifactBytes: 0, staleWorktreeCount: 0, volumeFreeBytes: null, agents: [], worktrees: [], artifacts: [] };
          export async function collectDiskGovernance() {
            ${delayDiskMs > 0 ? `await new Promise(r => setTimeout(r, ${delayDiskMs}));` : ''}
            return { ...EMPTY_DISK, scannedAt: Date.now() };
          }
        `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/schedules\.ts$/ }, () => ({
        contents: `
          export async function collectSchedules() { return []; }
          export async function toggleLaunchAgent() { return { ok: true }; }
        `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/remote\.ts$/ }, () => ({
        contents: `
          export async function collectRemoteHosts() { return []; }
          export async function probeRemoteHost() { return { checkedAt: Date.now(), reachable: false, latencyMs: null, agentCount: null, loadAvg: null, error: 'stub' }; }
        `,
        loader: 'js',
      }));
      builder.onLoad({ filter: /\/src\/ecosystem\.ts$/ }, () => ({
        contents: `
          export function emptyEcosystem() { return {}; }
          export async function refreshEcosystem() { return {}; }
          export async function invokeMacCleaner() { return { ok: true }; }
          export async function invokeOpenPlugin() { return { ok: true }; }
          export async function invokeScreenshotRecordIssue() { return { ok: true }; }
          export async function invokeWindowRingLayout() { return { ok: true }; }
        `,
        loader: 'js',
      }));
    },
  };
}

test('agent-monitor mounts menu bar with retry, opens settings, and quits cleanly without resurrecting', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-monitor-quit-'));
  const output = path.join(dir, 'worker.mjs');
  try {
    await build({
      entryPoints: [path.join(root, 'worker.ts')],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      define: { 'process.exit': 'globalThis.testAgentMonitorExit' },
      plugins: [stubCollectorsPlugin()],
    });

    let lastTrayArgs = null;
    let trayAttempts = 0;
    let traySuccessCount = 0;
    const pendingTray = [];
    const pendingShortcuts = [];
    const closedWindows = [];
    const unregistered = [];
    const postedMessages = [];
    const openedWindows = [];
    let removed = 0;
    let opened = 0;
    const exits = [];

    globalThis.testAgentMonitorExit = code => {
      assert.ok(closedWindows.includes('dashboard'), 'closes dashboard window before exit');
      assert.ok(closedWindows.includes('island'), 'closes island window before exit');
      assert.ok(unregistered.includes('monitor.open'), 'unregisters open shortcut before exit');
      assert.ok(unregistered.includes('monitor.island'), 'unregisters island shortcut before exit');
      assert.equal(removed, 1, 'removes menu-bar tray icon before exit');
      exits.push(code);
    };

    let deactivateFn = null;
    await withFakeHost({
      config: { poll_interval_sec: 60, show_island_on_startup: false, check_public_ip: false },
      handlers: {
        'i18n.catalog': () => ({
          'plugin.name': 'Agent Monitor',
          'tray.open': 'Open Agent Monitor',
          'tray.summary': 'Today {cost} · {waiting} waiting · {running} active',
          'tray.island': 'Floating Status Bar',
          'tray.refresh': 'Refresh Telemetry',
          'tray.clean': 'Clean Agent Caches (Mac Cleaner)',
          'tray.record': 'Record Issue (Screenshot)',
          'tray.settings': 'Settings…',
          'tray.quit': 'Quit Agent Monitor',
        }),
        'shortcuts.register': () => null,
        'shortcuts.unregister': args => { unregistered.push(args.id); return null; },
        'shortcuts.events': () => pendingShortcuts.splice(0),
        'tray.set': args => {
          trayAttempts++;
          // Simulate a transient activation-handshake failure on the very first attempt:
          // must NOT poison lastTraySignature and must recover on retry.
          if (trayAttempts === 1) throw new Error('activation_pending');
          lastTrayArgs = args;
          traySuccessCount++;
          return null;
        },
        'tray.events': () => pendingTray.splice(0),
        'tray.remove': () => { removed++; return null; },
        'windows.open': args => { opened++; openedWindows.push(args); return null; },
        'windows.focus': () => null,
        'windows.hide': () => null,
        'windows.close': args => { closedWindows.push(args.id); return null; },
        'windows.list': () => [],
        'system.info': () => ({ displays: [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }] }),
      },
    }, async host => {
      host.context.storagePath = path.join(dir, 'data');
      host.context.extensionPath = root;
      host.api.onMessage(msg => postedMessages.push(msg));
      const mod = await import(pathToFileURL(output).href);
      deactivateFn = mod.deactivate;
      try {
        mod.activate(host.context);

        await waitFor(() => traySuccessCount >= 1, 'menu bar mount after transient retry');
        assert.ok(trayAttempts >= 2, 'retries tray.set after initial transient error');
        assert.equal(lastTrayArgs.icon, 'resources/trayTemplate.png', 'uses macOS template icon');
        assert.equal(lastTrayArgs.click, 'tray.popover', 'left-clicking menu bar toggles quick panel');
        assert.ok(lastTrayArgs.items.length <= 16, 'respects host 16-item tray limit');
        assert.equal(lastTrayArgs.items[0].id, 'tray.popover');
        assert.ok(lastTrayArgs.items.some(i => i.id === 'tray.settings'), 'includes Settings entry');
        assert.equal(lastTrayArgs.items.at(-1).id, 'tray.quit', 'ends with Quit Agent Monitor');

        // Left-clicking menu bar opens Popover panel centered horizontally under the menu-bar icon with hide_on_blur.
        pendingTray.push({ id: 'tray.popover' });
        host.emitEvent({ type: 'signal', channel: 'tray' });
        await waitFor(() => openedWindows.some(w => w.id === 'island'), 'popover open');
        const popoverWin = openedWindows.find(w => w.id === 'island');
        assert.equal(popoverWin.panel, true);
        assert.equal(popoverWin.hide_on_blur, true);
        if (process.platform === 'darwin') {
          assert.ok(popoverWin.bounds && typeof popoverWin.bounds.x === 'number', 'centers panel via AppKit bounds on macOS');
        }

        // Clicking tray.settings opens dashboard and delivers open-settings.
        pendingTray.push({ id: 'tray.settings' });
        host.emitEvent({ type: 'signal', channel: 'tray' });
        await waitFor(() => openedWindows.some(w => w.id === 'dashboard') && postedMessages.some(m => m?.type === 'open-settings'), 'settings open');

        // Queue tray.quit followed by tray.open — queued open after quit must be discarded.
        const trayCountBeforeQuit = traySuccessCount;
        const openedBeforeQuit = opened;
        pendingTray.push({ id: 'tray.quit' }, { id: 'tray.open' });
        host.emitEvent({ type: 'signal', channel: 'tray' });
        await waitFor(() => exits.length === 1, 'clean process.exit(0)');

        assert.deepEqual(exits, [0]);
        assert.equal(opened, openedBeforeQuit, 'queued tray.open after tray.quit is discarded');
        assert.equal(removed, 1);

        // Subsequent platform signals must not resurrect tray or windows or trigger a second exit.
        host.emitEvent({ type: 'signal', channel: 'permissions' });
        pendingShortcuts.push({ id: 'monitor.open' });
        host.emitEvent({ type: 'signal', channel: 'shortcuts' });
        host.emitLocaleChanged({ locale: 'zh-CN' });
        await new Promise(r => setTimeout(r, 80));

      assert.equal(traySuccessCount, trayCountBeforeQuit, 'signals after quit must not resurrect tray');
      assert.equal(opened, openedBeforeQuit, 'signals after quit must not open windows');
      assert.deepEqual(exits, [0], 'quit exits cleanly exactly once');
      } finally {
        deactivateFn?.();
      }
    });
  } finally {
    delete globalThis.testAgentMonitorExit;
    await rm(dir, { recursive: true, force: true });
  }
});

test('menu bar mounts before slow telemetry finishes, fits 3 alerts within 16 items, and ignores in-flight telemetry after quit', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-monitor-inflight-'));
  const output = path.join(dir, 'worker.mjs');
  try {
    await build({
      entryPoints: [path.join(root, 'worker.ts')],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      define: { 'process.exit': 'globalThis.testAgentMonitorExit2' },
      plugins: [stubCollectorsPlugin({ withThreeAlerts: true, delayDiskMs: 220 })],
    });

    const trayCalls = [];
    const pendingTray = [];
    const exits = [];
    globalThis.testAgentMonitorExit2 = code => { exits.push(code); };

    await withFakeHost({
      config: { poll_interval_sec: 60, show_island_on_startup: false, check_public_ip: false, notify_waiting: false },
      handlers: {
        'i18n.catalog': () => ({}),
        'shortcuts.register': () => null,
        'shortcuts.unregister': () => null,
        'shortcuts.events': () => [],
        'tray.set': args => { trayCalls.push(args); return null; },
        'tray.events': () => pendingTray.splice(0),
        'tray.remove': () => null,
        'windows.close': () => null,
        'windows.list': () => [],
      },
    }, async host => {
      host.context.storagePath = path.join(dir, 'data');
      host.context.extensionPath = root;
      const mod = await import(pathToFileURL(output).href);
      try {
        const t0 = Date.now();
        mod.activate(host.context);

        // First tray mount happens quickly (~50ms), well before the 220ms slow disk scan finishes.
        await waitFor(() => trayCalls.length >= 1, 'early menu bar mount');
        assert.ok(Date.now() - t0 < 200, 'mounts menu bar before slow deep telemetry completes');

        // After telemetry completes with 3 alerts, tray menu must stay <= 16 items and keep tray.quit last.
        await waitFor(() => trayCalls.some(c => c.items.some(i => i.id === 'tray.alert.2')), '3-alert tray update');
        const withAlerts = trayCalls.find(c => c.items.some(i => i.id === 'tray.alert.2'));
        assert.ok(withAlerts.items.length <= 16, `expected <= 16 tray items with 3 alerts, got ${withAlerts.items.length}`);
        assert.equal(withAlerts.items.at(-1).id, 'tray.quit');

        // Mark all read clears unread flags in pushed snapshot.
        const snapshots = [];
        host.api.onMessage(msg => { if (msg?.type === 'snapshot') snapshots.push(msg.snapshot); });
        host.emitMessage({ type: 'mark-all-read' });
        await waitFor(() => snapshots.some(s => s.sessions.length === 3 && s.sessions.every(x => !x.unread)), 'mark-all-read snapshot');

        // Quitting directly from the Popover panel via quit-plugin also exits cleanly during in-flight refresh.
        pendingTray.push({ id: 'tray.refresh' });
        host.emitEvent({ type: 'signal', channel: 'tray' });
        host.emitMessage({ type: 'quit-plugin' });
        await waitFor(() => exits.length === 1, 'quit via popover quit-plugin message');
        const countAtQuit = trayCalls.length;

        // Wait past the 220ms slow scan duration: in-flight telemetry must not resurrect tray.
        await new Promise(r => setTimeout(r, 300));
        assert.equal(trayCalls.length, countAtQuit, 'in-flight telemetry must not call tray.set after quit');
        assert.deepEqual(exits, [0]);
      } finally {
        mod.deactivate?.();
      }
    });
  } finally {
    delete globalThis.testAgentMonitorExit2;
    await rm(dir, { recursive: true, force: true });
  }
});

test('risk alerts notify once with localized copy, persist across restarts, clear tray ! badge, and only re-arm on explicit setting change', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-monitor-risk-once-'));
  const output = path.join(dir, 'worker.mjs');
  try {
    await build({
      entryPoints: [path.join(root, 'worker.ts')],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      plugins: [stubCollectorsPlugin({ withRiskAlerts: true })],
    });

    const zhCatalog = {
      'alert.ipv6Exit.title': '公网 IPv6 直连暴露（{ipv6}）',
      'alert.ipv6.detail': '检测到公网 IPv6 直连绕过了 IPv4 代理，建议关闭本机 IPv6 或开启代理 IPv6 接管',
      'alert.country.title': '出口地区偏离：当前 {actual}（期望 {expected}）',
      'alert.country.detail': '当前出口 IP（{ip}）不在你设定的期望地区，请检查代理节点',
    };

    const run1Notifications = [];
    const run1TrayTitles = [];
    let persistedStorage = null;

    const baseConfig = {
      poll_interval_sec: 60,
      show_island_on_startup: false,
      project_roots: '',
      check_public_ip: true,
      expected_country: 'US',
      warn_ipv6_exposure: true,
      cpu_alert_percent: 180,
      memory_alert_mb: 4096,
      stall_minutes: 12,
      disk_alert_gb: 10,
      notify_waiting: true,
    };

    // --- Run 1: fresh storage -> notifies once for ipv6-exposure & country-mismatch, persists, clears tray ! badge.
    await withFakeHost({
      config: { ...baseConfig },
      handlers: {
        'i18n.catalog': () => zhCatalog,
        'shortcuts.register': () => null,
        'shortcuts.unregister': () => null,
        'shortcuts.events': () => [],
        'tray.set': args => { run1TrayTitles.push(args.title); return null; },
        'tray.events': () => [],
        'tray.remove': () => null,
        'windows.close': () => null,
        'windows.list': () => [],
        'notifications.show': args => { run1Notifications.push(args); return null; },
      },
    }, async host => {
      const mod = await import(`${pathToFileURL(output).href}?run=1`);
      try {
        mod.activate(host.context);
        await waitFor(() => run1Notifications.length === 2, 'initial one-time risk notifications');

        const ipv6Notif = run1Notifications.find(n => n.id === 'net_ipv6' || n.id === 'net:ipv6' || n.title.includes('IPv6'));
        const countryNotif = run1Notifications.find(n => n.title.includes('出口地区偏离'));
        assert.ok(ipv6Notif, 'fires localized IPv6 risk notification once');
        assert.equal(ipv6Notif.title, '公网 IPv6 直连暴露（2602:2b5:10::33）');
        assert.equal(ipv6Notif.body, zhCatalog['alert.ipv6.detail']);
        assert.ok(countryNotif, 'fires localized country-mismatch risk notification once');
        assert.equal(countryNotif.title, '出口地区偏离：当前 CN（期望 US）');

        await waitFor(async () => {
          persistedStorage = await host.api.invoke('storage.get', { key: 'notified_risk_alerts' });
          return Array.isArray(persistedStorage) && persistedStorage.length === 2;
        }, 'persisted notified_risk_alerts');
        assert.deepEqual([...persistedStorage].sort(), ['country-mismatch', 'ipv6-exposure']);

        // Repeated refreshes (even as IPv6 rotates to ::35, ::36) must NOT re-notify.
        await host.api.run('monitor.refresh');
        await host.api.run('monitor.refresh');
        assert.equal(run1Notifications.length, 2, 'subsequent refreshes do not re-notify risk alerts');

        // After prompting once, tray title must not keep nagging with `!N`.
        assert.ok(run1TrayTitles.length > 0);
        assert.equal(run1TrayTitles.at(-1), '', 'tray title clears !N badge once one-time risk alerts are prompted');
      } finally {
        mod.deactivate?.();
      }
    });

    // --- Run 2: simulated restart with persisted storage -> ZERO notifications on startup or refresh,
    //            saving unrelated settings keeps them muted, only explicit re-arm triggers one fresh prompt.
    const run2Notifications = [];
    const run2TrayTitles = [];
    await withFakeHost({
      storage: { notified_risk_alerts: persistedStorage },
      config: { ...baseConfig },
      handlers: {
        'i18n.catalog': () => zhCatalog,
        'shortcuts.register': () => null,
        'shortcuts.unregister': () => null,
        'shortcuts.events': () => [],
        'tray.set': args => { run2TrayTitles.push(args.title); return null; },
        'tray.events': () => [],
        'tray.remove': () => null,
        'windows.close': () => null,
        'windows.list': () => [],
        'notifications.show': args => { run2Notifications.push(args); return null; },
      },
    }, async host => {
      const mod = await import(`${pathToFileURL(output).href}?run=2`);
      try {
        mod.activate(host.context);
        await host.api.run('monitor.refresh');
        await host.api.run('monitor.refresh');
        assert.equal(run2Notifications.length, 0, 'persisted risk alerts stay silent across restart');
        assert.ok(run2TrayTitles.every(title => !title.includes('!')), 'tray title stays free of !N across restart');

        // Changing an unrelated setting must NOT re-arm risk notifications.
        await host.api.invoke('config.set', { key: 'poll_interval_sec', value: 30 });
        await host.api.run('monitor.refresh');
        assert.equal(run2Notifications.length, 0, 'unrelated setting change does not re-notify');

        // Explicitly toggling warn_ipv6_exposure false -> true re-arms ONLY ipv6-exposure (once).
        await host.api.invoke('config.set', { key: 'warn_ipv6_exposure', value: false });
        await host.api.run('monitor.refresh');
        await host.api.invoke('config.set', { key: 'warn_ipv6_exposure', value: true });
        await waitFor(() => run2Notifications.length === 1, 're-armed ipv6 notification');
        assert.match(run2Notifications[0].title, /公网 IPv6 直连暴露/);
        await host.api.run('monitor.refresh');
        assert.equal(run2Notifications.length, 1, 're-armed ipv6 alert still prompts only once');

        // Explicitly changing expected_country US -> JP re-arms ONLY country-mismatch (once).
        await host.api.invoke('config.set', { key: 'expected_country', value: 'JP' });
        await waitFor(() => run2Notifications.length === 2, 're-armed country notification');
        assert.match(run2Notifications[1].title, /期望 JP/);
        await host.api.run('monitor.refresh');
        assert.equal(run2Notifications.length, 2, 're-armed country alert still prompts only once');
      } finally {
        mod.deactivate?.();
      }
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
