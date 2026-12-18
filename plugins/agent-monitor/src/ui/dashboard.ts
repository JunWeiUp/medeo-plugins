// Agent Monitor main dashboard window: 6 core telemetry views + official plugin ecosystem bar + settings.
import { channel, i18n, plugins } from '@one2x/medeo-plugin-sdk';
import { formatBytes, formatDuration } from '../alerts.ts';
import {
  OFFICIAL_PLUGIN_IDS,
  type AgentProcessGroup,
  type AgentSession,
  type FromWindow,
  type MonitorSnapshot,
  type OfficialPluginId,
  type ProcessNode,
  type Settings,
  type TabId,
  type ToWindow,
} from '../types.ts';
import { el, relativeMinutes, shortTime, Translator } from './dom.ts';

const send = (msg: FromWindow) => { void channel.post(msg).catch(() => {}); };

export async function startDashboard(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  const tr = new Translator();
  await tr.load();

  let snap: MonitorSnapshot | null = null;
  let activeTab: TabId = 'overview';
  let searchQuery = '';
  let showSettings = false;
  let pendingKill: { pid: number; command: string; args: string } | null = null;
  let toastState: { message: string; tone: string } | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let installingPlugin: OfficialPluginId | null = null;

  const showToast = (message: string, tone = 'info') => {
    toastState = { message, tone };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastState = null; render(); }, 3400);
    render();
  };

  const suggestInstallPlugin = async (id: OfficialPluginId) => {
    if (installingPlugin) return;
    installingPlugin = id;
    render();
    try {
      const res = await plugins.suggestInstall(id);
      if (res?.state === 'installed') {
        send({ type: 'ecosystem-installed', pluginId: id });
      } else if (res?.state === 'unavailable') {
        showToast(tr.t('toast.pluginUnavailable', 'Plugin is not yet available in Discover'), 'warning');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'danger');
    } finally {
      installingPlugin = null;
      render();
    }
  };

  const filterMatch = (parts: (string | number | null | undefined)[]) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const hay = parts.filter(v => v !== null && v !== undefined).join(' ').toLowerCase();
    return q.split(/\s+/).every(tok => hay.includes(tok));
  };

  const tabMeta = (s: MonitorSnapshot): { id: TabId; label: string; badge?: string; tone?: string }[] => [
    {
      id: 'overview',
      label: tr.t('nav.overview', 'Overview & Swarm'),
      badge: s.system.waitingCount > 0 ? `${s.system.waitingCount}W` : s.sessions.length ? String(s.sessions.length) : undefined,
      tone: s.system.waitingCount > 0 ? 'warning' : s.system.runningCount > 0 ? 'success' : undefined,
    },
    {
      id: 'processes',
      label: tr.t('nav.processes', 'Process Tree'),
      badge: s.system.stalledCount > 0 ? `!${s.system.stalledCount}` : s.system.agentProcessCount ? String(s.system.agentProcessCount) : undefined,
      tone: s.system.stalledCount > 0 ? 'danger' : undefined,
    },
    {
      id: 'network',
      label: tr.t('nav.network', 'Network & IP'),
      badge: s.network.ipv6Exposed || s.network.countryMismatch ? '!' : s.network.country ?? undefined,
      tone: s.network.ipv6Exposed || s.network.countryMismatch ? 'danger' : undefined,
    },
    {
      id: 'disk',
      label: tr.t('nav.disk', 'Disk & Worktrees'),
      badge: s.disk.staleWorktreeCount > 0 ? `${s.disk.staleWorktreeCount}` : undefined,
      tone: s.disk.staleWorktreeCount > 0 ? 'warning' : undefined,
    },
    {
      id: 'schedules',
      label: tr.t('nav.schedules', 'Cron & Schedules'),
      badge: s.schedules.length ? String(s.schedules.length) : undefined,
    },
    {
      id: 'remotes',
      label: tr.t('nav.remotes', 'Remote Nodes'),
      badge: s.remotes.length ? String(s.remotes.length) : undefined,
    },
  ];

  // ---------------- Section Renderers

  const renderEcosystemBar = (s: MonitorSnapshot) => {
    const cleanerReady = s.ecosystem['app.medeo.mac-cleaner']?.installed;
    const netdiskReady = s.ecosystem['app.medeo.netdisk']?.installed;
    const screenshotReady = s.ecosystem['app.medeo.screenshot']?.installed;

    return el('div', { className: 'eco-banner' },
      el('div', null,
        el('div', { className: 'card-title' }, tr.t('eco.workflows', 'Ecosystem Quick Workflows')),
        el('div', { className: 'card-sub' }, tr.t('eco.workflowsSub', 'Act on live Agent findings with Mac Cleaner, Window Ring, Clipboard, Netdisk & Screenshot')),
      ),
      el('div', { className: 'eco-banner-actions' },
        el('button', {
          className: 'btn btn-sm',
          onClick: () => send({ type: 'ecosystem-copy-snapshot' }),
        }, tr.t('action.copySnapshot', 'Copy Snapshot')),
        el('button', {
          className: 'btn btn-sm',
          onClick: () => netdiskReady
            ? send({ type: 'ecosystem-store-snapshot', choose: false })
            : void suggestInstallPlugin('app.medeo.netdisk'),
        }, netdiskReady ? tr.t('action.storeDrive', 'Save to Medeo Drive') : tr.t('action.installDrive', '+ Netdisk')),
        el('button', {
          className: 'btn btn-sm',
          onClick: () => cleanerReady
            ? send({ type: 'ecosystem-clean', category: 'claude' })
            : void suggestInstallPlugin('app.medeo.mac-cleaner'),
        }, cleanerReady ? tr.t('action.cleanAgents', 'Clean Agent Caches') : tr.t('action.installCleaner', '+ Mac Cleaner')),
        el('button', {
          className: 'btn btn-sm',
          onClick: () => screenshotReady
            ? send({ type: 'ecosystem-record-issue' })
            : void suggestInstallPlugin('app.medeo.screenshot'),
        }, screenshotReady ? tr.t('action.recordIssue', 'Record Issue (120Hz)') : tr.t('action.installScreenshot', '+ Screenshot')),
      ),
    );
  };

  const renderSessionRow = (s: MonitorSnapshot, sess: AgentSession) => {
    const ringReady = s.ecosystem['app.medeo.window-ring']?.installed;
    const stateLabel = tr.t(`state.${sess.state}`, sess.state);
    return el('div', { className: 'item-row', 'data-testid': `session.${sess.id}` },
      el('div', { className: 'item-main' },
        el('div', { className: 'item-head' },
          el('span', { className: `pill ${sess.state}` }, stateLabel),
          el('span', { className: 'pill' }, sess.appLabel),
          el('span', { className: 'item-title', title: sess.title }, sess.title),
        ),
        el('div', { className: 'item-sub' },
          `${sess.project ? `${sess.project} · ` : ''}${sess.stateReason} · ${relativeMinutes(sess.idleMinutes)}${sess.pid ? ` · PID ${sess.pid}` : ''}`,
        ),
      ),
      el('div', { className: 'item-ops' },
        el('button', {
          className: 'btn btn-sm btn-primary',
          onClick: () => send({ type: 'focus-app', appName: sess.appName, path: sess.cwd ?? undefined }),
        }, tr.t('action.focus', 'Focus')),
        el('button', {
          className: 'btn btn-sm',
          title: ringReady ? 'Snap left via Window Ring' : 'Install Window Ring',
          onClick: () => ringReady
            ? send({ type: 'split-app', appName: sess.appName, layout: 'left-half' })
            : void suggestInstallPlugin('app.medeo.window-ring'),
        }, tr.t('action.splitLeft', 'Split L')),
        el('button', {
          className: 'btn btn-sm',
          title: ringReady ? 'Snap right via Window Ring' : 'Install Window Ring',
          onClick: () => ringReady
            ? send({ type: 'split-app', appName: sess.appName, layout: 'right-half' })
            : void suggestInstallPlugin('app.medeo.window-ring'),
        }, tr.t('action.splitRight', 'Split R')),
        sess.cwd && el('button', {
          className: 'btn btn-sm',
          onClick: () => send({ type: 'reveal-path', path: sess.cwd! }),
        }, tr.t('action.finder', 'Finder')),
        sess.cwd && el('button', {
          className: 'btn btn-sm',
          onClick: () => send({ type: 'open-terminal', cwd: sess.cwd! }),
        }, tr.t('action.terminal', 'Term')),
      ),
    );
  };

  const renderOverview = (s: MonitorSnapshot) => {
    const sys = s.system;
    const net = s.network;
    const filteredSessions = s.sessions.filter(sess =>
      filterMatch([sess.appLabel, sess.title, sess.project, sess.cwd, sess.state, sess.stateReason]),
    );

    return el('div', { className: 'content' },
      el('div', { className: 'metrics-grid' },
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('metric.swarm', 'Multi-AAA Sessions')),
          el('div', { className: 'metric-value' }, `${sys.waitingCount}W · ${sys.runningCount}R`),
          el('div', { className: 'metric-sub' }, `${s.sessions.length} ${tr.t('metric.tracked', 'recent')} · ${sys.stalledCount} ${tr.t('state.stalled', 'stalled')}`),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('metric.compute', 'Agent CPU / RAM')),
          el('div', { className: 'metric-value' }, `${sys.agentCpuTotal.toFixed(0)}%`),
          el('div', { className: 'metric-sub num' }, `${formatBytes(sys.agentMemBytes)} · ${sys.agentProcessCount} proc · load ${sys.loadAvg1m.toFixed(1)}`),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('metric.network', 'Outbound Exit / IPv6')),
          el('div', { className: 'metric-value' }, net.country ? `${net.country} · ${net.ipv6Exposed ? 'IPv6!' : 'Safe'}` : (net.ipv4 ? 'Online' : '--')),
          el('div', { className: 'metric-sub mono' }, net.ipv4 ? `${net.ipv4}${net.proxyEnabled ? ' · Proxy/VPN' : ''}` : (net.error ?? tr.t('net.checking', 'Checking…'))),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('metric.disk', 'Agent Disk & Worktrees')),
          el('div', { className: 'metric-value' }, formatBytes(s.disk.totalAgentBytes + s.disk.totalArtifactBytes)),
          el('div', { className: 'metric-sub num' }, `${s.disk.staleWorktreeCount} ${tr.t('metric.staleWt', 'stale worktrees')} · ${s.disk.diskFreeBytes !== null ? `${formatBytes(s.disk.diskFreeBytes)} free` : '--'}`),
        ),
      ),

      renderEcosystemBar(s),

      s.alerts.length > 0 && el('div', { className: 'alert-list' },
        ...s.alerts.slice(0, 6).map(a => el('div', { className: `alert-row ${a.severity}` },
          el('div', { className: 'alert-body' },
            el('div', { className: 'alert-title' }, a.title),
            el('div', { className: 'alert-detail' }, a.detail),
          ),
          el('div', { className: 'item-ops' },
            el('button', {
              className: 'btn btn-sm',
              onClick: () => { activeTab = a.tab; send({ type: 'set-tab', tab: a.tab }); render(); },
            }, tr.t('action.inspect', 'Inspect')),
            a.recommendedPlugin === 'app.medeo.mac-cleaner' && el('button', {
              className: 'btn btn-sm btn-primary',
              onClick: () => s.ecosystem['app.medeo.mac-cleaner']?.installed
                ? send({ type: 'ecosystem-clean', category: 'claude' })
                : void suggestInstallPlugin('app.medeo.mac-cleaner'),
            }, tr.t('action.cleanNow', 'Clean')),
            a.recommendedPlugin === 'app.medeo.screenshot' && el('button', {
              className: 'btn btn-sm btn-primary',
              onClick: () => s.ecosystem['app.medeo.screenshot']?.installed
                ? send({ type: 'ecosystem-record-issue' })
                : void suggestInstallPlugin('app.medeo.screenshot'),
            }, tr.t('action.record', 'Record')),
          ),
        )),
      ),

      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('sessions.title', 'Live Multi-AAA Sessions')),
            el('div', { className: 'card-sub' }, tr.t('sessions.sub', 'Sorted by priority: Waiting for Input → Stalled → Running → Recently Done')),
          ),
          el('span', { className: 'pill num' }, `${filteredSessions.length}`),
        ),
        filteredSessions.length
          ? el('div', { className: 'row-list' }, ...filteredSessions.map(sess => renderSessionRow(s, sess)))
          : el('div', { className: 'empty-state' }, tr.t('sessions.empty', 'No recent Claude, Codex, DeepSeek Harness, or Agent sessions detected in the last 24h.')),
      ),
    );
  };

  const renderProcessTreeNode = (node: ProcessNode, depth: number): HTMLElement[] => {
    const row = el('div', { className: `proc-node${node.stalled ? ' stalled' : ''}` },
      el('div', { className: 'proc-cmd', style: `padding-left: ${depth * 18}px` },
        el('span', { className: `pill ${node.stalled ? 'danger' : node.role === 'shell' || node.role === 'build' ? 'info' : ''}` }, node.role),
        el('strong', null, node.command),
        el('span', { className: 'mono', style: 'color: var(--text-muted)' }, `#${node.pid}`),
        el('span', { className: 'proc-args', title: node.args }, node.stallReason ? `[${node.stallReason}] ${node.args}` : node.args),
      ),
      el('span', { className: 'num' }, `${node.cpu.toFixed(1)}%`),
      el('span', { className: 'num' }, formatBytes(node.rssKb * 1024)),
      el('span', { className: 'num' }, formatDuration(node.elapsedSec)),
      el('div', { className: 'item-ops' },
        node.cwd && el('button', {
          className: 'btn btn-sm',
          onClick: () => send({ type: 'reveal-path', path: node.cwd! }),
        }, tr.t('action.finder', 'Finder')),
        el('button', {
          className: 'btn btn-sm btn-danger',
          onClick: () => { pendingKill = { pid: node.pid, command: node.command, args: node.args }; render(); },
        }, tr.t('action.stop', 'Stop')),
      ),
    );
    const out: HTMLElement[] = [row];
    for (const c of node.children) out.push(...renderProcessTreeNode(c, Math.min(depth + 1, 5)));
    return out;
  };

  const renderProcesses = (s: MonitorSnapshot) => {
    const groups = s.processGroups.filter(g => {
      if (!searchQuery.trim()) return true;
      const flat: string[] = [g.label, g.family, g.appName];
      const walk = (n: ProcessNode) => {
        flat.push(String(n.pid), n.command, n.args, n.role, n.cwd ?? '');
        for (const c of n.children) walk(c);
      };
      for (const r of g.roots) walk(r);
      return filterMatch(flat);
    });

    return el('div', { className: 'content' },
      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('proc.title', 'Agent Process Trees & Stall Detector')),
            el('div', { className: 'card-sub' }, tr.t('proc.sub', 'Tracks every AI Agent along with its spawned shells, compilers, MCP servers & subagents')),
          ),
          el('div', { className: 'card-actions' },
            el('span', { className: 'pill num' }, `${s.system.agentProcessCount} proc · ${s.system.agentCpuTotal.toFixed(1)}% CPU · ${formatBytes(s.system.agentMemBytes)}`),
          ),
        ),
        groups.length
          ? el('div', null, ...groups.map((g: AgentProcessGroup) => el('div', { className: 'proc-group' },
              el('div', { className: 'proc-group-head' },
                el('div', { className: 'item-head' },
                  el('strong', null, g.label),
                  el('span', { className: 'pill num' }, `${g.processCount} proc`),
                  el('span', { className: 'pill num' }, `${g.shellChildCount} shells`),
                  el('span', { className: 'pill num' }, `CPU ${g.totalCpu.toFixed(1)}%`),
                  el('span', { className: 'pill num' }, formatBytes(g.totalRssKb * 1024)),
                  g.stalledCount > 0 && el('span', { className: 'pill danger' }, `${g.stalledCount} ${tr.t('state.stalled', 'Stalled')}`),
                ),
                el('div', { className: 'item-ops' },
                  el('button', {
                    className: 'btn btn-sm',
                    onClick: () => send({ type: 'focus-app', appName: g.appName }),
                  }, tr.t('action.focus', 'Focus')),
                ),
              ),
              ...g.roots.flatMap(r => renderProcessTreeNode(r, 0)),
            )))
          : el('div', { className: 'empty-state' }, tr.t('proc.empty', 'No active AI Agent processes matched.')),
      ),
    );
  };

  const renderNetwork = (s: MonitorSnapshot) => {
    const net = s.network;
    const conns = net.connections.filter(c => filterMatch([c.command, c.family, c.ipVersion, c.protocol, c.remote, c.state, c.pid]));

    return el('div', { className: 'content' },
      el('div', { className: 'metrics-grid' },
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('net.ipv4', 'Public Exit IPv4')),
          el('div', { className: 'metric-value mono', style: 'font-size: 16px' }, net.ipv4 ?? '--'),
          el('div', { className: 'metric-sub' }, [net.country, net.city, net.org].filter(Boolean).join(' · ') || (net.error ?? '--')),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('net.ipv6', 'IPv6 Anti-Ban Guard')),
          el('div', { className: 'metric-value', style: `color: ${net.ipv6Exposed ? 'var(--danger)' : 'var(--success)'}` },
            net.ipv6Exposed ? tr.t('net.exposed', 'EXPOSED') : tr.t('net.clean', 'Protected')),
          el('div', { className: 'metric-sub mono' }, net.ipv6 ?? tr.t('net.noIpv6', 'No direct public IPv6 exit')),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('net.proxy', 'Proxy & VPN / TUN')),
          el('div', { className: 'metric-value', style: 'font-size: 16px' }, net.proxyEnabled ? tr.t('net.active', 'Active') : tr.t('net.direct', 'Direct')),
          el('div', { className: 'metric-sub' }, net.proxyDetail ?? (net.vpnInterfaces.length ? net.vpnInterfaces.join(', ') : tr.t('net.noProxy', 'No system proxy detected'))),
        ),
        el('div', { className: 'metric-card' },
          el('div', { className: 'metric-label' }, tr.t('net.sockets', 'Agent External Sockets')),
          el('div', { className: 'metric-value' }, String(net.connections.length)),
          el('div', { className: 'metric-sub' }, `IPv6 sockets: ${net.agentIpv6Connections} · checked ${shortTime(net.checkedAt)}`),
        ),
      ),

      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('net.connTitle', 'Active Agent Outbound Connections')),
            el('div', { className: 'card-sub' }, tr.t('net.connSub', 'Non-loopback TCP/UDP sockets opened by running AI Agents')),
          ),
          el('div', { className: 'card-actions' },
            el('button', {
              className: 'btn btn-sm',
              onClick: () => send({ type: 'copy-text', text: `IPv4: ${net.ipv4 ?? 'n/a'} (${net.country ?? '?'})\nIPv6: ${net.ipv6 ?? 'none'}${net.ipv6Exposed ? ' [EXPOSED]' : ''}\nProxy: ${net.proxyDetail ?? 'direct'}\nAgent IPv6 sockets: ${net.agentIpv6Connections}`, title: tr.t('toast.copied', 'Copied') }),
            }, tr.t('action.copySummary', 'Copy IP Guard')),
            el('button', {
              className: 'btn btn-sm btn-primary',
              onClick: () => send({ type: 'refresh', deep: true }),
            }, tr.t('action.recheckIp', 'Re-probe IP')),
          ),
        ),
        conns.length
          ? el('div', { className: 'table-wrap' },
              el('table', { className: 'data-table' },
                el('thead', null, el('tr', null,
                  el('th', null, 'Agent'),
                  el('th', null, 'PID'),
                  el('th', null, 'Proto'),
                  el('th', null, 'Remote Endpoint'),
                  el('th', null, 'State'),
                )),
                el('tbody', null, ...conns.map(c => el('tr', null,
                  el('td', null, `${c.family} (${c.command})`),
                  el('td', { className: 'mono' }, String(c.pid)),
                  el('td', null, el('span', { className: `pill ${c.ipVersion === 'IPv6' ? 'danger' : ''}` }, `${c.protocol}/${c.ipVersion}`)),
                  el('td', { className: 'mono' }, c.remote),
                  el('td', null, c.state),
                ))),
              ),
            )
          : el('div', { className: 'empty-state' }, tr.t('net.empty', 'No external Agent sockets detected right now.')),
      ),
    );
  };

  const renderDisk = (s: MonitorSnapshot) => {
    const d = s.disk;
    const cleanerReady = s.ecosystem['app.medeo.mac-cleaner']?.installed;
    const worktrees = d.worktrees.filter(w => filterMatch([w.repoName, w.branch, w.path]));
    const artifacts = d.artifacts.filter(a => filterMatch([a.repoName, a.kind, a.path]));

    return el('div', { className: 'content' },
      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('disk.agentsTitle', 'AI Agent Data & Cache Footprint')),
            el('div', { className: 'card-sub' }, `${tr.t('disk.total', 'Total')}: ${formatBytes(d.totalAgentBytes)}${d.diskFreeBytes !== null ? ` · ${formatBytes(d.diskFreeBytes)} ${tr.t('disk.free', 'free on volume')}` : ''}`),
          ),
          el('button', {
            className: 'btn btn-sm btn-primary',
            onClick: () => cleanerReady
              ? send({ type: 'ecosystem-clean', category: 'claude' })
              : void suggestInstallPlugin('app.medeo.mac-cleaner'),
          }, cleanerReady ? tr.t('action.openCleaner', 'Clean in Mac Cleaner') : tr.t('action.installCleaner', '+ Install Mac Cleaner')),
        ),
        d.agents.length
          ? el('div', { className: 'row-list' }, ...d.agents.map(a => el('div', { className: 'item-row' },
              el('div', { className: 'item-main' },
                el('div', { className: 'item-head' },
                  el('strong', null, a.label),
                  el('span', { className: 'pill num' }, formatBytes(a.bytes)),
                ),
                el('div', { className: 'item-sub mono' }, a.path),
              ),
              el('div', { className: 'item-ops' },
                el('button', { className: 'btn btn-sm', onClick: () => send({ type: 'reveal-path', path: a.path }) }, tr.t('action.finder', 'Finder')),
                el('button', {
                  className: 'btn btn-sm',
                  onClick: () => cleanerReady
                    ? send({ type: 'ecosystem-clean', category: a.cleanerCategory ?? undefined, path: a.cleanerCategory ? undefined : a.path })
                    : void suggestInstallPlugin('app.medeo.mac-cleaner'),
                }, tr.t('action.clean', 'Clean')),
              ),
            )))
          : el('div', { className: 'empty-state' }, tr.t('disk.noAgents', 'No Agent storage directories found yet.')),
      ),

      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('disk.wtTitle', 'Git Worktrees Audit')),
            el('div', { className: 'card-sub' }, tr.t('disk.wtSub', 'Configure Project folders in Settings to audit all local repos & orphan Agent worktrees')),
          ),
          el('span', { className: 'pill num' }, `${worktrees.length} · ${formatBytes(d.totalWorktreeBytes)}`),
        ),
        worktrees.length
          ? el('div', { className: 'row-list' }, ...worktrees.map(wt => el('div', { className: 'item-row' },
              el('div', { className: 'item-main' },
                el('div', { className: 'item-head' },
                  el('strong', null, `${wt.repoName} · ${wt.branch}`),
                  wt.isMain && el('span', { className: 'pill' }, 'main'),
                  wt.activeAgent && el('span', { className: 'pill running' }, tr.t('disk.activeAgent', 'Active Agent')),
                  wt.stale && el('span', { className: 'pill warning' }, tr.t('disk.stale', 'Stale >7d')),
                  wt.dirty && el('span', { className: 'pill danger' }, tr.t('disk.dirty', 'Dirty')),
                  wt.bytes > 0 && el('span', { className: 'pill num' }, formatBytes(wt.bytes)),
                ),
                el('div', { className: 'item-sub mono' }, wt.path),
              ),
              el('div', { className: 'item-ops' },
                el('button', { className: 'btn btn-sm', onClick: () => send({ type: 'reveal-path', path: wt.path }) }, tr.t('action.finder', 'Finder')),
                el('button', { className: 'btn btn-sm', onClick: () => send({ type: 'open-terminal', cwd: wt.path }) }, tr.t('action.terminal', 'Term')),
                !wt.isMain && !wt.activeAgent && el('button', {
                  className: 'btn btn-sm',
                  onClick: () => send({ type: 'copy-text', text: `git -C ${JSON.stringify(wt.repoRoot)} worktree remove ${JSON.stringify(wt.path)}`, title: tr.t('toast.copiedCmd', 'Worktree remove command copied') }),
                }, tr.t('action.copyPrune', 'Copy Prune Cmd')),
              ),
            )))
          : el('div', { className: 'empty-state' }, tr.t('disk.noWt', 'No linked git worktrees discovered. Add your code root(s) in Settings to scan.')),
      ),

      artifacts.length > 0 && el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('disk.artTitle', 'Large Rebuildable Build Caches')),
            el('div', { className: 'card-sub' }, tr.t('disk.artSub', '{size} across target/, node_modules, build/, dist/', { size: formatBytes(d.totalArtifactBytes) })),
          ),
        ),
        el('div', { className: 'row-list' }, ...artifacts.map(art => el('div', { className: 'item-row' },
          el('div', { className: 'item-main' },
            el('div', { className: 'item-head' },
              el('strong', null, `${art.repoName} / ${art.kind}`),
              el('span', { className: 'pill num' }, formatBytes(art.bytes)),
            ),
            el('div', { className: 'item-sub mono' }, art.path),
          ),
          el('div', { className: 'item-ops' },
            el('button', { className: 'btn btn-sm', onClick: () => send({ type: 'reveal-path', path: art.path }) }, tr.t('action.finder', 'Finder')),
            el('button', {
              className: 'btn btn-sm',
              onClick: () => cleanerReady
                ? send({ type: 'ecosystem-clean', path: art.path })
                : void suggestInstallPlugin('app.medeo.mac-cleaner'),
            }, tr.t('action.inspectDisk', 'Analyze in Cleaner')),
          ),
        ))),
      ),
    );
  };

  const renderSchedules = (s: MonitorSnapshot) => {
    const list = s.schedules.filter(c => filterMatch([c.name, c.label, c.command, c.schedule, c.source]));
    return el('div', { className: 'content' },
      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('cron.title', 'Scheduled Jobs (crontab & LaunchAgents)')),
            el('div', { className: 'card-sub' }, tr.t('cron.sub', 'Agent-related background jobs appear first; user LaunchAgents can be safely paused or resumed')),
          ),
          el('span', { className: 'pill num' }, `${list.length}`),
        ),
        list.length
          ? el('div', { className: 'row-list' }, ...list.map(c => el('div', { className: 'item-row' },
              el('div', { className: 'item-main' },
                el('div', { className: 'item-head' },
                  el('span', { className: `pill ${c.agentRelated ? 'info' : ''}` }, c.source),
                  c.agentRelated && el('span', { className: 'pill running' }, 'Agent'),
                  el('strong', null, c.name),
                  el('span', { className: 'pill mono' }, c.schedule),
                  c.lastExitCode !== null && c.lastExitCode !== 0 && el('span', { className: 'pill danger' }, `exit ${c.lastExitCode}`),
                ),
                el('div', { className: 'item-sub mono', title: c.command }, c.command),
              ),
              el('div', { className: 'item-ops' },
                c.filePath && el('button', {
                  className: 'btn btn-sm',
                  onClick: () => send({ type: 'reveal-path', path: c.filePath! }),
                }, tr.t('action.finder', 'Finder')),
                c.source === 'launchd' && c.label && c.filePath && el('button', {
                  className: `btn btn-sm ${c.enabled ? 'btn-danger' : 'btn-primary'}`,
                  onClick: () => send({ type: 'toggle-launchd', label: c.label!, filePath: c.filePath!, enable: !c.enabled }),
                }, c.enabled ? tr.t('action.disable', 'Disable') : tr.t('action.enable', 'Enable')),
              ),
            )))
          : el('div', { className: 'empty-state' }, tr.t('cron.empty', 'No user crontab or LaunchAgent entries found.')),
      ),
    );
  };

  const renderRemotes = (s: MonitorSnapshot) => {
    const list = s.remotes.filter(r => filterMatch([r.name, r.address, r.os, ...r.tags, r.sshCommand]));
    return el('div', { className: 'content' },
      el('div', { className: 'card' },
        el('div', { className: 'card-head' },
          el('div', null,
            el('div', { className: 'card-title' }, tr.t('remote.title', 'Remote SSH & Tailscale Nodes')),
            el('div', { className: 'card-sub' }, tr.t('remote.sub', 'Discovered from ~/.ssh/config, active SSH sessions, and Tailscale peers; Probe runs read-only uptime + agent count')),
          ),
          el('span', { className: 'pill num' }, `${list.length}`),
        ),
        list.length
          ? el('div', { className: 'row-list' }, ...list.map(r => el('div', { className: 'item-row' },
              el('div', { className: 'item-main' },
                el('div', { className: 'item-head' },
                  el('strong', null, r.name),
                  el('span', { className: 'mono', style: 'color: var(--text-muted)' }, r.address),
                  ...r.tags.map(tag => el('span', { className: 'pill' }, tag)),
                  r.online === true && el('span', { className: 'pill running' }, tr.t('remote.online', 'Online')),
                  r.online === false && el('span', { className: 'pill idle' }, tr.t('remote.offline', 'Offline')),
                  r.activeSessions > 0 && el('span', { className: 'pill info' }, `${r.activeSessions} SSH`),
                ),
                el('div', { className: 'item-sub mono' },
                  r.probeResult
                    ? r.probeResult.reachable
                      ? `OK · ${r.probeResult.latencyMs}ms · agents: ${r.probeResult.agentCount ?? 0} · load: ${r.probeResult.loadAvg ?? '--'}`
                      : `Probe failed: ${r.probeResult.error ?? 'unreachable'}`
                    : `${r.sshCommand}${r.os ? ` · ${r.os}` : ''}`,
                ),
              ),
              el('div', { className: 'item-ops' },
                el('button', {
                  className: 'btn btn-sm',
                  onClick: () => send({ type: 'probe-remote', id: r.id }),
                }, tr.t('action.probe', 'Probe')),
                el('button', {
                  className: 'btn btn-sm',
                  onClick: () => send({ type: 'copy-text', text: r.sshCommand, title: tr.t('toast.copiedSsh', 'SSH command copied') }),
                }, tr.t('action.copy', 'Copy')),
                el('button', {
                  className: 'btn btn-sm btn-primary',
                  onClick: () => send({ type: 'open-terminal', cwd: '~', command: r.sshCommand }),
                }, tr.t('action.connect', 'SSH')),
              ),
            )))
          : el('div', { className: 'empty-state' }, tr.t('remote.empty', 'No SSH config hosts, active SSH sessions, or Tailscale peers found.')),
      ),
    );
  };

  const renderSettingsModal = (s: Settings) => {
    let draft: Settings = { ...s, projectRoots: [...s.projectRoots] };
    let rootsText = s.projectRoots.join('\n');

    return el('div', {
      className: 'modal-backdrop',
      onClick: (ev: MouseEvent) => { if (ev.target === ev.currentTarget) { showSettings = false; render(); } },
    },
      el('div', { className: 'modal-card' },
        el('div', { className: 'card-head', style: 'padding: 0 0 10px' },
          el('div', { className: 'card-title' }, tr.t('settings.title', 'Agent Monitor Settings')),
          el('button', { className: 'btn btn-sm', onClick: () => { showSettings = false; render(); } }, '✕'),
        ),
        el('div', { className: 'form-grid' },
          el('div', { className: 'field' },
            el('label', null, tr.t('config.poll_interval_sec.title', 'Refresh interval (seconds)')),
            el('input', { type: 'number', min: 3, max: 60, value: draft.pollIntervalSec, onInput: (e: Event) => { draft.pollIntervalSec = Number((e.target as HTMLInputElement).value); } }),
          ),
          el('div', { className: 'field' },
            el('label', null, tr.t('config.stall_minutes.title', 'Stall threshold (minutes)')),
            el('input', { type: 'number', min: 2, max: 240, value: draft.stallMinutes, onInput: (e: Event) => { draft.stallMinutes = Number((e.target as HTMLInputElement).value); } }),
          ),
          el('div', { className: 'field' },
            el('label', null, tr.t('config.cpu_alert_percent.title', 'High CPU alert (%)')),
            el('input', { type: 'number', min: 50, max: 1600, value: draft.cpuAlertPercent, onInput: (e: Event) => { draft.cpuAlertPercent = Number((e.target as HTMLInputElement).value); } }),
          ),
          el('div', { className: 'field' },
            el('label', null, tr.t('config.memory_alert_mb.title', 'High memory alert (MB)')),
            el('input', { type: 'number', min: 256, max: 65536, value: draft.memoryAlertMb, onInput: (e: Event) => { draft.memoryAlertMb = Number((e.target as HTMLInputElement).value); } }),
          ),
          el('div', { className: 'field' },
            el('label', null, tr.t('config.disk_alert_gb.title', 'Disk alert threshold (GB)')),
            el('input', { type: 'number', min: 1, max: 500, value: draft.diskAlertGb, onInput: (e: Event) => { draft.diskAlertGb = Number((e.target as HTMLInputElement).value); } }),
          ),
          el('div', { className: 'field' },
            el('label', null, tr.t('config.expected_country.title', 'Expected exit country (ISO)')),
            el('input', { type: 'text', placeholder: 'US / JP / SG', value: draft.expectedCountry, onInput: (e: Event) => { draft.expectedCountry = (e.target as HTMLInputElement).value; } }),
          ),
          el('div', { className: 'field full' },
            el('label', null, tr.t('config.project_roots.title', 'Project folders (one absolute path per line)')),
            el('textarea', { value: rootsText, placeholder: '/Users/you/Documents/code', onInput: (e: Event) => { rootsText = (e.target as HTMLTextAreaElement).value; } }),
          ),
          el('label', { className: 'check-row full' },
            el('input', { type: 'checkbox', checked: draft.checkPublicIp, onChange: (e: Event) => { draft.checkPublicIp = (e.target as HTMLInputElement).checked; } }),
            tr.t('config.check_public_ip.title', 'Monitor outbound IPv4/IPv6'),
          ),
          el('label', { className: 'check-row full' },
            el('input', { type: 'checkbox', checked: draft.warnIpv6Exposure, onChange: (e: Event) => { draft.warnIpv6Exposure = (e.target as HTMLInputElement).checked; } }),
            tr.t('config.warn_ipv6_exposure.title', 'Alert on direct IPv6 exposure'),
          ),
          el('label', { className: 'check-row full' },
            el('input', { type: 'checkbox', checked: draft.showIslandOnStartup, onChange: (e: Event) => { draft.showIslandOnStartup = (e.target as HTMLInputElement).checked; } }),
            tr.t('config.show_island_on_startup.title', 'Show floating status bar on startup'),
          ),
          el('label', { className: 'check-row full' },
            el('input', { type: 'checkbox', checked: draft.notifyWaiting, onChange: (e: Event) => { draft.notifyWaiting = (e.target as HTMLInputElement).checked; } }),
            tr.t('config.notify_waiting.title', 'Notify when an Agent waits for input or critical alert fires'),
          ),
        ),
        el('div', { className: 'item-ops', style: 'justify-content: flex-end; margin-top: 4px' },
          el('button', { className: 'btn', onClick: () => { showSettings = false; render(); } }, tr.t('action.cancel', 'Cancel')),
          el('button', {
            className: 'btn btn-primary',
            onClick: () => {
              draft.projectRoots = rootsText.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
              send({ type: 'save-settings', patch: draft });
              showSettings = false;
              render();
            },
          }, tr.t('action.save', 'Save')),
        ),
      ),
    );
  };

  const renderKillConfirm = () => {
    if (!pendingKill) return null;
    const target = pendingKill;
    return el('div', {
      className: 'modal-backdrop',
      onClick: (ev: MouseEvent) => { if (ev.target === ev.currentTarget) { pendingKill = null; render(); } },
    },
      el('div', { className: 'modal-card', style: 'width: min(440px, 100%)' },
        el('div', { className: 'card-title' }, tr.t('kill.title', 'Terminate Agent Process?')),
        el('div', { className: 'card-sub' }, `${target.command} (PID ${target.pid})`),
        el('div', { className: 'mono', style: 'background: var(--bg); padding: 8px 10px; border-radius: 6px; word-break: break-all' }, target.args),
        el('div', { className: 'item-ops', style: 'justify-content: flex-end; margin-top: 6px' },
          el('button', { className: 'btn', onClick: () => { pendingKill = null; render(); } }, tr.t('action.cancel', 'Cancel')),
          el('button', {
            className: 'btn btn-danger',
            onClick: () => { send({ type: 'kill-process', pid: target.pid, force: false }); pendingKill = null; render(); },
          }, 'SIGTERM'),
          el('button', {
            className: 'btn btn-danger',
            onClick: () => { send({ type: 'kill-process', pid: target.pid, force: true }); pendingKill = null; render(); },
          }, 'SIGKILL'),
        ),
      ),
    );
  };

  // ---------------- Main Render

  function render() {
    const prevContentScroll = root!.querySelector<HTMLElement>('.content')?.scrollTop ?? 0;
    const prevSidebarScroll = root!.querySelector<HTMLElement>('.sidebar')?.scrollTop ?? 0;
    const activeEl = document.activeElement;
    const wasSearchFocused = activeEl instanceof HTMLInputElement && activeEl.classList.contains('search-input');
    const selStart = wasSearchFocused ? activeEl.selectionStart : null;
    const selEnd = wasSearchFocused ? activeEl.selectionEnd : null;

    root!.innerHTML = '';
    if (!snap) {
      root!.append(el('div', { className: 'empty-state', style: 'grid-column: 1 / -1; align-self: center' }, tr.t('loading', 'Collecting Agent telemetry…')));
      return;
    }

    const s = snap;
    const tabs = tabMeta(s);
    const currentTabObj = tabs.find(t => t.id === activeTab) ?? tabs[0];

    const sidebar = el('aside', { className: 'sidebar' },
      el('div', { className: 'brand' },
        el('div', { className: 'brand-icon' }, 'AM'),
        el('div', null,
          el('div', { className: 'brand-title' }, tr.t('plugin.name', 'Agent Monitor')),
          el('div', { className: 'brand-sub num' }, tr.t('brand.sub', '{procs} proc · {alerts} alert', { procs: s.system.agentProcessCount, alerts: s.system.alertCount })),
        ),
      ),
      el('nav', { className: 'nav-list' },
        ...tabs.map(item => el('button', {
          className: `nav-btn${item.id === activeTab ? ' active' : ''}`,
          'data-testid': `nav.${item.id}`,
          onClick: () => {
            const changed = activeTab !== item.id;
            activeTab = item.id;
            send({ type: 'set-tab', tab: item.id });
            render();
            if (changed) {
              const contentEl = root!.querySelector<HTMLElement>('.content');
              if (contentEl) contentEl.scrollTop = 0;
            }
          },
        },
          el('span', { className: 'nav-label' },
            el('span', { className: 'nav-dot' }),
            item.label,
          ),
          item.badge && el('span', { className: `nav-badge${item.tone ? ` ${item.tone}` : ''}` }, item.badge),
        )),
      ),
      el('div', { className: 'sidebar-section' },
        el('div', { className: 'sidebar-caption' }, tr.t('eco.sidebar', 'Medeo Ecosystem')),
        el('div', { className: 'eco-list' },
          ...OFFICIAL_PLUGIN_IDS.map(id => {
            const info = s.ecosystem[id];
            const isInstalling = installingPlugin === id;
            return el('button', {
              className: `eco-item${info?.installed ? ' installed' : ''}`,
              title: info?.installed ? `Open ${info.name}` : `Install ${info?.name ?? id}`,
              onClick: () => info?.installed ? send({ type: 'ecosystem-open-plugin', pluginId: id }) : void suggestInstallPlugin(id),
            },
              el('span', { className: 'eco-left' },
                el('span', { className: `eco-dot ${info?.installed ? 'on' : 'off'}` }),
                el('span', { className: 'eco-name' }, info?.name ?? id),
              ),
              el('span', { className: 'eco-action' },
                isInstalling ? '…' : info?.installed ? tr.t('eco.open', 'Open') : tr.t('eco.install', 'Install'),
              ),
            );
          }),
        ),
      ),
    );

    const topbar = el('header', { className: 'topbar' },
      el('div', { className: 'topbar-left' },
        el('span', { className: 'topbar-title' }, currentTabObj.label),
        el('span', { className: 'topbar-meta num' }, s.scanning ? tr.t('status.scanning', 'Scanning…') : `${tr.t('status.updated', 'Updated')} ${shortTime(s.updatedAt)}`),
      ),
      el('div', { className: 'topbar-actions' },
        el('input', {
          className: 'search-input',
          type: 'search',
          placeholder: tr.t('search.placeholder', 'Filter PID, repo, IP…'),
          value: searchQuery,
          onInput: (e: Event) => { searchQuery = (e.target as HTMLInputElement).value; render(); },
        }),
        el('button', {
          className: `btn${s.islandVisible ? ' btn-active' : ''}`,
          'data-testid': 'btn.island',
          onClick: () => send({ type: 'toggle-island' }),
        }, s.islandVisible ? tr.t('action.islandOn', 'Floating Pill: On') : tr.t('action.islandOff', 'Floating Pill')),
        el('button', {
          className: 'btn',
          disabled: s.scanning,
          onClick: () => send({ type: 'refresh', deep: true }),
        }, tr.t('action.refresh', 'Refresh')),
        el('button', {
          className: 'btn',
          onClick: () => { showSettings = true; render(); },
        }, tr.t('action.settings', 'Settings')),
      ),
    );

    let viewEl: HTMLElement;
    switch (activeTab) {
      case 'processes': viewEl = renderProcesses(s); break;
      case 'network': viewEl = renderNetwork(s); break;
      case 'disk': viewEl = renderDisk(s); break;
      case 'schedules': viewEl = renderSchedules(s); break;
      case 'remotes': viewEl = renderRemotes(s); break;
      default: viewEl = renderOverview(s); break;
    }

    const main = el('main', { className: 'main' }, topbar, viewEl);
    root!.append(sidebar, main);

    if (prevContentScroll > 0) viewEl.scrollTop = prevContentScroll;
    if (prevSidebarScroll > 0) sidebar.scrollTop = prevSidebarScroll;
    if (wasSearchFocused) {
      const nextSearch = root!.querySelector<HTMLInputElement>('.search-input');
      if (nextSearch) {
        nextSearch.focus();
        if (selStart !== null && selEnd !== null) nextSearch.setSelectionRange(selStart, selEnd);
      }
    }

    if (showSettings) root!.append(renderSettingsModal(s.settings));
    const killModal = renderKillConfirm();
    if (killModal) root!.append(killModal);
    if (toastState) root!.append(el('div', { className: `toast ${toastState.tone}` }, toastState.message));
  }

  channel.onMessage<ToWindow>(msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'snapshot') {
      snap = msg.snapshot;
      render();
    } else if (msg.type === 'focus-tab') {
      activeTab = msg.tab;
      if (msg.query !== undefined) searchQuery = msg.query;
      render();
    } else if (msg.type === 'toast') {
      showToast(msg.message, msg.tone ?? 'info');
    }
  });

  i18n.onDidChangeLocale(() => { void tr.load().then(render); });

  render();
  send({ type: 'hello', page: 'dashboard' });
}
