// Codex and Claude rules against a synthetic home with real git worktrees.
// Run: node --test plugins/mac-cleaner/tests/agents.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, symlinkSync, realpathSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scan } from '../src/scan.ts';
import { clean } from '../src/clean.ts';
import { git } from '../src/agents.ts';

const DAY = 86_400_000, now = Date.now();
const day = (ms, sep = '/') => { const d = new Date(ms); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(sep); };
const plist = (id, build) => `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleVersion</key><string>${build}</string></dict></plist>`;

function home() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mac-cleaner-agents-')));
  const file = (rel, text = 'x'.repeat(5000), ageDays = 0) => {
    const p = path.join(root, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text);
    if (ageDays) { const t = (now - ageDays * DAY) / 1000; utimesSync(p, t, t); }
    return p;
  };
  const old = (rel, ageDays) => { const t = (now - ageDays * DAY) / 1000; utimesSync(path.join(root, rel), t, t); };
  // Codex
  file('Library/Caches/Codex/Default/Cache/data_0');
  file('Library/Caches/Codex/Default/Partitions/codex-browser-app/Code Cache/js/a');
  file('Library/Caches/Codex/Default/Local Storage/keep');
  file(`Library/Logs/com.openai.codex/${day(now - 20 * DAY)}/a.log`);
  file(`Library/Logs/com.openai.codex/${day(now)}/today.log`);
  file('.cache/codex-runtimes/codex-primary-runtime/runtime.json'); file('.cache/codex-runtimes/codex-primary-runtime/dependencies/node/x');
  file('.cache/codex-runtimes/codex-runtime-install-QLNWmi/node-runtime.tar.xz');
  file('Library/Caches/com.openai.codex/org.sparkle-project.Sparkle/Installation/old/ChatGPT.app/Contents/Info.plist', plist('com.openai.codex', 100));
  file('Library/Caches/com.openai.codex/org.sparkle-project.Sparkle/Installation/next/ChatGPT.app/Contents/Info.plist', plist('com.openai.codex', 200));
  file('Library/Application Support/Codex/Crashpad/pending/old.dmp', 'x', 40);
  file('Library/Application Support/Codex/Crashpad/pending/new.dmp');
  file('Library/Application Support/Codex/Local Storage/leveldb/keep');
  file('.codex/.tmp/bundled-marketplaces/openai-bundled.staging-abc/x'); old('.codex/.tmp/bundled-marketplaces/openai-bundled.staging-abc', 40);
  for (const v of ['1.0', '1.1', '1.2']) file(`.codex/packages/app-server-daemon/releases/${v}/bin`);
  symlinkSync(path.join(root, '.codex/packages/app-server-daemon/releases/1.2'), path.join(root, '.codex/packages/app-server-daemon/current'));
  file('.codex/packages/app-server-daemon/auto-update-version', '1.1');
  file(`.codex/sessions/${day(now - 120 * DAY)}/rollout-a.jsonl`); file(`.codex/sessions/${day(now)}/rollout-b.jsonl`);
  file(`.codex/archived_sessions/rollout-${day(now - 120 * DAY, '-')}T10-00-00-x.jsonl.zst`); file(`.codex/archived_sessions/rollout-${day(now, '-')}T10-00-00-y.jsonl.zst`);
  for (const keep of ['.codex/auth.json', '.codex/config.toml', '.codex/history.jsonl', '.codex/session_index.jsonl', '.codex/state_5.sqlite', '.codex/logs_2.sqlite', '.codex/generated_images/a.png', '.codex/skills/s/SKILL.md', '.codex/memories_1.sqlite'])
    file(keep, 'x', 400);
  // Claude
  file('Library/Application Support/Claude/Cache/data_0');
  file('Library/Application Support/Claude/Local Storage/keep');
  for (const v of ['2.1.1', '2.1.2', '2.1.3']) { file(`Library/Application Support/Claude-3p/claude-code/${v}/claude`); file(`Library/Application Support/Claude-3p/claude-code-vm/${v}/claude`); }
  file('Library/Application Support/Claude-3p/claude-code-vm/.sdk-version', '2.1.3\n');
  file('Library/Application Support/Claude-3p/vm_bundles/claudevm.bundle/rootfs.img');
  file('Library/Application Support/Claude-3p/vm_bundles/claudevm.bundle/rootfs.img.zst');
  file('Library/Caches/claude-cli-nodejs/mcp-logs/x');
  for (const v of ['1.0.0', '1.0.1', '1.0.2']) file(`.local/share/claude/versions/${v}`);
  mkdirSync(path.join(root, '.local/bin'), { recursive: true });
  symlinkSync('../share/claude/versions/1.0.2', path.join(root, '.local/bin/claude'));
  for (const keep of ['.claude/settings.json', '.claude/history.jsonl', '.claude/projects/p/s.jsonl', '.claude/CLAUDE.md']) file(keep, 'x', 400);
  // Worktrees: a repository and four Codex worktrees of it.
  const repo = path.join(root, 'repo'), g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, GIT_AUTHOR_DATE: new Date(now - 60 * DAY).toISOString(), GIT_COMMITTER_DATE: new Date(now - 60 * DAY).toISOString() } });
  mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); writeFileSync(path.join(repo, 'a.txt'), 'a'); g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'a');
  const wt = name => path.join(root, '.codex/worktrees', name, 'repo');
  for (const name of ['idle', 'unmerged', 'dirty', 'recent']) { mkdirSync(path.dirname(wt(name)), { recursive: true }); g(repo, 'worktree', 'add', '-q', '--detach', wt(name)); }
  writeFileSync(path.join(wt('unmerged'), 'b.txt'), 'b'); g(wt('unmerged'), 'add', '.'); g(wt('unmerged'), 'commit', '-qm', 'b');
  writeFileSync(path.join(wt('dirty'), 'a.txt'), 'changed');
  mkdirSync(path.join(wt('recent'), 'node_modules/x'), { recursive: true }); writeFileSync(path.join(wt('recent'), 'node_modules/x/i.js'), 'x'.repeat(5000));
  writeFileSync(path.join(wt('recent'), 'package.json'), '{}');
  // Old index everywhere but in "recent".
  for (const name of ['idle', 'unmerged', 'dirty']) {
    const gitDir = execFileSync('git', ['-C', wt(name), 'rev-parse', '--path-format=absolute', '--git-dir']).toString().trim();
    const t = (now - 60 * DAY) / 1000; utimesSync(path.join(gitDir, 'index'), t, t);
  }
  return { root, repo };
}
const run = async (root, running = new Set()) => {
  const items = [];
  await scan({ scope: 'developer', home: root, env: {}, projectRoots: [], commands: false, cancelled: () => false,
    agents: { codexBuild: 150, sessionDays: 90, running } }, i => items.push(i));
  return items.filter(i => i.category === 'codex' || i.category === 'claude');
};

