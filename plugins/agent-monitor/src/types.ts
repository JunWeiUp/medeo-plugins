// Core domain types shared between the Node worker, pure collectors, and UI windows.

export type AgentFamily =
  | 'claude'
  | 'codex'
  | 'deepseek'
  | 'antigravity'
  | 'cursor'
  | 'gemini'
  | 'opencode'
  | 'other';

export type SessionState = 'waiting' | 'running' | 'stalled' | 'done' | 'idle';

export interface AgentSession {
  id: string;
  family: AgentFamily;
  appLabel: string;
  /** macOS app name used to focus or split via Window Ring (e.g. "Claude", "Codex", "DeepSeek Harness", "Terminal"). */
  appName: string;
  title: string;
  project: string | null;
  cwd: string | null;
  state: SessionState;
  stateReason: string;
  updatedAt: number;
  idleMinutes: number;
  sourcePath: string;
  /** Associated running PID if matched by process tree or cwd. */
  pid: number | null;
  unread: boolean;
  /** Optional parent session id for subagent / spawned thread tree rendering. */
  parentId?: string | null;
  /** Optional step / turn count (e.g. Antigravity step_count or Claude/Codex tool steps). */
  stepCount?: number | null;
  /** Optional short latest-progress preview shown beneath the session title. */
  summary?: string | null;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  costUsd: number;
  turns: number;
  cacheHitRate: number;
}

export interface DailyUsagePoint {
  day: string; // YYYY-MM-DD
  label: string; // MM-DD
  costUsd: number;
  totalTokens: number;
  turns: number;
}

export interface FamilyUsageBreakdown {
  family: AgentFamily;
  label: string;
  costUsd: number;
  totalTokens: number;
  turns: number;
  sharePercent: number;
}

export interface ProjectUsageBreakdown {
  project: string;
  family: AgentFamily;
  costUsd: number;
  totalTokens: number;
  turns: number;
}

export interface ModelUsageBreakdown {
  model: string;
  family: AgentFamily;
  costUsd: number;
  totalTokens: number;
  turns: number;
}

export interface QuotaWindowInfo {
  id: string;
  label: string;
  usedPercent: number | null;
  detail: string;
  resetsAt: number | null;
}

export interface UsageSummary {
  scannedAt: number | null;
  today: UsageTotals;
  last5h: UsageTotals;
  last7d: UsageTotals;
  last30d: UsageTotals;
  daily7d: DailyUsagePoint[];
  byFamily7d: FamilyUsageBreakdown[];
  byFamily30d: FamilyUsageBreakdown[];
  topProjects7d: ProjectUsageBreakdown[];
  topProjects30d: ProjectUsageBreakdown[];
  topModels7d: ModelUsageBreakdown[];
  topModels30d: ModelUsageBreakdown[];
  quotas: QuotaWindowInfo[];
}

export interface ProcessNode {
  pid: number;
  ppid: number;
  command: string;
  args: string;
  cpu: number;
  rssKb: number;
  elapsedSec: number;
  state: string;
  family: AgentFamily | null;
  role: 'agent' | 'subagent' | 'shell' | 'build' | 'mcp' | 'daemon' | 'child';
  cwd: string | null;
  stalled: boolean;
  stallReason: string | null;
  children: ProcessNode[];
}

export interface AgentProcessGroup {
  id: string;
  family: AgentFamily;
  label: string;
  appName: string;
  rootPids: number[];
  processCount: number;
  shellChildCount: number;
  totalCpu: number;
  totalRssKb: number;
  maxElapsedSec: number;
  stalledCount: number;
  roots: ProcessNode[];
}

export interface AgentConnection {
  pid: number;
  family: AgentFamily;
  command: string;
  protocol: 'TCP' | 'UDP';
  ipVersion: 'IPv4' | 'IPv6';
  local: string;
  remote: string;
  state: string;
}

export interface NetworkGuardState {
  checkedAt: number | null;
  ipv4: string | null;
  ipv6: string | null;
  country: string | null;
  city: string | null;
  org: string | null;
  proxyEnabled: boolean;
  proxyDetail: string | null;
  vpnInterfaces: string[];
  ipv6Exposed: boolean;
  countryMismatch: boolean;
  ipChanged: boolean;
  previousIpv4: string | null;
  connections: AgentConnection[];
  agentIpv6Connections: number;
  error: string | null;
}

export type CleanerCategory = 'codex' | 'claude' | 'antigravity' | 't3code' | 'agents' | 'projects';

export interface AgentDiskEntry {
  id: string;
  family: AgentFamily;
  label: string;
  path: string;
  bytes: number;
  exists: boolean;
  cleanerCategory: CleanerCategory | null;
}

export interface WorktreeEntry {
  id: string;
  repoRoot: string;
  repoName: string;
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  dirty: boolean;
  stale: boolean;
  activeAgent: boolean;
  bytes: number;
  modifiedAt: number | null;
}

export interface BuildArtifactEntry {
  id: string;
  repoName: string;
  kind: string;
  path: string;
  bytes: number;
  modifiedAt: number | null;
}

