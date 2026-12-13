#!/usr/bin/env node
// Sends plan limits to the server in the Claude app's usage format.
// stdin: { "plan": "Max", "windows": [ { "label": "5-hour limit", "percentUsed": 41, "resetsAt": "2026-12-13T01:00:00Z" }, ... ] }
// (the whole usage result with a "plan" object inside is accepted too)
import { loadConfig } from '../config.js';
import { loadToken } from '../core/token.js';

const cfg = loadConfig();
const chunks: Buffer[] = [];
process.stdin.on('data', (d: Buffer) => chunks.push(d));
process.stdin.on('end', async () => {
  let usage: any;
  try { usage = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { console.error('Очікую JSON з полем windows'); process.exit(1); }
  if (usage?.plan && typeof usage.plan === 'object') usage = usage.plan;
  if (!Array.isArray(usage?.windows)) { console.error('Немає поля windows'); process.exit(1); }
  try {
    const res = await fetch(`http://127.0.0.1:${cfg.port}/limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Monitor-Token': loadToken(cfg.monitorDir) },
      body: JSON.stringify({ source: 'app', plan: usage.plan, windows: usage.windows }),
    });
    console.log(res.ok ? 'Ліміти надіслано' : `Сервер відповів ${res.status}`);
    process.exit(res.ok ? 0 : 1);
  } catch (e) {
    console.error('Сервер недоступний:', (e as Error).message);
    process.exit(1);
  }
});
