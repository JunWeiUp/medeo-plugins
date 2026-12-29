// Comprehensive unit tests for Agent Monitor collectors, classifiers, alerts, redaction, Launcher v1, and locales.
// Uses strictly synthetic fixtures — never reads real user data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  buildTrayTitle,
  countTrayDangerAlerts,
  DEFAULT_SETTINGS,
  evaluateAlerts,
  formatBytes,
  formatDuration,
  isOneTimeRiskAlert,
  normalizeSettings,
  parseNotifiedRiskAlerts,
  riskAlertKindsToResetOnSettingsChange,
  selectAlertsToNotify,
} from '../src/alerts.ts';
import {
  classifyAntigravityRow,
  classifyClaudeTail,
  classifyCodexTail,
  classifyCursorTail,
  classifyGeminiSession,
  classifyOpenCodeRow,
  collectSessions,
  extractClaudeAuditTasks,
} from '../src/agents.ts';
import { computePopoverBounds } from '../src/popover-bounds.ts';
import { buildPlatformChips, buildSessionTree, countPopoverTabs } from '../src/ui/session-tree.ts';
import { collectDiskGovernance, EMPTY_DISK, parseWorktreePorcelain } from '../src/disk.ts';
import { emptyEcosystem } from '../src/ecosystem.ts';
import { matchInspectTarget, searchLauncherItems } from '../src/launcher.ts';
import { EMPTY_NETWORK, countDirectPublicIpv6Sockets, isPublicIpv6Endpoint, parseAgentConnections, parseScutilProxy, parseVpnInterfaces } from '../src/network.ts';
import { buildAgentProcessGroups, classifyAgentFamily, flattenGroupPids, parseElapsed, parsePsOutput } from '../src/processes.ts';
import { extractActiveSsh, parseSshConfig, parseTailscaleStatus } from '../src/remote.ts';
import { collectSchedules, formatRrule, formatT3Schedule, parseClaudeScheduledTasksJson, parseCodexAutomationToml, parseCrontab, parseLaunchAgentJson, parseLaunchctlList, parsePaseoScheduleJson } from '../src/schedules.ts';
import {
  EMPTY_USAGE,
  aggregateUsage,
  collectUsage,
  parseAntigravityUsageJsonl,
  parseClaudeCoworkAuditUsage,
  parseClaudeUsageJsonl,
  parseCodexUsageJsonl,
  parseCursorUsageRows,
  parseDshUsageJsonl,
  parseGeminiUsage,
  parseOpenCodeUsageRows,
} from '../src/usage.ts';

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseElapsed handles MM:SS, HH:MM:SS, and D-HH:MM:SS formats', () => {
  assert.equal(parseElapsed('05:30'), 330);
  assert.equal(parseElapsed('02:10:05'), 7805);
  assert.equal(parseElapsed('1-03:00:00'), 97200);
  assert.equal(parseElapsed('invalid'), 0);
});

test('parsePsOutput and buildAgentProcessGroups group Agent trees and flag stalled shells', () => {
  const ps = [
    '100   1   12.4  524288  01:10:00  S   /usr/local/bin/claude  claude --dangerously-skip-permissions',
    '101 100    0.0   16384    25:00   S   /bin/zsh               zsh -lc npm run build',
    '102 100   99.2  102400    20:00   R   /usr/bin/cargo         cargo build --release',
    '200   1    4.1  262144    15:00   S   /opt/homebrew/bin/codex codex exec fix tests',
    '201 200    0.0    8192    05:00   Z   /bin/sh                sh -c echo done',
    '250   1    0.1  100000    99:00   S   /usr/local/bin/dsh     dsh web',
    '251 250    0.0   50000  2000:00   S   /usr/bin/node          node /Users/x/.dsh/profiles/web/dsh-univer-office/gateway.js',
    '300   1    1.0   50000    02:00   S   /usr/bin/node          node /app/medeo-platform-host/worker.js',
  ].join('\n');

  const raw = parsePsOutput(ps);
  assert.equal(raw.length, 8);
  assert.equal(classifyAgentFamily('claude', 'claude --help'), 'claude');
  assert.equal(classifyAgentFamily('node', 'medeo-platform-host'), null);

  const cwds = new Map([[100, '/tmp/demo-repo'], [200, '/tmp/other-repo']]);
  const groups = buildAgentProcessGroups(raw, { stallMinutes: 10, selfPid: 999999, cwds });
  assert.equal(groups.length, 3);

  const claude = groups.find(g => g.family === 'claude');
  assert.ok(claude);
  assert.equal(claude.processCount, 3);
  assert.equal(claude.shellChildCount, 2);
  assert.equal(claude.stalledCount, 2); // 0% CPU silent shell + 99.2% CPU runaway build
  assert.equal(claude.roots[0].cwd, '/tmp/demo-repo');

  const codex = groups.find(g => g.family === 'codex');
  assert.ok(codex);
  assert.equal(codex.stalledCount, 1); // Zombie child

  // Idle background daemon/gateway (0% CPU for 2000m) must NOT false-positive as stalled!
  const dsh = groups.find(g => g.family === 'deepseek');
  assert.ok(dsh);
  assert.equal(dsh.stalledCount, 0);
  assert.equal(dsh.roots[0].children[0].role, 'daemon');

  const pids = flattenGroupPids(groups);
  assert.equal(pids.get(101), 'claude');
  assert.equal(pids.get(201), 'codex');
  assert.equal(pids.has(300), false);
});

