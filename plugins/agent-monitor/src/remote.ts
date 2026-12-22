// Remote SSH hosts & Tailscale node monitor + on-demand read-only Agent health probe.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { RawProcess } from './processes.ts';
import type { RemoteHostEntry } from './types.ts';

const runExec = (cmd: string, args: string[], timeout = 5000) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) =>
      resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }),
    );
  });

/** Parses `~/.ssh/config` Host blocks into RemoteHostEntry entries (skips wildcards). */
export function parseSshConfig(text: string): RemoteHostEntry[] {
  const out: RemoteHostEntry[] = [];
  let current: { names: string[]; hostName?: string; user?: string; port?: number } | null = null;

  const flush = () => {
    if (!current) return;
    for (const alias of current.names) {
      if (!alias || /[*?!]/.test(alias)) continue;
      const address = current.hostName || alias;
      const user = current.user || null;
      const port = current.port || null;
      out.push({
        id: `ssh:${alias}`,
        source: 'ssh-config',
        name: alias,
        address,
        user,
        port,
        os: null,
        online: null,
        activeSessions: 0,
        tags: ['SSH'],
        sshCommand: `ssh ${alias}`,
        probeResult: null,
      });
    }
    current = null;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^(\S+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'host') {
      flush();
      current = { names: val.split(/\s+/).filter(Boolean) };
    } else if (current) {
      if (key === 'hostname') current.hostName = val;
      else if (key === 'user') current.user = val;
      else if (key === 'port') {
        const p = Number(val);
        if (Number.isInteger(p) && p > 0 && p <= 65535) current.port = p;
      }
    }
  }
  flush();
  return out;
}

/** Extracts active interactive/tunnel `ssh` client processes to count open sessions per host. */
export function extractActiveSsh(raw: RawProcess[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of raw) {
    if (p.command !== 'ssh') continue;
    const tokens = p.args.trim().split(/\s+/).slice(1);
    let target = '';
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) continue;
      if (tok.startsWith('-')) {
        // Flags that consume a following argument.
        if (/^-[bcDEeFIiJLlmOopQRSWw]$/.test(tok)) i++;
        continue;
      }
      target = tok;
      break;
    }
    if (!target) continue;
    const host = target.includes('@') ? target.split('@').pop()! : target;
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  return counts;
}

