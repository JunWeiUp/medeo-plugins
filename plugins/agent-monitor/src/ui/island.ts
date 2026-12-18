// Floating Dynamic Island status pill (Vibe Notch + CodexBar style): shows live Waiting/Active Agents + Today's Spend.
import { channel, i18n } from '@one2x/medeo-plugin-sdk';
import { formatTokens, formatUsd } from '../format.ts';
import type { FromWindow, MonitorSnapshot, ToWindow } from '../types.ts';
import { el, Translator } from './dom.ts';

const send = (msg: FromWindow) => { void channel.post(msg).catch(() => {}); };

export async function startIsland(): Promise<void> {
  const root = document.getElementById('island');
  if (!root) return;

  const tr = new Translator();
  await tr.load();

  let snap: MonitorSnapshot | null = null;
  let expanded = false;

  const toggleExpand = () => {
    expanded = !expanded;
    send({ type: 'island-expand', expanded });
    render();
  };

  function render() {
    root!.innerHTML = '';
    const sys = snap?.system;
    const net = snap?.network;
    const usage = snap?.usage;

    const statusClass = !sys
      ? 'idle'
      : sys.dangerCount > 0 || sys.stalledCount > 0
        ? 'danger'
        : sys.waitingCount > 0
          ? 'waiting'
          : sys.runningCount > 0
            ? 'running'
            : 'idle';

    const topAlert = snap?.alerts.find(a => a.severity === 'danger');
    const headline = !sys
      ? tr.t('island.loading', 'Agent Monitor…')
      : topAlert
        ? (topAlert.titleKey ? tr.t(topAlert.titleKey, topAlert.title, topAlert.params) : topAlert.title)
        : sys.waitingCount > 0
          ? tr.t('island.waiting', '{count} Agent waiting', { count: sys.waitingCount })
          : sys.runningCount > 0
            ? tr.t('island.running', '{count} Agent active', { count: sys.runningCount })
            : tr.t('island.idle', 'All Agents clear');

    const pill = el('div', {
      className: 'island-pill',
      title: tr.t('island.toggleTip', 'Click to expand quick actions'),
      onClick: toggleExpand,
    },
      el('div', { className: 'island-left' },
        el('span', { className: `pulse-dot ${statusClass}` }),
        el('span', { className: 'island-text' }, headline),
      ),
      el('div', { className: 'island-stats' },
        usage && el('span', { className: 'island-tag' }, formatUsd(usage.today.costUsd)),
        net?.ipv6Exposed && el('span', { className: 'island-tag danger' }, 'IPv6!'),
        !net?.ipv6Exposed && net?.country && el('span', { className: 'island-tag' }, net.country),
        el('span', { style: 'opacity: 0.65; font-size: 10px' }, expanded ? '▲' : '▼'),
      ),
    );

    const children: HTMLElement[] = [pill];

    if (expanded && snap) {
      const topSessions = snap.sessions.slice(0, 4);
      const ringReady = snap.ecosystem['app.medeo.window-ring']?.installed;

      const drawer = el('div', { className: 'island-drawer' },
        el('div', { className: 'island-card', style: 'background: rgba(14, 165, 233, 0.14); border: 1px solid rgba(56, 189, 248, 0.25)' },
          el('div', null,
            el('div', { className: 'island-card-title' }, `${tr.t('usage.today', 'Today')} ${formatUsd(snap.usage.today.costUsd)} · 7d ${formatUsd(snap.usage.last7d.costUsd)}`),
            el('div', { className: 'island-card-sub' }, `${formatTokens(snap.usage.today.totalTokens)} tokens · ${tr.t('usage.cacheHit', 'Cache')} ${snap.usage.today.cacheHitRate}%`),
          ),
          el('button', {
            className: 'island-btn',
            onClick: () => send({ type: 'open-dashboard', tab: 'usage' }),
          }, tr.t('action.details', 'Bill')),
        ),

        topAlert && el('div', {
          className: 'island-card',
          style: 'background: rgba(239, 68, 68, 0.22); border: 1px solid rgba(248, 113, 113, 0.35)',
        },
          el('div', null,
            el('div', { className: 'island-card-title' }, topAlert.titleKey ? tr.t(topAlert.titleKey, topAlert.title, topAlert.params) : topAlert.title),
            el('div', { className: 'island-card-sub' }, topAlert.detailKey ? tr.t(topAlert.detailKey, topAlert.detail, topAlert.params) : topAlert.detail),
          ),
          el('button', {
            className: 'island-btn',
            onClick: () => send({ type: 'open-dashboard', tab: topAlert.tab }),
          }, tr.t('action.inspect', 'Inspect')),
        ),

        ...(topSessions.length
          ? topSessions.map(sess => el('div', { className: 'island-card' },
              el('div', null,
                el('div', { className: 'island-card-title' }, `${sess.appLabel} · ${sess.title}`),
                el('div', { className: 'island-card-sub' }, `${tr.t(`state.${sess.state}`, sess.state)} · ${sess.project ?? sess.stateReason}`),
              ),
              el('div', { style: 'display: flex; gap: 4px; flex-shrink: 0' },
                el('button', {
                  className: 'island-btn',
                  onClick: () => send({ type: 'focus-app', appName: sess.appName, path: sess.cwd ?? undefined }),
                }, tr.t('action.focus', 'Focus')),
                ringReady && el('button', {
                  className: 'island-btn',
                  title: tr.t('action.splitLeft', 'Split L'),
                  onClick: () => send({ type: 'split-app', appName: sess.appName, layout: 'left-half' }),
                }, '◧'),
              ),
            ))
          : [el('div', { className: 'island-card-sub', style: 'padding: 12px 4px; text-align: center; max-width: none' },
              tr.t('island.noSessions', 'No active sessions detected right now.'),
            )]),

        el('div', { className: 'island-footer' },
          el('div', { style: 'display: flex; gap: 5px' },
            el('button', {
              className: 'island-btn',
              onClick: () => send({ type: 'ecosystem-copy-snapshot' }),
            }, tr.t('action.copySnapshot', 'Snapshot')),
            el('button', {
              className: 'island-btn',
              onClick: () => send({ type: 'ecosystem-clean', category: 'claude' }),
            }, tr.t('action.clean', 'Clean')),
          ),
          el('div', { style: 'display: flex; gap: 5px' },
            el('button', {
              className: 'island-btn',
              onClick: () => send({ type: 'open-dashboard' }),
            }, tr.t('island.dashboard', 'Dashboard')),
            el('button', {
              className: 'island-btn',
              onClick: () => send({ type: 'toggle-island', visible: false }),
            }, '✕'),
          ),
        ),
      );
      children.push(drawer);
    }

    root!.append(el('div', { className: 'island-shell' }, ...children));
  }

  channel.onMessage<ToWindow>(msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'snapshot') {
      snap = msg.snapshot;
      expanded = msg.snapshot.islandExpanded;
      render();
    } else if (msg.type === 'island-state') {
      expanded = msg.expanded;
      render();
    }
  });

  i18n.onDidChangeLocale(() => { void tr.load().then(render); });

  render();
  send({ type: 'hello', page: 'island' });
}