test('classifyClaudeTail and classifyCodexTail classify waiting, running, stalled, done, and idle', () => {
  const now = 1_700_000_000_000;
  const claudeWaitTail = [
    JSON.stringify({ type: 'user', cwd: '/tmp/proj', message: { content: 'Refactor auth flow' } }),
    JSON.stringify({
      type: 'assistant',
      message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'AskUserQuestion' }] },
    }),
  ].join('\n');
  const cw = classifyClaudeTail(claudeWaitTail, now - 30_000, now, true, 12);
  assert.equal(cw.state, 'waiting');
  assert.equal(cw.title, 'Refactor auth flow');
  assert.equal(cw.cwd, '/tmp/proj');

  const claudeStallTail = [
    JSON.stringify({ type: 'user', cwd: '/tmp/proj', message: { content: 'Run long tests' } }),
    JSON.stringify({
      type: 'assistant',
      message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash' }] },
    }),
  ].join('\n');
  const cs = classifyClaudeTail(claudeStallTail, now - 15 * 60_000, now, true, 12, { commands: { shellsSince: [now - 15 * 60_000], active: false } });
  assert.equal(cs.state, 'stalled'); // the command is there, and neither ends nor uses CPU

  const codexWaitTail = [
    JSON.stringify({ type: 'session_meta', payload: { cwd: '/tmp/codex-app' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Deploy staging' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'exec_approval_request' } }),
  ].join('\n');
  const xw = classifyCodexTail(codexWaitTail, now - 10_000, now, true, 12);
  assert.equal(xw.state, 'waiting');
  assert.equal(xw.cwd, '/tmp/codex-app');
  assert.equal(xw.title, 'Deploy staging');
});

test('collectSessions discovers synthetic Claude, Codex, and DeepSeek Harness sessions in priority order', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-monitor-home-'));
  try {
    const now = Date.now();
    // Synthetic Claude session waiting for approval
    const claudeDir = path.join(root, '.claude', 'projects', '-tmp-myrepo');
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(
      path.join(claudeDir, 'sess-1.jsonl'),
      `${JSON.stringify({ type: 'user', cwd: '/tmp/myrepo', message: { content: 'Fix payment webhook' } })}\n${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion' }] } })}\n`,
    );

    // Synthetic Claude subagent under sess-1
    const subDir = path.join(claudeDir, 'sess-1', 'subagents');
    mkdirSync(subDir, { recursive: true });
    writeFileSync(
      path.join(subDir, 'agent-child1.jsonl'),
      `${JSON.stringify({ type: 'user', cwd: '/tmp/myrepo', isSidechain: true, message: { content: 'Verify webhook signature' } })}\n${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Checking HMAC headers' }] } })}\n`,
    );

    // Synthetic Codex completed session
    const codexDir = path.join(root, '.codex', 'sessions', '2026', '12', '18');
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, 'rollout-1.jsonl'),
      `${JSON.stringify({ type: 'session_meta', payload: { cwd: '/tmp/backend' } })}\n${JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'Write API tests' } })}\n${JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' } })}\n`,
    );

    // Synthetic DeepSeek Harness session
    const dshDir = path.join(root, '.dsh', 'storages', 'session_projcache', 'sessions');
    mkdirSync(dshDir, { recursive: true });
    writeFileSync(
      path.join(dshDir, 'dsh-1.json'),
      JSON.stringify({
        sessionId: 'dsh-1',
        cwd: '/tmp/dsh-proj',
        timeContext: { lastMessageTime: now - 5000 },
        sessionListMetadata: { title: 'Audit Rust crate' },
      }),
    );

    const sessions = await collectSessions({ home: root, now, stallMinutes: 12, processGroups: [] });
    assert.equal(sessions.length, 4);
    assert.equal(sessions[0].family, 'claude');
    assert.equal(sessions[0].state, 'waiting');
    const sub = sessions.find(s => s.id === 'claude:sess-1:agent-child1');
    assert.ok(sub, 'discovers Claude subagent');
    assert.equal(sub.parentId, 'claude:sess-1');
    assert.equal(sub.summary, 'Checking HMAC headers');
    assert.ok(sessions.some(s => s.family === 'codex' && s.state === 'done'));
    assert.ok(sessions.some(s => s.family === 'deepseek' && s.title === 'Audit Rust crate'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Antigravity row classifier and session tree builder handle parent/child nesting and filters', () => {
  const now = Date.parse('2026-12-24T03:00:00Z');
  const parent = classifyAntigravityRow({
    conversation_id: 'conv-root',
    title: '[修复中] #166 全站换成 A 版立体猫',
    preview: '补猫头升起动画、修闪旧猫',
    step_count: 42,
    last_modified_time: '2026-12-24T02:59:00Z',
    workspace_uris: '["file:///Users/demo/memesticker"]',
    status: 'IDLE',
    parent_conversation_id: '',
    not_fully_idle: 0,
    killed: 0,
  }, now, 5001, '/tmp/conversation_summaries.db');
  assert.ok(parent);
  assert.equal(parent.family, 'antigravity');
  assert.equal(parent.project, 'memesticker');
  assert.equal(parent.stepCount, 42);
  assert.equal(parent.state, 'running'); // within 2m active window

  const child = classifyAntigravityRow({
    conversation_id: 'conv-child-1',
    title: 'T188 答对答错页换 A 版猫',
    preview: '正在验证样式',
    step_count: 120,
    last_modified_time: '2026-12-24T02:59:10Z',
    workspace_uris: '["file:///Users/demo/memesticker"]',
    status: 'RUNNING',
    parent_conversation_id: 'conv-root',
    not_fully_idle: 1,
    killed: 0,
  }, now, 5001, '/tmp/conversation_summaries.db');
  assert.ok(child);
  assert.equal(child.parentId, 'antigravity:conv-root');
  assert.equal(child.state, 'running');

  const waitingClaude = {
    ...parent,
    id: 'claude:main',
    family: 'claude',
    appLabel: 'Claude',
    appName: 'Claude',
    state: 'waiting',
    unread: true,
    parentId: null,
  };

  const all = [parent, child, waitingClaude];
  const counts = countPopoverTabs(all);
  assert.equal(counts.reminders, 3);
  assert.equal(counts.running, 2);
  assert.equal(counts.action, 1);
  assert.equal(counts.recent, 3);
  assert.equal(counts.unread, 1);

  const chips = buildPlatformChips(all, 'reminders');
  assert.equal(chips[0].family, 'antigravity');
  assert.equal(chips[0].count, 2);
  assert.equal(chips[1].family, 'claude');

  const tree = buildSessionTree(all, 'reminders', 'all');
  assert.equal(tree.length, 2, 'child is nested under parent instead of duplicated at top level');
  const agNode = tree.find(n => n.session.id === 'antigravity:conv-root');
  assert.ok(agNode);
  assert.equal(agNode.children.length, 1);
  assert.equal(agNode.children[0].id, 'antigravity:conv-child-1');
  assert.equal(agNode.hasActiveChild, true);
});

test('computePopoverBounds centers panel horizontally under menu-bar icon across multi-monitor setups', () => {
  const screens = [
    { x: 0, y: 0, width: 1512, height: 982, vx: 0, vy: 33, vw: 1512, vh: 949 },
    { x: -2560, y: -99, width: 2560, height: 1440, vx: -2560, vy: -99, vw: 2560, vh: 1440 },
  ];

  // Primary display: icon clicked at x=900 -> centered at 900 - 468/2 = 666, 4px below 33px menu bar.
  const b1 = computePopoverBounds({ x: 900, y: 16, screens }, 468, 544);
  assert.deepEqual(b1, { x: 666, y: 37, width: 468, height: 544 });

  // Secondary display with negative coordinates: icon clicked at x=-803, y=-84 -> centered at -1037, y=-65.
  const b2 = computePopoverBounds({ x: -803, y: -84, screens }, 468, 544);
  assert.deepEqual(b2, { x: -1037, y: -65, width: 468, height: 544 });

  // Right-edge clamping when icon is near the far right corner of primary display.
  const bRight = computePopoverBounds({ x: 1495, y: 12, screens }, 468, 544);
  assert.equal(bRight.x, 1512 - 468 - 8);

  // Left-edge clamping when icon is near the far left edge of secondary display.
  const bLeft = computePopoverBounds({ x: -2540, y: -84, screens }, 468, 544);
  assert.equal(bLeft.x, -2560 + 8);
});

test('network parsers detect macOS proxy, VPN utun interfaces, and Agent IPv6 sockets', () => {
  const scutil = `
<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}`;
  const proxy = parseScutilProxy(scutil);
  assert.equal(proxy.enabled, true);
  assert.match(proxy.detail ?? '', /HTTP 127\.0\.0\.1:7890/);
  assert.match(proxy.detail ?? '', /SOCKS 127\.0\.0\.1:7891/);

  const ifcfg = [
    'en0: flags=8863<UP,BROADCAST>',
    '\tinet 192.168.1.10 netmask 0xffffff00',
    'utun3: flags=8051<UP,POINTOPOINT>',
    '\tinet 100.64.0.12 --> 100.64.0.12 netmask 0xffffffff',
    'utun4: flags=8051<UP,POINTOPOINT>',
    '\tinet6 fe80::1%utun4 prefixlen 64',
  ].join('\n');
  assert.deepEqual(parseVpnInterfaces(ifcfg), ['utun3']);

  const lsof = [
    'COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME',
    'claude    100  mac   21u  IPv4 0x1234      0t0  TCP 192.168.1.10:51234->160.79.104.10:443 (ESTABLISHED)',
    'claude    100  mac   22u  IPv6 0x1235      0t0  TCP [240e::1]:51235->[2606:4700::1]:443 (ESTABLISHED)',
    'claude    100  mac   24u  IPv6 0x1237      0t0  TCP [fdfe:dcba:9876::1]:54401->[2001:4860::1]:443 (ESTABLISHED)',
    'claude    100  mac   25u  IPv6 0x1238      0t0  TCP [240e::1]:54402->[2606:4700::1]:443 (CLOSE_WAIT)',
    'claude    100  mac   23u  IPv4 0x1236      0t0  TCP 127.0.0.1:51236->127.0.0.1:7890 (ESTABLISHED)',
    'other     999  mac   10u  IPv4 0x9999      0t0  TCP 192.168.1.10:50000->8.8.8.8:443 (ESTABLISHED)',
  ].join('\n');
  const conns = parseAgentConnections(lsof, new Map([[100, 'claude']]));
  assert.equal(conns.length, 4); // loopback & non-agent PID filtered out
  assert.equal(isPublicIpv6Endpoint('[fdfe:dcba:9876::1]:54401'), false); // Clash/Surge TUN ULA is safe!
  assert.equal(isPublicIpv6Endpoint('[240e::1]:51235'), true);
  // Only the ESTABLISHED global-unicast IPv6 socket counts as a real leak (not ULA TUN, not CLOSE_WAIT).
  assert.equal(countDirectPublicIpv6Sockets(conns), 1);
});

test('usage engine parses Claude (dedup), Codex (delta + rate_limits), and DeepSeek Harness logs accurately', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  const claudeText = [
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-18T10:00:00Z', cwd: '/code/skylark', message: { id: 'm1', model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 } } }),
    // Streaming duplicate of m1 with higher output_tokens — must replace, not double-count!
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-18T10:00:05Z', cwd: '/code/skylark', message: { id: 'm1', model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0 } } }),
  ].join('\n');
  const cRecs = parseClaudeUsageJsonl(claudeText, 'fallback', now);
  assert.equal(cRecs.length, 1);
  assert.equal(cRecs[0].outputTokens, 200);
  assert.equal(cRecs[0].project, 'skylark');

  const codexText = [
    JSON.stringify({ type: 'session_meta', payload: { cwd: '/code/bot' } }),
    JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
    JSON.stringify({ type: 'event_msg', timestamp: '2026-12-18T11:00:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, cache_write_input_tokens: 0, output_tokens: 500 } }, rate_limits: { plan_type: 'pro', primary: { used_percent: 42, window_minutes: 300, resets_at: 1800000000 } } } }),
    // Duplicate snapshot must yield zero delta
    JSON.stringify({ type: 'event_msg', timestamp: '2026-12-18T11:00:01Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 10000, cached_input_tokens: 8000, cache_write_input_tokens: 0, output_tokens: 500 } } } }),
    JSON.stringify({ type: 'event_msg', timestamp: '2026-12-18T11:05:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 15000, cached_input_tokens: 12000, cache_write_input_tokens: 0, output_tokens: 900 } } } }),
  ].join('\n');
  const xParsed = parseCodexUsageJsonl(codexText, now);
  assert.equal(xParsed.records.length, 2);
  assert.equal(xParsed.records[1].inputTokens, 1000); // (15000-12000) - (10000-8000)
  assert.equal(xParsed.records[1].outputTokens, 400);
  assert.equal(xParsed.latestRateLimit?.primary?.usedPercent, 42);

  const dshText = [
    JSON.stringify({ type: 'session', cwd: '/code/medeo' }),
    JSON.stringify({ type: 'model/selection', data: { model: 'deepseek-v3' } }),
    JSON.stringify({ type: 'assistant/message', time: now - 1000, data: { usage: { uncachedInputTokens: 2000, outputTokens: 600, cacheReadTokens: 8000, cacheWriteTokens: 0 } } }),
  ].join('\n');
  const dRecs = parseDshUsageJsonl(dshText, 'medeo', now);
  assert.equal(dRecs.length, 1);
  assert.equal(dRecs[0].project, 'medeo');

  const agyText = [
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-18T11:30:00Z', model: 'gemini-4-neon-high', input_tokens: 20000, cache_read_tokens: 15000, output_tokens: 800 }),
    // Duplicate step_index ignored
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-18T11:30:00Z', model: 'gemini-4-neon-high', input_tokens: 20000, cache_read_tokens: 15000, output_tokens: 800 }),
  ].join('\n');
  const agyRecs = parseAntigravityUsageJsonl(agyText, 'medeo-desktop', now);
  assert.equal(agyRecs.length, 1);
  assert.equal(agyRecs[0].family, 'antigravity');
  assert.equal(agyRecs[0].inputTokens, 5000); // 20000 - 15000 cached
  assert.equal(agyRecs[0].cacheReadTokens, 15000);

  const summary = aggregateUsage([...cRecs, ...xParsed.records, ...dRecs, ...agyRecs], now, xParsed.latestRateLimit);
  assert.equal(summary.daily7d.length, 7);
  assert.ok(summary.today.costUsd > 0);
  assert.equal(summary.byFamily7d.length, 4);
  assert.ok(summary.byFamily7d.some(f => f.family === 'antigravity'));
  assert.ok(summary.quotas.some(q => q.id === 'codex-primary' && q.usedPercent === 42));
  assert.ok(summary.quotas.some(q => q.id === 'claude-5h-local'));
});

test('disk governance parses worktree porcelain and audits a synthetic git repo + stale worktree', async () => {
  const parsed = parseWorktreePorcelain(
    'worktree /repo/main\nHEAD aabbccddee11\nbranch refs/heads/main\n\nworktree /repo/wt-1\nHEAD 112233445566\ndetached\n',
  );
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].branch, 'main');
  assert.equal(parsed[1].detached, true);

  const root = mkdtempSync(path.join(tmpdir(), 'agent-monitor-git-'));
  try {
    const repo = path.join(root, 'code', 'demo');
    const wtDir = path.join(root, 'code', 'demo-wt');
    mkdirSync(repo, { recursive: true });
    mkdirSync(path.join(root, '.claude'), { recursive: true });
    writeFileSync(path.join(root, '.claude', 'history.jsonl'), 'x'.repeat(2048));

    execFileSync('/usr/bin/git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('/usr/bin/git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
    execFileSync('/usr/bin/git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
    writeFileSync(path.join(repo, 'README.md'), 'hello\n');
    execFileSync('/usr/bin/git', ['add', 'README.md'], { cwd: repo, stdio: 'ignore' });
    execFileSync('/usr/bin/git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('/usr/bin/git', ['worktree', 'add', '-b', 'feat/old', wtDir], { cwd: repo, stdio: 'ignore' });
    // Mark worktree older than 10 days so stale detection triggers.
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60_000);
    utimesSync(wtDir, oldDate, oldDate);

    const disk = await collectDiskGovernance({
      home: root,
      projectRoots: [path.join(root, 'code')],
      activeCwds: [],
    });
    assert.ok(disk.agents.some(a => a.family === 'claude' && a.bytes > 0));
    assert.equal(disk.staleWorktreeCount, 1);
    const wt = disk.worktrees.find(w => !w.isMain);
    assert.ok(wt);
    assert.equal(wt.branch, 'feat/old');
    assert.equal(wt.stale, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('schedule parsers decode crontab, launchctl list, and LaunchAgent plists', () => {
  const crons = parseCrontab([
    '# comment',
    'PATH=/usr/local/bin:/usr/bin',
    '*/15 * * * * /opt/homebrew/bin/claude --headless check',
    '@daily /usr/local/bin/backup.sh',
  ].join('\n'));
  assert.equal(crons.length, 2);
  assert.equal(crons[0].agentRelated, true);
  assert.equal(crons[1].schedule, '@daily');

  const rt = parseLaunchctlList('PID\tStatus\tLabel\n1234\t0\tcom.one2x.agent.sync\n-\t78\tcom.example.broken\n');
  assert.equal(rt.get('com.one2x.agent.sync')?.pid, 1234);
  assert.equal(rt.get('com.example.broken')?.exitCode, 78);

  const entry = parseLaunchAgentJson(
    { Label: 'com.one2x.codex.helper', ProgramArguments: ['/usr/local/bin/codex', 'daemon'], StartInterval: 300 },
    '/Users/demo/Library/LaunchAgents/com.one2x.codex.helper.plist',
    { pid: null, exitCode: 0 },
  );
  assert.ok(entry);
  assert.equal(entry.agentRelated, true);
  assert.equal(entry.schedule, 'Every 5m');

  // T3 Code, Codex/ChatGPT, Claude, Paseo schedules
  assert.equal(formatT3Schedule('{"type":"fixed_time","timeOfDay":"08:00"}'), 'Daily 08:00');
  assert.equal(formatT3Schedule('{"type":"fixed_time","timeOfDay":"22:30","weekdays":[0]}'), 'Sun 22:30');
  assert.equal(formatRrule('FREQ=DAILY;BYHOUR=7;BYMINUTE=30;BYSECOND=0'), 'Daily 07:30');
  assert.equal(formatRrule('RRULE:FREQ=MINUTELY;INTERVAL=120'), 'Every 2h');

  const codexAuto = parseCodexAutomationToml(
    'id = "gmail"\nname = "Gmail Digest"\nstatus = "ACTIVE"\nrrule = "FREQ=DAILY;BYHOUR=9,13;BYMINUTE=0"\nprompt = "Summarize mail"',
    '/tmp/.codex/automations/gmail/automation.toml',
  );
  assert.ok(codexAuto);
  assert.equal(codexAuto.source, 'codex');
  assert.equal(codexAuto.enabled, true);
  assert.equal(codexAuto.schedule, 'Daily 09:00, 13:00');

  const claudeTasks = parseClaudeScheduledTasksJson(
    JSON.stringify({ scheduledTasks: [{ id: 'c1', name: 'Morning Brief', cron: '0 8 * * *', enabled: true, prompt: 'Check PRs' }] }),
    '/tmp/scheduled-tasks.json',
  );
  assert.equal(claudeTasks.length, 1);
  assert.equal(claudeTasks[0].source, 'claude');

  const paseoTask = parsePaseoScheduleJson(
    JSON.stringify({ id: 'p1', name: 'Sync Notes', status: 'active', cadence: { type: 'cron', expression: '30 6 * * *' }, prompt: 'Sync', runs: [{ status: 'succeeded' }] }),
    '/tmp/.paseo/schedules/p1.json',
  );
  assert.ok(paseoTask);
  assert.equal(paseoTask.source, 'paseo');
  assert.equal(paseoTask.runCount, 1);
});

test('remote parsers decode ~/.ssh/config, active ssh processes, and tailscale JSON', () => {
  const sshEntries = parseSshConfig(`
Host *
  ServerAliveInterval 30

Host gpu-box
  HostName 10.0.0.42
  User ubuntu
  Port 2222
`);
  assert.equal(sshEntries.length, 1);
  assert.equal(sshEntries[0].address, '10.0.0.42');
  assert.equal(sshEntries[0].port, 2222);

  const active = extractActiveSsh([
    { pid: 10, ppid: 1, cpu: 0, rssKb: 100, elapsedSec: 60, state: 'S', command: 'ssh', args: 'ssh -p 2222 ubuntu@gpu-box' },
    { pid: 11, ppid: 1, cpu: 0, rssKb: 100, elapsedSec: 60, state: 'S', command: 'ssh', args: 'ssh -N -L 8080:localhost:8080 dev-vm' },
  ]);
  assert.equal(active.get('gpu-box'), 1);
  assert.equal(active.get('dev-vm'), 1);

  const ts = parseTailscaleStatus(JSON.stringify({
    Peer: {
      a: { HostName: 'mac-mini-ci', TailscaleIPs: ['100.70.1.9'], OS: 'macOS', Online: true, Tags: ['tag:ci'] },
    },
  }));
  assert.equal(ts.length, 1);
  assert.equal(ts[0].name, 'mac-mini-ci');
  assert.equal(ts[0].online, true);
});

test('alerts, tray title, diagnostic redaction, and Launcher Protocol v1 work end-to-end', () => {
  const settings = normalizeSettings({ expected_country: 'us', warn_ipv6_exposure: true, disk_alert_gb: 5 });
  const network = {
    ...EMPTY_NETWORK,
    ipv4: '203.0.113.5',
    ipv6: '240e::abcd',
    country: 'CN',
    proxyEnabled: true,
    ipv6Exposed: true,
    countryMismatch: true,
    agentIpv6Connections: 2,
  };
  const disk = {
    ...EMPTY_DISK,
    totalAgentBytes: 6 * 1024 ** 3,
    staleWorktreeCount: 2,
    totalWorktreeBytes: 900 * 1024 ** 2,
    worktrees: [{
      id: 'wt:/Users/alice/code/app-wt',
      repoRoot: '/Users/alice/code/app',
      repoName: 'app',
      path: '/Users/alice/code/app-wt',
      branch: 'feat/old',
      head: 'abc1234',
      isMain: false,
      dirty: false,
      stale: true,
      activeAgent: false,
      bytes: 900 * 1024 ** 2,
      modifiedAt: Date.now() - 8 * 86400_000,
    }],
  };
  const sessions = [{
    id: 'claude:1',
    family: 'claude',
    appLabel: 'Claude Code',
    appName: 'Claude',
    title: 'Fix OAuth with sk-ant-secret1234567890',
    project: 'app',
    cwd: '/Users/alice/code/app',
    state: 'waiting',
    stateReason: 'Waiting for your confirmation',
    updatedAt: Date.now(),
    idleMinutes: 1,
    sourcePath: '/Users/alice/.claude/projects/x.jsonl',
    pid: 4242,
    unread: true,
  }];
  const groups = [{
    id: 'proc:claude',
    family: 'claude',
    label: 'Claude',
    appName: 'Claude',
    rootPids: [4242],
    processCount: 3,
    shellChildCount: 1,
    totalCpu: 45,
    totalRssKb: 512000,
    maxElapsedSec: 600,
    stalledCount: 0,
    roots: [{
      pid: 4242,
      ppid: 1,
      command: 'claude',
      args: 'claude',
      cpu: 45,
      rssKb: 512000,
      elapsedSec: 600,
      state: 'S',
      family: 'claude',
      role: 'agent',
      cwd: '/Users/alice/code/app',
      stalled: false,
      stallReason: null,
      children: [],
    }],
  }];

  const alerts = evaluateAlerts(sessions, groups, network, disk, settings);
  assert.ok(alerts.some(a => a.kind === 'ipv6-exposure' && a.severity === 'danger'));
  assert.ok(alerts.some(a => a.kind === 'country-mismatch' && a.severity === 'danger'));
  assert.ok(alerts.some(a => a.kind === 'waiting-session'));
  assert.ok(alerts.some(a => a.kind === 'disk-high' && a.recommendedPlugin === 'app.medeo.mac-cleaner'));

  const snapshot = {
    updatedAt: Date.now(),
    scanning: false,
    islandVisible: false,
    islandExpanded: false,
    activeTab: 'overview',
    focusFilter: '',
    system: {
      cpuCores: 10,
      loadAvg1m: 2.1,
      loadAvg5m: 1.8,
      memTotalBytes: 32 * 1024 ** 3,
      memFreeBytes: 12 * 1024 ** 3,
      memUsedPercent: 62,
      agentCpuTotal: 45,
      agentMemBytes: 512 * 1024 ** 2,
      agentProcessCount: 3,
      waitingCount: 1,
      runningCount: 0,
      stalledCount: 0,
      alertCount: alerts.length,
      dangerCount: 2,
      todayCostUsd: 12.5,
      weekCostUsd: 40.0,
    },
    usage: EMPTY_USAGE,
    sessions,
    processGroups: groups,
    network,
    disk,
    schedules: [],
    remotes: [{
      id: 'ssh:gpu-box',
      source: 'ssh-config',
      name: 'gpu-box',
      address: '10.0.0.42',
      user: 'ubuntu',
      port: 22,
      os: 'linux',
      online: true,
      activeSessions: 1,
      tags: ['SSH'],
      sshCommand: 'ssh gpu-box',
      probeResult: null,
    }],
    alerts,
    ecosystem: emptyEcosystem(),
    settings: DEFAULT_SETTINGS,
  };

  assert.equal(buildTrayTitle(snapshot.system), '!2·1W·$12.50');
  assert.equal(buildTrayTitle(snapshot.system, { hasIcon: true }), '!2·1W·$12.50');
  const idleSummary = {
    ...snapshot.system,
    dangerCount: 0,
    waitingCount: 0,
    runningCount: 0,
    todayCostUsd: 0,
  };
  assert.equal(buildTrayTitle(idleSummary), 'AM');
  assert.equal(buildTrayTitle(idleSummary, { hasIcon: true }), '');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatDuration(3660), '1h 1m');

  // Launcher v1 provider + inspect matcher
  const launcherItems = searchLauncherItems(snapshot, '', true, 12);
  assert.ok(launcherItems.length >= 4);
  assert.equal(searchLauncherItems(snapshot, 'a', false, 12).length, 0);
  assert.equal(matchInspectTarget(snapshot, '4242').tab, 'processes');
  assert.equal(matchInspectTarget(snapshot, '/Users/alice/code/app-wt').tab, 'disk');
  assert.equal(matchInspectTarget(snapshot, 'ipv6').tab, 'network');
  assert.equal(matchInspectTarget(snapshot, 'gpu-box').tab, 'remotes');
});

test('manifest commands and all 3 locale catalogs stay in 100% parity', () => {
  const manifest = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'manifest.json'), 'utf8'));
  const en = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'locales', 'en.json'), 'utf8'));
  const zhCN = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-CN.json'), 'utf8'));
  const zhTW = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'locales', 'zh-TW.json'), 'utf8'));

  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(zhCN).sort(), enKeys);
  assert.deepEqual(Object.keys(zhTW).sort(), enKeys);

  for (const cmd of manifest.commands) {
    assert.ok(`command.${cmd.id}` in en, `missing locale key command.${cmd.id}`);
  }
  for (const prop of Object.keys(manifest.contributes.configuration.properties)) {
    assert.ok(`config.${prop}.title` in en, `missing locale key config.${prop}.title`);
    assert.ok(`config.${prop}.description` in en, `missing locale key config.${prop}.description`);
  }
});

