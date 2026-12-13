import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type Config } from '../src/config.js';

/** A config that points at a fresh, empty Claude folder. */
export function tempConfig(env: Record<string, string> = {}): Config {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
  const saved = { ...process.env };
  Object.assign(process.env, { CLAUDE_WATCHER_NO_DOTENV: '1', CLAUDE_CONFIG_DIR: dir, PORT: '0', ENABLE: 'web', ...env });
  try { return loadConfig(); } finally { process.env = saved; }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
