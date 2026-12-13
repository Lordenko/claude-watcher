import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Control, type HookOutput } from '../src/core/control.js';
import { loadConfig } from '../src/config.js';
import { sleep, tempConfig } from './helpers.js';

const hook = (c: Control, kind: 'hook' | 'ask', ev: object) =>
  new Promise<HookOutput>((resolve) => { c.onHook(kind, ev, resolve); });

test('ENABLE picks features and rejects unknown ones', () => {
  assert.deepEqual([...tempConfig({ ENABLE: 'telegram,web', TELEGRAM_BOT_TOKEN: 'x' }).enable].sort(), ['telegram', 'web']);
  assert.deepEqual([...tempConfig({ ENABLE: '' }).enable], []);
  const saved = { ...process.env };
  try {
    process.env.ENABLE = 'web,radio';
    assert.throws(() => loadConfig(), /unknown feature "radio"/);
    process.env.ENABLE = 'telegram'; delete process.env.TELEGRAM_BOT_TOKEN;
    assert.throws(() => loadConfig(), /TELEGRAM_BOT_TOKEN is empty/);
  } finally { process.env = saved; }
});

test('without control, hooks answer at once and Claude keeps its own prompts', async () => {
  const c = new Control(tempConfig());
  assert.equal(await hook(c, 'hook', { session_id: 's1', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }), null);
  assert.equal(c.view('s1')!.perm!.input, 'ls');
  assert.equal(c.view('s1')!.perm!.waiting, false);
  assert.equal(await hook(c, 'hook', { session_id: 's1', hook_event_name: 'Stop' }), null);
  assert.equal(c.view('s1')!.perm, null);
});

test('permission decided from outside goes back to Claude Code', async () => {
  const c = new Control(tempConfig());
  c.action({ sid: 's2', action: 'control', on: true });
  let seen = 0;
  c.on('permission', (_sid, p) => { seen = p.id; });
  const out = hook(c, 'hook', { session_id: 's2', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } });
  assert.equal(c.view('s2')!.perm!.waiting, true);
  assert.deepEqual(c.action({ sid: 's2', action: 'permission', id: seen, decision: 'deny' }), { ok: true });
  assert.deepEqual(await out, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Користувач відхилив цю дію через Claude Watcher.' } } });
  assert.equal(c.action({ sid: 's2', action: 'permission', id: seen, decision: 'allow' }).ok, false, 'a second decision is refused');
});