test('Codex and Claude: caches, logs, leftovers, versions, sessions, worktrees', { skip: process.platform !== 'darwin' }, async () => {
  const { root } = home(), items = await run(root, new Set(['codex-app']));
  const rel = i => path.relative(root, i.path), by = Object.fromEntries(items.map(i => [rel(i), i]));
  const list = items.map(i => `${i.rule} ${rel(i)}`).sort();
  assert.deepEqual(list, [
    `claude.bundled Library/Application Support/Claude-3p/claude-code-vm/2.1.1`,
    `claude.bundled Library/Application Support/Claude-3p/claude-code/2.1.1`,
    'claude.cli-cache Library/Caches/claude-cli-nodejs',
    'claude.cli-versions .local/share/claude/versions/1.0.0',
    'claude.desktop-cache Library/Application Support/Claude/Cache',
    'claude.vm Library/Application Support/Claude-3p/vm_bundles/claudevm.bundle/rootfs.img',
    `codex.archived .codex/archived_sessions/rollout-${day(now - 120 * DAY, '-')}T10-00-00-x.jsonl.zst`,
    'codex.artifacts .codex/worktrees/recent/repo/node_modules',
    'codex.browser-cache Library/Caches/Codex/Default/Cache',
    'codex.browser-cache Library/Caches/Codex/Default/Partitions/codex-browser-app/Code Cache',
    'codex.crash Library/Application Support/Codex/Crashpad/pending/old.dmp',
    'codex.daemon .codex/packages/app-server-daemon/releases/1.0',
    `codex.logs Library/Logs/com.openai.codex/${day(now - 20 * DAY)}`,
    'codex.marketplace .codex/.tmp/bundled-marketplaces/openai-bundled.staging-abc',
    'codex.runtime-partial .cache/codex-runtimes/codex-runtime-install-QLNWmi',
    `codex.sessions .codex/sessions/${day(now - 120 * DAY)}`,
    'codex.update Library/Caches/com.openai.codex/org.sparkle-project.Sparkle/Installation/old',
    'codex.worktree .codex/worktrees/idle',
  ]);
  // Risk: caches safe, versions and build output review, the user's things caution.
  assert.equal(by['Library/Caches/Codex/Default/Cache'].risk, 'safe');
  assert.equal(by['.codex/packages/app-server-daemon/releases/1.0'].risk, 'review');
  for (const r of ['.codex/worktrees/idle', `.codex/sessions/${day(now - 120 * DAY)}`, 'Library/Application Support/Claude-3p/vm_bundles/claudevm.bundle/rootfs.img']) assert.equal(by[r].risk, 'caution', r);
  // The running Codex app is flagged on its caches; Claude is not running.
  assert.deepEqual([by['Library/Caches/Codex/Default/Cache'].running, by['Library/Application Support/Claude/Cache'].running], [true, false]);
  assert.ok(by['.codex/worktrees/idle'].prune.endsWith('/repo/.git'));
});
test('clean skips what a running app uses and prunes removed worktrees', { skip: process.platform !== 'darwin' }, async () => {
  const { root, repo } = home(), items = await run(root);
  const pick = r => items.find(i => path.relative(root, i.path) === r);
  const cache = pick('Library/Caches/Codex/Default/Cache'), worktree = pick('.codex/worktrees/idle');
  const outcomes = await clean([cache, worktree], 'delete', { home: root, trash: async () => [], running: async () => new Set(['codex-app']) });
  assert.deepEqual(outcomes.map(o => [o.ok, o.error ?? null]).sort(), [[false, 'running'], [true, null]]);
  assert.ok(existsSync(cache.path) && !existsSync(worktree.path));
  const listed = execFileSync('git', ['-C', repo, 'worktree', 'list']).toString();
  assert.ok(!listed.includes('/idle/'), listed);
});
test('without git every worktree stays', { skip: process.platform !== 'darwin' }, async () => {
  const { root } = home(), items = [];
  await scan({ scope: 'developer', home: root, env: {}, projectRoots: [], commands: false, cancelled: () => false,
    agents: { codexBuild: 150, sessionDays: 90, running: new Set(), git: async () => null } }, i => items.push(i));
  assert.ok(!items.some(i => i.rule === 'codex.worktree'));
  assert.ok(typeof (await git(['--version'])) === 'string');
});

