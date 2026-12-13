// State of one agent (main agent or subagent), built from its JSONL transcript records.
import path from 'node:path';
import type { Action, AgentView, EventCategory, TimelineEvent } from '../shared/types.js';

export const MAX_EVENTS = 400;
export const HISTORY_MS = 60 * 60 * 1000;

export interface AgentEvent {
  id: number;
  start: number;
  end: number | null;
  cat: EventCategory;
  tool: string;
  detail: string;
  full?: string;
  out?: string;
  name?: string;
  error?: boolean;
}

export interface AgentCall { description?: string; type: string; model: string | null }

export interface Agent {
  model: string | null;
  effort: string | null;
  action: Action | null;
  actionAt: number | null;
  pending: Map<string, Action>;        // tool_use id -> action still waiting for its result
  agentCalls: Map<string, AgentCall>;  // Agent/Task tool_use id -> what it started
  title: string | null;
  lastPrompt: string | null;
  lastAt: number | null;
  firstAt: number | null;
  cwd: string | null;
  entrypoint: string | null;
  tokens: number;
  byModel: Record<string, number>;     // generated tokens per model (the model can change mid-session)
  ctx: number;
  lastMsgId: string | null;
  events: AgentEvent[];
  open: Map<string, AgentEvent>;       // tool_use id -> event still running
}

export function newAgent(): Agent {
  return {
    model: null, effort: null, action: null, actionAt: null,
    pending: new Map(), agentCalls: new Map(),
    title: null, lastPrompt: null, lastAt: null, firstAt: null, cwd: null, entrypoint: null,
    tokens: 0, byModel: {}, ctx: 0, lastMsgId: null, events: [], open: new Map(),
  };
}

export function short(s: unknown, n = 140): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

export function category(name: string): EventCategory {
  if (name === 'Agent' || name === 'Task') return 'agent';
  if (/^(Read|Grep|Glob|LS|NotebookRead)$/.test(name)) return 'read';
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) return 'edit';
  if (/^(Bash|PowerShell|BashOutput|KillShell|Monitor)$/.test(name)) return 'run';
  if (/^(WebFetch|WebSearch)$/.test(name) || /Browser|chrome/i.test(name)) return 'web';
  return 'other';
}

type Input = Record<string, any>;

export function describeTool(name: string, input: Input = {}): Action {
  const base = (p: unknown) => (p ? path.basename(String(p)) : '');
  let tool = name;
  let detail: unknown = '';
  if (name.startsWith('mcp__')) { const parts = name.split('__'); tool = parts.slice(2).join('__') || name; detail = parts[1]; }
  switch (name) {
    case 'Bash': case 'PowerShell': detail = input.command; break;
    case 'Read': case 'Write': case 'Edit': case 'NotebookEdit': detail = base(input.file_path || input.notebook_path); break;
    case 'Grep': detail = input.pattern + (input.path ? ' in ' + base(input.path) : ''); break;
    case 'Glob': detail = input.pattern; break;
    case 'WebFetch': detail = input.url; break;
    case 'WebSearch': detail = input.query; break;
    case 'Agent': case 'Task': detail = (input.subagent_type ? input.subagent_type + ' · ' : '') + (input.description || ''); break;
    case 'Skill': detail = input.skill; break;
    case 'TodoWrite': detail = 'план'; break;
  }
  if (tool === 'update_plan') detail = 'оновлює план';
  return { kind: 'tool', tool, detail: short(detail) };
}

export function fullInput(name: string, input: Input = {}): string {
  if (name === 'Bash' || name === 'PowerShell') return String(input.command || '') + (input.description ? '\n\n# ' + input.description : '');
  if (name === 'Edit') return `${input.file_path}\n\n--- було ---\n${String(input.old_string || '').slice(0, 1500)}\n\n--- стало ---\n${String(input.new_string || '').slice(0, 1500)}`;
  if (name === 'Write') return `${input.file_path}\n\n${String(input.content || '').slice(0, 2500)}`;
  if (name === 'Agent' || name === 'Task') return `${input.subagent_type || 'general-purpose'}${input.model ? ' · ' + input.model : ''}\n${input.description || ''}\n\n${String(input.prompt || '').slice(0, 2500)}`;
  try { return JSON.stringify(input, null, 2).slice(0, 3000); } catch { return ''; }
}

function resultText(c: { content?: unknown }): string {
  const v = c.content;
  const t = typeof v === 'string' ? v
    : Array.isArray(v) ? v.map((x: any) => (x.type === 'text' ? x.text : x.type === 'image' ? '[зображення]' : '')).join('\n')
      : '';
  return t.length > 2500 ? t.slice(0, 2500) + '\n…' : t;
}

let eventSeq = 0;
function pushEvent(agent: Agent, ev: Omit<AgentEvent, 'id'>, toolUseId?: string): void {
  const e: AgentEvent = { ...ev, id: ++eventSeq };
  agent.events.push(e);
  if (toolUseId) agent.open.set(toolUseId, e);
  if (agent.events.length > MAX_EVENTS) agent.events.splice(0, agent.events.length - MAX_EVENTS);
}