test('questions are answered with updatedInput.answers', async () => {
  const c = new Control(tempConfig({ CONTROL_DEFAULT: 'true' }));
  const questions = [{ question: 'DB?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }];
  const out = hook(c, 'ask', { session_id: 's3', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions } });
  const id = c.view('s3')!.ask!.id;
  assert.equal(c.action({ sid: 's3', action: 'answer', id, answers: {} }).ok, false);
  assert.equal(c.action({ sid: 's3', action: 'answer', id, answers: { 'DB?': 'Postgres' } }).ok, true);
  assert.deepEqual(await out, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Відповідь надано через Claude Watcher', updatedInput: { questions, answers: { 'DB?': 'Postgres' } } } });
});

test('the ask endpoint ignores other tools', async () => {
  const c = new Control(tempConfig({ CONTROL_DEFAULT: 'true' }));
  assert.equal(await hook(c, 'ask', { session_id: 's4', hook_event_name: 'PreToolUse', tool_name: 'Bash' }), null);
});

test('a reply reaches a waiting Stop hook, and queued replies go out on the next Stop', async () => {
  const c = new Control(tempConfig());
  const stops: boolean[] = [];
  c.on('stop', (i) => stops.push(i.awaiting));
  // queued while busy, delivered on the next Stop
  assert.deepEqual(c.action({ sid: 's5', action: 'reply', text: 'далі' }), { ok: true, delivered: false });
  const first = await hook(c, 'hook', { session_id: 's5', hook_event_name: 'Stop' });
  assert.equal((first as any).decision, 'block');
  assert.match((first as any).reason, /далі$/);
  assert.deepEqual(stops, [], 'a delivered queue is not the end of the work');
  // with control on, Stop waits for the reply
  c.action({ sid: 's5', action: 'control', on: true });
  const waiting = hook(c, 'hook', { session_id: 's5', hook_event_name: 'Stop', last_assistant_message: 'Готово' });
  assert.ok(c.view('s5')!.awaiting);
  assert.deepEqual(stops, [true]);
  assert.deepEqual(c.action({ sid: 's5', action: 'reply', text: 'перевір тести' }), { ok: true, delivered: true });
  assert.match(((await waiting) as any).reason, /перевір тести$/);
  // switching control off frees a waiting hook
  const freed = hook(c, 'hook', { session_id: 's5', hook_event_name: 'Stop' });
  c.action({ sid: 's5', action: 'control', on: false });
  assert.equal(await freed, null);
});

test('a waiting Stop lets go as soon as Claude Code queues something itself', async () => {
  const cfg = tempConfig({ CONTROL_DEFAULT: 'true', HOST_CLAUDE_DIR: '/home/someone/.claude' });
  const c = new Control(cfg);
  c.queuePollMs = 10;
  const ends: string[] = [];
  c.on('resolved', (_sid, kind, _id, how) => { if (kind === 'reply') ends.push(how); });
  const file = path.join(cfg.claudeDir, 'projects', 'p', 's6.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const enqueue = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>…</task-notification>' }) + '\n';
  fs.writeFileSync(file, enqueue); // queued before the turn ended: already taken care of
  // the hook gives the host's path; inside Docker the same file is under CLAUDE_CONFIG_DIR
  let done = false;
  const out = hook(c, 'hook', { session_id: 's6', hook_event_name: 'Stop', transcript_path: '/home/someone/.claude/projects/p/s6.jsonl' });
  out.then(() => { done = true; });
  fs.appendFileSync(file, '{"type":"system","subtype":"stop_hook_summary"}\n' + enqueue.slice(0, 20));
  await sleep(60);
  assert.equal(done, false, 'other records and a half-written line do not end the wait');
  assert.ok(c.view('s6')!.awaiting);
  fs.appendFileSync(file, enqueue.slice(20));
  assert.equal(await out, null);
  assert.deepEqual(ends, ['resumed']);
  assert.equal(c.view('s6')!.awaiting, null);
  assert.equal(c.view('s6')!.busy, true, 'Claude goes on with what was queued');

  // without transcript_path the transcript is found by the session id
  const again = hook(c, 'hook', { session_id: 's6', hook_event_name: 'Stop' });
  await sleep(30);
  fs.appendFileSync(file, enqueue);
  assert.equal(await again, null);
  assert.deepEqual(ends, ['resumed', 'resumed']);

  // a file outside the Claude folder is never read
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-out-')), 's7.jsonl');
  fs.writeFileSync(outside, '');
  const held = hook(c, 'hook', { session_id: 's7', hook_event_name: 'Stop', transcript_path: outside });
  fs.appendFileSync(outside, enqueue);
  await sleep(60);
  assert.ok(c.view('s7')!.awaiting);
  c.action({ sid: 's7', action: 'control', on: false });
  assert.equal(await held, null);
  assert.deepEqual(ends, ['resumed', 'resumed', 'cancelled']);
});

test('plan limits from the status line and from the app format', () => {
  const c = new Control(tempConfig());
  const soon = Math.round(Date.now() / 1000) + 3600;
  assert.match(c.statusLine({ model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: 41.4, resets_at: soon } } }), /^Opus · 5 год: 41% \(до \d\d:\d\d\)$/);
  assert.equal(c.limitsView()!.fiveHour!.used, 41.4);
  c.onLimits({ source: 'app', plan: 'Max', windows: [{ label: 'Weekly · all models', percentUsed: 19, resetsAt: new Date(Date.now() + 86400e3).toISOString() }] });
  const v = c.limitsView()!;
  assert.equal(v.sevenDay!.used, 19);
  assert.equal(v.fiveHour!.used, 41.4, 'a known window that has not reset is kept');
  assert.equal(v.plan, 'Max');
});
