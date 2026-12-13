// Live session state from Claude Code hooks, and the replies, permissions and answers sent back to Claude.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Config } from '../config.js';
import type { ActionRequest, ActionResult, HookView, LimitWindow, LimitsView, Question } from '../shared/types.js';

/** What a hook client prints back to Claude Code, or null for nothing. */
export type HookOutput = Record<string, unknown> | null;

interface Perm { id: number; tool: string | null; input: string | null; message: string | null; agent: string | null; at: number; waiter?: (d: 'allow' | 'deny' | null) => void }
interface Ask { id: number; input: Record<string, unknown>; questions: Question[]; agent: string | null; at: number; waiter?: (answers: Record<string, string> | null) => void }

interface SessionHooks {
  id: string;
  seen: boolean;
  alive: boolean;
  busy: boolean;
  lastAt: number;
  cwd: string | null;
  mode: string | null;
  control: boolean;
  inbox: { id: number; text: string; at: number }[];
  perm: Perm | null;
  ask: Ask | null;
  notice: { type: string; message: string; at: number } | null;
  awaiting: number | null;
  stopWaiter: ((text: string | null, how?: StopEnd) => void) | null;
  turnStart: number | null;
}

export interface StopInfo { id: number; sid: string; lastMessage: string; turnSeconds: number | null; awaiting: boolean }
/**
 * How a wait for a reply after a turn ended: the reply was delivered, Claude Code queued something
 * of its own (a background task's result, a message from an agent, text typed in the terminal),
 * the time ran out, or the wait was dropped (control off, session closed, hook killed).
 */
export type StopEnd = 'answered' | 'resumed' | 'timeout' | 'cancelled';
export interface ControlEvents {
  change: [];
  permission: [sid: string, perm: HookView['perm'] & {}];
  question: [sid: string, ask: HookView['ask'] & {}];
  stop: [info: StopInfo];
  resolved: [sid: string, kind: 'permission' | 'question' | 'reply', id: number, how: string];
}

/**
 * Calls `onQueued` once Claude Code queues something for the session: the result of a background task,
 * a message from an agent, or text typed in the terminal. Each one is a queue-operation record in the
 * transcript, written at once, while the queue itself waits for the Stop hook to finish.
 * Returns a function that stops watching.
 */
