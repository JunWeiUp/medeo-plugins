// Pure session tree & filter engine powering the Menu-Bar Popover and Dashboard session queue.
import type { AgentFamily, AgentSession, SessionState } from '../types.ts';

export type PopoverStatusTab = 'reminders' | 'running' | 'action' | 'recent';

export interface SessionTreeNode {
  session: AgentSession;
  children: AgentSession[];
  hasActiveChild: boolean;
}

export interface PopoverFilterCounts {
  reminders: number;
  running: number;
  action: number;
  recent: number;
  unread: number;
}

export interface PlatformChipInfo {
  family: AgentFamily;
  label: string;
  count: number;
}

const STATE_PRIORITY: Record<SessionState, number> = {
  waiting: 0,
  stalled: 1,
  running: 2,
  done: 3,
  idle: 4,
};

export function isActionNeeded(s: AgentSession): boolean {
  return s.state === 'waiting' || s.state === 'stalled' || s.unread;
}

export function isReminder(s: AgentSession): boolean {
  return s.state === 'running' || isActionNeeded(s);
}

export function matchesStatusTab(s: AgentSession, tab: PopoverStatusTab): boolean {
  switch (tab) {
    case 'reminders': return isReminder(s);
    case 'running': return s.state === 'running';
    case 'action': return isActionNeeded(s);
    case 'recent': return true;
  }
}

export function countPopoverTabs(sessions: AgentSession[]): PopoverFilterCounts {
  let reminders = 0;
  let running = 0;
  let action = 0;
  let unread = 0;
  for (const s of sessions) {
    if (s.state === 'running') running++;
    if (isActionNeeded(s)) action++;
    if (isReminder(s)) reminders++;
    if (s.unread) unread++;
  }
  return { reminders, running, action, recent: sessions.length, unread };
}

const FAMILY_SHORT_LABEL: Record<AgentFamily, string> = {
  claude: 'Claude',
  antigravity: 'Anti-gravity',
  codex: 'Codex',
  deepseek: 'DeepSeek',
  cursor: 'Cursor',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  other: 'Other',
};

export function familyDisplayName(family: AgentFamily, fallback?: string): string {
  return FAMILY_SHORT_LABEL[family] ?? fallback ?? family;
}

/** Builds platform filter chips for sessions matching the active status tab. */
export function buildPlatformChips(sessions: AgentSession[], statusTab: PopoverStatusTab): PlatformChipInfo[] {
  const counts = new Map<AgentFamily, number>();
  for (const s of sessions) {
    if (!matchesStatusTab(s, statusTab)) continue;
    counts.set(s.family, (counts.get(s.family) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([family, count]) => ({ family, label: familyDisplayName(family), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Groups flat sessions into parent -> children tree nodes for the active status & platform filters.
 * A parent stays visible whenever either itself or any of its matching children belongs to the filter.
 */
export function buildSessionTree(
  sessions: AgentSession[],
  statusTab: PopoverStatusTab,
  platform: AgentFamily | 'all',
): SessionTreeNode[] {
  const byId = new Map(sessions.map(s => [s.id, s]));
  const childrenByParent = new Map<string, AgentSession[]>();
  const attachedChildIds = new Set<string>();

  for (const s of sessions) {
    const pid = s.parentId;
    if (pid && pid !== s.id && byId.has(pid)) {
      const list = childrenByParent.get(pid) ?? [];
      list.push(s);
      childrenByParent.set(pid, list);
      attachedChildIds.add(s.id);
    }
  }

  const matches = (s: AgentSession) =>
    matchesStatusTab(s, statusTab) && (platform === 'all' || s.family === platform);

  const nodes: SessionTreeNode[] = [];
  for (const s of sessions) {
    if (attachedChildIds.has(s.id)) continue;
    const rawChildren = childrenByParent.get(s.id) ?? [];
    const matchingChildren = rawChildren
      .filter(matches)
      .sort((a, b) => STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state] || b.updatedAt - a.updatedAt);

    if (!matches(s) && matchingChildren.length === 0) continue;

    // If parent matches the filter, keep all children that match the status tab (even if platform
    // differs, unless a specific platform filter was chosen).
    const visibleChildren = platform === 'all'
      ? rawChildren
          .filter(c => matchesStatusTab(c, statusTab) || (statusTab === 'reminders' && isReminder(c)))
          .sort((a, b) => STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state] || b.updatedAt - a.updatedAt)
      : matchingChildren;

    const hasActiveChild = visibleChildren.some(c => c.state === 'running' || c.state === 'waiting' || c.state === 'stalled');
    nodes.push({ session: s, children: visibleChildren, hasActiveChild });
  }

  const nodeRank = (n: SessionTreeNode) => {
    const childBest = n.children.length ? Math.min(...n.children.map(c => STATE_PRIORITY[c.state])) : 99;
    return Math.min(STATE_PRIORITY[n.session.state], childBest);
  };
  const nodeTime = (n: SessionTreeNode) =>
    Math.max(n.session.updatedAt, ...n.children.map(c => c.updatedAt));

  return nodes.sort((a, b) => nodeRank(a) - nodeRank(b) || nodeTime(b) - nodeTime(a));
}
