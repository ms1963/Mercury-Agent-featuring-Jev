/**
 * Live agentic-status feedback.
 *
 * A small, typed "agent status" layer that turns the transitions ALREADY published on the
 * {@link EventBus} (run.start, llm.*, tool.*, approval.*, run.end/run.error) into a single,
 * continuously-updating `agent.status` event. Both the CLI (live single-line spinner) and the
 * Web UI (live status strip + traffic light) consume these instead of a static "Working…".
 *
 * Design rules honoured here:
 *  - Build ON the existing bus; never invent a parallel event system. {@link attachAgentStatus}
 *    is a pure subscriber+re-emitter, mirroring `attachMetrics`.
 *  - Never fabricate progress: every status reflects a real transition. Elapsed times are measured
 *    with a real (injectable) clock. An ETA is emitted ONLY when it is derivable (a known tool
 *    timeout) — otherwise it is omitted rather than guessed. No fake percentages / countdowns.
 */
import type { EventBus, MercuryEvent } from '../events/bus.js';

/** The agent's current phase. Ordered roughly by a turn's natural lifecycle. */
export type AgentPhase =
  | 'idle' // no turn running; nothing has happened yet
  | 'ready' // prompt open, awaiting a new instruction
  | 'thinking' // model is reasoning / between tool calls
  | 'calling-tool' // a tool call has started
  | 'waiting-for-tool' // waiting for a started tool to finish
  | 'streaming-response' // the final answer is streaming back
  | 'awaiting-user-input' // paused mid-turn, needs the user (approval / ask_user)
  | 'done' // turn complete
  | 'error'; // turn failed

/** Traffic-light signal. Semantics are user-specified and intentionally literal. */
export type TrafficLight = 'red' | 'green' | 'yellow';

/** One structured status snapshot, carried as the `data` of an `agent.status` event. */
export interface AgentStatus {
  phase: AgentPhase;
  /** Short, human-readable description of what the agent is doing right now (English). */
  message: string;
  /** Optional hint about what will happen next. */
  next?: string;
  /** Optional short summary of a just-finished step (e.g. "read_file ok"). */
  result?: string;
  /** Milliseconds since the current turn started. */
  elapsedMs: number;
  /** Milliseconds since the current phase started. */
  phaseMs: number;
  /** Estimated remaining ms — present ONLY when derivable (e.g. a known tool timeout). */
  etaMs?: number;
  /** The tool involved, when the phase is tool-related. */
  tool?: string;
  /** The run this status belongs to. */
  runId?: string;
}

/**
 * Map a phase to its traffic-light colour. The three user-specified anchors are:
 *  - RED    = busy / actively processing a user instruction or workflow — the agent is working and NOT
 *             ready for input (`thinking` / `streaming-response` / `calling-tool` / `waiting-for-tool`).
 *  - YELLOW = has NOT completed processing but needs data such as user input — paused mid-task waiting
 *             for the user (input / approval) before it can continue (`awaiting-user-input`).
 *  - GREEN  = completed all outstanding, previous activities and is ready to process a NEW user
 *             instruction/workflow — the prompt is open and nothing is running (`idle` / `ready`), or
 *             the turn has just finished (`done`) or failed (`error`) and the agent is free again.
 */
export function trafficLight(phase: AgentPhase): TrafficLight {
  switch (phase) {
    case 'idle':
    case 'ready':
    case 'done':
    case 'error':
      return 'green';
    case 'awaiting-user-input':
      return 'yellow';
    default:
      // thinking, streaming-response, calling-tool, waiting-for-tool
      return 'red';
  }
}

/** A stable, non-localized label for a traffic-light colour (UI localizes separately). */
export function trafficLightLabel(light: TrafficLight): string {
  return light === 'green' ? 'Ready' : light === 'yellow' ? 'Waiting for you' : 'Busy';
}

/** Known tool timeouts (ms) from which an ETA can be legitimately derived. Extend as needed. */
const DEFAULT_TOOL_TIMEOUT_MS: Record<string, number> = {};

/** Pull a representative argument (path/query/pattern/command) out of a redacted args JSON string. */
export function describeToolArgs(name: string, argsJson?: unknown): string {
  if (typeof argsJson !== 'string' || !argsJson.trim()) return '';
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(argsJson) as Record<string, unknown>;
  } catch {
    return '';
  }
  for (const k of ['query', 'pattern', 'path', 'file', 'command', 'url', 'name']) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.length > 60 ? `${v.slice(0, 57)}…` : v;
  }
  return '';
}

/** A friendly, present-tense message for a tool call (English; the UI shows it verbatim). */
export function friendlyToolMessage(name: string, argsJson?: unknown): string {
  const arg = describeToolArgs(name, argsJson);
  const withArg = (verb: string, noun: string) => (arg ? `${verb} ${noun}: ${arg}` : `${verb} ${noun}`);
  const n = name.toLowerCase();
  if (/(^|_)search|grep|find_files|repo_map/.test(n)) return withArg('Searching', 'files');
  if (/read_file|view_image|notebook/.test(n)) return withArg('Reading', 'file');
  if (/write_file|edit_file|multi_edit|apply_patch/.test(n)) return withArg('Editing', 'file');
  if (/run_checks|test/.test(n)) return 'Running tests';
  if (/terminal|execute_code|run_/.test(n)) return withArg('Running', 'command');
  if (/^git|^pr_|^ci_|issue_/.test(n)) return withArg('Running', name);
  if (/db_query/.test(n)) return 'Querying database';
  if (/web|http|docs_lookup|package_info/.test(n)) return withArg('Fetching', '');
  return arg ? `Running ${name}: ${arg}` : `Running ${name}`;
}