/** Parses `tailscale status --json` output into RemoteHostEntry peers. */
export function parseTailscaleStatus(stdout: string): RemoteHostEntry[] {
  if (!stdout.trim().startsWith('{')) return [];
  try {
    const data = JSON.parse(stdout) as { Peer?: Record<string, any> };
    const peers = data.Peer ? Object.values(data.Peer) : [];
    const out: RemoteHostEntry[] = [];
    for (const peer of peers) {
      if (!peer || typeof peer !== 'object') continue;
      const name = String(peer.HostName || peer.DNSName || '').replace(/\.$/, '').split('.')[0];
      const ips = Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs.map(String) : [];
      const ipv4 = ips.find((ip: string) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) ?? ips[0] ?? '';
      if (!name && !ipv4) continue;
      const os = typeof peer.OS === 'string' ? peer.OS : null;
      const online = typeof peer.Online === 'boolean' ? peer.Online : null;
      const tags: string[] = ['Tailscale'];
      if (peer.ExitNode) tags.push('Exit Node');
      if (Array.isArray(peer.Tags)) {
        for (const tag of peer.Tags.slice(0, 2)) tags.push(String(tag).replace(/^tag:/, ''));
      }
      out.push({
        id: `ts:${name || ipv4}`,
        source: 'tailscale',
        name: name || ipv4,
        address: ipv4 || name,
        user: null,
        port: null,
        os,
        online,
        activeSessions: 0,
        tags,
        sshCommand: `ssh ${ipv4 || name}`,
        probeResult: null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function queryTailscale(): Promise<string> {
  const candidates = [
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    '/opt/homebrew/bin/tailscale',
    '/usr/local/bin/tailscale',
  ];
  for (const bin of candidates) {
    const res = await runExec(bin, ['status', '--json'], 2500);
    if (res.ok && res.stdout.trim().startsWith('{')) return res.stdout;
  }
  return '';
}

export async function collectRemoteHosts(
  home: string,
  rawProcesses: RawProcess[],
  previous: RemoteHostEntry[],
): Promise<RemoteHostEntry[]> {
  const prevById = new Map(previous.map(r => [r.id, r]));
  const [sshText, tsOut] = await Promise.all([
    readFile(path.join(home, '.ssh', 'config'), 'utf8').catch(() => ''),
    queryTailscale(),
  ]);

  const activeMap = extractActiveSsh(rawProcesses);
  const sshEntries = parseSshConfig(sshText);
  const tsEntries = parseTailscaleStatus(tsOut);

  const byKey = new Map<string, RemoteHostEntry>();
  for (const entry of sshEntries) {
    const sessions = (activeMap.get(entry.name) ?? 0) + (entry.address !== entry.name ? (activeMap.get(entry.address) ?? 0) : 0);
    const prev = prevById.get(entry.id);
    byKey.set(entry.address, { ...entry, activeSessions: sessions, probeResult: prev?.probeResult ?? null });
  }

  for (const ts of tsEntries) {
    const existing = byKey.get(ts.address) ?? [...byKey.values()].find(e => e.name.toLowerCase() === ts.name.toLowerCase());
    const sessions = (activeMap.get(ts.name) ?? 0) + (activeMap.get(ts.address) ?? 0);
    if (existing) {
      existing.online = ts.online;
      existing.os = ts.os ?? existing.os;
      existing.activeSessions = Math.max(existing.activeSessions, sessions);
      existing.tags = [...new Set([...existing.tags, ...ts.tags])];
    } else {
      const prev = prevById.get(ts.id);
      byKey.set(ts.address || ts.name, { ...ts, activeSessions: sessions, probeResult: prev?.probeResult ?? null });
    }
  }

  // Add any ad-hoc active SSH sessions not listed in ~/.ssh/config or Tailscale.
  for (const [host, count] of activeMap) {
    const found = [...byKey.values()].some(e => e.name === host || e.address === host);
    if (found) continue;
    const id = `ssh-active:${host}`;
    byKey.set(host, {
      id,
      source: 'ssh-active',
      name: host,
      address: host,
      user: null,
      port: null,
      os: null,
      online: true,
      activeSessions: count,
      tags: ['Active SSH'],
      sshCommand: `ssh ${host}`,
      probeResult: prevById.get(id)?.probeResult ?? null,
    });
  }

  return [...byKey.values()].sort((a, b) =>
    b.activeSessions - a.activeSessions
    || Number(b.online === true) - Number(a.online === true)
    || a.name.localeCompare(b.name),
  );
}

/** On-demand, read-only SSH probe using BatchMode=yes (never blocks for passwords). */
export async function probeRemoteHost(host: RemoteHostEntry): Promise<NonNullable<RemoteHostEntry['probeResult']>> {
  const started = Date.now();
  const target = host.source === 'ssh-config'
    ? host.name
    : host.user ? `${host.user}@${host.address}` : host.address;
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=4',
    '-o', 'StrictHostKeyChecking=accept-new',
  ];
  if (host.source !== 'ssh-config' && host.port) args.push('-p', String(host.port));
  // Pure read-only one-liner: load averages + active AI agent process count.
  args.push(
    target,
    'sh -c \'uptime; echo "---"; ps -eo comm,args 2>/dev/null | grep -iE "(claude|codex|dsh|antigravity|gemini|opencode)" | grep -v grep | wc -l\'',
  );
  const res = await runExec('/usr/bin/ssh', args, 6500);
  const latencyMs = Date.now() - started;
  if (!res.ok) {
    return {
      checkedAt: Date.now(),
      reachable: false,
      latencyMs,
      agentCount: null,
      loadAvg: null,
      error: (res.stderr || 'SSH unreachable or requires key auth').trim().split(/\r?\n/)[0].slice(0, 140),
    };
  }
  const [upPart = '', countPart = ''] = res.stdout.split('---');
  const loadMatch = /load averages?:\s*([^\r\n]+)/i.exec(upPart);
  const agentCount = Number(countPart.trim());
  return {
    checkedAt: Date.now(),
    reachable: true,
    latencyMs,
    agentCount: Number.isFinite(agentCount) ? agentCount : 0,
    loadAvg: loadMatch ? loadMatch[1].trim() : upPart.trim().slice(0, 48),
    error: null,
  };
}