export interface DiskGovernanceState {
  scannedAt: number | null;
  totalAgentBytes: number;
  totalWorktreeBytes: number;
  totalArtifactBytes: number;
  staleWorktreeCount: number;
  agents: AgentDiskEntry[];
  worktrees: WorktreeEntry[];
  artifacts: BuildArtifactEntry[];
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

export type ScheduleSource = 't3-code' | 'codex' | 'claude' | 'paseo' | 'crontab' | 'launchd' | 'agent-config';

export interface CronJobEntry {
  id: string;
  source: ScheduleSource;
  name: string;
  schedule: string;
  command: string;
  enabled: boolean;
  filePath: string | null;
  label: string | null;
  agentRelated: boolean;
  lastExitCode: number | null;
  runCount?: number | null;
  lastStatus?: string | null;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
}

export interface RemoteHostEntry {
  id: string;
  source: 'ssh-config' | 'ssh-active' | 'tailscale';
  name: string;
  address: string;
  user: string | null;
  port: number | null;
  os: string | null;
  online: boolean | null;
  activeSessions: number;
  tags: string[];
  sshCommand: string;
  probeResult?: {
    checkedAt: number;
    reachable: boolean;
    latencyMs: number | null;
    agentCount: number | null;
    loadAvg: string | null;
    error: string | null;
  } | null;
}

export type AlertSeverity = 'danger' | 'warning' | 'info';
export type AlertKind =
  | 'waiting-session'
  | 'stalled-agent'
  | 'ipv6-exposure'
  | 'country-mismatch'
  | 'ip-changed'
  | 'high-cpu'
  | 'high-memory'
  | 'disk-high'
  | 'stale-worktrees';

export interface AlertEntry {
  id: string;
  kind: AlertKind;
  severity: AlertSeverity;
  title: string;
  detail: string;
  titleKey?: string;
  detailKey?: string;
  params?: Record<string, string | number>;
  tab: TabId;
  targetId?: string;
  recommendedPlugin?: OfficialPluginId;
}

export type OfficialPluginId =
  | 'app.medeo.mac-cleaner'
  | 'app.medeo.window-ring'
  | 'app.medeo.clipboard'
  | 'app.medeo.netdisk'
  | 'app.medeo.screenshot'
  | 'app.medeo.launcher';

export const OFFICIAL_PLUGIN_IDS: OfficialPluginId[] = [
  'app.medeo.mac-cleaner',
  'app.medeo.window-ring',
  'app.medeo.clipboard',
  'app.medeo.netdisk',
  'app.medeo.screenshot',
  'app.medeo.launcher',
];

export interface EcosystemPluginInfo {
  id: OfficialPluginId;
  name: string;
  installed: boolean;
  hasUi: boolean;
  commands: string[];
}

export interface Settings {
  pollIntervalSec: number;
  showIslandOnStartup: boolean;
  projectRoots: string[];
  checkPublicIp: boolean;
  expectedCountry: string;
  warnIpv6Exposure: boolean;
  cpuAlertPercent: number;
  memoryAlertMb: number;
  stallMinutes: number;
  diskAlertGb: number;
  notifyWaiting: boolean;
}

export interface SystemSummary {
  cpuCores: number;
  loadAvg1m: number;
  loadAvg5m: number;
  memTotalBytes: number;
  memFreeBytes: number;
  memUsedPercent: number;
  agentCpuTotal: number;
  agentMemBytes: number;
  agentProcessCount: number;
  waitingCount: number;
  runningCount: number;
  stalledCount: number;
  alertCount: number;
  dangerCount: number;
  todayCostUsd: number;
  weekCostUsd: number;
}

export interface MonitorSnapshot {
  updatedAt: number;
  scanning: boolean;
  islandVisible: boolean;
  islandExpanded: boolean;
  activeTab: TabId;
  focusFilter: string;
  system: SystemSummary;
  usage: UsageSummary;
  sessions: AgentSession[];
  processGroups: AgentProcessGroup[];
  network: NetworkGuardState;
  disk: DiskGovernanceState;
  schedules: CronJobEntry[];
  remotes: RemoteHostEntry[];
  alerts: AlertEntry[];
  ecosystem: Record<OfficialPluginId, EcosystemPluginInfo>;
  settings: Settings;
}

export type TabId = 'overview' | 'usage' | 'disk' | 'network' | 'processes' | 'schedules' | 'remotes';

export type WindowRingAction =
  | 'left-half'
  | 'right-half'
  | 'maximize'
  | 'center'
  | 'left-two-thirds'
  | 'right-third'
  | 'next-display';

export type ToWindow =
  | { type: 'snapshot'; snapshot: MonitorSnapshot }
  | { type: 'toast'; message: string; tone?: 'info' | 'success' | 'warning' | 'danger' }
  | { type: 'focus-tab'; tab: TabId; query?: string }
  | { type: 'open-settings' }
  | { type: 'island-state'; expanded: boolean };

export type FromWindow =
  | { type: 'hello'; page: 'dashboard' | 'island' }
  | { type: 'refresh'; deep?: boolean }
  | { type: 'set-tab'; tab: TabId }
  | { type: 'toggle-island'; visible?: boolean }
  | { type: 'island-expand'; expanded: boolean }
  | { type: 'open-dashboard'; tab?: TabId; query?: string }
  | { type: 'focus-app'; appName: string; path?: string }
  | { type: 'split-app'; appName: string; layout: WindowRingAction }
  | { type: 'reveal-path'; path: string }
  | { type: 'open-terminal'; cwd: string; command?: string }
  | { type: 'copy-text'; text: string; title?: string }
  | { type: 'kill-process'; pid: number; force?: boolean }
  | { type: 'toggle-launchd'; label: string; filePath: string; enable: boolean }
  | { type: 'probe-remote'; id: string }
  | { type: 'ecosystem-clean'; category?: CleanerCategory; path?: string }
  | { type: 'ecosystem-record-issue' }
  | { type: 'ecosystem-open-plugin'; pluginId: OfficialPluginId }
  | { type: 'ecosystem-installed'; pluginId: OfficialPluginId }
  | { type: 'mark-read'; id: string }
  | { type: 'mark-all-read' }
  | { type: 'popover-blur' }
  | { type: 'hide-popover' }
  | { type: 'open-settings-panel' }
  | { type: 'quit-plugin' }
  | { type: 'save-settings'; patch: Partial<Settings> };
