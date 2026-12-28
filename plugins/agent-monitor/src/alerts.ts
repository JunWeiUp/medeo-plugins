// Pure alert engine (localized + zero false-positive noise) + tray & Dynamic Island summary formatters.
import { formatBytes, formatDuration, formatUsd } from './format.ts';
export { formatBytes, formatDuration, formatUsd } from './format.ts';
import type {
  AgentProcessGroup,
  AgentSession,
  AlertEntry,
  AlertKind,
  DiskGovernanceState,
  NetworkGuardState,
  Settings,
  SystemSummary,
} from './types.ts';

/** Risk-characteristic alerts with no in-product remediation: prompt via OS notification once only (persisted across restarts). */
export const ONE_TIME_RISK_ALERT_KINDS: ReadonlySet<AlertKind> = new Set<AlertKind>([
  'ipv6-exposure',
  'country-mismatch',
]);

export function isOneTimeRiskAlert(kind: AlertKind): boolean {
  return ONE_TIME_RISK_ALERT_KINDS.has(kind);
}

/** Parses persisted one-time risk alert kinds from plugin storage, ignoring corrupt or unknown values. */
export function parseNotifiedRiskAlerts(raw: unknown): Set<AlertKind> {
  const out = new Set<AlertKind>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && ONE_TIME_RISK_ALERT_KINDS.has(item as AlertKind)) {
        out.add(item as AlertKind);
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (value && ONE_TIME_RISK_ALERT_KINDS.has(key as AlertKind)) {
        out.add(key as AlertKind);
      }
    }
  }
  return out;
}

/** Selects alerts eligible for an OS notification right now.
 *  - One-time risk alerts (`ipv6-exposure`, `country-mismatch`): notify at most once per kind (never repeated on cooldown).
 *  - Actionable alerts (`waiting-session`, `stalled-agent`): notify with the cooldown window.
 */
export function selectAlertsToNotify(
  alerts: AlertEntry[],
  opts: {
    now: number;
    cooldownMs: number;
    notifiedAt: ReadonlyMap<string, number>;
    notifiedRiskKinds: ReadonlySet<AlertKind>;
  },
): AlertEntry[] {
  const toNotify: AlertEntry[] = [];
  const seenRiskKinds = new Set<AlertKind>();
  for (const alert of alerts) {
    if (alert.severity !== 'danger' && alert.kind !== 'waiting-session') continue;
    if (isOneTimeRiskAlert(alert.kind)) {
      if (opts.notifiedRiskKinds.has(alert.kind) || seenRiskKinds.has(alert.kind)) continue;
      seenRiskKinds.add(alert.kind);
      toNotify.push(alert);
      continue;
    }
    const prev = opts.notifiedAt.get(alert.id) ?? 0;
    if (opts.now - prev < opts.cooldownMs) continue;
    toNotify.push(alert);
  }
  return toNotify;
}

/** Returns one-time risk alert kinds to re-arm when the user explicitly re-enables or changes the corresponding setting. */
export function riskAlertKindsToResetOnSettingsChange(prev: Settings, next: Settings): AlertKind[] {
  const reset: AlertKind[] = [];
  if (!prev.warnIpv6Exposure && next.warnIpv6Exposure) {
    reset.push('ipv6-exposure');
  }
  if (next.expectedCountry && next.expectedCountry !== prev.expectedCountry) {
    reset.push('country-mismatch');
  }
  return reset;
}

/** Counts danger alerts that should appear in the always-visible menu-bar `!N` badge.
 *  One-time risk alerts (`ipv6-exposure`, `country-mismatch`) stop nagging in the menu bar once prompted.
 */
export function countTrayDangerAlerts(
  alerts: AlertEntry[],
  notifiedRiskKinds: ReadonlySet<AlertKind>,
): number {
  let count = 0;
  for (const alert of alerts) {
    if (alert.severity !== 'danger') continue;
    if (isOneTimeRiskAlert(alert.kind) && notifiedRiskKinds.has(alert.kind)) continue;
    count++;
  }
  return count;
}

export const DEFAULT_SETTINGS: Settings = {
  pollIntervalSec: 5,
  showIslandOnStartup: false,
  projectRoots: [],
  checkPublicIp: true,
  expectedCountry: '',
  warnIpv6Exposure: true,
  cpuAlertPercent: 180,
  memoryAlertMb: 4096,
  stallMinutes: 12,
  diskAlertGb: 10,
  notifyWaiting: true,
};

