// HTTP server: always receives the hooks; serves the web UI and its API only when ENABLE has "web".
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from '../config.js';
import type { Control } from '../core/control.js';
import type { Monitor } from '../core/monitor.js';
import type { ActionRequest, Snapshot } from '../shared/types.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2',
};

/** Built web UI: dist/web next to the compiled server, or WEB_DIR. */
function findWebDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [process.env.WEB_DIR, path.resolve(here, '../../web'), path.resolve(here, '../../dist/web')].filter(Boolean) as string[];
  return candidates.find((d) => fs.existsSync(path.join(d, 'index.html')) && fs.existsSync(path.join(d, 'assets'))) ?? null;
}

function readBody(req: http.IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (d: Buffer) => { size += d.length; if (size > limit) { resolve(null); req.destroy(); } else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}
const parse = (s: string | null): any => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export interface WebServer { server: http.Server; broadcast(snap: Snapshot): void }

export function startServer(cfg: Config, token: string, control: Control, monitor: Monitor): Promise<WebServer> {
  const web = cfg.enable.has('web');
  const webDir = web ? findWebDir() : null;
  if (web && !webDir) console.warn('[web] built UI not found (dist/web). Run "npm run build". The API still works.');
  const allowed = new Set<string>(cfg.allowedHosts);
  const allowPort = (port: number) => { for (const h of ['127.0.0.1', 'localhost', '[::1]']) allowed.add(`${h}:${port}`); };
  allowPort(cfg.port);
  const sse = new Set<http.ServerResponse>();
  const send = (res: http.ServerResponse, code: number, body = '', type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };

  const server = http.createServer(async (req, res) => {
    // Only the allowed hosts and same-origin pages: blocks DNS rebinding and requests from other sites.
    if (!allowed.has(String(req.headers.host || ''))) return send(res, 403);
    const origin = req.headers.origin;
    if (origin && !allowed.has(origin.replace(/^https?:\/\//, ''))) return send(res, 403);
    const url = new URL(req.url || '/', 'http://x');

    if (req.method === 'POST') {
      if (req.headers['x-monitor-token'] !== token) return send(res, 403);
      if (url.pathname === '/hook' || url.pathname === '/hook/ask') {
        const ev = parse(await readBody(req, 8 * 1024 * 1024));
        if (!ev) return send(res, 400);
        let sent = false;
        const cancel = control.onHook(url.pathname === '/hook/ask' ? 'ask' : 'hook', ev, (out) => {
          if (sent) return; sent = true;
          send(res, 200, out ? JSON.stringify(out) : '');
        });
        res.on('close', () => { if (!sent) { sent = true; cancel(); } });
        return;
      }
      if (url.pathname === '/statusline') {
        const ev = parse(await readBody(req, 1024 * 1024));
        return send(res, 200, ev ? control.statusLine(ev) : '', 'text/plain; charset=utf-8');
      }
      if (url.pathname === '/limits') {
        const ev = parse(await readBody(req, 256 * 1024));
        if (!ev) return send(res, 400);
        control.onLimits({ ...ev, source: ev.source || 'app' });
        return send(res, 200, '{"ok":true}');
      }
      if (web && url.pathname === '/api/action') {
        const body = parse(await readBody(req, 256 * 1024)) as ActionRequest | null;
        return send(res, 200, JSON.stringify(body?.sid ? control.action(body) : { ok: false, error: 'Некоректний запит' }));
      }
      return send(res, 404);
    }

    if (url.pathname === '/healthz') return send(res, 200, JSON.stringify({ ok: true, enable: [...cfg.enable] }));
    if (!web) return send(res, 404, 'Web UI is off (ENABLE has no "web").', 'text/plain; charset=utf-8');
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(monitor.snapshot())}\n\n`);
      sse.add(res);
      req.on('close', () => sse.delete(res));
      return;
    }
    if (url.pathname === '/api/sessions') return send(res, 200, JSON.stringify(monitor.snapshot()));
    if (url.pathname === '/api/event') {
      const d = monitor.eventDetail(url.searchParams.get('sid') || '', Number(url.searchParams.get('i')));
      return send(res, d ? 200 : 404, JSON.stringify(d ?? {}));
    }
    if (!webDir) return send(res, 503, 'Web UI is not built. Run "npm run build".', 'text/plain; charset=utf-8');
    // static files of the built UI; the pages get the token injected
    const pages: Record<string, string> = { '/': 'index.html', '/index.html': 'index.html', '/3d': '3d.html', '/3d.html': '3d.html' };
    const rel = pages[url.pathname] ?? decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(webDir, rel));
    if (!file.startsWith(webDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404);
    const ext = path.extname(file);
    if (ext === '.html') return send(res, 200, fs.readFileSync(file, 'utf8').replace('__MONITOR_TOKEN__', token), MIME['.html']);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': rel.startsWith('assets/') ? 'max-age=31536000, immutable' : 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });

  let last = '';
  const broadcast = (snap: Snapshot) => {
    if (!sse.size) return;
    const key = JSON.stringify([snap.sessions, snap.limits]);
    if (key === last) return;
    last = key;
    const payload = `data: ${JSON.stringify(snap)}\n\n`;
    for (const r of sse) r.write(payload);
  };
  setInterval(() => { for (const r of sse) r.write(': ping\n\n'); }, 20_000).unref();

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => {
      const a = server.address();
      if (a && typeof a === 'object') allowPort(a.port); // PORT=0 picks a free port
      resolve({ server, broadcast });
    });
  });
}