interface RunStatusState {
  turnStart: number;
  phaseStart: number;
  phase: AgentPhase;
  streaming: boolean;
  tool?: { name: string; start: number };
}

export interface AttachAgentStatusOptions {
  /** Injectable clock (defaults to Date.now) — tests pass a controllable one. */
  now?: () => number;
  /** Per-tool timeout table used to derive an ETA for `calling-tool` statuses. */
  toolTimeouts?: Record<string, number>;
}

/**
 * Subscribe to the bus and re-emit a derived `agent.status` for every meaningful transition.
 * Returns an unsubscribe function. Never throws into the agent loop (the bus already isolates
 * subscribers). Emits English messages; the traffic-light colour is derived via {@link trafficLight}.
 */
export function attachAgentStatus(bus: EventBus, opts: AttachAgentStatusOptions = {}): () => void {
  const now = opts.now ?? Date.now;
  const timeouts = { ...DEFAULT_TOOL_TIMEOUT_MS, ...(opts.toolTimeouts ?? {}) };
  const runs = new Map<string, RunStatusState>();

  const emit = (e: MercuryEvent, phase: AgentPhase, message: string, extra: Partial<AgentStatus> = {}): void => {
    const runId = e.runId;
    if (!runId) return;
    let st = runs.get(runId);
    const t = now();
    if (!st) {
      st = { turnStart: t, phaseStart: t, phase, streaming: false };
      runs.set(runId, st);
    }
    if (phase !== st.phase) st.phaseStart = t;
    st.phase = phase;
    const status: AgentStatus = {
      phase,
      message,
      elapsedMs: Math.max(0, t - st.turnStart),
      phaseMs: Math.max(0, t - st.phaseStart),
      runId,
      ...extra,
    };
    bus.emit({ type: 'agent.status', runId, sessionId: e.sessionId, userId: e.userId, data: status as unknown as Record<string, unknown> });
  };

  const handler = (e: MercuryEvent): void => {
    // Never react to our own emissions (would recurse) or to high-noise log events.
    if (e.type === 'agent.status' || e.type === 'log') return;
    const d = e.data ?? {};
    switch (e.type) {
      case 'run.start': {
        if (e.runId) runs.set(e.runId, { turnStart: now(), phaseStart: now(), phase: 'thinking', streaming: false });
        emit(e, 'thinking', 'Thinking…');
        break;
      }
      case 'llm.request': {
        const st = e.runId ? runs.get(e.runId) : undefined;
        if (st && !st.streaming && st.phase !== 'thinking') emit(e, 'thinking', 'Thinking…');
        break;
      }
      case 'llm.delta': {
        const st = e.runId ? runs.get(e.runId) : undefined;
        if (st && !st.streaming) {
          st.streaming = true;
          emit(e, 'streaming-response', 'Writing response…');
        }
        break;
      }
      case 'tool.call': {
        const name = String(d.name ?? 'tool');
        const st = e.runId ? runs.get(e.runId) : undefined;
        if (st) st.tool = { name, start: now() };
        const eta = timeouts[name];
        emit(e, 'calling-tool', friendlyToolMessage(name, d.args), { tool: name, ...(eta ? { etaMs: eta } : {}) });
        break;
      }
      case 'tools.found': {
        emit(e, 'thinking', typeof d.query === 'string' && d.query ? `Looking for a tool: ${d.query.slice(0, 60)}` : 'Looking for a tool');
        break;
      }
      case 'tool.result':
      case 'tool.denied': {
        const name = String(d.name ?? 'tool');
        const st = e.runId ? runs.get(e.runId) : undefined;
        const dur = st?.tool && st.tool.name === name ? now() - st.tool.start : typeof d.durationMs === 'number' ? (d.durationMs as number) : undefined;
        if (st) st.tool = undefined;
        const ok = e.type !== 'tool.denied' && d.ok !== false;
        const result = `${name} ${e.type === 'tool.denied' ? 'denied' : ok ? 'ok' : 'failed'}${dur != null ? ` (${(dur / 1000).toFixed(1)}s)` : ''}`;
        emit(e, 'thinking', 'Thinking…', { result });
        break;
      }
      case 'approval.request': {
        const title = String(d.title ?? 'approval');
        emit(e, 'awaiting-user-input', `Waiting for your approval: ${title}`, { next: 'Approve or deny to continue' });
        break;
      }
      case 'approval.resolved': {
        emit(e, 'thinking', 'Thinking…');
        break;
      }
      case 'run.end': {
        const status = String(d.status ?? 'completed');
        emit(e, status === 'completed' ? 'done' : status === 'stopped' ? 'done' : 'error', status === 'completed' ? 'Done' : status === 'stopped' ? 'Stopped' : 'Finished with errors');
        if (e.runId) runs.delete(e.runId);
        break;
      }
      case 'run.error': {
        emit(e, 'error', `Error: ${String(d.error ?? 'run failed')}`);
        if (e.runId) runs.delete(e.runId);
        break;
      }
      default:
        break;
    }
  };

  return bus.on('*', handler);
}