function closeAll(agent: Agent, ts: number): void {
  for (const ev of agent.open.values()) if (!ev.end) ev.end = Math.max(ev.start, ts);
  agent.open.clear();
}

/** Applies one transcript record to the agent's state. */
export function apply(agent: Agent, rec: any): void {
  const ts: number | null = rec.timestamp ? Date.parse(rec.timestamp) : null;
  if (ts) { agent.lastAt = Math.max(agent.lastAt || 0, ts); if (!agent.firstAt) agent.firstAt = ts; }
  if (rec.cwd) agent.cwd = rec.cwd;
  if (rec.entrypoint) agent.entrypoint = rec.entrypoint;
  switch (rec.type) {
    case 'custom-title': agent.title = rec.customTitle; break;
    case 'last-prompt': agent.lastPrompt = short(rec.lastPrompt, 200); break;
    case 'api-request': {
      const p = rec.params || {};
      if (p.model) agent.model = p.model;
      const e = p.output_config && p.output_config.effort;
      if (e) agent.effort = e;
      break;
    }
    case 'assistant': {
      const m = rec.message || {};
      const realModel = m.model && m.model !== '<synthetic>' ? String(m.model) : null;
      if (realModel) agent.model = agent.model || realModel;
      if (m.usage && m.id !== agent.lastMsgId) {
        agent.lastMsgId = m.id;
        const out = m.usage.output_tokens || 0;
        agent.tokens += out;
        if (realModel) agent.byModel[realModel] = (agent.byModel[realModel] || 0) + out;
        agent.ctx = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
      }
      for (const c of m.content || []) {
        if (c.type === 'tool_use') {
          const a = describeTool(c.name, c.input);
          agent.pending.set(c.id, a);
          agent.action = a; agent.actionAt = ts;
          if (ts) pushEvent(agent, { start: ts, end: null, cat: category(c.name), tool: a.tool, detail: a.detail, full: fullInput(c.name, c.input), name: c.name }, c.id);
          if (c.name === 'Agent' || c.name === 'Task') {
            agent.agentCalls.set(c.id, { description: c.input?.description, type: c.input?.subagent_type || 'general-purpose', model: c.input?.model || null });
          }
        } else if (c.type === 'thinking') {
          agent.action = { kind: 'thinking', tool: 'думає', detail: short(c.thinking) }; agent.actionAt = ts;
          if (ts) pushEvent(agent, { start: ts, end: ts, cat: 'think', tool: 'думає', detail: short(c.thinking), full: String(c.thinking || '').slice(0, 3000) });
        } else if (c.type === 'text' && c.text && c.text.trim()) {
          agent.action = { kind: 'text', tool: 'пише', detail: short(c.text) }; agent.actionAt = ts;
          if (ts) pushEvent(agent, { start: ts, end: ts, cat: 'text', tool: 'пише', detail: short(c.text), full: String(c.text).slice(0, 3000) });
        }
      }
      break;
    }
    case 'user': {
      const content = rec.message?.content;
      if (!Array.isArray(content)) break;
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        agent.pending.delete(c.tool_use_id);
        const ev = agent.open.get(c.tool_use_id);
        if (ev) { ev.end = Math.max(ev.start, ts || ev.start); if (c.is_error) ev.error = true; ev.out = resultText(c); agent.open.delete(c.tool_use_id); }
      }
      if (rec.origin?.kind === 'human') {
        agent.pending.clear(); closeAll(agent, ts || Date.now());
        if (ts) {
          const txt = content.filter((x: any) => x.type === 'text' && !/^<system-reminder>/.test(x.text || '')).map((x: any) => x.text).join('\n');
          pushEvent(agent, { start: ts, end: ts, cat: 'prompt', tool: 'твоє повідомлення', detail: short(txt), full: txt.slice(0, 3000) });
        }
        agent.action = { kind: 'prompt', tool: 'нове повідомлення', detail: '' }; agent.actionAt = ts;
      }
      break;
    }
  }
}

/** Compact view for the UI; events older than an hour are left out. */
export function agentView(a: Agent, running: boolean): AgentView {
  const since = Date.now() - HISTORY_MS;
  const events: TimelineEvent[] = [];
  for (const e of a.events) {
    const end = e.end ?? (running ? null : Math.max(e.start, a.lastAt || e.start));
    if ((end ?? Date.now()) < since) continue;
    const t: TimelineEvent = { i: e.id, s: e.start, e: end, c: e.cat, t: e.tool, d: e.detail };
    if (e.error) t.x = 1;
    events.push(t);
  }
  return {
    model: a.model, effort: a.effort, action: a.action, actionAt: a.actionAt,
    lastAt: a.lastAt, firstAt: a.firstAt, tokens: a.tokens, byModel: a.byModel, ctx: a.ctx, events,
  };
}