function watchQueue(file: string, everyMs: number, onQueued: () => void): () => void {
  let offset: number;
  try { offset = fs.statSync(file).size; } catch { return () => {}; }
  let rest = '';
  let dec = new StringDecoder('utf8');
  const timer = setInterval(() => {
    let chunk: Buffer;
    try {
      const size = fs.statSync(file).size;
      if (size < offset) { offset = size; rest = ''; dec = new StringDecoder('utf8'); }
      if (size <= offset) return;
      chunk = Buffer.alloc(size - offset);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, chunk, 0, chunk.length, offset); } finally { fs.closeSync(fd); }
      offset = size;
    } catch { return; }
    const lines = (rest + dec.write(chunk)).split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines) {
      if (!l.includes('"queue-operation"')) continue;
      try {
        const r = JSON.parse(l);
        if (r.type === 'queue-operation' && r.operation === 'enqueue') { clearInterval(timer); onQueued(); return; }
      } catch { /* odd line */ }
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

function trim(v: unknown, n: number): string | null {
  if (v == null) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** A short human form of a tool's input for a permission prompt. */
function permInput(tool: string | null, input: any): string | null {
  if (!input || typeof input !== 'object') return trim(input, 3000);
  if ((tool === 'Bash' || tool === 'PowerShell') && input.command) return trim(input.command, 3000);
  if (input.file_path) return trim(input.file_path, 3000);
  if (input.url) return trim(input.url, 3000);
  return trim(input, 3000);
}

export class Control extends EventEmitter<ControlEvents> {
  private hooks = new Map<string, SessionHooks>();
  private seq = 0;
  private msgSeq = 0;
  private limits: LimitsView | null = null;
  private limitsFile: string;
  /** How often a held Stop hook checks the transcript for queued work. */
  queuePollMs = 1000;

  constructor(private cfg: Config) {
    super();
    this.limitsFile = path.join(cfg.monitorDir, 'limits.json');
    try { this.limits = JSON.parse(fs.readFileSync(this.limitsFile, 'utf8')); } catch { /* none yet */ }
  }

  private hs(id: string): SessionHooks {
    let h = this.hooks.get(id);
    if (!h) {
      h = { id, seen: false, alive: false, busy: false, lastAt: 0, cwd: null, mode: null, control: this.cfg.controlDefault, inbox: [], perm: null, ask: null, notice: null, awaiting: null, stopWaiter: null, turnStart: null };
      this.hooks.set(id, h);
    }
    return h;
  }

  /** Session ids that hooks have reported recently or that are still alive. */
  activeIds(recentMs: number): string[] {
    const now = Date.now();
    return [...this.hooks.values()].filter((h) => h.seen && (h.alive || now - h.lastAt < recentMs)).map((h) => h.id);
  }

  cwd(id: string): string | null { return this.hooks.get(id)?.cwd ?? null; }

  /**
   * The session's transcript as this process sees it: the hook gives the host's path, which differs
   * inside Docker. Only files in the Claude folder are read; without a usable path, looks it up by id.
   */
  private transcript(id: string, given: unknown): string | null {
    const root = this.cfg.claudeDir;
    if (typeof given === 'string' && given) {
      let p = path.resolve(given);
      const host = path.resolve(this.cfg.hostClaudeDir);
      if (host !== root && p.startsWith(host + path.sep)) p = path.join(root, p.slice(host.length));
      if (p.startsWith(root + path.sep) && p.endsWith('.jsonl') && fs.existsSync(p)) return p;
    }
    if (!/^[\w-]+$/.test(id)) return null;
    const projects = path.join(root, 'projects');
    try {
      for (const d of fs.readdirSync(projects)) {
        const p = path.join(projects, d, id + '.jsonl');
        if (fs.existsSync(p)) return p;
      }
    } catch { /* no projects yet */ }
    return null;
  }

  /**
   * Handles one hook event. `respond` is called exactly once, maybe much later when Claude waits
   * for an answer from the panel or the bot. Returns a cancel function for when the client goes away.
   */
  onHook(kind: 'hook' | 'ask', ev: any, respond: (out: HookOutput) => void): () => void {
    let done = false;
    const reply = (out: HookOutput) => { if (!done) { done = true; respond(out); } };
    const id: string | undefined = ev?.session_id;
    if (!id) { reply(null); return () => {}; }
    const h = this.hs(id);
    const name: string = kind === 'ask' ? 'AskQuestion' : ev.hook_event_name;
    if (kind === 'ask' && ev.tool_name !== 'AskUserQuestion') { reply(null); return () => {}; }
    h.seen = true; h.lastAt = Date.now();
    if (ev.cwd) h.cwd = ev.cwd;
    if (ev.permission_mode) h.mode = ev.permission_mode;

    const clearPerm = (how = 'cancelled') => { const p = h.perm; if (p) { h.perm = null; p.waiter?.(null); this.emit('resolved', id, 'permission', p.id, how); } };
    const clearAsk = (how = 'cancelled') => { const a = h.ask; if (a) { h.ask = null; a.waiter?.(null); this.emit('resolved', id, 'question', a.id, how); } };
    let cancel = () => {};

    switch (name) {
      case 'SessionStart': h.alive = true; h.busy = false; break;
      case 'SessionEnd': h.alive = false; h.busy = false; clearPerm(); clearAsk(); h.stopWaiter?.(null); break;
      case 'UserPromptSubmit': h.alive = true; h.busy = true; h.notice = null; h.turnStart = Date.now(); clearPerm('answered in the session'); clearAsk('answered in the session'); break;
      case 'PreToolUse': case 'PostToolUse': case 'PostToolUseFailure': case 'PermissionDenied':
        h.alive = true; h.busy = true;
        if (name !== 'PreToolUse' || (h.perm && h.perm.tool !== ev.tool_name)) clearPerm('answered in the session');
        if (name !== 'PreToolUse') h.notice = null;
        if (name !== 'PreToolUse' && ev.tool_name === 'AskUserQuestion') clearAsk('answered in the session');
        break;
      case 'SubagentStart': h.busy = true; break;
      case 'Notification':
        h.notice = { type: String(ev.notification_type || ''), message: String(ev.message || ''), at: Date.now() };
        if (ev.notification_type === 'permission_prompt' && !h.perm) {
          h.perm = { id: ++this.seq, tool: null, input: null, message: trim(ev.message, 500), agent: null, at: Date.now() };
          this.emit('permission', id, this.permView(h.perm));
        }
        break;
      case 'StopFailure': case 'Interrupt': h.busy = false; clearPerm(); clearAsk(); break;

      case 'AskQuestion': {
        clearAsk();
        const input = ev.tool_input && typeof ev.tool_input === 'object' ? ev.tool_input : {};
        const questions: Question[] = Array.isArray(input.questions) ? input.questions : [];
        const ask: Ask = { id: ++this.seq, input, questions, agent: ev.agent_type || null, at: Date.now() };
        h.ask = ask; h.alive = true;
        if (h.control && questions.length) {
          const t = setTimeout(() => finish(null), this.cfg.askWaitMs);
          const finish = (answers: Record<string, string> | null) => {
            clearTimeout(t); ask.waiter = undefined;
            if (!answers) return reply(null);
            if (h.ask === ask) h.ask = null;
            reply({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Відповідь надано через Claude Watcher', updatedInput: { ...input, answers } } });
          };
          ask.waiter = finish;
          cancel = () => finish(null);
        } else reply(null);
        this.emit('question', id, this.askView(ask));
        break;
      }

      case 'PermissionRequest': {
        clearPerm();
        const tool = ev.tool_name ? String(ev.tool_name) : null;
        const perm: Perm = { id: ++this.seq, tool, input: permInput(tool, ev.tool_input), message: null, agent: ev.agent_type || null, at: Date.now() };
        h.perm = perm;
        if (h.control) {
          const t = setTimeout(() => finish(null), this.cfg.permWaitMs);
          const finish = (decision: 'allow' | 'deny' | null) => {
            clearTimeout(t); perm.waiter = undefined;
            if (!decision) return reply(null);
            if (h.perm === perm) h.perm = null;
            const d = decision === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'Користувач відхилив цю дію через Claude Watcher.' };
            reply({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } });
          };
          perm.waiter = finish;
          cancel = () => finish(null);
        } else reply(null);
        this.emit('permission', id, this.permView(perm));
        break;
      }

      case 'Stop': {
        h.busy = false; clearPerm(); clearAsk();
        const turnSeconds = h.turnStart ? Math.round((Date.now() - h.turnStart) / 1000) : null;
        const deliver = (text: string | null) => {
          if (text) h.turnStart = Date.now();
          reply(text ? { decision: 'block', reason: 'Нове повідомлення від користувача (надіслано через Claude Watcher):\n\n' + text } : null);
        };
        const info: StopInfo = { id: ++this.seq, sid: id, lastMessage: String(ev.last_assistant_message || ''), turnSeconds, awaiting: false };
        let continued = false;
        if (h.inbox.length) {
          const text = h.inbox.splice(0).map((m) => m.text).join('\n\n');
          deliver(text); continued = true;
        } else if (h.control) {
          h.awaiting = Date.now(); info.awaiting = true;
          const t = setTimeout(() => finish(null, 'timeout'), this.cfg.replyWaitMs);
          // Claude Code holds its own queue until this hook returns: let it go as soon as something is queued
          const file = this.transcript(id, ev.transcript_path);
          const unwatch = file ? watchQueue(file, this.queuePollMs, () => finish(null, 'resumed')) : () => {};
          let ended = false;
          const finish = (text: string | null, how: StopEnd = 'cancelled') => {
            if (ended) return;
            ended = true; clearTimeout(t); unwatch();
            if (h.stopWaiter === finish) { h.stopWaiter = null; h.awaiting = null; }
            if (text) h.busy = true;
            if (how === 'resumed') { h.busy = true; h.turnStart = Date.now(); }
            deliver(text);
            this.emit('resolved', id, 'reply', info.id, text ? 'answered' : how);
            this.emit('change');
          };
          h.stopWaiter = finish;
          cancel = () => finish(null);
        } else reply(null);
        // a continuation forced by a reply is not the end of the work
        if (!continued && (!ev.stop_hook_active || info.awaiting)) this.emit('stop', info);
        break;
      }
    }
    if (!done && name !== 'AskQuestion' && name !== 'PermissionRequest' && name !== 'Stop') reply(null);
    this.emit('change');
    return cancel;
  }

  private permView(p: Perm): NonNullable<HookView['perm']> {
    return { id: p.id, tool: p.tool, input: p.input, message: p.message, agent: p.agent, at: p.at, waiting: !!p.waiter };
  }
  private askView(a: Ask): NonNullable<HookView['ask']> {
    return { id: a.id, questions: a.questions, agent: a.agent, at: a.at, waiting: !!a.waiter };
  }

  view(id: string): HookView | null {
    const h = this.hooks.get(id);
    if (!h || !h.seen) return null;
    return {
      alive: h.alive, busy: h.busy, lastAt: h.lastAt, control: h.control, awaiting: h.awaiting,
      inbox: h.inbox.map((m) => ({ ...m })), mode: h.mode,
      ask: h.ask ? this.askView(h.ask) : null,
      perm: h.perm ? this.permView(h.perm) : null,
      notice: h.notice,
    };
  }

  /** Actions from the web panel or the Telegram bot. */
  action(req: ActionRequest): ActionResult {
    const h = this.hs(req.sid);
    let out: ActionResult;
    switch (req.action) {
      case 'reply': {
        const text = String(req.text || '').trim().slice(0, 8000);
        if (!text) { out = { ok: false, error: 'Порожнє повідомлення' }; break; }
        if (h.stopWaiter) { h.stopWaiter(text, 'answered'); out = { ok: true, delivered: true }; break; }
        h.inbox.push({ id: ++this.msgSeq, text, at: Date.now() });
        out = { ok: true, delivered: false };
        break;
      }
      case 'cancel': h.inbox = h.inbox.filter((m) => m.id !== req.id); out = { ok: true }; break;
      case 'control': {
        h.control = !!req.on;
        if (!h.control) { h.stopWaiter?.(null); h.perm?.waiter?.(null); h.ask?.waiter?.(null); }
        out = { ok: true };
        break;
      }
      case 'answer': {
        const ask = h.ask;
        if (!ask || ask.id !== req.id || !ask.waiter) { out = { ok: false, error: 'Це запитання вже неактивне' }; break; }
        const answers: Record<string, string> = {};
        for (const q of ask.questions) { const v = req.answers?.[q.question]; if (typeof v === 'string' && v.trim()) answers[q.question] = v.trim().slice(0, 2000); }
        if (!Object.keys(answers).length) { out = { ok: false, error: 'Обери відповідь хоча б на одне запитання' }; break; }
        ask.waiter(answers);
        this.emit('resolved', req.sid, 'question', ask.id, Object.entries(answers).map(([q, a]) => `${q} → ${a}`).join('\n'));
        out = { ok: true };
        break;
      }
      case 'permission': {
        const perm = h.perm;
        if (!perm || perm.id !== req.id || !perm.waiter) { out = { ok: false, error: 'Цей запит уже неактивний' }; break; }
        perm.waiter(req.decision === 'allow' ? 'allow' : 'deny');
        this.emit('resolved', req.sid, 'permission', perm.id, req.decision === 'allow' ? 'allowed' : 'denied');
        out = { ok: true };
        break;
      }
      default: out = { ok: false, error: 'Невідома дія' };
    }
    this.emit('change');
    return out;
  }

  // ---------- plan limits (status line rate_limits, or the Claude app's usage card) ----------
  onLimits(ev: any): void {
    const rl = ev.rate_limits || {};
    const pick = (w: any): LimitWindow | null => (w && typeof w.used_percentage === 'number' ? { used: w.used_percentage, resetsAt: w.resets_at ? w.resets_at * 1000 : null } : null);
    const next: LimitsView = { at: Date.now(), source: ev.source || 'statusline', plan: ev.plan ? String(ev.plan).slice(0, 30) : null, fiveHour: pick(rl.five_hour), sevenDay: pick(rl.seven_day), extra: [] };
    if (Array.isArray(ev.windows)) {
      for (const w of ev.windows) {
        if (!w || typeof w.percentUsed !== 'number') continue;
        const v: LimitWindow = { used: w.percentUsed, resetsAt: w.resetsAt ? Date.parse(w.resetsAt) || null : null, label: String(w.label || '').slice(0, 60) };
        const l = (v.label || '').toLowerCase();
        if (l.includes('5-hour') || l.includes('5 hour')) next.fiveHour = v;
        else if (l.includes('weekly') && (l.includes('all') || !next.sevenDay)) next.sevenDay = v;
        else next.extra.push(v);
      }
    }
    if (!next.fiveHour && !next.sevenDay) return;
    const prev = this.limits;
    if (prev) for (const k of ['fiveHour', 'sevenDay'] as const) if (!next[k] && prev[k] && (!prev[k]!.resetsAt || prev[k]!.resetsAt! > Date.now())) next[k] = prev[k];
    if (!next.plan && prev?.plan) next.plan = prev.plan;
    this.limits = next;
    try { fs.writeFileSync(this.limitsFile, JSON.stringify(next)); } catch { /* read-only mount */ }
    this.emit('change');
  }

  limitsView(): LimitsView | null {
    const l = this.limits;
    if (!l) return null;
    const now = Date.now();
    const w = (x: LimitWindow | null): LimitWindow | null => (x && (!x.resetsAt || x.resetsAt > now) ? x : x ? { used: 0, resetsAt: null, reset: true } : null);
    return { at: l.at, source: l.source, plan: l.plan ?? null, fiveHour: w(l.fiveHour), sevenDay: w(l.sevenDay), extra: (l.extra || []).filter((x) => !x.resetsAt || x.resetsAt > now) };
  }

  /** A status line for the terminal, from the status line's input JSON. */
  statusLine(ev: any): string {
    if (ev?.rate_limits) this.onLimits(ev);
    const parts: string[] = [];
    if (ev?.model?.display_name) parts.push(String(ev.model.display_name));
    const hhmm = (sec: number) => new Date(sec * 1000).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    const w5 = ev?.rate_limits?.five_hour, w7 = ev?.rate_limits?.seven_day;
    if (w5?.used_percentage != null) parts.push(`5 год: ${Math.round(w5.used_percentage)}%` + (w5.resets_at ? ` (до ${hhmm(w5.resets_at)})` : ''));
    if (w7?.used_percentage != null) parts.push(`тиждень: ${Math.round(w7.used_percentage)}%`);
    return parts.join(' · ');
  }
}
