// What a session is doing, and what it is called (Feishu #5272). synthetic data only.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { classifyClaudeTail, classifyCodexTail, classifyCursorTail, classifyGeminiSession, classifyOpenCodeRow, collectSessions } from '../src/agents.ts';
import { buildAgentProcessGroups, commandActivity, parsePsOutput, parseWakeTimeMs } from '../src/processes.ts';

const MIN = 60_000;
const now = Date.parse('2026-12-29T08:00:00Z');
const ago = minutes => new Date(now - minutes * MIN).toISOString();
const jsonl = (...records) => records.map(r => JSON.stringify(r)).join('\n') + '\n';

// ---- Claude records
const prompt = (text, minutes = 60) => ({ type: 'user', timestamp: ago(minutes), cwd: '/work/app', message: { content: text } });
const calls = (minutes, ...tools) => ({
  type: 'assistant', timestamp: ago(minutes),
  message: { id: 'm1', stop_reason: 'tool_use', content: tools.map((name, i) => ({ type: 'tool_use', id: `t${i}`, name, input: {} })) },
});
const result = (id, minutes) => ({ type: 'user', timestamp: ago(minutes), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const reply = (text, minutes) => ({ type: 'assistant', timestamp: ago(minutes), message: { id: 'm9', stop_reason: 'end_turn', content: [{ type: 'text', text }] } });

const none = { shellsSince: [], active: false };
const shell = (minutes, active = false) => ({ shellsSince: [now - minutes * MIN], active });
/** The label of a session whose process is alive and whose log ends `quiet` minutes ago. */
const claude = (quiet, records, proc = { commands: none }) => classifyClaudeTail(jsonl(...records), now - quiet * MIN, now, true, 12, proc).state;

test('a Claude session is stuck only when nothing is left to wait for', () => {
  // The model has not answered.
  assert.equal(claude(5, [prompt('go')]), 'running', 'thinking takes minutes');
  assert.equal(claude(15, [prompt('go')]), 'stalled');
  // A command that neither ends nor uses CPU.
  assert.equal(claude(5, [prompt('go'), calls(5, 'Bash')], { commands: shell(5) }), 'running');
  assert.equal(claude(15, [prompt('go'), calls(15, 'Bash')], { commands: shell(15) }), 'stalled');
  assert.equal(claude(90, [prompt('go', 95), calls(90, 'Bash')], { commands: shell(90, true) }), 'running', 'a long build is no hang');
  assert.equal(claude(15, [prompt('go'), calls(15, 'Bash')], { commands: shell(3) }), 'running', 'allowed only 3 minutes ago');
});

test('a Claude session that waits for the person says so, however long it takes', () => {
  assert.equal(claude(0.5, [prompt('go'), calls(0.5, 'AskUserQuestion')]), 'waiting');
  assert.equal(claude(50, [prompt('go'), calls(50, 'ExitPlanMode')]), 'waiting');
  assert.equal(claude(27, [prompt('go'), calls(27, 'Edit', 'Edit')]), 'waiting');
  assert.equal(claude(5, [prompt('go'), calls(5, 'Bash')]), 'waiting', 'no shell since the call: not allowed yet');
  assert.equal(claude(5, [prompt('go'), calls(5, 'Bash')], { commands: shell(40) }), 'waiting', 'an older background shell is not this call');
  // An MCP tool works out of sight: first taken to be at work, later to be waiting, never to be stuck.
  assert.equal(claude(5, [prompt('go'), calls(5, 'mcp__terminal__run')]), 'running');
  assert.equal(claude(110, [prompt('go', 115), calls(110, 'mcp__terminal__run')]), 'waiting');
});

test('of several Claude tool calls the first without a result counts', () => {
  assert.equal(claude(5, [prompt('go'), calls(6, 'Bash', 'Edit'), result('t0', 5)]), 'waiting', 'the edit is asked for now');
  assert.equal(claude(5, [prompt('go'), calls(5, 'Bash', 'Edit')], { commands: shell(5) }), 'running', 'the edit is queued behind the command');
  assert.equal(claude(5, [prompt('go'), calls(6, 'Bash'), result('t0', 5)]), 'running', 'the model has the result');
});

test('a Claude session waiting for its sub-agent is not stuck', () => {
  assert.equal(claude(30, [prompt('go'), calls(30, 'Agent')]), 'running');
  assert.equal(claude(180, [prompt('go', 200), calls(180, 'Task')], { commands: none, helperWriteMs: now - MIN }), 'running');
});

test('a Claude turn that is over is never stuck', () => {
  assert.equal(claude(30, [prompt('go'), { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }]), 'idle');
  assert.equal(claude(30, [reply('done', 31), prompt('<command-name>/model</command-name>', 30), prompt('<local-command-stdout>Set model</local-command-stdout>', 30)]), 'idle');
  assert.equal(claude(20, [prompt('look into it', 22), calls(20, 'SubagentHandback')]), 'done');
});

test('Claude records that show the model was asked again keep the turn running', () => {
  const request = { type: 'api-request', timestamp: ago(3), querySource: 'sdk' };
  const failed = { type: 'system', subtype: 'api_error', retryInMs: 30_000, timestamp: ago(3) };
  assert.equal(claude(3, [request]), 'running', 'the prompt itself is further back than the tail reaches');
  assert.equal(claude(3, [reply('done', 9), request]), 'running');
  assert.equal(claude(3, [prompt('go'), failed]), 'running');
});

test("Claude Code's own status wins over what its log looks like", () => {
  const says = status => ({ status, commands: none });
  assert.equal(claude(15, [prompt('go'), calls(15, 'Bash')], says('idle')), 'idle');
  assert.equal(claude(15, [reply('done', 15)], says('busy')), 'running');
  assert.equal(claude(3, [prompt('go')], says('waiting')), 'waiting');
  assert.equal(claude(9 * 60, [prompt('go', 545)], says('busy')), 'stalled', 'its own process still says it is working on it');
  assert.equal(claude(9 * 60, [prompt('go', 545)]), 'idle', 'without that word an old unfinished log was left behind');
});

test('Cowork commands run out of sight, and its sub-agents write into the same log', () => {
  const vm = { commands: null };
  assert.equal(claude(5, [prompt('go'), calls(5, 'Bash')], vm), 'running');
  assert.equal(claude(15, [prompt('go'), calls(15, 'Bash')], vm), 'waiting');
  const childDone = { ...reply('child is done', 5), parent_tool_use_id: 't0' };
  assert.equal(claude(5, [prompt('go'), calls(30, 'Agent'), childDone], vm), 'running', "the child's last word does not end the parent's turn");
});

// ---- Codex records
const event = (type, extra = {}, minutes = 60) => ({ type: 'event_msg', timestamp: ago(minutes), payload: { type, ...extra } });
const item = (type, extra = {}, minutes = 60) => ({ type: 'response_item', timestamp: ago(minutes), payload: { type, ...extra } });
const codex = (quiet, records, proc = { commands: none }) => classifyCodexTail(jsonl(...records), now - quiet * MIN, now, true, 12, proc).state;

test('a Codex turn that is over is never stuck, whatever Codex writes after it', () => {
  assert.equal(codex(20, [event('task_started'), event('task_complete'), event('thread_settings_applied'), event('token_count')]), 'done');
  assert.equal(codex(60, [event('task_started'), event('task_complete'), event('thread_settings_applied')]), 'idle');
  assert.equal(codex(20, [event('task_started'), item('function_call', { call_id: 'c1', name: 'exec_command' }), event('turn_aborted')]), 'idle');
  assert.equal(codex(20, [event('user_message', { message: 'go' }), event('agent_message', { message: 'done' })]), 'done', 'older versions only have the reply');
});

test('an unfinished Codex turn runs, waits or is stuck by the same rules', () => {
  const open = event('task_started');
  assert.equal(codex(5, [open]), 'running');
  assert.equal(codex(15, [open]), 'stalled');
  assert.equal(codex(5, [open, item('function_call', { call_id: 'c1', name: 'exec_command' }, 5)]), 'running');
  assert.equal(codex(15, [open, item('function_call', { call_id: 'c1', name: 'exec_command' }, 15)]), 'waiting');
  assert.equal(codex(1, [open, item('function_call', { call_id: 'c1', name: 'request_user_input' }, 1)]), 'waiting');
  assert.equal(codex(5, [open, item('function_call', { call_id: 'c1', name: 'exec' }), item('function_call_output', { call_id: 'c1' })]), 'running');
  assert.equal(codex(40, [open, item('function_call', { call_id: 'c1', name: 'wait_agent' }, 40)], { commands: none, helperWriteMs: now - MIN }), 'running', 'its sub-agents are at work');
});

test('Cursor, Gemini CLI and OpenCode follow the same rules', () => {
  const at = quiet => now - quiet * MIN;
  const cursor = (quiet, ...records) => classifyCursorTail(jsonl(...records), at(quiet), now, true, 12, { commands: none }).state;
  const ask = { role: 'user', message: { content: [{ type: 'text', text: 'go' }] } };
  const tool = { role: 'assistant', message: { content: [{ type: 'tool_use', name: 'Shell' }] } };
  assert.deepEqual([cursor(5, ask), cursor(15, ask), cursor(5, ask, tool), cursor(15, ask, tool)], ['running', 'stalled', 'running', 'waiting']);

  const gemini = (quiet, active) => classifyGeminiSession(JSON.stringify({
    sessionId: 'g1', messages: [{ type: 'user', content: 'go' }, { type: 'gemini', toolCalls: [{ name: 'shell', status: 'executing' }] }],
  }), false, at(quiet), now, true, 12, { commands: shell(quiet, active) }).state;
  assert.deepEqual([gemini(5, false), gemini(15, true), gemini(15, false)], ['running', 'running', 'stalled']);

  const opencode = quiet => classifyOpenCodeRow({ id: 'o1', time_updated: at(quiet), has_running_tool: 1 }, now, true, 12, null, '', { commands: none }).state;
  assert.deepEqual([opencode(5), opencode(15)], ['running', 'waiting']);
});

// ---- Processes
/** Process groups as the plugin builds them from `ps`, which cuts program names to 16 characters. */
function processes(rows, stallMinutes = 12) {
  const ps = rows.map(p => `${p.pid} ${p.ppid ?? 1} ${p.cpu ?? 0} 1000 ${p.minutes}:00 ${p.stat ?? 'S'} ${p.args.split(' ')[0].slice(0, 16)} ${p.args}`);
  return buildAgentProcessGroups(parsePsOutput(ps.join('\n')), { stallMinutes, cwds: new Map(rows.map(p => [p.pid, p.cwd ?? '/'])) });
}
const CLAUDE_APP = { pid: 50, minutes: 600, cpu: 6, args: '/Applications/Claude.app/Contents/MacOS/Claude' };
const CLAUDE_CLI = { pid: 70, minutes: 90, cwd: '/work/app', args: '/opt/homebrew/bin/claude --output-format stream-json --mcp-config {}' };
const CODEX_APP = { pid: 60, minutes: 600, args: '/Applications/Codex.app/Contents/MacOS/Codex' };

test('commands are told apart from MCP servers and helpers', () => {
  const activity = (...children) => commandActivity(processes([CLAUDE_CLI, ...children.map((c, i) => ({ pid: 80 + i, ppid: 70, ...c }))])[0].roots, now);
  assert.deepEqual(activity({ minutes: 90, cpu: 20, args: 'npm exec some-mcp-server' }, { minutes: 2, args: 'caffeinate -i -t 300' }), none);
  assert.deepEqual(activity({ minutes: 15, args: '/bin/zsh -c grep mcp notes.txt' }), shell(15), 'a command that mentions MCP is still one');
  assert.deepEqual(activity({ minutes: 15, args: '/bin/zsh -l -c ./deploy' }), shell(15));
  assert.deepEqual(activity({ minutes: 15, args: '/opt/homebrew/bin/bash -lc make' }, { ppid: 80, minutes: 15, cpu: 80, args: 'make' }), shell(15, true));
});

test('a child process is flagged for hanging, not for waiting or for a moment of disk access', () => {
  const stalled = (row, threshold) => processes([CLAUDE_CLI, { pid: 80, ppid: 70, ...row }], threshold)[0].stalledCount;
  assert.equal(stalled({ minutes: 25, args: '/bin/zsh -lc ./deploy' }), 1);
  assert.equal(stalled({ minutes: 25, args: '/bin/zsh -lc ./deploy' }, Infinity), 0, 'the Mac has only just woken up');
  assert.equal(stalled({ minutes: 600, args: '/bin/zsh -il' }), 0, 'an open terminal');
  assert.equal(stalled({ minutes: 600, args: 'vite dev --port 3000' }), 0, 'a dev server');
  assert.equal(stalled({ minutes: 600, stat: 'U', cpu: 4, args: 'node server.js' }), 0, 'busy, and reading a file just now');
  assert.equal(stalled({ minutes: 600, stat: 'U', args: 'node server.js' }), 1);
  assert.equal(parseWakeTimeMs('{ sec = 1798500000, usec = 12 } Tue Dec 29 07:20:00 2026'), 1_798_500_000_000);
  assert.equal(parseWakeTimeMs('{ sec = 0, usec = 0 } Thu Jan  1 08:00:00 1970'), 0);
});

// ---- Whole scans
/** Lists the sessions of a made-up home folder: `files` maps a path to its content and its age in minutes. */
async function scan(files, processGroups = [], database = null) {
  const home = mkdtempSync(path.join(tmpdir(), 'agent-monitor-sessions-'));
  try {
    for (const [name, [content, minutes]] of Object.entries(files)) {
      const file = path.join(home, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
      utimesSync(file, new Date(now - minutes * MIN), new Date(now - minutes * MIN));
    }
    if (database) {
      const db = new DatabaseSync(path.join(home, '.codex', 'state_5.sqlite'));
      db.exec(database);
      db.close();
    }
    const sessions = await collectSessions({ home, now, stallMinutes: 12, processGroups });
    return { sessions, get: id => sessions.find(s => s.id === id) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
const LOG = '.claude/projects/-work-app/s1.jsonl';
const SUB = '.claude/projects/-work-app/s1/subagents/agent-a1.jsonl';
const registry = (startedMinutes, extra = {}) => ({
  '.claude/sessions/70.json': [JSON.stringify({ pid: 70, sessionId: 's1', startedAt: now - startedMinutes * MIN, status: 'busy', ...extra }), startedMinutes],
});

test('a Claude session is judged by its own process, not by any Claude that is open', async () => {
  const unfinished = { [LOG]: [jsonl(prompt('go'), result('t9', 15)), 15] };
  const state = async (files, ...rows) => (await scan(files, processes(rows))).get('claude:s1').state;
  assert.equal(await state(unfinished, CLAUDE_APP), 'idle', 'the desktop app stays open all day');
  assert.equal(await state(unfinished, { ...CLAUDE_CLI, cwd: '/work/other' }), 'idle', 'a Claude in another folder');
  assert.equal(await state(unfinished, { ...CLAUDE_CLI, minutes: 4 }), 'idle', 'started after this session last wrote');
  assert.equal(await state(unfinished, CLAUDE_CLI), 'stalled', 'older versions: the Claude of that folder');

  const known = { ...unfinished, ...registry(90) };
  const { sessions } = await scan(known, processes([CLAUDE_APP, { ...CLAUDE_CLI, cwd: '/' }]));
  assert.deepEqual([sessions[0].state, sessions[0].pid], ['stalled', 70], 'Claude Code names the process itself');
  assert.equal(await state({ ...unfinished, ...registry(300) }, { ...CLAUDE_CLI, cwd: '/' }), 'idle', 'that process is gone and its number was used again');
  const other = await scan({ ...unfinished, ...registry(90, { sessionId: 's2' }) }, processes([CLAUDE_CLI]));
  assert.deepEqual([other.sessions[0].state, other.sessions[0].pid], ['idle', null], 'the Claude of that folder runs another session');
});

test('opening, renaming or closing a session is not work', async () => {
  // Codex adds a record to the log of any old thread that is opened. Here that was 13 minutes ago.
  const id = 'rollout-2026-12-21T13-24-00-01a1a3eb-8293-79f1-8000-000000000001';
  const codexThread = async (app, ...records) => {
    const log = jsonl(event('task_started', {}, 5000), ...records, event('thread_settings_applied', {}, 13));
    return (await scan({ [`.codex/sessions/2026/12/21/${id}.jsonl`]: [log, 13] }, processes([app]))).get(`codex:${id}`);
  };
  const finished = await codexThread(CODEX_APP, event('task_complete', {}, 180));
  assert.deepEqual([finished.state, finished.idleMinutes], ['idle', 180]);
  assert.equal(await codexThread(CODEX_APP, event('task_complete', {}, 3000)), undefined, 'last at work two days ago');
  const cutShort = item('function_call', { call_id: 'c1', name: 'exec_command' }, 100);
  assert.equal((await codexThread({ ...CODEX_APP, minutes: 90 }, cutShort)).state, 'idle', 'Codex was restarted since');

  // Claude Code adds several kinds, some of them with a time.
  const extras = [{ type: 'custom-title', customTitle: 'Login', timestamp: ago(1) }, { type: 'attachment', attachment: { type: 'hook_success' }, timestamp: ago(1) }, { type: 'last-prompt', lastPrompt: 'go' }];
  const { sessions } = await scan({ [LOG]: [jsonl(prompt('go', 185), reply('done', 180), ...extras), 1] }, processes([CLAUDE_CLI]));
  assert.deepEqual([sessions[0].state, sessions[0].idleMinutes, sessions[0].title], ['idle', 180, 'Login']);
});

test('a quiet sub-agent is stuck only while its parent waits for it', async () => {
  const child = [jsonl(prompt('Check the logs', 45), result('t9', 40)), 40];
  const label = async (...parent) => {
    const { get } = await scan({ [LOG]: [jsonl(prompt('go'), ...parent), 5], [SUB]: child, ...registry(90) }, processes([CLAUDE_CLI, { pid: 80, ppid: 70, minutes: 5, args: '/bin/zsh -c ls' }]));
    return [get('claude:s1').state, get('claude:s1:agent-a1').state];
  };
  assert.deepEqual(await label(calls(45, 'Agent')), ['running', 'stalled']);
  assert.deepEqual(await label(calls(5, 'Bash')), ['running', 'idle'], 'left behind by a parent that has moved on');
});

test('a session is still recognised behind megabytes of attachments', async () => {
  const attachment = { type: 'attachment', attachment: { text: 'x'.repeat(300_000) } };
  const { get } = await scan({ [LOG]: [jsonl(prompt('go'), calls(5, 'Edit'), attachment, attachment), 5], ...registry(90) }, processes([CLAUDE_CLI]));
  assert.equal(get('claude:s1').state, 'waiting');
});

test('no stand-in row appears for an app whose sessions are listed', async () => {
  const files = { [LOG]: [jsonl(prompt('Fix login'), reply('done', 50)), 50] };
  assert.deepEqual((await scan(files, processes([CLAUDE_APP]))).sessions.map(s => s.title), ['Fix login']);
  assert.deepEqual((await scan({}, processes([CLAUDE_APP]))).sessions.map(s => s.state), ['running']);
});

test('Claude sessions carry the title Claude shows', async () => {
  const context = { type: 'attachment', attachment: { text: 'x'.repeat(200_000) } };
  const title = async (...records) => (await scan({ [LOG]: [jsonl(...records), 5] })).get('claude:s1').title;
  const later = [prompt('and now the tests', 6), reply('done', 5)];
  assert.equal(await title(prompt('Fix the login page'), context, ...later), 'Fix the login page', 'the opening prompt, not the latest');
  assert.equal(await title(context, prompt('Fix the login page'), context, ...later), 'Fix the login page', 'behind the context recorded first');
  assert.equal(await title(prompt('Fix it'), { type: 'ai-title', aiTitle: 'Login page fix' }, ...later), 'Login page fix');
  assert.equal(await title(prompt('Fix it'), { type: 'custom-title', customTitle: 'My name' }, { type: 'ai-title', aiTitle: 'Login page fix' }, ...later), 'My name');
  assert.equal(await title(prompt('<system-reminder>Be brief</system-reminder>\nFix it'), ...later), 'Fix it');

  const files = { [LOG]: [jsonl(prompt('go'), reply('done', 5)), 5], [SUB]: [jsonl(prompt('Check the logs of the build'), context, calls(5, 'SubagentHandback')), 5] };
  assert.equal((await scan(files)).get('claude:s1:agent-a1').title, 'Check the logs of the build');
  files[SUB.replace('.jsonl', '.meta.json')] = [JSON.stringify({ description: 'Build logs' }), 5];
  assert.equal((await scan(files)).get('claude:s1:agent-a1').title, 'Build logs');
});

test('Codex sessions carry the name Codex shows', async () => {
  const id = n => `01a1a3eb-8293-79f1-8000-00000000000${n}`;
  const log = n => `.codex/sessions/2026/12/21/rollout-2026-12-21T13-24-00-${id(n)}.jsonl`;
  const rollout = [jsonl({ type: 'session_meta', payload: { cwd: '/work/site' } }, event('item_completed', { item: { type: 'UserMessage', content: [{ type: 'text', text: 'Make the page faster' }] } }), event('task_complete')), 5];
  const files = { [log(1)]: rollout, [log(2)]: rollout, [log(3)]: rollout };
  const titles = async (extra, database) => {
    const { sessions } = await scan({ ...files, ...extra }, [], database);
    return sessions.map(s => [s.id.at(-1), s.title, s.project]).sort((a, b) => a[0].localeCompare(b[0])).map(s => s.slice(1));
  };
  const spawn = 'CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT);';
  assert.deepEqual(await titles({}, `${spawn}
    CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT, rollout_path TEXT, name TEXT, agent_nickname TEXT);
    INSERT INTO threads VALUES ('${id(1)}', 'Make the page faster, please', '/work/site', '', 'Page speed', NULL),
      ('${id(2)}', 'Make the page faster, please', '/work/site', '', NULL, 'Euler'), ('${id(3)}', '', '/work/site', '', NULL, 'Euler');`),
  [['Page speed', 'site'], ['Make the page faster, please', 'site'], ['Euler', 'site']]);

  // Older versions have no such column and keep the names in a file.
  const index = { '.codex/session_index.jsonl': [jsonl({ id: id(1), thread_name: 'Page speed' }), 5] };
  assert.deepEqual(await titles(index, `${spawn}
    CREATE TABLE threads (id TEXT, title TEXT, cwd TEXT, rollout_path TEXT);
    INSERT INTO threads VALUES ('${id(1)}', 'Make the page faster, please', '/work/site', ''), ('${id(2)}', 'Second', '/work/site', '');`),
  [['Page speed', 'site'], ['Second', 'site'], ['Make the page faster', 'site']]);
  // Without a database the log itself still tells more than its file name.
  assert.deepEqual(await titles(index, null), [['Page speed', 'site'], ['Make the page faster', 'site'], ['Make the page faster', 'site']]);
});
