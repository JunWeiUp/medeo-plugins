// Pure alert engine + tray & Dynamic Island summary formatters.
import type {
  AgentProcessGroup,
  AgentSession,
  AlertEntry,
  DiskGovernanceState,
  NetworkGuardState,
  Settings,
  SystemSummary,
} from './types.ts';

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

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const s = Math.floor(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h < 24) return remM ? `${h}h ${remM}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

export function evaluateAlerts(
  sessions: AgentSession[],
  groups: AgentProcessGroup[],
  network: NetworkGuardState,
  disk: DiskGovernanceState,
  settings: Settings,
): AlertEntry[] {
  const alerts: AlertEntry[] = [];

  for (const s of sessions) {
    if (s.state === 'waiting') {
      alerts.push({
        id: `waiting:${s.id}`,
        kind: 'waiting-session',
        severity: 'warning',
        title: `${s.appLabel}: ${s.title}`,
        detail: s.stateReason,
        tab: 'overview',
        targetId: s.id,
        recommendedPlugin: 'app.medeo.window-ring',
      });
    } else if (s.state === 'stalled') {
      alerts.push({
        id: `stalled-session:${s.id}`,
        kind: 'stalled-agent',
        severity: 'danger',
        title: `${s.appLabel}: ${s.title}`,
        detail: s.stateReason,
        tab: 'overview',
        targetId: s.id,
        recommendedPlugin: 'app.medeo.screenshot',
      });
    }
  }

  for (const g of groups) {
    if (g.stalledCount > 0) {
      alerts.push({
        id: `stalled-proc:${g.id}`,
        kind: 'stalled-agent',
        severity: 'danger',
        title: `${g.label} (${g.stalledCount} stalled)`,
        detail: `CPU ${Math.round(g.totalCpu)}% · RAM ${formatBytes(g.totalRssKb * 1024)} · ${g.shellChildCount} shells`,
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
      title: network.ipv6 ? `IPv6 exit exposed (${network.ipv6})` : `IPv6 sockets active (${network.agentIpv6Connections})`,
      detail: network.proxyEnabled
        ? 'Public IPv6 is reachable alongside proxy — risk of geo leak / account ban'
        : 'Direct IPv6 traffic detected on Agent processes',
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
      tab: 'disk',
      recommendedPlugin: 'app.medeo.mac-cleaner',
    });
  }

  const rank: Record<AlertEntry['severity'], number> = { danger: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export function buildTrayTitle(summary: SystemSummary): string {
  const parts: string[] = [];
  if (summary.dangerCount > 0) parts.push(`!${summary.dangerCount}`);
  if (summary.waitingCount > 0) parts.push(`${summary.waitingCount}W`);
  if (summary.runningCount > 0) parts.push(`${summary.runningCount}R`);
  if (!parts.length) return summary.agentProcessCount > 0 ? `${summary.agentProcessCount}A` : '';
  return parts.join('·');
}