export function normalizeSettings(raw: Record<string, unknown> | null | undefined): Settings {
  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const rootsRaw = raw?.project_roots ?? raw?.projectRoots;
  const projectRoots = Array.isArray(rootsRaw)
    ? rootsRaw.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim())
    : typeof rootsRaw === 'string'
      ? rootsRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      : DEFAULT_SETTINGS.projectRoots;
  return {
    pollIntervalSec: num(raw?.poll_interval_sec ?? raw?.pollIntervalSec, DEFAULT_SETTINGS.pollIntervalSec, 3, 60),
    showIslandOnStartup: bool(raw?.show_island_on_startup ?? raw?.showIslandOnStartup, DEFAULT_SETTINGS.showIslandOnStartup),
    projectRoots,
    checkPublicIp: bool(raw?.check_public_ip ?? raw?.checkPublicIp, DEFAULT_SETTINGS.checkPublicIp),
    expectedCountry: str(raw?.expected_country ?? raw?.expectedCountry).toUpperCase().slice(0, 4),
    warnIpv6Exposure: bool(raw?.warn_ipv6_exposure ?? raw?.warnIpv6Exposure, DEFAULT_SETTINGS.warnIpv6Exposure),
    cpuAlertPercent: num(raw?.cpu_alert_percent ?? raw?.cpuAlertPercent, DEFAULT_SETTINGS.cpuAlertPercent, 50, 1600),
    memoryAlertMb: num(raw?.memory_alert_mb ?? raw?.memoryAlertMb, DEFAULT_SETTINGS.memoryAlertMb, 256, 65536),
    stallMinutes: num(raw?.stall_minutes ?? raw?.stallMinutes, DEFAULT_SETTINGS.stallMinutes, 2, 240),
    diskAlertGb: num(raw?.disk_alert_gb ?? raw?.diskAlertGb, DEFAULT_SETTINGS.diskAlertGb, 1, 500),
    notifyWaiting: bool(raw?.notify_waiting ?? raw?.notifyWaiting, DEFAULT_SETTINGS.notifyWaiting),
  };
}

