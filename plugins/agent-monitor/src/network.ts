// Outbound IPv4/IPv6 anti-ban guard, proxy/VPN inspector, and per-Agent socket analyzer.
import { execFile } from 'node:child_process';
import type { AgentConnection, AgentFamily, NetworkGuardState } from './types.ts';

export const EMPTY_NETWORK: NetworkGuardState = {
  checkedAt: null,
  ipv4: null,
  ipv6: null,
  country: null,
  city: null,
  org: null,
  proxyEnabled: false,
  proxyDetail: null,
  vpnInterfaces: [],
  ipv6Exposed: false,
  countryMismatch: false,
  ipChanged: false,
  previousIpv4: null,
  connections: [],
  agentIpv6Connections: 0,
  error: null,
};

/** Parses `scutil --proxy` output into a compact proxy status. */
export function parseScutilProxy(stdout: string): { enabled: boolean; detail: string | null } {
  const get = (key: string) => {
    const m = new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm').exec(stdout);
    return m ? m[1].trim() : '';
  };
  const parts: string[] = [];
  if (get('HTTPEnable') === '1') parts.push(`HTTP ${get('HTTPProxy')}:${get('HTTPPort')}`);
  if (get('HTTPSEnable') === '1') parts.push(`HTTPS ${get('HTTPSProxy')}:${get('HTTPSPort')}`);
  if (get('SOCKSEnable') === '1') parts.push(`SOCKS ${get('SOCKSProxy')}:${get('SOCKSPort')}`);
  if (get('ProxyAutoConfigEnable') === '1') parts.push('PAC');
  return { enabled: parts.length > 0, detail: parts.length ? parts.join(' · ') : null };
}

/** Extracts active utun/tailscale/tun interfaces with assigned IP addresses from `ifconfig`. */
export function parseVpnInterfaces(ifconfigOut: string): string[] {
  const result: string[] = [];
  let current = '';
  let hasAddr = false;
  for (const line of ifconfigOut.split(/\r?\n/)) {
    const header = /^([a-z0-9]+):\s+flags=/i.exec(line);
    if (header) {
      if (current && hasAddr && /^(utun|tun|wg|tailscale|ppp)\d*/i.test(current)) result.push(current);
      current = header[1];
      hasAddr = false;
    } else if (/^\s+inet6?\s+(?!fe80::|127\.0\.0\.1|::1\b)/.test(line)) {
      hasAddr = true;
    }
  }
  if (current && hasAddr && /^(utun|tun|wg|tailscale|ppp)\d*/i.test(current)) result.push(current);
  return result;
}

/** Returns true only for global unicast IPv6 addresses (2000::/3), excluding Clash/Surge TUN ULA (fc00::/7), link-local (fe80::), and loopback (::1). */
export function isPublicIpv6Endpoint(endpoint: string): boolean {
  const m = /^\[([^\]]+)\]/.exec(endpoint.trim());
  const raw = (m ? m[1] : endpoint.trim()).toLowerCase();
  if (!raw.includes(':')) return false;
  if (raw === '::' || raw === '::1' || raw.startsWith('fe80:') || raw.startsWith('fc') || raw.startsWith('fd') || raw.startsWith('ff')) {
    return false;
  }
  // Global unicast IPv6 is 2000::/3 (leading hex digit 2 or 3).
  return /^[23][0-9a-f]{0,3}:/.test(raw);
}

/** Parses `lsof -nP -i` lines for Agent PIDs into structured TCP/UDP connections. */
export function parseAgentConnections(lsofOut: string, pidToFamily: Map<number, AgentFamily>): AgentConnection[] {
  const out: AgentConnection[] = [];
  for (const line of lsofOut.split(/\r?\n/)) {
    if (!line || line.startsWith('COMMAND ')) continue;
    const cols = line.trim().split(/\s+/);
    if (cols.length < 9) continue;
    const command = cols[0];
    const pid = Number(cols[1]);
    const family = pidToFamily.get(pid);
    if (!family) continue;
    const ipType = cols[4]; // IPv4 | IPv6
    const proto = cols[7];  // TCP | UDP
    if ((ipType !== 'IPv4' && ipType !== 'IPv6') || (proto !== 'TCP' && proto !== 'UDP')) continue;
    const rest = cols.slice(8).join(' ');
    const arrow = rest.match(/^(\S+)->(\S+)(?:\s+\(([^)]+)\))?/);
    if (!arrow) continue;
    const remote = arrow[2];
    const state = arrow[3] ?? 'OPEN';
    // Skip loopback traffic (local MCP / dev servers) — focus on outbound external traffic.
    if (/^(127\.|\[::1\]|localhost)/i.test(remote)) continue;
    out.push({
      pid,
      family,
      command,
      protocol: proto,
      ipVersion: ipType,
      local: arrow[1],
      remote,
      state,
    });
  }
  return out;
}

