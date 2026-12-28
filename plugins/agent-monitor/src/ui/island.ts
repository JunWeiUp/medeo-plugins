// Menu-Bar Popover Panel (unified AI Agent live monitor):
// Status filter pills -> Platform filter chips + quick actions menu -> Compact health alert bar ->
// Tree-structured parent/subagent session cards -> Live sync footer with Mark All Read & Refresh.
import { channel, i18n } from '@one2x/medeo-plugin-sdk';
import { formatUsd } from '../format.ts';
import type { AgentFamily, AgentSession, AlertEntry, FromWindow, MonitorSnapshot, ToWindow } from '../types.ts';
import { BRAND_COLOR, createAvatarWithStatus, createBrandSvg } from './brand-icons.ts';
import { el, shortTime, Translator } from './dom.ts';
import {
  buildPlatformChips,
  buildSessionTree,
  countPopoverTabs,
  familyDisplayName,
  type PopoverStatusTab,
  type SessionTreeNode,
} from './session-tree.ts';

const send = (msg: FromWindow) => { void channel.post(msg).catch(() => {}); };

function formatRelativeAgo(mins: number, tr: Translator): string {
  if (mins <= 0) return tr.t('time.justNow', 'Just now');
  if (mins < 60) return tr.t('time.minsAgo', '{m}m ago', { m: mins });
  const h = Math.floor(mins / 60);
  if (h < 24) return tr.t('time.hoursAgo', '{h}h ago', { h });
  return tr.t('time.daysAgo', '{d}d ago', { d: Math.floor(h / 24) });
}

function createRefreshSvg(spinning: boolean): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (spinning) svg.setAttribute('class', 'pop-spin');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M21 12a9 9 0 1 1-2.64-6.36');
  const p2 = document.createElementNS(ns, 'polyline');
  p2.setAttribute('points', '21 3 21 9 15 9');
  svg.append(p1, p2);
  return svg;
}

function createCheckCircleSvg(): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const c = document.createElementNS(ns, 'circle');
  c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '9');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'm9 12 2 2 4-4');
  svg.append(c, p);
  return svg;
}

function createChevronSvg(down: boolean, size = 12): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', down ? 'M4 6.2L8 10.2L12 6.2' : 'M6.2 4L10.2 8L6.2 12');
  svg.append(p);
  return svg;
}

