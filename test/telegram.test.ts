// The bot runs against a fake Telegram API: every API call is recorded, updates are fed in by hand.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Control, type HookOutput } from '../src/core/control.js';
import { Monitor } from '../src/core/monitor.js';
import { startBot } from '../src/telegram/bot.js';
import { sleep, tempConfig } from './helpers.js';

const ME = 111, STRANGER = 999;

async function setup() {
  const cfg = tempConfig({ ENABLE: 'telegram', TELEGRAM_BOT_TOKEN: '123:test', TELEGRAM_ALLOWED_IDS: String(ME) });
  const control = new Control(cfg);
  const calls: { method: string; payload: any; result?: any }[] = [];
  let msgId = 100;
  const { bot } = await startBot(cfg, control, new Monitor(cfg, control), {
    noPolling: true,
    botInfo: { id: 1, is_bot: true, first_name: 'cw', username: 'cw_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false } as any,
    transformer: async (_prev, method, payload) => {
      const result = method === 'sendMessage' ? { message_id: ++msgId, date: 0, chat: { id: (payload as any).chat_id, type: 'private' }, text: (payload as any).text } : true;
      calls.push({ method, payload, result });
      return { ok: true, result } as any;
    },
  });
  let upd = 0;
  const from = (id: number) => ({ id, is_bot: false, first_name: 'u' });
  const send = {
    text: (text: string, replyTo?: number, user = ME) => bot.handleUpdate({ update_id: ++upd, message: { message_id: ++msgId, date: 0, chat: { id: user, type: 'private', first_name: 'u' }, from: from(user), text, ...(replyTo ? { reply_to_message: { message_id: replyTo, date: 0, chat: { id: user, type: 'private', first_name: 'u' } } } : {}) } } as any),
    click: (data: string, user = ME) => bot.handleUpdate({ update_id: ++upd, callback_query: { id: String(++upd), from: from(user), chat_instance: 'x', data, message: { message_id: 1, date: 0, chat: { id: user, type: 'private', first_name: 'u' } } } } as any),
  };
  const hook = (kind: 'hook' | 'ask', ev: object) => new Promise<HookOutput>((resolve) => { control.onHook(kind, ev, resolve); });
  const sent = () => calls.filter((c) => c.method === 'sendMessage');
  return { cfg, control, calls, sent, send, hook };
}

test('strangers are refused and told their ID; the owner gets help', async () => {
  const t = await setup();
  await t.send.text('/start', undefined, STRANGER);
  assert.match(t.sent().at(-1)!.payload.text, /Доступ заборонено[\s\S]*999/);
  await t.send.text('/start');
  assert.match(t.sent().at(-1)!.payload.text, /Claude Watcher/);
  await t.send.click('p:1:1', STRANGER);
  assert.equal(t.calls.at(-1)!.payload.text, 'Доступ заборонено');
});

test('a permission request comes with buttons, and the button decides it', async () => {
  const t = await setup();
  t.control.action({ sid: 'sA', action: 'control', on: true });
  const out = t.hook('hook', { session_id: 'sA', hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push --force' } });
  await sleep(20);
  const msg = t.sent().at(-1)!.payload;
  assert.equal(msg.chat_id, ME);
  assert.match(msg.text, /чекає дозволу[\s\S]*git push --force/);
  const allow = msg.reply_markup.inline_keyboard[0][0];
  assert.equal(allow.text, '✅ Дозволити');
  await t.send.click(allow.callback_data);
  assert.deepEqual(await out, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  await sleep(20);
  const edit = t.calls.find((c) => c.method === 'editMessageText');
  assert.match(edit!.payload.text, /Дозволено/);
});

test('without control the message offers to turn control on', async () => {
  const t = await setup();
  await t.hook('hook', { session_id: 'sB', hook_event_name: 'PermissionRequest', tool_name: 'Edit', tool_input: { file_path: '/x.ts' } });
  await sleep(20);
  const btn = t.sent().at(-1)!.payload.reply_markup.inline_keyboard[0][0];
  assert.equal(btn.text, '🎛 Керувати з Telegram');
  await t.send.click(btn.callback_data);
  assert.equal(t.control.view('sB')!.control, true);
});

test('questions: a single choice is one tap, several questions need "send", a reply is a free answer', async () => {
  const t = await setup();
  t.control.action({ sid: 'sC', action: 'control', on: true });
  const one = t.hook('ask', { session_id: 'sC', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'DB?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }] } });
  await sleep(20);
  const kb = t.sent().at(-1)!.payload.reply_markup.inline_keyboard;
  await t.send.click(kb[1][0].callback_data);
  assert.deepEqual((await one as any).hookSpecificOutput.updatedInput.answers, { 'DB?': 'Postgres' });

  const many = t.hook('ask', { session_id: 'sC', hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [
    { question: 'Extras?', multiSelect: true, options: [{ label: 'Docker' }, { label: 'CI' }] },
    { question: 'Name?', options: [{ label: 'demo' }] },
  ] } });
  await sleep(20);
  const m = t.sent().at(-1)!;
  const rows = m.payload.reply_markup.inline_keyboard;
  await t.send.click(rows[0][0].callback_data);
  await t.send.click(rows[1][0].callback_data);
  // the second question gets a free-form answer by reply; with every question answered it is sent at once
  await t.send.text('my-app', m.result.message_id);
  const answers = (await many as any).hookSpecificOutput.updatedInput.answers;
  assert.deepEqual(answers, { 'Extras?': 'Docker, CI', 'Name?': 'my-app' });
});

test('finished work is reported, and a reply to it is delivered to the waiting session', async () => {
  const t = await setup();
  t.control.action({ sid: 'sD', action: 'control', on: true });
  await t.hook('hook', { session_id: 'sD', hook_event_name: 'UserPromptSubmit' });
  const stop = t.hook('hook', { session_id: 'sD', hook_event_name: 'Stop', last_assistant_message: 'Тести проходять.' });
  await sleep(20);
  const done = t.sent().at(-1)!;
  assert.match(done.payload.text, /завершив роботу[\s\S]*Тести проходять[\s\S]*чекає твоєї відповіді/);
  await t.send.text('Тепер оновлення README', done.result.message_id);
  assert.match(((await stop) as any).reason, /Тепер оновлення README$/);
  assert.match(t.sent().at(-1)!.payload.text, /Надіслано Claude/);
});

test('when Claude goes on by itself, the waiting message says so and replies queue up', async () => {
  const t = await setup();
  t.control.queuePollMs = 10;
  t.control.action({ sid: 'sF', action: 'control', on: true });
  const file = path.join(t.cfg.claudeDir, 'projects', 'p', 'sF.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  const stop = t.hook('hook', { session_id: 'sF', hook_event_name: 'Stop', transcript_path: file, last_assistant_message: 'Чекаю на агента.' });
  await sleep(20);
  const done = t.sent().at(-1)!;
  assert.match(done.payload.text, /чекає твоєї відповіді/);
  // a background agent reports back: Claude Code queues its message
  fs.appendFileSync(file, JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: '<agent-message from="a1">звіт</agent-message>' }) + '\n');
  assert.equal(await stop, null);
  await sleep(20);
  const edit = t.calls.find((c) => c.method === 'editMessageText')!;
  assert.equal(edit.payload.message_id, done.result.message_id);
  assert.match(edit.payload.text, /Чекаю на агента[\s\S]*продовжив роботу сам/);
  assert.doesNotMatch(edit.payload.text, /чекає твоєї відповіді/);
  await t.send.text('ок', done.result.message_id);
  assert.equal(t.sent().at(-1)!.payload.text, '🕓 Повідомлення в черзі: дійде, коли Claude наступного разу завершить хід.');
});

test('plain text goes to the only session that waits for an answer', async () => {
  const t = await setup();
  t.control.action({ sid: 'sE', action: 'control', on: true });
  const stop = t.hook('hook', { session_id: 'sE', hook_event_name: 'Stop' });
  await sleep(20);
  await t.send.text('продовжуй');
  assert.match(((await stop) as any).reason, /продовжуй$/);
});
