import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Control } from '../src/core/control.js';
import { Monitor } from '../src/core/monitor.js';
import { loadToken } from '../src/core/token.js';
import { startServer } from '../src/http/server.js';
import { sleep, tempConfig } from './helpers.js';

const root = path.resolve(import.meta.dirname, '..');
const cfg = tempConfig({ ENABLE: 'web' });
const token = loadToken(cfg.monitorDir);
const control = new Control(cfg);
let port = 0;
let close = () => {};

before(async () => {
  const { server } = await startServer(cfg, token, control, new Monitor(cfg, control));
  port = (server.address() as AddressInfo).port;
  close = () => server.close();
  // put both hook clients where setup would install them
  fs.copyFileSync(path.join(root, 'clients', 'hook.sh'), path.join(cfg.monitorDir, 'hook.sh'));
  fs.copyFileSync(path.join(root, 'dist', 'clients', 'hook.js'), path.join(cfg.monitorDir, 'hook.js'));
  fs.writeFileSync(path.join(cfg.monitorDir, 'package.json'), '{ "type": "module" }');
});
after(() => close());

const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Monitor-Token': token, ...headers }, body: JSON.stringify(body) });

function client(kind: 'node' | 'sh', arg: string, input: object): Promise<string> {
  const [cmd, args] = kind === 'node' ? ['node', [path.join(cfg.monitorDir, 'hook.js'), arg]] : ['sh', [path.join(cfg.monitorDir, 'hook.sh'), arg]];
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args as string[], { env: { ...process.env, CLAUDE_WATCHER_URL: `http://127.0.0.1:${port}` } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`exit ${code}`))));
    p.stdin.end(JSON.stringify(input));
  });
}

test('requests without the token, from another host or another site are refused', async () => {
  assert.equal((await post('/hook', {}, { 'X-Monitor-Token': 'wrong' })).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/sessions`, { headers: { Origin: 'http://evil.example' } })).status, 403);
  // fetch() may not set Host, so use http.get (DNS rebinding sends a foreign Host to 127.0.0.1)
  const viaOtherHost = await new Promise<number>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/api/sessions', headers: { Host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode!); }).on('error', reject);
  });
  assert.equal(viaOtherHost, 403);
});

test('the web UI is served with the token injected', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/`);
  if (res.status === 503) return; // web UI not built in this checkout
  assert.equal(res.status, 200);
  assert.match(await res.text(), new RegExp(`content="${token}"`));
});

for (const kind of ['node', 'sh'] as const) {
  test(`${kind} hook client: a permission decided in the panel reaches Claude Code`, async () => {
    const sid = `perm-${kind}`;
    await post('/api/action', { sid, action: 'control', on: true });
    const out = client(kind, 'hook', { session_id: sid, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm publish' } });
    let perm = null;
    for (let i = 0; i < 50 && !perm; i++) { await sleep(50); perm = control.view(sid)?.perm; }
    assert.ok(perm?.waiting);
    assert.deepEqual(await (await post('/api/action', { sid, action: 'permission', id: perm!.id, decision: 'allow' })).json(), { ok: true });
    assert.deepEqual(JSON.parse(await out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  });

  test(`${kind} hook client: prints nothing for status events and the status line text`, async () => {
    assert.equal(await client(kind, 'hook', { session_id: `st-${kind}`, hook_event_name: 'PreToolUse', tool_name: 'Read' }), '');
    assert.equal(await client(kind, 'statusline', { model: { display_name: 'Opus' }, rate_limits: { seven_day: { used_percentage: 19 } } }), 'Opus · тиждень: 19%');
  });
}

test('hook clients stay silent and exit 0 when the server is down', async () => {
  for (const [cmd, file] of [['node', 'hook.js'], ['sh', 'hook.sh']]) {
    const started = Date.now();
    // a separate process is fine here: nothing in this process has to answer it
    const out = execFileSync(cmd, [path.join(cfg.monitorDir, file), 'hook'], { input: '{"session_id":"x","hook_event_name":"Stop"}', env: { ...process.env, CLAUDE_WATCHER_URL: 'http://127.0.0.1:9' } }).toString();
    assert.equal(out, '');
    assert.ok(Date.now() - started < 5000, `${file} returned quickly`);
  }
});
