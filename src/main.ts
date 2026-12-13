#!/usr/bin/env node
// Claude Watcher: watches every Claude Code session on this machine.
// ENABLE=web,telegram picks what runs; the hook receiver always runs because both need it.
import { loadConfig } from './config.js';
import { Control } from './core/control.js';
import { Monitor } from './core/monitor.js';
import { loadToken } from './core/token.js';
import { startServer } from './http/server.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const token = loadToken(cfg.monitorDir);
  const control = new Control(cfg);
  const monitor = new Monitor(cfg, control);
  const { broadcast } = await startServer(cfg, token, control, monitor);

  let bot: { stop(): Promise<void> } | null = null;
  if (cfg.enable.has('telegram')) {
    const { startBot } = await import('./telegram/bot.js');
    bot = await startBot(cfg, control, monitor);
  }

  // one snapshot a second (and right after any hook event) feeds the web UI
  let pending = false;
  const tick = () => {
    pending = false;
    try { broadcast(monitor.snapshot()); } catch (e) { console.error('snapshot failed:', e); }
  };
  control.on('change', () => { if (!pending) { pending = true; setTimeout(tick, 50); } });
  setInterval(tick, 1000);

  const parts = [...cfg.enable].join(', ') || 'нічого (лише приймач хуків)';
  console.log(`Claude Watcher: ${parts}`);
  console.log(`  хуки й API: http://${cfg.host}:${cfg.port}   дані Claude Code: ${cfg.claudeDir}`);
  if (cfg.enable.has('web')) console.log(`  панель: http://127.0.0.1:${cfg.port}   3D: http://127.0.0.1:${cfg.port}/3d`);

  const stop = async () => { await bot?.stop().catch(() => {}); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