/** Counts active Agent sockets genuinely exiting via a public IPv6 interface (excludes TUN ULA fc00::/7 and closed/draining sockets). */
export function countDirectPublicIpv6Sockets(connections: AgentConnection[]): number {
  return connections.filter(c =>
    c.ipVersion === 'IPv6'
    && c.state !== 'CLOSE_WAIT'
    && c.state !== 'TIME_WAIT'
    && c.state !== 'CLOSED'
    && isPublicIpv6Endpoint(c.local)
    && isPublicIpv6Endpoint(c.remote),
  ).length;
}

const runExec = (cmd: string, args: string[], timeout = 5000) =>
  new Promise<string>((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });

async function probePublicIp(): Promise<{
  ipv4: string | null;
  ipv6: string | null;
  country: string | null;
  city: string | null;
  org: string | null;
  error: string | null;
}> {
  const [v4Raw, v6Raw] = await Promise.all([
    runExec('/usr/bin/curl', ['-4', '-fsS', '--max-time', '4', 'https://ipinfo.io/json'], 5000),
    runExec('/usr/bin/curl', ['-6', '-fsS', '--max-time', '3', 'https://api6.ipify.org'], 4000),
  ]);
  let ipv4: string | null = null;
  let country: string | null = null;
  let city: string | null = null;
  let org: string | null = null;
  let error: string | null = null;

  if (v4Raw.trim().startsWith('{')) {
    try {
      const data = JSON.parse(v4Raw) as Record<string, unknown>;
      ipv4 = typeof data.ip === 'string' ? data.ip : null;
      country = typeof data.country === 'string' ? data.country.toUpperCase() : null;
      city = typeof data.city === 'string' ? data.city : null;
      org = typeof data.org === 'string' ? data.org : null;
    } catch { /* fallback below */ }
  }
  if (!ipv4) {
    const plain = (await runExec('/usr/bin/curl', ['-4', '-fsS', '--max-time', '3', 'https://api.ipify.org'], 4000)).trim();
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(plain)) ipv4 = plain;
    else error = 'Unable to reach public IPv4 probe';
  }
  const v6Trim = v6Raw.trim();
  const ipv6 = /^[0-9a-f:]+$/i.test(v6Trim) && v6Trim.includes(':') ? v6Trim : null;
  return { ipv4, ipv6, country, city, org, error };
}

export async function collectNetworkGuard(opts: {
  pidToFamily: Map<number, AgentFamily>;
  checkPublicIp: boolean;
  expectedCountry: string;
  previous: NetworkGuardState;
  forceIpProbe?: boolean;
}): Promise<NetworkGuardState> {
  const pids = [...opts.pidToFamily.keys()].slice(0, 60);
  const [proxyOut, ifconfigOut, lsofOut] = await Promise.all([
    runExec('/usr/sbin/scutil', ['--proxy'], 3000),
    runExec('/sbin/ifconfig', [], 3000),
    pids.length ? runExec('/usr/sbin/lsof', ['-nP', '-i', '-a', '-p', pids.join(',')], 4000) : Promise.resolve(''),
  ]);

  const proxy = parseScutilProxy(proxyOut);
  const vpnInterfaces = parseVpnInterfaces(ifconfigOut);
  const connections = parseAgentConnections(lsofOut, opts.pidToFamily);
  const agentIpv6Connections = countDirectPublicIpv6Sockets(connections);

  const needIpProbe = opts.checkPublicIp && (
    opts.forceIpProbe || !opts.previous.checkedAt || Date.now() - opts.previous.checkedAt > 90_000
  );

  let ipv4 = opts.previous.ipv4;
  let ipv6 = opts.previous.ipv6;
  let country = opts.previous.country;
  let city = opts.previous.city;
  let org = opts.previous.org;
  let checkedAt = opts.previous.checkedAt;
  let error = opts.previous.error;
  let previousIpv4 = opts.previous.previousIpv4;
  let ipChanged = opts.previous.ipChanged;

  if (needIpProbe) {
    const probed = await probePublicIp();
    checkedAt = Date.now();
    if (probed.ipv4 && ipv4 && probed.ipv4 !== ipv4) {
      previousIpv4 = ipv4;
      ipChanged = true;
    } else if (probed.ipv4) {
      ipChanged = false;
    }
    ipv4 = probed.ipv4 ?? ipv4;
    ipv6 = probed.ipv6;
    country = probed.country ?? country;
    city = probed.city ?? city;
    org = probed.org ?? org;
    error = probed.error;
  }

  const ipv6Exposed = Boolean(ipv6) && (proxy.enabled || vpnInterfaces.length > 0 || agentIpv6Connections > 0);
  const expected = opts.expectedCountry.trim().toUpperCase();
  const countryMismatch = Boolean(expected && country && country !== expected);

  return {
    checkedAt,
    ipv4,
    ipv6,
    country,
    city,
    org,
    proxyEnabled: proxy.enabled || vpnInterfaces.length > 0,
    proxyDetail: proxy.detail ?? (vpnInterfaces.length ? `TUN (${vpnInterfaces.join(', ')})` : null),
    vpnInterfaces,
    ipv6Exposed,
    countryMismatch,
    ipChanged,
    previousIpv4,
    connections: connections.slice(0, 80),
    agentIpv6Connections,
    error,
  };
}