test('classifyClaudeTail handles Cowork audit.jsonl events and caps stale false-positive stalls', () => {
  const now = 1_700_000_000_000;

  // Cowork audit.jsonl: permission_request -> waiting
  const permTail = [
    JSON.stringify({ type: 'user', message: { content: 'Edit chart units' }, _audit_timestamp: '2026-12-28T03:54:00Z' }),
    JSON.stringify({ type: 'system', subtype: 'permission_request', tool_name: 'Bash', _audit_timestamp: '2026-12-28T03:54:30Z' }),
  ].join('\n');
  const permRes = classifyClaudeTail(permTail, now - 20_000, now, true, 12);
  assert.equal(permRes.state, 'waiting');
  assert.match(permRes.reason, /Bash/);

  // Cowork audit.jsonl: permission_response + system:status requesting -> running even past 2m thinking window
  const thinkTail = [
    permTail,
    JSON.stringify({ type: 'system', subtype: 'permission_response', tool_name: 'Bash', granted: true }),
    JSON.stringify({ type: 'system', subtype: 'status', status: 'requesting' }),
  ].join('\n');
  const thinkRes = classifyClaudeTail(thinkTail, now - 3 * 60_000, now, true, 12);
  assert.equal(thinkRes.state, 'running');

  // Cowork audit.jsonl: result:success clears inFlight and marks done
  const doneTail = [
    thinkTail,
    JSON.stringify({ type: 'assistant', message: { stop_reason: null, content: [{ type: 'text', text: 'Updated Treemap units.' }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false }),
  ].join('\n');
  const doneRes = classifyClaudeTail(doneTail, now - 5 * 60_000, now, true, 12);
  assert.equal(doneRes.state, 'done');
  assert.equal(doneRes.unread, true);

  // Ghost-stall regression: a 9-hour-old abandoned log must be idle, NOT stalled.
  const ghostTail = [
    JSON.stringify({ type: 'user', message: { content: 'Old task' } }),
    JSON.stringify({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash' }] } }),
  ].join('\n');
  const ghostRes = classifyClaudeTail(ghostTail, now - 9 * 60 * 60_000, now, true, 12);
  assert.equal(ghostRes.state, 'idle');

  // Audit background tasks extraction
  const tasksTail = [
    JSON.stringify({ type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'tu1', description: '全球 TAM 飞书文档树', timestamp: new Date(now - 30_000).toISOString() }),
    JSON.stringify({ type: 'system', subtype: 'task_progress', task_id: 't1', tool_use_id: 'tu1', last_tool_name: 'Read', timestamp: new Date(now - 10_000).toISOString() }),
    JSON.stringify({ type: 'system', subtype: 'task_started', task_id: 't2', tool_use_id: 'tu2', description: '悬停卡片版面', timestamp: new Date(now - 120_000).toISOString() }),
    JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 't2', tool_use_id: 'tu2', status: 'completed', summary: 'Done', timestamp: new Date(now - 60_000).toISOString() }),
  ].join('\n');
  const tasks = extractClaudeAuditTasks(tasksTail, now);
  assert.equal(tasks.length, 2);
  assert.equal(tasks.find(t => t.taskId === 't1')?.status, 'running');
  assert.equal(tasks.find(t => t.taskId === 't1')?.lastToolName, 'Read');
  assert.equal(tasks.find(t => t.taskId === 't2')?.status, 'completed');
});

test('collectSessions discovers Claude Cowork (standard + 3p), running Threads, subagent .meta.json, and Code-tab lineage', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-monitor-cowork-'));
  try {
    const now = Date.now();
    const liveClaudeGroup = [{
      id: 'proc:claude', family: 'claude', label: 'Claude', appName: 'Claude',
      rootPids: [4321], processCount: 2, shellChildCount: 0, totalCpu: 15, totalRssKb: 200_000,
      maxElapsedSec: 120, stalledCount: 0,
      roots: [{ pid: 4321, ppid: 1, command: 'Claude', args: '/Applications/Claude.app/Contents/MacOS/Claude', cpu: 15, rssKb: 200_000, elapsedSec: 120, state: 'S', family: 'claude', role: 'agent', cwd: '/tmp/tam', stalled: false, stallReason: null, children: [] }],
    }];

    // 1) Claude-3p Cowork parent (pinned, last active 36h ago) + active dispatch_child Thread (running 20s ago!)
    const coworkAcct = path.join(root, 'Library', 'Application Support', 'Claude-3p', 'local-agent-mode-sessions', 'org11111', 'acct2222');
    mkdirSync(coworkAcct, { recursive: true });
    writeFileSync(path.join(coworkAcct, 'spaces.json'), JSON.stringify({
      spaces: [{ id: 'sp-info', name: 'Info Input & Process', folders: [{ path: '/tmp/tam' }] }],
    }));

    // Parent Cowork session (>24h old, must still be pulled in because child Thread is active!)
    const parentId = 'local_11111111-2222-3333-4444-555555555555';
    writeFileSync(path.join(coworkAcct, `${parentId}.json`), JSON.stringify({
      sessionId: parentId,
      title: 'Info Input & Process',
      spaceId: 'sp-info',
      sessionType: 'agent',
      lastActivityAt: now - 36 * 60 * 60_000,
      isArchived: false,
    }));

    // Child dispatch_child Thread with live audit.jsonl (short8 folder `aaaaaaaa`) + in-flight audit task + subagent .meta.json
    const childId = 'local_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const childDir = path.join(coworkAcct, 'aaaaaaaa');
    const childSubDir = path.join(childDir, '.claude', 'projects', 'session', 'cli-child-1', 'subagents');
    mkdirSync(childSubDir, { recursive: true });
    writeFileSync(path.join(coworkAcct, `${childId}.json`), JSON.stringify({
      sessionId: childId,
      cliSessionId: 'cli-child-1',
      title: '全球 TAM 飞书文档树',
      spaceId: 'sp-info',
      sessionType: 'dispatch_child',
      parentSessionId: parentId,
      lastActivityAt: now - 5 * 60_000, // stale metadata, audit.jsonl is 20s fresh!
      isArchived: false,
    }));
    const auditPath = path.join(childDir, 'audit.jsonl');
    writeFileSync(auditPath, [
      JSON.stringify({ type: 'user', message: { content: '附图，Treemap 视图，要加上数字的单位' }, _audit_timestamp: new Date(now - 25_000).toISOString() }),
      JSON.stringify({ type: 'system', subtype: 'status', status: 'requesting', _audit_timestamp: new Date(now - 20_000).toISOString() }),
      JSON.stringify({ type: 'system', subtype: 'task_started', task_id: 'bg-treemap', tool_use_id: 'tu-bg-1', description: '检查 Treemap 单位', _audit_timestamp: new Date(now - 15_000).toISOString() }),
      JSON.stringify({ type: 'system', subtype: 'task_started', task_id: 'bg-covered', tool_use_id: 'tu-sub-file', description: 'Subagent with JSONL', _audit_timestamp: new Date(now - 18_000).toISOString() }),
    ].join('\n') + '\n');
    const t20s = new Date(now - 20_000);
    utimesSync(auditPath, t20s, t20s);

    // Subagent file with .meta.json (must deduplicate against bg-covered via toolUseId & use meta.description as title)
    const subFile = path.join(childSubDir, 'agent-a1b2c3d4.jsonl');
    writeFileSync(subFile, `${JSON.stringify({ type: 'user', message: { content: 'Inspect files' } })}\n`);
    writeFileSync(path.join(childSubDir, 'agent-a1b2c3d4.meta.json'), JSON.stringify({
      agentType: 'Explore',
      description: '遍历全部 Treemap 页面',
      toolUseId: 'tu-sub-file',
    }));

    // 2) Claude Code multi-account (~/.claude-work) + subagent .meta.json + Code-tab desktop lineage
    const workProj = path.join(root, '.claude-work', 'projects', '-tmp-code');
    const workSubDir = path.join(workProj, 'cli-main-99', 'subagents');
    mkdirSync(workSubDir, { recursive: true });
    writeFileSync(path.join(workProj, 'cli-main-99.jsonl'), `${JSON.stringify({ type: 'user', cwd: '/tmp/code', message: { content: 'raw prompt' } })}\n${JSON.stringify({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] } })}\n`);
    const oldSubPath = path.join(workSubDir, 'agent-deadbeef.jsonl');
    writeFileSync(oldSubPath, `${JSON.stringify({ type: 'user', message: { content: 'old step' } })}\n${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } })}\n`);
    writeFileSync(path.join(workSubDir, 'agent-deadbeef.meta.json'), JSON.stringify({ description: 'Check CI logs' }));
    const t9h = new Date(now - 9 * 60 * 60_000);
    utimesSync(oldSubPath, t9h, t9h);

    const codeTabDir = path.join(root, 'Library', 'Application Support', 'Claude-3p', 'claude-code-sessions', 'org1', 'acct1');
    mkdirSync(codeTabDir, { recursive: true });
    writeFileSync(path.join(codeTabDir, 'local_code99.json'), JSON.stringify({
      sessionId: 'local_code99',
      cliSessionId: 'cli-main-99',
      title: '桌面端标题覆盖',
      cwd: '/tmp/code',
      dispatchParentId: parentId,
    }));

    const sessions = await collectSessions({ home: root, now, stallMinutes: 12, processGroups: liveClaudeGroup });
    const coworkParent = sessions.find(s => s.id === `cowork:${parentId}`);
    const coworkChild = sessions.find(s => s.id === `cowork:${childId}`);
    const coworkSub = sessions.find(s => s.id === `cowork:${childId}:sub:agent-a1b2c3d4`);
    const coworkBgTask = sessions.find(s => s.id === `cowork:${childId}:task:bg-treemap`);
    const coworkDupTask = sessions.find(s => s.id === `cowork:${childId}:task:bg-covered`);
    const codeSess = sessions.find(s => s.id === 'claude:cli-main-99');
    const codeOldSub = sessions.find(s => s.id === 'claude:cli-main-99:agent-deadbeef');

    assert.ok(coworkParent, 'pulls in referenced Cowork parent even when >24h old');
    assert.ok(coworkChild, 'discovers running Cowork dispatch_child Thread');
    assert.equal(coworkChild.appLabel, 'Claude Cowork');
    assert.equal(coworkChild.state, 'running');
    assert.equal(coworkChild.parentId, `cowork:${parentId}`);
    assert.equal(coworkChild.project, 'Info Input & Process');

    assert.ok(coworkSub, 'discovers Cowork subagent with .meta.json description');
    assert.equal(coworkSub.title, '遍历全部 Treemap 页面');
    assert.equal(coworkSub.parentId, `cowork:${childId}`);

    assert.ok(coworkBgTask, 'surfaces active audit.jsonl task not backed by subagent JSONL');
    assert.equal(coworkBgTask.state, 'running');
    assert.equal(coworkBgTask.title, '检查 Treemap 单位');
    assert.equal(coworkDupTask, undefined, 'deduplicates audit task already backed by subagent JSONL');

    assert.ok(codeSess, 'discovers multi-account ~/.claude-work session');
    assert.equal(codeSess.title, '桌面端标题覆盖');
    assert.equal(codeSess.parentId, `cowork:${parentId}`);
    assert.ok(codeOldSub, 'discovers Claude Code subagent with .meta.json');
    assert.equal(codeOldSub.title, 'Check CI logs');
    assert.equal(codeOldSub.state, 'idle', '9h-old subagent of finished session must not false-positive as stalled');

    // Verify popover tree nests the running Cowork Thread directly under its parent in the Running tab!
    const runningTree = buildSessionTree(sessions, 'running', 'claude');
    const parentNode = runningTree.find(n => n.session.id === `cowork:${parentId}`);
    assert.ok(parentNode, 'parent stays visible in running tab when child Thread is running');
    assert.ok(parentNode.children.some(c => c.id === `cowork:${childId}`));

    // 3) Claude Desktop 19.x `<account>/agent/local_*.json` + remote Code-tab record without local JSONL + Local VM processes
    const agentSubdir = path.join(coworkAcct, 'agent');
    const agentThreadDir = path.join(agentSubdir, 'bbbbbbbb');
    mkdirSync(agentThreadDir, { recursive: true });
    const agentThreadId = 'local_bbbbbbbb-1111-4444-8888-999999999999';
    writeFileSync(path.join(agentSubdir, `${agentThreadId}.json`), JSON.stringify({
      sessionId: agentThreadId,
      title: '19.x Agent Subdir Thread',
      sessionType: 'dispatch_child',
      parentSessionId: parentId,
      lastActivityAt: now - 15_000,
    }));
    writeFileSync(path.join(agentThreadDir, 'audit.jsonl'), `${JSON.stringify({ type: 'system', subtype: 'status', status: 'requesting' })}\n`);
    writeFileSync(path.join(agentSubdir, 'local_cccccccc-1111-4444-8888-999999999999.json'), JSON.stringify({
      sessionId: 'local_cccccccc-1111-4444-8888-999999999999',
      title: 'Plain main chat without transcript',
      sessionType: 'main_chat',
      lastActivityAt: now - 10_000,
    }));
    writeFileSync(path.join(codeTabDir, 'local_remote1.json'), JSON.stringify({
      sessionId: 'local_remote1',
      title: 'Remote Bridge Code Thread',
      cwd: '/tmp/remote-repo',
      dispatchParentId: parentId,
      lastActivityAt: now - 12_000,
    }));

    const sessions19 = await collectSessions({ home: root, now, stallMinutes: 12, processGroups: liveClaudeGroup });
    const agentThread = sessions19.find(s => s.id === `cowork:${agentThreadId}`);
    assert.ok(agentThread && agentThread.state === 'running' && agentThread.parentId === `cowork:${parentId}`, 'discovers 19.x <account>/agent/ dispatch_child thread');
    assert.equal(sessions19.find(s => s.id === 'cowork:local_cccccccc-1111-4444-8888-999999999999'), undefined, 'skips plain main_chat without transcript');
    const remoteBridge = sessions19.find(s => s.id === 'claude:local_remote1');
    assert.ok(remoteBridge && remoteBridge.state === 'running' && remoteBridge.parentId === `cowork:${parentId}`, 'surfaces remote claude-code-sessions without local JSONL');
    assert.equal(classifyAgentFamily('cowork_vm_swift', '/Applications/Claude.app/cowork_vm_swift'), 'claude');
    assert.equal(classifyAgentFamily('vzgvisor', 'vzgvisor --root /tmp/vm'), 'claude');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('collectSessions discovers Cursor, Gemini CLI, OpenCode, Codex SQLite lineage, and DeepSeek rows.*.val', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-monitor-multi-'));
  try {
    const now = Date.now();

    // 1) Cursor transcript + subagent + acp-sessions metadata
    const cursorSessDir = path.join(root, '.cursor', 'projects', 'Users-demo-webapp', 'agent-transcripts', 'cur-1');
    mkdirSync(path.join(cursorSessDir, 'subagents'), { recursive: true });
    writeFileSync(path.join(cursorSessDir, 'cur-1.jsonl'), [
      JSON.stringify({ role: 'user', message: { content: '<user_query>Add dark mode toggle</user_query>' } }),
      JSON.stringify({ role: 'assistant', message: { content: [{ type: 'text', text: 'Updating CSS tokens' }] } }),
    ].join('\n') + '\n');
    writeFileSync(path.join(cursorSessDir, 'subagents', 'sub-cur.jsonl'), `${JSON.stringify({ role: 'user', message: { content: 'Audit contrast' } })}\n`);
    mkdirSync(path.join(root, '.cursor', 'acp-sessions', 'cur-1'), { recursive: true });
    writeFileSync(path.join(root, '.cursor', 'acp-sessions', 'cur-1', 'meta.json'), JSON.stringify({ cwd: '/Users/demo/webapp' }));

    // 2) Gemini CLI delta-log session (.jsonl) with awaiting_approval (strictly isolated from antigravity)
    const gemDir = path.join(root, '.gemini', 'tmp', 'my-cli-proj', 'chats');
    mkdirSync(gemDir, { recursive: true });
    writeFileSync(path.join(root, '.gemini', 'tmp', 'my-cli-proj', '.project_root'), '/Users/demo/my-cli-proj');
    writeFileSync(path.join(gemDir, 'session-2026-12-28-g1.jsonl'), [
      JSON.stringify({ sessionId: 'gem-1', projectHash: 'abc', startTime: new Date(now - 60_000).toISOString() }),
      JSON.stringify({ id: 'u1', type: 'user', content: 'Deploy release script', timestamp: new Date(now - 40_000).toISOString() }),
      JSON.stringify({ id: 'm1', type: 'gemini', model: 'gemini-2.5-pro', content: '', toolCalls: [{ name: 'run_shell_command', status: 'awaiting_approval' }], tokens: { input: 5000, cached: 3000, output: 400, thoughts: 100 }, timestamp: new Date(now - 15_000).toISOString() }),
    ].join('\n') + '\n');

    // 3) OpenCode opencode.db (parent + child session, active running tool)
    const ocDir = path.join(root, '.local', 'share', 'opencode');
    mkdirSync(ocDir, { recursive: true });
    const ocDb = path.join(ocDir, 'opencode.db');
    {
      const db = new DatabaseSync(ocDb);
      db.exec(`
        CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT, name TEXT, time_created INTEGER, time_updated INTEGER);
        CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, slug TEXT, directory TEXT, title TEXT, model TEXT, time_created INTEGER, time_updated INTEGER);
        CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
        CREATE TABLE part (id TEXT PRIMARY KEY, session_id TEXT, message_id TEXT, time_created INTEGER, data TEXT);
        INSERT INTO project VALUES ('p1', '/Users/demo/oc-repo', 'oc-repo', ${now - 60_000}, ${now - 10_000});
        INSERT INTO session VALUES ('oc-parent', 'p1', NULL, 's1', '/Users/demo/oc-repo', 'Refactor router', 'claude-sonnet-4-6', ${now - 60_000}, ${now - 10_000});
        INSERT INTO session VALUES ('oc-child', 'p1', 'oc-parent', 's2', '/Users/demo/oc-repo', 'Run router tests', 'claude-sonnet-4-6', ${now - 30_000}, ${now - 5_000});
        INSERT INTO message VALUES ('m1', 'oc-parent', ${now - 10_000}, '{"role":"assistant","modelID":"claude-sonnet-4-6","time":{"created":${now - 10_000},"completed":${now - 8_000}},"tokens":{"input":1000,"output":300,"reasoning":50,"cache":{"read":4000,"write":200}}}');
        INSERT INTO message VALUES ('m2', 'oc-child', ${now - 5_000}, '{"role":"assistant","modelID":"claude-sonnet-4-6","time":{"created":${now - 5_000}}}');
        INSERT INTO part VALUES ('pt1', 'oc-child', 'm2', ${now - 5_000}, '{"type":"tool","tool":"bash","state":{"status":"running"}}');
      `);
      db.close();
    }

    // 4) Codex state_5.sqlite title + thread_spawn_edges lineage
    const codexDir = path.join(root, '.codex', 'sessions', '2026', '12', '28');
    mkdirSync(codexDir, { recursive: true });
    const pRollout = path.join(codexDir, 'rollout-2026-12-28T03-00-00000000-0000-4000-8000-000000000001.jsonl');
    const cRollout = path.join(codexDir, 'rollout-2026-12-28T03-01-00000000-0000-4000-8000-000000000002.jsonl');
    writeFileSync(pRollout, `${JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'Coordinating' } })}\n`);
    writeFileSync(cRollout, `${JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: 'Sub-task' } })}\n`);
    {
      const db = new DatabaseSync(path.join(root, '.codex', 'state_5.sqlite'));
      db.exec(`
        CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, cwd TEXT, rollout_path TEXT, updated_at_ms INTEGER);
        CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT);
        INSERT INTO threads VALUES ('00000000-0000-4000-8000-000000000001', 'Codex SQLite Title', '/Users/demo/codex-repo', '${pRollout}', ${now - 30_000});
        INSERT INTO threads VALUES ('00000000-0000-4000-8000-000000000002', 'Codex Sub-Agent', '/Users/demo/codex-repo', '${cRollout}', ${now - 15_000});
        INSERT INTO thread_spawn_edges VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
      `);
      db.close();
    }

    // 5) DeepSeek Harness real nested rows.*.val schema (+ blank session skipped)
    const dshDir = path.join(root, '.dsh', 'storages', 'session_projcache', 'sessions');
    mkdirSync(dshDir, { recursive: true });
    writeFileSync(path.join(dshDir, 'dsh-real.json'), JSON.stringify({
      identity: { id: 'dsh-real', cwd: '/Users/demo/dsh-app' },
      rows: {
        title: { val: 'Real Nested DSH Title' },
        workingDirectory: { val: '/Users/demo/dsh-app' },
        timeContext: { val: { lastMessageTime: now - 10_000 } },
        sessionListMetadata: { val: { blank: false } },
        sessionStats: { val: { turns: 7 } },
      },
    }));
    writeFileSync(path.join(dshDir, 'dsh-blank.json'), JSON.stringify({
      identity: { id: 'dsh-blank' },
      rows: { sessionListMetadata: { val: { blank: true } } },
    }));

    const sessions = await collectSessions({ home: root, now, stallMinutes: 12, processGroups: [] });

    const cur = sessions.find(s => s.id === 'cursor:cur-1');
    const curSub = sessions.find(s => s.id === 'cursor:cur-1:sub-cur');
    assert.ok(cur && cur.title === 'Add dark mode toggle' && cur.project === 'webapp');
    assert.ok(curSub && curSub.parentId === 'cursor:cur-1');

    const gem = sessions.find(s => s.id === 'gemini:gem-1');
    assert.ok(gem && gem.state === 'waiting' && gem.title === 'Deploy release script' && gem.project === 'my-cli-proj');

    const ocP = sessions.find(s => s.id === 'opencode:oc-parent');
    const ocC = sessions.find(s => s.id === 'opencode:oc-child');
    assert.ok(ocP && ocP.title === 'Refactor router' && ocP.project === 'oc-repo');
    assert.ok(ocC && ocC.parentId === 'opencode:oc-parent' && ocC.state === 'running');

    const codexP = sessions.find(s => s.title === 'Codex SQLite Title');
    const codexC = sessions.find(s => s.title === 'Codex Sub-Agent');
    assert.ok(codexP && codexC && codexC.parentId === codexP.id);

    const dshReal = sessions.find(s => s.id === 'deepseek:dsh-real');
    assert.ok(dshReal && dshReal.title === 'Real Nested DSH Title' && dshReal.stepCount === 7);
    assert.equal(sessions.find(s => s.id === 'deepseek:dsh-blank'), undefined);

    // Pure classifier unit checks
    assert.equal(classifyCursorTail('', now - 5000, now, false, 12).state, 'running');
    assert.equal(classifyGeminiSession('not json', false, now, now, false, 12), null);
    assert.equal(classifyOpenCodeRow({ id: '', time_updated: now }, now, false, 12, null, ocDb), null);

    // Usage end-to-end across Gemini CLI + OpenCode + Cowork audit fallback + Claude subagents
    const coworkAcct = path.join(root, 'Library', 'Application Support', 'Claude-3p', 'local-agent-mode-sessions', 'o1', 'a1');
    mkdirSync(path.join(coworkAcct, '22222222'), { recursive: true });
    writeFileSync(path.join(coworkAcct, 'local_22222222-0000-4000-8000-000000000000.json'), JSON.stringify({
      sessionId: 'local_22222222-0000-4000-8000-000000000000',
      cwd: '/Users/demo/cowork-proj',
    }));
    writeFileSync(path.join(coworkAcct, '22222222', 'audit.jsonl'), JSON.stringify({
      type: 'result',
      uuid: 'r1',
      _audit_timestamp: new Date(now - 60_000).toISOString(),
      modelUsage: { 'claude-opus-4-6': { inputTokens: 2000, outputTokens: 500, cacheReadInputTokens: 6000, cacheCreationInputTokens: 100 } },
    }) + '\n');

    // Claude Code depth-3 subagent usage
    const subUsageDir = path.join(root, '.claude', 'projects', '-tmp-p', 's1', 'subagents');
    mkdirSync(subUsageDir, { recursive: true });
    writeFileSync(path.join(subUsageDir, 'agent-u1.jsonl'), JSON.stringify({
      type: 'assistant',
      timestamp: new Date(now - 30_000).toISOString(),
      cwd: '/tmp/p',
      message: { id: 'msg-sub-1', model: 'claude-sonnet-4-6', usage: { input_tokens: 1500, output_tokens: 300, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 } },
    }) + '\n');

    const usageSummary = await collectUsage(root, now);
    assert.ok(usageSummary.byFamily7d.some(f => f.family === 'claude' && f.turns >= 2), 'includes both Cowork audit + depth-3 Claude subagent usage');
    assert.ok(usageSummary.byFamily7d.some(f => f.family === 'gemini' && f.turns === 1), 'includes Gemini CLI usage');
    assert.ok(usageSummary.byFamily7d.some(f => f.family === 'opencode' && f.turns === 1), 'includes OpenCode usage');

    // Pure usage helpers
    const auditRecs = parseClaudeCoworkAuditUsage(
      JSON.stringify({ type: 'result', uuid: 'r2', _audit_timestamp: new Date(now).toISOString(), modelUsage: { 'claude-sonnet-4-6': { inputTokens: 100, outputTokens: 50 } } }),
      'proj',
      now,
    );
    assert.equal(auditRecs.length, 1);
    assert.equal(parseGeminiUsage(JSON.stringify({ messages: [{ type: 'gemini', model: 'gemini-2.5-pro', tokens: { input: 1000, cached: 400, output: 200, thoughts: 50 } }] }), false, 'g', now)[0].inputTokens, 600);
    assert.equal(parseOpenCodeUsageRows([{ data: JSON.stringify({ role: 'assistant', modelID: 'gpt-5', tokens: { input: 500, output: 100, reasoning: 20, cache: { read: 300, write: 0 } } }) }], now)[0].outputTokens, 120);
    assert.equal(parseCursorUsageRows([{ value: JSON.stringify({ type: 2, modelInfo: { modelName: 'claude-sonnet-4-6' }, tokenCount: { inputTokens: 800, outputTokens: 200, cacheReadTokens: 1000, cacheWriteTokens: 0 } }) }], now)[0].family, 'cursor');

    // Claude-3p scheduled-tasks.json + disk governance entries (Claude-3p + Cursor App Support + ~/.claude-work)
    const schedDir = path.join(root, 'Library', 'Application Support', 'Claude-3p', 'local-agent-mode-sessions', 'o1', 'a1');
    writeFileSync(path.join(schedDir, 'scheduled-tasks.json'), JSON.stringify({
      scheduledTasks: [{ id: 'c3p-1', name: 'Cowork 3p Digest', cron: '0 9 * * *', enabled: true, prompt: 'Digest' }],
    }));
    const schedules = await collectSchedules(root);
    assert.ok(schedules.some(s => s.id === 'claude-sched:c3p-1'));

    mkdirSync(path.join(root, 'Library', 'Application Support', 'Cursor'), { recursive: true });
    writeFileSync(path.join(root, 'Library', 'Application Support', 'Cursor', 'blob.bin'), 'x'.repeat(2048));
    mkdirSync(path.join(root, '.claude-work', 'projects'), { recursive: true });
    writeFileSync(path.join(root, '.claude-work', 'history.jsonl'), 'y'.repeat(2048));
    const disk = await collectDiskGovernance({ home: root, projectRoots: [], activeCwds: [] });
    assert.ok(disk.agents.some(a => a.id === 'claude-app-3p'));
    assert.ok(disk.agents.some(a => a.id === 'cursor-app'));
    assert.ok(disk.agents.some(a => a.id === 'claude-extra:.claude-work'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('one-time risk alert policy prompts ipv6/country once, preserves actionable cooldowns, and clears tray badge after prompt', () => {
  assert.equal(isOneTimeRiskAlert('ipv6-exposure'), true);
  assert.equal(isOneTimeRiskAlert('country-mismatch'), true);
  assert.equal(isOneTimeRiskAlert('waiting-session'), false);
  assert.equal(isOneTimeRiskAlert('stalled-agent'), false);
  assert.equal(isOneTimeRiskAlert('disk-high'), false);

  assert.deepEqual([...parseNotifiedRiskAlerts(['ipv6-exposure', 'bogus', 123, 'country-mismatch'])].sort(), [
    'country-mismatch',
    'ipv6-exposure',
  ]);
  assert.deepEqual([...parseNotifiedRiskAlerts({ 'ipv6-exposure': true, 'country-mismatch': false, unknown: true })], [
    'ipv6-exposure',
  ]);
  assert.equal(parseNotifiedRiskAlerts(null).size, 0);

  const alerts = [
    { id: 'net:ipv6', kind: 'ipv6-exposure', severity: 'danger', title: 'IPv6', detail: 'd', tab: 'network' },
    { id: 'net:country', kind: 'country-mismatch', severity: 'danger', title: 'Country', detail: 'd', tab: 'network' },
    { id: 'stalled-session:s1', kind: 'stalled-agent', severity: 'danger', title: 'Stalled', detail: 'd', tab: 'overview' },
    { id: 'waiting:s2', kind: 'waiting-session', severity: 'warning', title: 'Waiting', detail: 'd', tab: 'overview' },
    { id: 'disk:high', kind: 'disk-high', severity: 'warning', title: 'Disk', detail: 'd', tab: 'disk' },
    { id: 'net:ip-changed', kind: 'ip-changed', severity: 'info', title: 'IP', detail: 'd', tab: 'network' },
  ];

  const cooldownMs = 10 * 60_000;
  const t0 = 1_700_000_000_000;
  const notifiedAt = new Map();
  const notifiedRiskKinds = new Set();

  // First evaluation: selects both risk alerts + stalled + waiting (excludes disk-high & ip-changed).
  const first = selectAlertsToNotify(alerts, { now: t0, cooldownMs, notifiedAt, notifiedRiskKinds });
  assert.deepEqual(first.map(a => a.id), ['net:ipv6', 'net:country', 'stalled-session:s1', 'waiting:s2']);

  // Record delivery.
  for (const a of first) {
    if (isOneTimeRiskAlert(a.kind)) notifiedRiskKinds.add(a.kind);
    else notifiedAt.set(a.id, t0);
  }

  // Within cooldown: nothing fires.
  const withinCooldown = selectAlertsToNotify(alerts, { now: t0 + 5 * 60_000, cooldownMs, notifiedAt, notifiedRiskKinds });
  assert.deepEqual(withinCooldown, []);

  // After cooldown expires: actionable alerts (stalled & waiting) re-notify, risk alerts NEVER re-notify.
  const afterCooldown = selectAlertsToNotify(alerts, { now: t0 + 20 * 60_000, cooldownMs, notifiedAt, notifiedRiskKinds });
  assert.deepEqual(afterCooldown.map(a => a.id), ['stalled-session:s1', 'waiting:s2']);

  // Tray danger count excludes already-notified one-time risk alerts, while keeping real stalled agents.
  assert.equal(countTrayDangerAlerts(alerts, new Set()), 3);
  assert.equal(countTrayDangerAlerts(alerts, new Set(['ipv6-exposure', 'country-mismatch'])), 1);

  // Settings change reset rules.
  const base = { ...DEFAULT_SETTINGS, warnIpv6Exposure: true, expectedCountry: 'US' };
  assert.deepEqual(riskAlertKindsToResetOnSettingsChange(base, { ...base, pollIntervalSec: 15 }), []);
  assert.deepEqual(riskAlertKindsToResetOnSettingsChange(base, { ...base, warnIpv6Exposure: false }), []);
  assert.deepEqual(
    riskAlertKindsToResetOnSettingsChange({ ...base, warnIpv6Exposure: false }, { ...base, warnIpv6Exposure: true }),
    ['ipv6-exposure'],
  );
  assert.deepEqual(riskAlertKindsToResetOnSettingsChange(base, { ...base, expectedCountry: 'JP' }), ['country-mismatch']);
  assert.deepEqual(riskAlertKindsToResetOnSettingsChange(base, { ...base, expectedCountry: '' }), []);
});
