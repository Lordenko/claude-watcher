// Reads Claude Code's own files (session registry, transcripts, subagent transcripts) into session views.
import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import type { EventDetail, SessionView, Snapshot, SubagentView } from '../shared/types.js';
import { type Agent, apply, agentView, newAgent } from './agent.js';
import type { Control } from './control.js';

interface FileState { offset: number; rest: string; mtime: number }
interface Sub { agent: Agent; meta: Record<string, any> }
interface Session { main: Agent; subs: Map<string, Sub> }
interface RegistryEntry { pid: number; sessionId: string; cwd?: string; startedAt?: number; kind?: string; entrypoint?: string; name?: string; status?: string }

export class Monitor {
  private files = new Map<string, FileState>();
  private index = new Map<string, string>();   // sessionId -> transcript path
  private sessions = new Map<string, Session>();
  private lastScan = 0;
  private projects: string;
  private registry: string;

  constructor(private cfg: Config, private control: Control) {
    this.projects = path.join(cfg.claudeDir, 'projects');
    this.registry = path.join(cfg.claudeDir, 'sessions');
    this.scan(true);
  }

  /** New complete JSON lines appended to a file since the last read. */
  private readNewLines(file: string): any[] | null {
    let st: fs.Stats;
    try { st = fs.statSync(file); } catch { return null; }
    let f = this.files.get(file);
    if (!f || st.size < f.offset) { f = { offset: 0, rest: '', mtime: 0 }; this.files.set(file, f); }
    f.mtime = st.mtimeMs;
    if (st.size === f.offset) return [];
    const len = st.size - f.offset;
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, f.offset); } finally { fs.closeSync(fd); }
    f.offset = st.size;
    const lines = (f.rest + buf.toString('utf8')).split('\n');
    f.rest = lines.pop() ?? '';
    const out: any[] = [];
    for (const l of lines) {
      if (!l.trim()) continue;
      try { out.push(JSON.parse(l)); } catch { /* partial or odd line */ }
    }
    return out;
  }

  private scan(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastScan < 5000) return;
    this.lastScan = now;
    let dirs: fs.Dirent[] = [];
    try { dirs = fs.readdirSync(this.projects, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return; }
    for (const d of dirs) {
      const dir = path.join(this.projects, d.name);
      let entries: string[] = [];
      try { entries = fs.readdirSync(dir); } catch { continue; }
      for (const e of entries) if (e.endsWith('.jsonl')) this.index.set(e.slice(0, -6), path.join(dir, e));
    }
  }

  private static pidAlive(pid: number): boolean {
    try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === 'EPERM'; }
  }

  private readRegistry(): Map<string, RegistryEntry> {
    const out = new Map<string, RegistryEntry>();
    let names: string[] = [];
    try { names = fs.readdirSync(this.registry).filter((n) => n.endsWith('.json')); } catch { return out; }
    for (const n of names) {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(this.registry, n), 'utf8')) as RegistryEntry;
        if (d.sessionId && d.pid && Monitor.pidAlive(d.pid)) out.set(d.sessionId, d);
      } catch { /* being written */ }
    }
    return out;
  }

  private update(id: string, file: string): Session {
    let s = this.sessions.get(id);
    if (!s) { s = { main: newAgent(), subs: new Map() }; this.sessions.set(id, s); }
    for (const r of this.readNewLines(file) ?? []) apply(s.main, r);
    const subDir = path.join(path.dirname(file), id, 'subagents');
    let entries: string[] = [];
    try { entries = fs.readdirSync(subDir); } catch { /* no subagents */ }
    for (const e of entries) {
      if (!e.endsWith('.jsonl')) continue;
      const agentId = e.slice(0, -6).replace(/^agent-/, '');
      let sub = s.subs.get(agentId);
      if (!sub) { sub = { agent: newAgent(), meta: {} }; s.subs.set(agentId, sub); }
      for (const r of this.readNewLines(path.join(subDir, e)) ?? []) apply(sub.agent, r);
      try { sub.meta = JSON.parse(fs.readFileSync(path.join(subDir, e.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch { /* not yet */ }
    }
    return s;
  }

  snapshot(): Snapshot {
    const { recentMs } = this.cfg;
    this.scan(false);
    const reg = this.readRegistry();
    const now = Date.now();
    const ids = new Set(reg.keys());
    for (const [id, file] of this.index) {
      let mtime = this.files.get(file)?.mtime;
      if (mtime == null) { try { mtime = fs.statSync(file).mtimeMs; } catch { continue; } }
      if (now - mtime < recentMs) ids.add(id);
    }
    for (const id of reg.keys()) if (!this.index.has(id)) this.scan(true);
    for (const id of this.control.activeIds(recentMs)) { ids.add(id); if (!this.index.has(id)) this.scan(true); }

    const list: SessionView[] = [];
    for (const id of ids) {
      const file = this.index.get(id);
      const r = reg.get(id);
      const s = file ? this.update(id, file) : { main: newAgent(), subs: new Map<string, Sub>() };
      const m = s.main;
      const hv = this.control.view(id);
      const live = !!r || !!hv?.alive;
      const busy = hv?.awaiting ? false : r ? r.status === 'busy' : hv?.alive ? hv.busy : !!(m.lastAt && now - m.lastAt < 60_000);
      // an old session whose file was merely touched (reopened, renamed) is not a recent one
      if (!live && m.lastAt && now - m.lastAt > recentMs) continue;

      // subagents: the owner is whichever agent issued the spawning tool_use
      const subs: SubagentView[] = [];
      for (const [agentId, sub] of s.subs) {
        const meta = sub.meta || {};
        let parent = 'main';
        let call = m.agentCalls.get(meta.toolUseId);
        if (!call) for (const [oid, o] of s.subs) if (o.agent.agentCalls.has(meta.toolUseId)) { parent = oid; call = o.agent.agentCalls.get(meta.toolUseId); }
        const finished = meta.finished === true || (!busy && !live);
        const running = !finished && (m.pending.has(meta.toolUseId) || [...s.subs.values()].some((o) => o.agent.pending.has(meta.toolUseId)) || !!(sub.agent.lastAt && now - sub.agent.lastAt < 120_000));
        if (!running && sub.agent.lastAt && now - sub.agent.lastAt > 30 * 60_000) continue; // hide old finished ones
        subs.push({
          ...agentView(sub.agent, running),
          id: agentId, parent, depth: meta.spawnDepth || 1,
          type: meta.agentType || call?.type || 'agent',
          description: meta.description || call?.description || '',
          model: sub.agent.model || meta.model || null,
          running,
        });
      }
      subs.sort((a, b) => Number(b.running) - Number(a.running) || (b.lastAt || 0) - (a.lastAt || 0));

      const cwd = r?.cwd || m.cwd || this.control.cwd(id) || '';
      list.push({
        id, live, busy,
        status: r?.status ?? (busy ? 'active' : 'idle'),
        pid: r?.pid ?? null,
        name: r?.name || m.title || m.lastPrompt || id.slice(0, 8),
        project: cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) : '',
        cwd,
        entrypoint: r?.entrypoint || m.entrypoint || 'unknown',
        kind: r?.kind ?? null,
        startedAt: r?.startedAt ?? null,
        lastPrompt: m.lastPrompt,
        main: { ...agentView(m, busy), waitingOnTools: m.pending.size },
        subagents: subs,
        hooks: hv,
      });
    }
    list.sort((a, b) => Number(b.busy) - Number(a.busy) || Number(b.live) - Number(a.live) || (b.main.lastAt || 0) - (a.main.lastAt || 0));
    return { at: now, sessions: list, limits: this.control.limitsView() };
  }

  /** Full input and result of one timeline event, for the detail panel. */
  eventDetail(sid: string, eventId: number): EventDetail | null {
    const s = this.sessions.get(sid);
    if (!s) return null;
    for (const a of [s.main, ...[...s.subs.values()].map((x) => x.agent)]) {
      const e = a.events.find((x) => x.id === eventId);
      if (e) return { full: e.full || '', out: e.out || '', name: e.name || e.tool, error: !!e.error };
    }
    return null;
  }
}
