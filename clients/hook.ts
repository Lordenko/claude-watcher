#!/usr/bin/env node
// Claude Watcher hook client (Node, used on Windows): the same protocol as hook.sh.
// Forwards the hook's JSON from stdin to the local server and prints its answer.
// Usage: node hook.js [hook|hook/ask|statusline]
// No imports beyond Node built-ins, so the file can be copied anywhere on its own.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const done = (): never => process.exit(0);
setTimeout(done, 710_000).unref();

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (f: string) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim(); } catch { return ''; } };
const base = process.env.CLAUDE_WATCHER_URL || read('url') || 'http://127.0.0.1:4317';
const target = new URL(base.replace(/\/+$/, '') + '/' + (process.argv[2] || 'hook'));
const token = read('token');
if (!token) done();

const chunks: Buffer[] = [];
process.stdin.on('data', (d: Buffer) => chunks.push(d));
process.stdin.on('error', done);
process.stdin.on('end', () => {
  const body = Buffer.concat(chunks);
  const req = http.request(target, {
    method: 'POST', timeout: 700_000,
    headers: { 'Content-Type': 'application/json', 'Content-Length': body.length, 'X-Monitor-Token': token },
  }, (res) => {
    const out: Buffer[] = [];
    res.on('data', (d: Buffer) => out.push(d));
    res.on('end', () => { if (res.statusCode === 200) process.stdout.write(Buffer.concat(out)); done(); });
  });
  req.on('error', done);
  req.on('timeout', () => { req.destroy(); done(); });
  req.end(body);
});
