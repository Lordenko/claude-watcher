import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Parts of the app that can be switched on with ENABLE (comma separated). */
export type Feature = 'web' | 'telegram';
const FEATURES: Feature[] = ['web', 'telegram'];

function list(v: string | undefined): string[] {
  return (v ?? '').split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
}

function num(name: string, def: number): number {
  const v = process.env[name];
  if (v == null || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number, got "${v}"`);
  return n;
}

function bool(name: string, def: boolean): boolean {
  const v = (process.env[name] ?? '').trim().toLowerCase();
  if (!v) return def;
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  throw new Error(`${name} must be true or false, got "${v}"`);
}

export interface Config {
  enable: Set<Feature>;
  host: string;
  port: number;
  /** Extra Host header values that are allowed, for example a LAN name (see README: phone access). */
  allowedHosts: string[];
  claudeDir: string;
  monitorDir: string;
  /** Path of the Claude config folder as the host sees it (differs from claudeDir inside Docker). */
  hostClaudeDir: string;
  recentMs: number;
  replyWaitMs: number;
  permWaitMs: number;
  askWaitMs: number;
  controlDefault: boolean;
  telegram: {
    token: string;
    allowedIds: number[];
    notifyDone: boolean;
    doneMinSeconds: number;
  };
}

let envLoaded = false;
/** .env in the working directory, if any. Variables already set (Docker, systemd, the shell) win. */
function loadDotEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  const file = path.resolve('.env');
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

export function loadConfig(): Config {
  if (!process.env.CLAUDE_WATCHER_NO_DOTENV) loadDotEnv();
  const enable = new Set<Feature>();
  const raw = list(process.env.ENABLE ?? 'web');
  for (const f of raw) {
    if (!FEATURES.includes(f as Feature)) throw new Error(`ENABLE: unknown feature "${f}". Use any of: ${FEATURES.join(', ')}`);
    enable.add(f as Feature);
  }
  const claudeDir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
  const cfg: Config = {
    enable,
    host: process.env.HOST || '127.0.0.1',
    port: num('PORT', 4317),
    allowedHosts: list(process.env.ALLOWED_HOSTS),
    claudeDir,
    monitorDir: path.join(claudeDir, 'monitor'),
    hostClaudeDir: process.env.HOST_CLAUDE_DIR || claudeDir,
    recentMs: num('RECENT_MINUTES', 15) * 60_000,
    replyWaitMs: num('REPLY_WAIT_MINUTES', 10) * 60_000,
    permWaitMs: num('PERMISSION_WAIT_MINUTES', 2) * 60_000,
    askWaitMs: num('QUESTION_WAIT_MINUTES', 3) * 60_000,
    controlDefault: bool('CONTROL_DEFAULT', false),
    telegram: {
      token: process.env.TELEGRAM_BOT_TOKEN || '',
      allowedIds: list(process.env.TELEGRAM_ALLOWED_IDS).map(Number).filter((n) => Number.isSafeInteger(n)),
      notifyDone: bool('TELEGRAM_NOTIFY_DONE', true),
      doneMinSeconds: num('TELEGRAM_DONE_MIN_SECONDS', 0),
    },
  };
  if (cfg.enable.has('telegram') && !cfg.telegram.token) throw new Error('ENABLE includes telegram, but TELEGRAM_BOT_TOKEN is empty');
  return cfg;
}