export function evaluateAlerts(
  sessions: AgentSession[],
  groups: AgentProcessGroup[],
  network: NetworkGuardState,
  disk: DiskGovernanceState,
  settings: Settings,
): AlertEntry[] {
  const alerts: AlertEntry[] = [];
  const stalledFamilies = new Set<string>();

  for (const s of sessions) {
    if (s.state === 'waiting') {
      alerts.push({
        id: `waiting:${s.id}`,
        kind: 'waiting-session',
        severity: 'warning',
        title: `${s.appLabel}: ${s.title}`,
        detail: s.stateReason,
        titleKey: 'alert.waiting.title',
        detailKey: 'alert.waiting.detail',
        params: { app: s.appLabel, title: s.title },
        tab: 'overview',
        targetId: s.id,
        recommendedPlugin: 'app.medeo.window-ring',
      });
    } else if (s.state === 'stalled' && !s.id.startsWith('proc-session:')) {
      stalledFamilies.add(s.family);
      alerts.push({
        id: `stalled-session:${s.id}`,
        kind: 'stalled-agent',
        severity: 'danger',
        title: `${s.appLabel}: ${s.title}`,
        detail: s.stateReason,
        titleKey: 'alert.stalledSession.title',
        detailKey: 'alert.stalledSession.detail',
        params: { app: s.appLabel, title: s.title, mins: Math.max(settings.stallMinutes, s.idleMinutes) },
        tab: 'overview',
        targetId: s.id,
        recommendedPlugin: 'app.medeo.screenshot',
      });
    }
  }

  for (const g of groups) {
    if (g.stalledCount > 0 && !stalledFamilies.has(g.family)) {
      alerts.push({
        id: `stalled-proc:${g.id}`,
        kind: 'stalled-agent',
        severity: 'danger',
        title: `${g.label} (${g.stalledCount} stalled)`,
        detail: `CPU ${Math.round(g.totalCpu)}% · RAM ${formatBytes(g.totalRssKb * 1024)} · ${g.shellChildCount} shells`,
        titleKey: 'alert.stalledProc.title',
        detailKey: 'alert.stalledProc.detail',
        params: { app: g.label, count: g.stalledCount, cpu: Math.round(g.totalCpu), ram: formatBytes(g.totalRssKb * 1024) },
        tab: 'processes',
        targetId: g.id,
        recommendedPlugin: 'app.medeo.screenshot',
      });
    }
    if (g.totalCpu >= settings.cpuAlertPercent) {
      alerts.push({
        id: `cpu:${g.id}`,
        kind: 'high-cpu',
        severity: 'warning',
        title: `${g.label} CPU ${Math.round(g.totalCpu)}%`,
        detail: `${g.processCount} processes · threshold ${settings.cpuAlertPercent}%`,
        titleKey: 'alert.highCpu.title',
        detailKey: 'alert.highCpu.detail',
        params: { app: g.label, cpu: Math.round(g.totalCpu), procs: g.processCount, limit: settings.cpuAlertPercent },
        tab: 'processes',
        targetId: g.id,
      });
    }
    const rssMb = g.totalRssKb / 1024;
    if (rssMb >= settings.memoryAlertMb) {
      alerts.push({
        id: `mem:${g.id}`,
        kind: 'high-memory',
        severity: 'warning',
        title: `${g.label} RAM ${formatBytes(g.totalRssKb * 1024)}`,
        detail: `${g.processCount} processes · threshold ${settings.memoryAlertMb} MB`,
        titleKey: 'alert.highMem.title',
        detailKey: 'alert.highMem.detail',
        params: { app: g.label, ram: formatBytes(g.totalRssKb * 1024), procs: g.processCount, limit: settings.memoryAlertMb },
        tab: 'processes',
        targetId: g.id,
      });
    }
  }

  if (settings.warnIpv6Exposure && (network.ipv6Exposed || network.agentIpv6Connections > 0)) {
    alerts.push({
      id: 'net:ipv6',
      kind: 'ipv6-exposure',
      severity: 'danger',
      title: network.ipv6 ? `IPv6 exit exposed (${network.ipv6})` : `Direct public IPv6 sockets (${network.agentIpv6Connections})`,
      detail: 'Public IPv6 bypasses IPv4 proxy — disable IPv6 or route IPv6 through VPN to avoid account risk',
      titleKey: network.ipv6 ? 'alert.ipv6Exit.title' : 'alert.ipv6Socket.title',
      detailKey: 'alert.ipv6.detail',
      params: { ipv6: network.ipv6 ?? '', count: network.agentIpv6Connections },
      tab: 'network',
      recommendedPlugin: 'app.medeo.clipboard',
    });
  }

  if (network.countryMismatch && settings.expectedCountry && network.country) {
    alerts.push({
      id: 'net:country',
      kind: 'country-mismatch',
      severity: 'danger',
      title: `Exit region ${network.country} ≠ ${settings.expectedCountry}`,
      detail: `${network.ipv4 ?? 'unknown'} · ${network.org ?? 'unknown ASN'}`,
      titleKey: 'alert.country.title',
      detailKey: 'alert.country.detail',
      params: { actual: network.country, expected: settings.expectedCountry, ip: network.ipv4 ?? '--' },
      tab: 'network',
      recommendedPlugin: 'app.medeo.clipboard',
    });
  }

  if (network.ipChanged && network.previousIpv4 && network.ipv4) {
    alerts.push({
      id: 'net:ip-changed',
      kind: 'ip-changed',
      severity: 'info',
      title: `Outbound IP changed`,
      detail: `${network.previousIpv4} → ${network.ipv4}${network.country ? ` (${network.country})` : ''}`,
      titleKey: 'alert.ipChanged.title',
      detailKey: 'alert.ipChanged.detail',
      params: { prev: network.previousIpv4, next: network.ipv4, country: network.country ?? '' },
      tab: 'network',
    });
  }

  const totalDiskBytes = disk.totalAgentBytes + disk.totalArtifactBytes;
  if (totalDiskBytes >= settings.diskAlertGb * 1024 ** 3) {
    alerts.push({
      id: 'disk:high',
      kind: 'disk-high',
      severity: 'warning',
      title: `Agent data & caches ${formatBytes(totalDiskBytes)}`,
      detail: `Threshold ${settings.diskAlertGb} GB · clean safely with Mac Cleaner`,
      titleKey: 'alert.diskHigh.title',
      detailKey: 'alert.diskHigh.detail',
      params: { size: formatBytes(totalDiskBytes), limit: settings.diskAlertGb },
      tab: 'disk',
      recommendedPlugin: 'app.medeo.mac-cleaner',
    });
  }

  if (disk.staleWorktreeCount > 0) {
    alerts.push({
      id: 'disk:worktrees',
      kind: 'stale-worktrees',
      severity: 'info',
      title: `${disk.staleWorktreeCount} stale git worktree(s)`,
      detail: `Occupying ${formatBytes(disk.totalWorktreeBytes)} with no active Agent`,
      titleKey: 'alert.staleWt.title',
      detailKey: 'alert.staleWt.detail',
      params: { count: disk.staleWorktreeCount, size: formatBytes(disk.totalWorktreeBytes) },
      tab: 'disk',
      recommendedPlugin: 'app.medeo.mac-cleaner',
    });
  }

  const rank: Record<AlertEntry['severity'], number> = { danger: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export function buildTrayTitle(summary: SystemSummary, options?: { hasIcon?: boolean }): string {
  const parts: string[] = [];
  if (summary.dangerCount > 0) parts.push(`!${summary.dangerCount}`);
  if (summary.waitingCount > 0) parts.push(`${summary.waitingCount}W`);
  if (summary.todayCostUsd >= 0.01) parts.push(formatUsd(summary.todayCostUsd));
  else if (summary.runningCount > 0) parts.push(`${summary.runningCount}R`);
  return parts.join('·') || (options?.hasIcon ? '' : 'AM');
}
