import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Secret shared by the server and the hook clients. It lives next to the installed hook clients
 * (<claude dir>/monitor/token), so a client finds it without any configuration.
 */
export function loadToken(monitorDir: string): string {
  fs.mkdirSync(monitorDir, { recursive: true });
  const file = path.join(monitorDir, 'token');
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    if (t.length >= 32) return t;
  } catch { /* none yet */ }
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(file, t, { mode: 0o600 });
  return t;
}
