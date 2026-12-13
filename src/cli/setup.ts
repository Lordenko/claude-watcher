#!/usr/bin/env node
// Installs or removes the Claude Watcher hooks and status line in the global Claude Code settings.
//   claude-watcher-setup install [--runtime sh|node]
//   claude-watcher-setup uninstall
// A timestamped backup of settings.json is written to <claude dir>/monitor/ before every change.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { loadToken } from '../core/token.js';

// our clients, including the statusline.js of the first JavaScript version
const MARK = /monitor\/(hook\.(sh|js)|statusline\.js)/;
const STATUS_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'Notification', 'SubagentStart', 'SubagentStop', 'StopFailure'];

type HookHandler = { type: string; command?: string; timeout?: number; async?: boolean };
type Group = { matcher?: string; hooks?: HookHandler[] };
type Settings = { hooks?: Record<string, Group[]>; statusLine?: { type: string; command: string }; [k: string]: unknown };

const cfg = loadConfig();
const settingsFile = path.join(cfg.claudeDir, 'settings.json');
const here = path.dirname(fileURLToPath(import.meta.url));
// compiled: dist/src/cli/setup.js -> clients in dist/clients (js) and <repo>/clients (sh)
const repoRoot = [path.resolve(here, '../../..'), path.resolve(here, '../..')].find((d) => fs.existsSync(path.join(d, 'clients', 'hook.sh'))) ?? path.resolve(here, '../../..');

const norm = (p: string) => p.replace(/\\/g, '/');
const isOurs = (cmd?: string) => MARK.test(norm(cmd || ''));

function read(): Settings {
  if (!fs.existsSync(settingsFile)) return {};
  try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')); }
  catch (e) { console.error(`Не вдалося прочитати ${settingsFile}: ${(e as Error).message}\nВиправ JSON вручну й спробуй знову.`); process.exit(1); }
}

function backup(): void {
  if (!fs.existsSync(settingsFile)) return;
  const dest = path.join(cfg.monitorDir, `settings.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.copyFileSync(settingsFile, dest);
  console.log('Резервна копія налаштувань:', dest);
}

function strip(s: Settings): number {
  let removed = 0;
  for (const [ev, groups] of Object.entries(s.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    const keep = groups.filter((g) => !(g.hooks ?? []).some((h) => isOurs(h.command)));
    removed += groups.length - keep.length;
    if (keep.length) s.hooks![ev] = keep; else delete s.hooks![ev];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  if (s.statusLine && isOurs(s.statusLine.command)) delete s.statusLine;
  return removed;
}

function hasCurl(): boolean {
  try { execFileSync('curl', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

function install(runtime: 'sh' | 'node'): void {
  fs.mkdirSync(cfg.monitorDir, { recursive: true });
  loadToken(cfg.monitorDir); // the clients read it; create it now so they work before the server's first start
  fs.writeFileSync(path.join(cfg.monitorDir, 'url'), `http://127.0.0.1:${cfg.port || 4317}\n`); // where the clients send events
  const hostDir = norm(path.posix.join(norm(cfg.hostClaudeDir), 'monitor'));
  let client: string;
  if (runtime === 'sh') {
    const dest = path.join(cfg.monitorDir, 'hook.sh');
    // strip CRs: a checkout on Windows may have CRLF line ends, which break a POSIX shell
    fs.writeFileSync(dest, fs.readFileSync(path.join(repoRoot, 'clients', 'hook.sh'), 'utf8').replace(/\r\n/g, '\n'));
    fs.chmodSync(dest, 0o755);
    client = `"${hostDir}/hook.sh"`;
  } else {
    const src = [path.join(repoRoot, 'dist', 'clients', 'hook.js'), path.join(here, '../../clients/hook.js')].find((f) => fs.existsSync(f));
    if (!src) { console.error('Не знайдено dist/clients/hook.js. Спершу виконай "npm run build".'); process.exit(1); }
    fs.copyFileSync(src, path.join(cfg.monitorDir, 'hook.js'));
    fs.writeFileSync(path.join(cfg.monitorDir, 'package.json'), '{ "type": "module" }\n');
    client = `node "${hostDir}/hook.js"`;
  }
  console.log(`Клієнт хуків (${runtime}) скопійовано в ${cfg.monitorDir}`);
  for (const old of ['statusline.js', 'settings.backup.json']) fs.rmSync(path.join(cfg.monitorDir, old), { force: true }); // left by the first version

  const s = read();
  backup();
  strip(s);
  s.hooks ??= {};
  const add = (ev: string, handler: HookHandler, matcher?: string) => {
    (s.hooks![ev] ??= []).push({ ...(matcher ? { matcher } : {}), hooks: [handler] });
  };
  const sec = (ms: number) => Math.ceil(ms / 1000) + 60;
  add('Stop', { type: 'command', command: `${client} hook`, timeout: sec(cfg.replyWaitMs) });
  add('PermissionRequest', { type: 'command', command: `${client} hook`, timeout: sec(cfg.permWaitMs) });
  for (const ev of STATUS_EVENTS) add(ev, { type: 'command', command: `${client} hook`, timeout: 5, async: true });
  // Claude's questions: a blocking PreToolUse hook only for AskUserQuestion, so the panel or the bot can answer
  add('PreToolUse', { type: 'command', command: `${client} hook/ask`, timeout: sec(cfg.askWaitMs) }, 'AskUserQuestion');
  if (!s.statusLine || isOurs(s.statusLine.command)) {
    s.statusLine = { type: 'command', command: `${client} statusline` };
    console.log('Статус-рядок із лімітами плану встановлено.');
  } else {
    console.log(`У тебе вже є власний statusLine, його не змінено. Щоб ліміти потрапляли в панель, твій скрипт може також передавати свій stdin команді: ${client} statusline`);
  }
  fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2) + '\n');
  console.log(`Хуки додано в ${settingsFile}: ${2 + STATUS_EVENTS.length} подій і запитання Claude.`);
  console.log('Активні сесії Claude Code підхоплять їх автоматично.');
}

function uninstall(): void {
  const s = read();
  backup();
  const n = strip(s);
  fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2) + '\n');
  console.log(n ? `Видалено хуків Claude Watcher: ${n}. Інші хуки не змінено.` : 'Хуків Claude Watcher у налаштуваннях не знайдено.');
  console.log(`Файли в ${cfg.monitorDir} можна видалити вручну.`);
}

const [cmd, ...rest] = process.argv.slice(2);
const flag = rest.indexOf('--runtime');
const asked = flag >= 0 ? rest[flag + 1] : undefined;
if (asked && asked !== 'sh' && asked !== 'node') { console.error('--runtime: sh або node'); process.exit(1); }
const runtime: 'sh' | 'node' = (asked as 'sh' | 'node') ?? (process.platform === 'win32' || !hasCurl() ? 'node' : 'sh');

if (cmd === 'install') install(runtime);
else if (cmd === 'uninstall') uninstall();
else { console.log('Використання: setup install [--runtime sh|node] | uninstall'); process.exit(1); }