test('deep AI Agent cleanup covers Antigravity, T3 Code, DeepSeek, Paseo, Orca & deeper Codex/Claude while protecting user data', { skip: process.platform !== 'darwin' }, async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mac-cleaner-deep-agents-')));
  const file = (rel, text = 'x'.repeat(5000), ageDays = 0) => {
    const p = path.join(root, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, text);
    if (ageDays) { const t = (now - ageDays * DAY) / 1000; utimesSync(p, t, t); }
    return p;
  };
  const old = (rel, ageDays) => { const t = (now - ageDays * DAY) / 1000; utimesSync(path.join(root, rel), t, t); };

  // Deeper Codex & Claude caches
  file('Library/Application Support/Codex/GPUCache/data_0');
  file('.codex/cache/app-catalog/index.json');
  file('.codex/.tmp/plugins/unpacked.js');
  file('.codex/.tmp/git-1234/a');
  file('.claude/paste-cache/img.png');
  file('.claude/shell-snapshots/snap.sh');
  file('.claude/debug/run.log');
  file('.claude/file-history/old-snap', 'x'.repeat(5000), 40);
  file('.claude/file-history/fresh-snap', 'x'.repeat(5000), 2);
  file('.claude/backups/old.bak', 'x'.repeat(5000), 40);
  file('.claude/backups/fresh.bak', 'x'.repeat(5000), 2);

  // Antigravity: caches, logs, >7d old conversation scratch/media/tasks (but active conv kept & transcripts/DBs never listed!)
  file('Library/Application Support/Antigravity/Cache/data_0');
  file('Library/Caches/com.google.antigravity/http.bin');
  file('.gemini/tmp/scratch.tmp');
  const agy = '.t3/userdata/providers/antigravity/hash1/antigravity-acp';
  file(`${agy}/log/acp.log`);
  file(`${agy}/cache/idx.bin`);
  // Old conversation (>7d): scratch, media, tasks should be listed; transcript & DB must NOT be listed.
  file(`${agy}/brain/oldconv111/.system_generated/logs/transcript.jsonl`, 'x'.repeat(5000), 15);
  file(`${agy}/brain/oldconv111/scratch/tmp.py`, 'x'.repeat(5000), 15); old(`${agy}/brain/oldconv111/scratch`, 15);
  file(`${agy}/brain/oldconv111/.system_generated/media/img.png`, 'x'.repeat(5000), 15); old(`${agy}/brain/oldconv111/.system_generated/media`, 15);
  file(`${agy}/brain/oldconv111/.system_generated/tasks/t.log`, 'x'.repeat(5000), 15); old(`${agy}/brain/oldconv111/.system_generated/tasks`, 15);
  file(`${agy}/brain/oldconv111/.system_generated/steps/1/output.txt`, 'x'.repeat(5000), 15); old(`${agy}/brain/oldconv111/.system_generated/steps/1`, 15); old(`${agy}/brain/oldconv111/.system_generated/steps`, 15);
  // Active conversation (transcript touched 1d ago): even old scratch must stay untouched!
  file(`${agy}/brain/activeconv/.system_generated/logs/transcript.jsonl`, 'x'.repeat(5000), 1);
  file(`${agy}/brain/activeconv/scratch/tmp.py`, 'x'.repeat(5000), 15); old(`${agy}/brain/activeconv/scratch`, 15);
  // Protected Antigravity files
  for (const keep of [`${agy}/conversation_summaries.db`, `${agy}/conversations/c1.pb`, `${agy}/settings.json`, `${agy}/antigravity-oauth-token`]) {
    file(keep, 'x'.repeat(5000), 400);
  }

  // T3 Code: updater, t3code-v2 Electron caches + Partitions, rotated logs (live logs kept!), temp, >30d attachments, worktree + build output
  file('Library/Caches/t3code-updater/pending/update.zip');
  file('Library/Application Support/t3code-v2/Cache/data_0');
  file('Library/Application Support/t3code-v2/Partitions/preview-1/Code Cache/js/a');
  file('.t3/userdata/logs/desktop.trace.ndjson', 'live');
  file('.t3/userdata/logs/desktop.trace.ndjson.1', 'x'.repeat(5000));
  file('.t3/userdata/logs/provider/old.log', 'x'.repeat(5000), 15);
  file('.t3/userdata/logs/provider/fresh.log', 'x'.repeat(5000), 1);
  file('.t3/caches/foo.bin');
  file('.t3/userdata/browser-artifacts/shot.png');
  file('.t3/userdata/attachments/old.png', 'x'.repeat(5000), 40);
  file('.t3/userdata/attachments/fresh.png', 'x'.repeat(5000), 5);
  for (const keep of ['.t3/userdata/statev2.sqlite', '.t3/userdata/settings.json', '.t3/userdata/secrets/token']) {
    file(keep, 'x'.repeat(5000), 400);
  }

  // DeepSeek Harness, Paseo, Orca
  file('Library/Caches/orca-updater/orca.zip');
  file('Library/Caches/@getpaseodesktop-updater/paseo.zip');
  file('Library/Caches/com.stablyai.orca/c.bin');
  file('Library/Application Support/orca/Cache/data_0');
  file('Library/Application Support/orca/logs/app.log');
  file('Library/Application Support/Paseo/Cache/data_0');
  file('Library/Application Support/Paseo/Partitions/paseo-browser/Code Cache/a');
  file('.paseo/20261201-1200-01-daemon.log');
  file('.paseo/cache/index.json');
  file('.paseo/uploads/old.bin', 'x'.repeat(5000), 40);
  file('.paseo/uploads/fresh.bin', 'x'.repeat(5000), 2);
  file('.dsh/logs/dsh.log');
  file('.dsh/telemetry/t.json');
  file('.dsh/profiles/default/node_modules/pkg/index.js');
  for (const keep of ['.dsh/.credentials.yaml', '.dsh/sessions/s1.json', '.dsh/skills/s/SKILL.md', '.paseo/paseo.db', '.paseo/config.json']) {
    file(keep, 'x'.repeat(5000), 400);
  }

  // Real git worktrees inside ~/.t3/worktrees and ~/orca/workspaces
  const repo = path.join(root, 'repo');
  const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd, env: { ...process.env, GIT_AUTHOR_DATE: new Date(now - 60 * DAY).toISOString(), GIT_COMMITTER_DATE: new Date(now - 60 * DAY).toISOString() },
  });
  mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); writeFileSync(path.join(repo, 'a.txt'), 'a'); g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'a');
  const t3Idle = path.join(root, '.t3/worktrees/idle/repo');
  const t3Active = path.join(root, '.t3/worktrees/active/repo');
  const orcaIdle = path.join(root, 'orca/workspaces/repo/idle');
  for (const dir of [t3Idle, t3Active, orcaIdle]) { mkdirSync(path.dirname(dir), { recursive: true }); g(repo, 'worktree', 'add', '-q', '--detach', dir); }
  for (const dir of [t3Idle, orcaIdle]) {
    const gitDir = execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-dir']).toString().trim();
    const t = (now - 60 * DAY) / 1000; utimesSync(path.join(gitDir, 'index'), t, t);
  }
  mkdirSync(path.join(t3Active, 'node_modules/x'), { recursive: true });
  writeFileSync(path.join(t3Active, 'node_modules/x/i.js'), 'x'.repeat(5000));
  writeFileSync(path.join(t3Active, 'package.json'), '{}');

  const items = [];
  await scan({
    scope: 'developer', home: root, env: {}, projectRoots: [], commands: false, cancelled: () => false,
    agents: { codexBuild: 150, sessionDays: 90, running: new Set(['t3-app', 'antigravity-app', 'orca-app', 'paseo-app']) },
  }, i => items.push(i));

  const rel = i => path.relative(root, i.path);
  const by = Object.fromEntries(items.map(i => [rel(i), i]));
  const list = items.map(i => `${i.category}:${i.rule} ${rel(i)}`).sort();

  assert.deepEqual(list, [
    'agents:agents.app-cache Library/Caches/com.stablyai.orca',
    'agents:agents.dsh-logs .dsh/logs',
    'agents:agents.dsh-logs .dsh/telemetry',
    'agents:agents.dsh-modules .dsh/profiles/default/node_modules',
    'agents:agents.orca-cache Library/Application Support/orca/Cache',
    'agents:agents.orca-cache Library/Application Support/orca/logs',
    'agents:agents.orca-updater Library/Caches/orca-updater',
    'agents:agents.orca-worktree orca/workspaces/repo',
    'agents:agents.paseo-cache .paseo/cache',
    'agents:agents.paseo-cache Library/Application Support/Paseo/Cache',
    'agents:agents.paseo-cache Library/Application Support/Paseo/Partitions/paseo-browser/Code Cache',
    'agents:agents.paseo-logs .paseo/20261201-1200-01-daemon.log',
    'agents:agents.paseo-updater Library/Caches/@getpaseodesktop-updater',
    'agents:agents.paseo-uploads .paseo/uploads/old.bin',
    `antigravity:antigravity.app-cache Library/Caches/com.google.antigravity`,
    `antigravity:antigravity.cache ${agy}/cache`,
    `antigravity:antigravity.desktop-cache Library/Application Support/Antigravity/Cache`,
    `antigravity:antigravity.logs ${agy}/log`,
    `antigravity:antigravity.media ${agy}/brain/oldconv111/.system_generated/media`,
    `antigravity:antigravity.scratch ${agy}/brain/oldconv111/scratch`,
    `antigravity:antigravity.task-logs ${agy}/brain/oldconv111/.system_generated/steps`,
    `antigravity:antigravity.task-logs ${agy}/brain/oldconv111/.system_generated/tasks`,
    'antigravity:antigravity.tmp .gemini/tmp',
    'claude:claude.backups .claude/backups/old.bak',
    'claude:claude.debug .claude/debug',
    'claude:claude.file-history .claude/file-history/old-snap',
    'claude:claude.paste-cache .claude/paste-cache',
    'claude:claude.shell-snapshots .claude/shell-snapshots',
    'codex:codex.app-cache Library/Application Support/Codex/GPUCache',
    'codex:codex.cache .codex/cache/app-catalog',
    'codex:codex.tmp .codex/.tmp/git-1234',
    'codex:codex.tmp .codex/.tmp/plugins',
    't3code:t3code.app-cache Library/Application Support/t3code-v2/Cache',
    't3code:t3code.app-cache Library/Application Support/t3code-v2/Partitions/preview-1/Code Cache',
    't3code:t3code.artifacts .t3/worktrees/active/repo/node_modules',
    't3code:t3code.attachments .t3/userdata/attachments/old.png',
    't3code:t3code.logs .t3/userdata/logs/desktop.trace.ndjson.1',
    't3code:t3code.logs .t3/userdata/logs/provider/old.log',
    't3code:t3code.temp .t3/caches',
    't3code:t3code.temp .t3/userdata/browser-artifacts',
    't3code:t3code.updater Library/Caches/t3code-updater',
    't3code:t3code.worktree .t3/worktrees/idle',
  ]);

  // Verify running guards propagate cleanly for every newly guarded app
  assert.equal(by['Library/Application Support/t3code-v2/Cache'].running, true);
  assert.equal(by['Library/Application Support/Antigravity/Cache'].running, true);
  assert.equal(by['Library/Application Support/orca/Cache'].running, true);
  assert.equal(by['Library/Application Support/Paseo/Cache'].running, true);
  assert.ok(!by['Library/Caches/t3code-updater'].running);
  // Risk tiers: caches/updaters/rotated logs/old scratch safe; media & node_modules review; worktrees & attachments caution.
  assert.equal(by[`${agy}/brain/oldconv111/scratch`].risk, 'safe');
  assert.equal(by[`${agy}/brain/oldconv111/.system_generated/media`].risk, 'review');
  assert.equal(by['.t3/userdata/attachments/old.png'].risk, 'caution');
  assert.equal(by['.t3/worktrees/idle'].risk, 'caution');
});
