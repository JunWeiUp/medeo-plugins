// Medeo Launcher Protocol v1 search provider + `monitor.inspect` target matcher (`accepts: ["text", "file"]`).
import type { LauncherItem, LauncherTone } from '@one2x/medeo-plugin-sdk';
import { formatBytes, formatDuration } from './alerts.ts';
import type { MonitorSnapshot, TabId } from './types.ts';

export interface LauncherLabels {
  openDashboard: string;
  focusApp: string;
  copyPath: string;
  copySsh: string;
  revealFinder: string;
  copyReport: string;
  stalled: string;
  waiting: string;
  running: string;
  idle: string;
  done: string;
}

export const DEFAULT_LAUNCHER_LABELS: LauncherLabels = {
  openDashboard: 'Open in Agent Monitor',
  focusApp: 'Focus App',
  copyPath: 'Copy Path',
  copySsh: 'Copy SSH Command',
  revealFinder: 'Reveal in Finder',
  copyReport: 'Copy Diagnostic Report',
  stalled: 'Stalled',
  waiting: 'Waiting',
  running: 'Running',
  idle: 'Idle',
  done: 'Done',
};

const STATE_TONE: Record<string, LauncherTone> = {
  waiting: 'warning',
  stalled: 'danger',
  running: 'success',
  done: 'info',
  idle: 'default',
};

function matches(query: string, fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(tok => hay.includes(tok));
}

/** Pure Launcher v1 search provider returning live alerts, sessions, process groups, worktrees, and remotes. */
export function searchLauncherItems(
  snapshot: MonitorSnapshot,
  query: string,
  scoped: boolean,
  limit: number,
  labels: LauncherLabels = DEFAULT_LAUNCHER_LABELS,
): LauncherItem[] {
  const max = Math.min(20, Math.max(1, limit || 12));
  const q = query.trim();
  // Outside `mon` scope, require at least 2 characters so we don't crowd unrelated global queries.
  if (!scoped && q.length < 2) return [];

  const items: LauncherItem[] = [];

  for (const alert of snapshot.alerts) {
    if (!matches(q, [alert.title, alert.detail, alert.kind, 'alert', 'warn', 'ip', 'ipv6', 'cpu', 'disk'])) continue;
    items.push({
      id: `alert:${alert.id}`,
      title: alert.title,
      subtitle: alert.detail,
      icon: { symbol: alert.severity === 'danger' ? 'exclamationmark.triangle.fill' : 'bell.badge.fill' },
      accessory: { text: alert.severity.toUpperCase(), tone: alert.severity === 'danger' ? 'danger' : alert.severity === 'warning' ? 'warning' : 'info' },
      type: 'text',
      data: `[${alert.severity.toUpperCase()}] ${alert.title} — ${alert.detail}`,
      detail: {
        text: alert.detail,
        metadata: [
          { label: 'Category', value: alert.tab },
          { label: 'Severity', value: alert.severity },
        ],
      },
      actions: [
        { id: 'open-tab', title: labels.openDashboard },
        { id: 'copy-report', title: labels.copyReport },
      ],
    });
  }

  for (const sess of snapshot.sessions) {
    if (!matches(q, [sess.appLabel, sess.title, sess.project, sess.cwd, sess.state, 'session', 'agent'])) continue;
    const stateLabel = labels[sess.state] ?? sess.state;
    items.push({
      id: `session:${sess.id}`,
      title: `${sess.appLabel} · ${sess.title}`,
      subtitle: sess.project ? `${sess.project} — ${sess.stateReason}` : sess.stateReason,
      icon: { symbol: 'cpu' },
      accessory: { text: stateLabel, tone: STATE_TONE[sess.state] ?? 'default' },
      type: sess.cwd ? 'file' : 'text',
      data: sess.cwd ?? `${sess.appLabel}: ${sess.title}`,
      detail: {
        text: sess.stateReason,
        metadata: [
          { label: 'App', value: sess.appName },
          ...(sess.cwd ? [{ label: 'CWD', value: sess.cwd }] : []),
          ...(sess.pid ? [{ label: 'PID', value: String(sess.pid) }] : []),
        ],
      },
      actions: [
        { id: 'focus-session', title: labels.focusApp },
        { id: 'open-tab', title: labels.openDashboard },
        ...(sess.cwd ? [{ id: 'reveal-path', title: labels.revealFinder }] : []),
      ],
    });
  }

  for (const g of snapshot.processGroups) {
    if (!matches(q, [g.label, g.family, String(g.rootPids[0] ?? ''), 'process', 'cpu', 'ram', 'pid'])) continue;
    items.push({
      id: `group:${g.id}`,
      title: `${g.label} (${g.processCount} proc)`,
      subtitle: `CPU ${g.totalCpu.toFixed(1)}% · RAM ${formatBytes(g.totalRssKb * 1024)} · ${g.shellChildCount} shells · ${formatDuration(g.maxElapsedSec)}`,
      icon: { symbol: 'waveform.path.ecg' },
      accessory: {
        text: g.stalledCount > 0 ? `${g.stalledCount} ${labels.stalled}` : `${Math.round(g.totalCpu)}% CPU`,
        tone: g.stalledCount > 0 ? 'danger' : g.totalCpu >= 100 ? 'warning' : 'default',
      },
      type: 'text',
      data: `${g.label} PIDs: ${g.rootPids.join(', ')} (CPU ${g.totalCpu.toFixed(1)}%, RAM ${formatBytes(g.totalRssKb * 1024)})`,
      actions: [
        { id: 'open-group', title: labels.openDashboard },
        { id: 'focus-group', title: labels.focusApp },
      ],
    });
  }

  for (const wt of snapshot.disk.worktrees.filter(w => !w.isMain)) {
    if (!matches(q, [wt.repoName, wt.branch, wt.path, 'worktree', 'git', 'disk'])) continue;
    items.push({
      id: `worktree:${wt.path}`,
      title: `${wt.repoName} · ${wt.branch}`,
      subtitle: `${formatBytes(wt.bytes)} · ${wt.path}`,
      icon: { symbol: 'arrow.triangle.branch' },
      accessory: {
        text: wt.stale ? 'Stale' : wt.activeAgent ? 'Active' : formatBytes(wt.bytes),
        tone: wt.stale ? 'warning' : wt.activeAgent ? 'success' : 'default',
      },
      type: 'file',
      data: wt.path,
      actions: [
        { id: 'reveal-path', title: labels.revealFinder },
        { id: 'copy-path', title: labels.copyPath },
        { id: 'open-disk', title: labels.openDashboard },
      ],
    });
  }

  for (const r of snapshot.remotes) {
    if (!matches(q, [r.name, r.address, r.os, ...r.tags, 'ssh', 'remote', 'tailscale'])) continue;
    items.push({
      id: `remote:${r.id}`,
      title: `${r.name} (${r.address})`,
      subtitle: `${r.tags.join(' · ')}${r.activeSessions ? ` · ${r.activeSessions} active` : ''}`,
      icon: { symbol: 'network' },
      accessory: {
        text: r.activeSessions > 0 ? `${r.activeSessions} SSH` : r.online === true ? 'Online' : r.online === false ? 'Offline' : 'SSH',
        tone: r.activeSessions > 0 || r.online === true ? 'success' : 'default',
      },
      type: 'text',
      data: r.sshCommand,
      actions: [
        { id: 'copy-ssh', title: labels.copySsh },
        { id: 'open-remotes', title: labels.openDashboard },
      ],
    });
  }

  return items.slice(0, max);
}

