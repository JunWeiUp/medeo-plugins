// Redacted diagnostic snapshot builder (Markdown + JSON) for sharing via Clipboard or archiving to Medeo Drive.
import { formatBytes, formatDuration } from './alerts.ts';
import { formatTokens, formatUsd } from './usage.ts';
import type { MonitorSnapshot } from './types.ts';

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(sk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_KEY]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{16,})\b/g, '[REDACTED_GH_TOKEN]'],
  [/\b(mk_[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_TOKEN]'],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]'],
  [/\b([A-Za-z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD)=)[^\s"']+/gi, '$1[REDACTED]'],
];

/** Scrubs usernames in home paths and common secret/token formats before leaving the plugin. */
export function redactText(text: string, home: string): string {
  let out = text;
  if (home && home.length > 1) {
    out = out.split(home).join('~');
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function buildDiagnosticMarkdown(snapshot: MonitorSnapshot, home: string): string {
  const ts = new Date(snapshot.updatedAt || Date.now()).toISOString();
  const s = snapshot.system;
  const net = snapshot.network;
  const d = snapshot.disk;

  const lines: string[] = [
    `# Agent Monitor Diagnostic Snapshot`,
    `- Captured: ${ts}`,
    `- Host CPU: ${s.cpuCores} cores · load ${s.loadAvg1m.toFixed(2)} / ${s.loadAvg5m.toFixed(2)} · RAM ${s.memUsedPercent}% (${formatBytes(s.memTotalBytes - s.memFreeBytes)} / ${formatBytes(s.memTotalBytes)})`,
    `- Agent Fleet: ${s.agentProcessCount} proc(s) · CPU ${s.agentCpuTotal.toFixed(1)}% · RAM ${formatBytes(s.agentMemBytes)}`,
    `- Sessions: ${s.waitingCount} waiting · ${s.runningCount} running · ${s.stalledCount} stalled · ${s.alertCount} alert(s) (${s.dangerCount} critical)`,
    `- Token Usage: Today ${formatUsd(snapshot.usage.today.costUsd)} (${formatTokens(snapshot.usage.today.totalTokens)}) · 7d ${formatUsd(snapshot.usage.last7d.costUsd)} (${formatTokens(snapshot.usage.last7d.totalTokens)}) · 30d ${formatUsd(snapshot.usage.last30d.costUsd)}`,
    '',
  ];

  if (snapshot.usage.topProjects7d.length) {
    lines.push('## Top Projects by Spend (7d)');
    for (const p of snapshot.usage.topProjects7d.slice(0, 6)) {
      lines.push(`- ${p.project} (${p.family}): ${formatUsd(p.costUsd)} · ${formatTokens(p.totalTokens)} (${p.turns} turns)`);
    }
    lines.push('');
  }

  if (snapshot.alerts.length) {
    lines.push('## Active Alerts');
    for (const a of snapshot.alerts.slice(0, 12)) {
      lines.push(`- [${a.severity.toUpperCase()}] ${a.title} — ${a.detail}`);
    }
    lines.push('');
  }

  lines.push('## Outbound Network & IP Guard');
  lines.push(`- IPv4: ${net.ipv4 ?? 'n/a'}${net.country ? ` (${net.country}${net.city ? ` / ${net.city}` : ''})` : ''}${net.org ? ` · ${net.org}` : ''}`);
  lines.push(`- IPv6: ${net.ipv6 ?? 'none'}${net.ipv6Exposed ? ' [EXPOSED]' : ''}`);
  lines.push(`- Proxy / VPN: ${net.proxyEnabled ? (net.proxyDetail ?? 'active') : 'direct'}${net.vpnInterfaces.length ? ` · TUN: ${net.vpnInterfaces.join(', ')}` : ''}`);
  lines.push(`- Agent External Sockets: ${net.connections.length} (IPv6: ${net.agentIpv6Connections})`);
  lines.push('');

  if (snapshot.sessions.length) {
    lines.push('## Multi-AAA Sessions');
    for (const sess of snapshot.sessions.slice(0, 15)) {
      lines.push(`- [${sess.state.toUpperCase()}] ${sess.appLabel} · ${sess.title}${sess.project ? ` (${sess.project})` : ''} — ${sess.stateReason}`);
    }
    lines.push('');
  }

  if (snapshot.processGroups.length) {
    lines.push('## Agent Process Trees');
    for (const g of snapshot.processGroups) {
      lines.push(`- ${g.label}: ${g.processCount} proc(s), ${g.shellChildCount} shell/build, CPU ${g.totalCpu.toFixed(1)}%, RAM ${formatBytes(g.totalRssKb * 1024)}, max age ${formatDuration(g.maxElapsedSec)}${g.stalledCount ? `, ${g.stalledCount} stalled` : ''}`);
    }
    lines.push('');
  }

  lines.push('## Disk & Worktrees');
  lines.push(`- Agent Storage: ${formatBytes(d.totalAgentBytes)} · Extra Worktrees: ${formatBytes(d.totalWorktreeBytes)} (${d.staleWorktreeCount} stale) · Build Caches: ${formatBytes(d.totalArtifactBytes)}`);
  if (d.diskFreeBytes !== null && d.diskTotalBytes !== null) {
    lines.push(`- Volume Free: ${formatBytes(d.diskFreeBytes)} / ${formatBytes(d.diskTotalBytes)}`);
  }
  for (const wt of d.worktrees.filter(w => !w.isMain).slice(0, 10)) {
    lines.push(`- Worktree ${wt.repoName} [${wt.branch}]: ${formatBytes(wt.bytes)}${wt.stale ? ' [STALE]' : ''}${wt.dirty ? ' [DIRTY]' : ''}${wt.activeAgent ? ' [ACTIVE]' : ''} (${wt.path})`);
  }
  lines.push('');

  if (snapshot.schedules.length) {
    lines.push(`## Schedules (${snapshot.schedules.length} total, ${snapshot.schedules.filter(c => c.agentRelated).length} agent-related)`);
    for (const c of snapshot.schedules.slice(0, 10)) {
      lines.push(`- [${c.source}] ${c.name} (${c.schedule}) ${c.enabled ? 'enabled' : 'disabled'}: ${c.command}`);
    }
    lines.push('');
  }

  if (snapshot.remotes.length) {
    lines.push(`## Remote Nodes (${snapshot.remotes.length})`);
    for (const r of snapshot.remotes.slice(0, 10)) {
      const probe = r.probeResult
        ? r.probeResult.reachable
          ? ` · probe OK (${r.probeResult.latencyMs}ms, agents=${r.probeResult.agentCount ?? '?'})`
          : ` · probe FAIL (${r.probeResult.error ?? 'unreachable'})`
        : '';
      lines.push(`- ${r.name} (${r.address})${r.os ? ` [${r.os}]` : ''}${r.activeSessions ? ` · ${r.activeSessions} SSH session(s)` : ''}${probe}`);
    }
    lines.push('');
  }

  return redactText(lines.join('\n').trim() + '\n', home);
}
