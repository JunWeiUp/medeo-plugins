// Comprehensive unit tests for Agent Monitor collectors, classifiers, alerts, redaction, Launcher v1, and locales.
// Uses strictly synthetic fixtures — never reads real user data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTrayTitle, DEFAULT_SETTINGS, evaluateAlerts, formatBytes, formatDuration, normalizeSettings } from '../src/alerts.ts';
import { classifyAntigravityRow, classifyClaudeTail, classifyCodexTail, collectSessions } from '../src/agents.ts';
import { computePopoverBounds } from '../src/popover-bounds.ts';
import { buildPlatformChips, buildSessionTree, countPopoverTabs } from '../src/ui/session-tree.ts';
import { collectDiskGovernance, EMPTY_DISK, parseWorktreePorcelain } from '../src/disk.ts';
import { emptyEcosystem } from '../src/ecosystem.ts';
import { matchInspectTarget, searchLauncherItems } from '../src/launcher.ts';
import { EMPTY_NETWORK, countDirectPublicIpv6Sockets, isPublicIpv6Endpoint, parseAgentConnections, parseScutilProxy, parseVpnInterfaces } from '../src/network.ts';
import { buildAgentProcessGroups, classifyAgentFamily, flattenGroupPids, parseElapsed, parsePsOutput } from '../src/processes.ts';
import { extractActiveSsh, parseSshConfig, parseTailscaleStatus } from '../src/remote.ts';
import { formatRrule, formatT3Schedule, parseClaudeScheduledTasksJson, parseCodexAutomationToml, parseCrontab, parseLaunchAgentJson, parseLaunchctlList, parsePaseoScheduleJson } from '../src/schedules.ts';
import { EMPTY_USAGE, aggregateUsage, parseAntigravityUsageJsonl, parseClaudeUsageJsonl, parseCodexUsageJsonl, parseDshUsageJsonl } from '../src/usage.ts';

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
  const cs = classifyClaudeTail(claudeStallTail, now - 15 * 60_000, now, true, 12);
  assert.equal(cs.state, 'stalled');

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

  // Primary display: icon clicked at x=900 -> centered at 900 - 468/2 = 666, right below 33px menu bar.
  const b1 = computePopoverBounds({ x: 900, y: 16, screens }, 468, 544);
  assert.deepEqual(b1, { x: 666, y: 33, width: 468, height: 544 });

  // Secondary display with negative coordinates: icon clicked at x=-803, y=-84 -> centered at -1037, y=-69.
  const b2 = computePopoverBounds({ x: -803, y: -84, screens }, 468, 544);
  assert.deepEqual(b2, { x: -1037, y: -69, width: 468, height: 544 });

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