export async function startIsland(): Promise<void> {
  const root = document.getElementById('island');
  if (!root) return;

  const tr = new Translator();
  await tr.load();

  let snap: MonitorSnapshot | null = null;
  let statusTab: PopoverStatusTab = 'reminders';
  let userPickedTab = false;
  let selectedPlatform: AgentFamily | 'all' = 'all';
  let menuOpen = false;
  let alertsExpanded = false;
  const userToggledParents = new Map<string, boolean>();

  const isParentExpanded = (node: SessionTreeNode): boolean => {
    if (userToggledParents.has(node.session.id)) return userToggledParents.get(node.session.id)!;
    return node.hasActiveChild || node.children.length <= 5;
  };

  const alertTitle = (a: AlertEntry) => (a.titleKey ? tr.t(a.titleKey, a.title, a.params) : a.title);

  const badgeMeta = (sess: AgentSession): { cls: string; label: string; dot: boolean } => {
    if (sess.state === 'stalled') return { cls: 'stalled', label: tr.t('popover.badge.stalled', 'Stalled'), dot: true };
    if (sess.state === 'waiting') return { cls: 'waiting', label: tr.t('popover.badge.waiting', 'Action'), dot: true };
    if (sess.state === 'running') return { cls: 'running', label: tr.t('popover.badge.running', 'Running'), dot: true };
    if (sess.unread) return { cls: 'unread', label: tr.t('popover.badge.unread', 'Unread'), dot: true };
    if (sess.state === 'done') return { cls: 'done', label: tr.t('state.done', 'Done'), dot: false };
    return { cls: 'idle', label: tr.t('state.idle', 'Idle'), dot: false };
  };

  const openSession = (sess: AgentSession) => {
    menuOpen = false;
    if (sess.unread) send({ type: 'mark-read', id: sess.id });
    send({ type: 'focus-app', appName: sess.appName, path: sess.cwd ?? undefined });
  };

  const renderSessionCard = (
    sess: AgentSession,
    opts?: { isChild?: boolean; childCount?: number; expanded?: boolean; onToggleChildren?: () => void },
  ) => {
    const badge = badgeMeta(sess);
    const brandName = sess.appLabel || familyDisplayName(sess.family);
    const brandColor = BRAND_COLOR[sess.family] ?? BRAND_COLOR.other;

    const metaParts: string[] = [];
    if (opts?.isChild) {
      if (sess.stepCount && sess.stepCount > 0) {
        metaParts.push(tr.t('popover.steps', '{count} steps', { count: sess.stepCount }));
      } else if (sess.project) {
        metaParts.push(sess.project);
      }
      if (sess.summary) metaParts.push(sess.summary);
    } else {
      if (sess.project) metaParts.push(sess.project);
      if (sess.stepCount && sess.stepCount > 0) {
        metaParts.push(tr.t('popover.steps', '{count} steps', { count: sess.stepCount }));
      }
      const fallbackReason = sess.state === 'waiting'
        ? tr.t('popover.reason.waiting', 'Waiting for approval or reply')
        : sess.state === 'stalled'
          ? tr.t('popover.reason.stalled', 'No progress recently')
          : null;
      const preview = sess.summary || fallbackReason;
      if (preview) metaParts.push(preview);
    }

    const restText = metaParts.join(' · ');
    const subEl = el('div', { className: 'pop-card-sub' },
      el('span', { className: 'pop-brand-name', style: `color: ${brandColor}` }, brandName),
      restText && el('span', { className: 'pop-sep' }, '·'),
      restText && el('span', { className: 'pop-sub-rest', title: restText }, restText),
    );

    const rightTopChildren: (Node | false)[] = [];
    if (opts?.childCount && opts.childCount > 0 && opts.onToggleChildren) {
      const btn = el('button', {
        className: 'pop-tree-toggle',
        title: opts.expanded ? tr.t('popover.collapseChildren', 'Collapse subagents') : tr.t('popover.expandChildren', 'Expand subagents'),
        onClick: (ev: MouseEvent) => {
          ev.stopPropagation();
          opts.onToggleChildren!();
        },
      },
        createChevronSvg(Boolean(opts.expanded), 11),
        el('span', { className: 'num' }, String(opts.childCount)),
      );
      rightTopChildren.push(btn);
    }

    rightTopChildren.push(
      el('span', { className: `pop-status-pill ${badge.cls}` },
        badge.dot && el('span', { className: 'pop-status-dot' }),
        el('span', null, badge.label),
      ),
    );

    return el('div', {
      className: `pop-card${opts?.isChild ? ' is-child' : ''}${sess.state === 'waiting' || sess.state === 'stalled' ? ' is-urgent' : ''}`,
      'data-testid': `popover.session.${sess.id}`,
      onClick: () => openSession(sess),
    },
      createAvatarWithStatus(sess.family, sess.state, sess.unread, 36),
      el('div', { className: 'pop-card-body' },
        el('div', { className: 'pop-card-title', title: sess.title }, sess.title),
        subEl,
      ),
      el('div', { className: 'pop-card-right' },
        el('div', { className: 'pop-card-badges' }, ...rightTopChildren),
        el('div', { className: 'pop-card-time num' }, formatRelativeAgo(sess.idleMinutes, tr)),
      ),
    );
  };

  function render() {
    const prevFeed = root!.querySelector<HTMLElement>('.pop-feed');
    const prevScroll = prevFeed ? prevFeed.scrollTop : 0;

    root!.innerHTML = '';

    const sessions = snap?.sessions ?? [];
    const counts = countPopoverTabs(sessions);

    // On first arrival, fall back to "Recent" automatically if there are zero active reminders so
    // users never open the menu bar onto a blank screen when all Agents are currently idle.
    if (!userPickedTab && snap && counts.reminders === 0 && counts.recent > 0) {
      statusTab = 'recent';
    }

    const platformChips = buildPlatformChips(sessions, statusTab);
    if (selectedPlatform !== 'all' && !platformChips.some(c => c.family === selectedPlatform)) {
      selectedPlatform = 'all';
    }

    const treeNodes = buildSessionTree(sessions, statusTab, selectedPlatform);
    const totalInTab = platformChips.reduce((acc, c) => acc + c.count, 0);

    // Non-session environment/disk alerts (IPv6, region drift, disk caches, stale worktrees)
    const envAlerts = (snap?.alerts ?? []).filter(a => a.kind !== 'waiting-session' && a.kind !== 'stalled-agent');
    const hasDangerEnv = envAlerts.some(a => a.severity === 'danger');

    // ---------------- Header 1: Status Filter Pills (drag handle friendly)
    const statusTabs: { id: PopoverStatusTab; label: string; count: number }[] = [
      { id: 'reminders', label: tr.t('popover.tab.reminders', 'All Alerts'), count: counts.reminders },
      { id: 'running', label: tr.t('popover.tab.running', 'Running'), count: counts.running },
      { id: 'action', label: tr.t('popover.tab.action', 'Action'), count: counts.action },
      { id: 'recent', label: tr.t('popover.tab.recent', 'Recent'), count: counts.recent },
    ];

    const headerTop = el('div', { className: 'pop-header-tabs' },
      ...statusTabs.map(tab => el('button', {
        className: `pop-tab-pill${statusTab === tab.id ? ' active' : ''}`,
        'data-testid': `popover.tab.${tab.id}`,
        onClick: () => {
          userPickedTab = true;
          statusTab = tab.id;
          selectedPlatform = 'all';
          menuOpen = false;
          render();
        },
      },
        el('span', null, tab.label),
        el('span', { className: 'pop-tab-count num' }, String(tab.count)),
      )),
    );

    // ---------------- Header 2: Platform Chips + Actions Menu ("更多 ▾")
    const chipTrack = el('div', { className: 'pop-platform-track' },
      el('button', {
        className: `pop-plat-chip${selectedPlatform === 'all' ? ' active' : ''}`,
        'data-testid': 'popover.platform.all',
        onClick: () => { selectedPlatform = 'all'; menuOpen = false; render(); },
      },
        el('span', null, tr.t('popover.allPlatforms', 'All')),
        el('span', { className: 'pop-plat-count num' }, String(totalInTab)),
      ),
      ...platformChips.map(chip => el('button', {
        className: `pop-plat-chip${selectedPlatform === chip.family ? ' active' : ''}`,
        'data-testid': `popover.platform.${chip.family}`,
        onClick: () => { selectedPlatform = chip.family; menuOpen = false; render(); },
      },
        createBrandSvg(chip.family, 16),
        el('span', null, chip.label),
        chip.count > 0 && el('span', { className: 'pop-plat-count num' }, String(chip.count)),
      )),
    );

    const moreBtn = el('button', {
      className: `pop-more-btn${menuOpen ? ' open' : ''}`,
      'data-testid': 'popover.more',
      onClick: (ev: MouseEvent) => {
        ev.stopPropagation();
        menuOpen = !menuOpen;
        render();
      },
    },
      el('span', null, tr.t('popover.more', 'More')),
      createChevronSvg(true, 11),
    );

    const headerPlatforms = el('div', { className: 'pop-header-platforms' }, chipTrack, moreBtn);

    // ---------------- Compact Environment Health Strip (Disk / IPv6 / Worktrees)
    let envStrip: HTMLElement | null = null;
    if (envAlerts.length > 0) {
      const firstAlert = envAlerts[0];
      const summaryText = envAlerts.length === 1
        ? alertTitle(firstAlert)
        : tr.t('popover.envSummary', '{first} (+{more} more)', { first: alertTitle(firstAlert), more: envAlerts.length - 1 });

      const envRows = alertsExpanded
        ? el('div', { className: 'pop-env-list' },
            ...envAlerts.slice(0, 4).map(a => el('div', { className: 'pop-env-item' },
              el('span', { className: `pop-env-dot ${a.severity}` }),
              el('span', { className: 'pop-env-text', title: alertTitle(a) }, alertTitle(a)),
              a.recommendedPlugin === 'app.medeo.mac-cleaner'
                ? el('button', {
                    className: 'pop-env-act',
                    onClick: (ev: MouseEvent) => {
                      ev.stopPropagation();
                      const cat = snap?.disk.agents.find(x => x.cleanerCategory)?.cleanerCategory ?? 'antigravity';
                      send({ type: 'ecosystem-clean', category: cat });
                    },
                  }, tr.t('action.cleanNow', 'Clean'))
                : el('button', {
                    className: 'pop-env-act',
                    onClick: (ev: MouseEvent) => {
                      ev.stopPropagation();
                      send({ type: 'open-dashboard', tab: a.tab });
                    },
                  }, tr.t('action.inspect', 'Inspect')),
            )),
          )
        : null;

      envStrip = el('div', { className: `pop-env-strip${hasDangerEnv ? ' danger' : ''}` },
        el('div', {
          className: 'pop-env-head',
          onClick: () => { alertsExpanded = !alertsExpanded; render(); },
        },
          el('span', { className: `pop-env-dot ${hasDangerEnv ? 'danger' : 'warning'}` }),
          el('span', { className: 'pop-env-summary' }, summaryText),
          createChevronSvg(alertsExpanded, 11),
        ),
        envRows,
      );
    }

    // ---------------- Main Session Tree Feed
    const feedChildren: HTMLElement[] = [];
    if (!snap) {
      feedChildren.push(el('div', { className: 'pop-empty' }, tr.t('loading', 'Collecting Agent telemetry…')));
    } else if (treeNodes.length === 0) {
      const canShowRecent = statusTab !== 'recent' && counts.recent > 0;
      feedChildren.push(el('div', { className: 'pop-empty' },
        el('div', { className: 'pop-empty-title' },
          statusTab === 'running'
            ? tr.t('popover.emptyRunning', 'No Agents actively running right now.')
            : statusTab === 'action'
              ? tr.t('popover.emptyAction', 'All caught up — no pending approvals or unread items.')
              : tr.t('island.noSessions', 'No active sessions detected right now.'),
        ),
        canShowRecent && el('button', {
          className: 'pop-empty-btn',
          onClick: () => { userPickedTab = true; statusTab = 'recent'; selectedPlatform = 'all'; render(); },
        }, tr.t('popover.viewRecent', 'View Recent ({count})', { count: counts.recent })),
      ));
    } else {
      for (const node of treeNodes) {
        const hasChildren = node.children.length > 0;
        const expanded = hasChildren && isParentExpanded(node);
        const groupChildren: HTMLElement[] = [
          renderSessionCard(node.session, {
            childCount: node.children.length,
            expanded,
            onToggleChildren: () => {
              userToggledParents.set(node.session.id, !expanded);
              render();
            },
          }),
        ];

        if (expanded) {
          groupChildren.push(
            el('div', { className: 'pop-children' },
              ...node.children.map((child, idx) =>
                el('div', { className: `pop-child-branch${idx === node.children.length - 1 ? ' is-last' : ''}` },
                  renderSessionCard(child, { isChild: true }),
                ),
              ),
            ),
          );
        }

        feedChildren.push(el('div', { className: 'pop-group' }, ...groupChildren));
      }
    }

    const feed = el('div', { className: 'pop-feed' }, ...feedChildren);

    // ---------------- Dropdown Quick Actions Menu (Dashboard / Clean / Record / Settings / Quit)
    const dropdown = menuOpen
      ? el('div', {
          className: 'pop-menu',
          'data-testid': 'popover.menu',
          onClick: (ev: MouseEvent) => ev.stopPropagation(),
        },
          el('button', {
            className: 'pop-menu-item',
            onClick: () => { menuOpen = false; send({ type: 'open-dashboard', tab: 'overview' }); },
          },
            el('span', null, tr.t('tray.open', 'Open Agent Monitor')),
            snap && el('span', { className: 'pop-menu-meta num' }, formatUsd(snap.usage.today.costUsd)),
          ),
          el('button', {
            className: 'pop-menu-item',
            onClick: () => { menuOpen = false; send({ type: 'open-dashboard', tab: 'usage' }); },
          }, el('span', null, tr.t('nav.usage', 'Token & Cost'))),
          el('button', {
            className: 'pop-menu-item',
            onClick: () => { menuOpen = false; send({ type: 'open-dashboard', tab: 'disk' }); },
          }, el('span', null, tr.t('nav.disk', 'Disk & Worktrees'))),
          el('div', { className: 'pop-menu-sep' }),
          el('button', {
            className: 'pop-menu-item',
            onClick: () => {
              menuOpen = false;
              const cat = snap?.disk.agents.find(x => x.cleanerCategory)?.cleanerCategory ?? 'antigravity';
              send({ type: 'ecosystem-clean', category: cat });
            },
          }, el('span', null, tr.t('tray.clean', 'Clean Agent Caches (Mac Cleaner)'))),
          el('button', {
            className: 'pop-menu-item',
            onClick: () => { menuOpen = false; send({ type: 'ecosystem-record-issue' }); },
          }, el('span', null, tr.t('tray.record', 'Record Issue (Screenshot)'))),
          el('div', { className: 'pop-menu-sep' }),
          el('button', {
            className: 'pop-menu-item',
            onClick: () => { menuOpen = false; send({ type: 'open-settings-panel' }); },
          }, el('span', null, tr.t('tray.settings', 'Settings…'))),
          el('div', { className: 'pop-menu-sep' }),
          el('button', {
            className: 'pop-menu-item danger',
            'data-testid': 'popover.quit',
            onClick: () => { menuOpen = false; send({ type: 'quit-plugin' }); },
          }, el('span', null, tr.t('tray.quit', 'Quit Agent Monitor'))),
        )
      : null;

    // ---------------- Footer: Live sync time + today spend + Mark All Read + Refresh
    const syncTime = snap?.updatedAt ? shortTime(snap.updatedAt) : '--:--:--';
    const footer = el('div', { className: 'pop-footer' },
      el('div', { className: 'pop-footer-left' },
        el('span', { className: `pop-live-dot${snap?.scanning ? ' scanning' : ''}` }),
        el('span', { className: 'pop-sync-text num' }, `${tr.t('popover.liveSync', 'Live Sync')} · ${syncTime}`),
        snap && snap.usage.today.costUsd >= 0.01 && el('button', {
          className: 'pop-cost-chip num',
          title: tr.t('nav.usage', 'Token & Cost'),
          onClick: () => send({ type: 'open-dashboard', tab: 'usage' }),
        }, formatUsd(snap.usage.today.costUsd)),
      ),
      el('div', { className: 'pop-footer-right' },
        el('button', {
          className: `pop-read-all${counts.unread > 0 ? ' has-unread' : ''}`,
          'data-testid': 'popover.markAllRead',
          disabled: counts.unread === 0,
          onClick: () => send({ type: 'mark-all-read' }),
        },
          createCheckCircleSvg(),
          el('span', { className: 'num' },
            counts.unread > 0
              ? tr.t('popover.markAllReadCount', 'Mark all read ({count})', { count: counts.unread })
              : tr.t('popover.markAllRead', 'All read'),
          ),
        ),
        el('button', {
          className: 'pop-icon-btn',
          'data-testid': 'popover.refresh',
          title: tr.t('action.refresh', 'Refresh'),
          onClick: () => send({ type: 'refresh', deep: true }),
        }, createRefreshSvg(Boolean(snap?.scanning))),
      ),
    );

    const shell = el('div', {
      className: 'pop-shell',
      onClick: () => {
        if (menuOpen) { menuOpen = false; render(); }
      },
    },
      el('div', { className: 'pop-header' }, headerTop, headerPlatforms),
      envStrip,
      feed,
      footer,
      dropdown,
    );

    root!.append(shell);
    if (prevScroll > 0) {
      const nextFeed = root!.querySelector<HTMLElement>('.pop-feed');
      if (nextFeed) nextFeed.scrollTop = prevScroll;
    }
  }

  window.addEventListener('blur', () => {
    menuOpen = false;
    send({ type: 'popover-blur' });
  });

  window.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      if (menuOpen) {
        menuOpen = false;
        render();
      } else {
        send({ type: 'hide-popover' });
      }
    }
  });

  channel.onMessage<ToWindow>(msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'snapshot') {
      snap = msg.snapshot;
      render();
    }
  });

  i18n.onDidChangeLocale(() => { void tr.load().then(render); });

  render();
  send({ type: 'hello', page: 'island' });
}