/** Matches text or a file path sent to `monitor.inspect` ("Send to › Inspect in Agent Monitor") to the right tab and query. */
export function matchInspectTarget(
  snapshot: MonitorSnapshot,
  input: string,
): { tab: TabId; query: string; summary: string } {
  const cleaned = input.trim();
  const low = cleaned.toLowerCase();

  // Check if input looks like a PID.
  const pidMatch = /^(?:pid[:\s#]*)?(\d{2,7})$/i.exec(cleaned);
  if (pidMatch) {
    const pid = Number(pidMatch[1]);
    for (const g of snapshot.processGroups) {
      const stack = [...g.roots];
      while (stack.length) {
        const n = stack.pop()!;
        if (n.pid === pid) {
          return { tab: 'processes', query: String(pid), summary: `Found PID ${pid} (${n.command}) in ${g.label}` };
        }
        stack.push(...n.children);
      }
    }
    return { tab: 'processes', query: String(pid), summary: `Filtered processes for PID ${pid}` };
  }

  // Check if input matches a worktree or disk path.
  if (cleaned.startsWith('/') || cleaned.startsWith('~')) {
    const wt = snapshot.disk.worktrees.find(w => cleaned === w.path || cleaned.startsWith(`${w.path}/`) || w.path.startsWith(`${cleaned}/`));
    if (wt) {
      return { tab: 'disk', query: wt.branch, summary: `Matched worktree ${wt.repoName} (${wt.branch})` };
    }
    const sess = snapshot.sessions.find(s => s.cwd && (cleaned === s.cwd || cleaned.startsWith(`${s.cwd}/`)));
    if (sess) {
      return { tab: 'overview', query: sess.project ?? sess.title, summary: `Matched active session ${sess.appLabel}: ${sess.title}` };
    }
    return { tab: 'disk', query: cleaned.split('/').pop() || cleaned, summary: `Inspecting path in Disk Governance` };
  }

  // Check if input mentions IP / proxy / VPN.
  if (/\b(ipv6|ipv4|proxy|vpn|ip)\b/.test(low) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(cleaned) || cleaned.includes(':')) {
    return { tab: 'network', query: cleaned, summary: `Opened Network & IP Guard for "${cleaned}"` };
  }

  // Check if input matches a remote host name.
  const remote = snapshot.remotes.find(r => r.name.toLowerCase().includes(low) || r.address.toLowerCase().includes(low));
  if (remote) {
    return { tab: 'remotes', query: remote.name, summary: `Matched remote host ${remote.name} (${remote.address})` };
  }

  // Default: match session or process filter.
  const sess = snapshot.sessions.find(s => s.title.toLowerCase().includes(low) || s.appLabel.toLowerCase().includes(low) || (s.project?.toLowerCase().includes(low) ?? false));
  if (sess) {
    return { tab: 'overview', query: cleaned, summary: `Matched session ${sess.appLabel}: ${sess.title}` };
  }
  return { tab: 'processes', query: cleaned, summary: `Filtered Agent processes for "${cleaned}"` };
}
