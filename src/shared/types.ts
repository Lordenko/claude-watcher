// Shapes sent from the server to the web UI (SSE /events and /api/sessions).

export type EventCategory = 'read' | 'edit' | 'run' | 'web' | 'agent' | 'other' | 'think' | 'text' | 'prompt';

export interface Action {
  kind: 'tool' | 'thinking' | 'text' | 'prompt';
  tool: string;
  detail: string;
}

/** One entry on an agent's timeline, in the compact wire form. */
export interface TimelineEvent {
  i: number;            // id, for /api/event
  s: number;            // start (ms)
  e: number | null;     // end (ms), null while running
  c: EventCategory;
  t: string;            // tool or label
  d: string;            // short detail
  x?: 1;                // ended with an error
}

export interface AgentView {
  model: string | null;
  effort: string | null;
  action: Action | null;
  actionAt: number | null;
  lastAt: number | null;
  firstAt: number | null;
  tokens: number;
  byModel: Record<string, number>;
  ctx: number;
  events: TimelineEvent[];
}

export interface MainAgentView extends AgentView {
  waitingOnTools: number;
}

export interface SubagentView extends AgentView {
  id: string;
  parent: string;        // 'main' or the id of the subagent that started it
  depth: number;
  type: string;
  description: string;
  running: boolean;
}

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options?: { label: string; description?: string }[];
}

export interface HookView {
  alive: boolean;
  busy: boolean;
  lastAt: number;
  control: boolean;
  awaiting: number | null;
  inbox: { id: number; text: string; at: number }[];
  mode: string | null;
  ask: { id: number; questions: Question[]; agent: string | null; at: number; waiting: boolean } | null;
  perm: { id: number; tool: string | null; input: string | null; message: string | null; agent: string | null; at: number; waiting: boolean } | null;
  notice: { type: string; message: string; at: number } | null;
}

export interface SessionView {
  id: string;
  live: boolean;
  busy: boolean;
  status: string;
  pid: number | null;
  name: string;
  project: string;
  cwd: string;
  entrypoint: string;
  kind: string | null;
  startedAt: number | null;
  lastPrompt: string | null;
  main: MainAgentView;
  subagents: SubagentView[];
  hooks: HookView | null;
}

export interface LimitWindow {
  used: number;
  resetsAt: number | null;
  label?: string;
  reset?: boolean;
}

export interface LimitsView {
  at: number;
  source: string;
  plan: string | null;
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  extra: LimitWindow[];
}

export interface Snapshot {
  at: number;
  sessions: SessionView[];
  limits: LimitsView | null;
}

export interface EventDetail {
  full: string;
  out: string;
  name: string;
  error: boolean;
}

export type ActionRequest =
  | { sid: string; action: 'reply'; text: string }
  | { sid: string; action: 'cancel'; id: number }
  | { sid: string; action: 'control'; on: boolean }
  | { sid: string; action: 'answer'; id: number; answers: Record<string, string> }
  | { sid: string; action: 'permission'; id: number; decision: 'allow' | 'deny' };

export interface ActionResult {
  ok: boolean;
  error?: string;
  delivered?: boolean;
}
