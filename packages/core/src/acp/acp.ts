/**
 * Mercury as an **ACP server** (Tier-3 gap #9).
 *
 * The {@link https://agentclientprotocol.com | Agent Client Protocol} (ACP) is a JSON-RPC 2.0 standard
 * that lets external *clients* (editors / IDEs such as Zed) drive an *agent*. Where the MCP server
 * (`packages/mcp`) exposes Mercury so that MCP clients can call Mercury's tools/skills, the ACP server
 * exposes the SAME underlying agent + tool capabilities over the ACP wire so an ACP client can open a
 * session and prompt Mercury directly.
 *
 * ## Wire format
 * ACP speaks JSON-RPC 2.0 over a bidirectional stream (stdio: newline-delimited JSON, one message per
 * line). The client drives the lifecycle:
 *   - `initialize`            — negotiate the integer protocol version and exchange capabilities.
 *   - `session/new`           — open a conversation session (returns a `sessionId`).
 *   - `session/prompt`        — send a user turn (array of content blocks); the agent processes it and
 *                               streams `session/update` **notifications** back (agent message chunks,
 *                               tool calls), then answers with a `stopReason`.
 *   - `session/cancel`        — a notification that aborts the in-flight turn.
 *   - `session/load`          — open an earlier conversation again; what was said is sent once more.
 *   - `session/list`          — list open and earlier conversations.
 *
 * Mercury also exposes two underscore-prefixed **extension** methods (ACP reserves the `_` prefix for
 * vendor extensions) so a client can reach the full tool surface the MCP server exposes:
 *   - `_mercury/tools/list`   — list Mercury tool specs.
 *   - `_mercury/tools/call`   — invoke one Mercury tool by name.
 *
 * ## Design (house style)
 * The module is split into **pure** request-handling/dispatch functions (no fs/network — fully
 * unit-testable with an injected {@link AcpAgent} stub and an injected `emit` sink for notifications)
 * plus a thin stdio transport ({@link serveAcpStdio}) that frames newline-delimited JSON.
 *
 * ## Agent→client (bidirectional) methods
 * The transport is bidirectional: the agent can also issue requests *to* the client. When the client
 * advertises the matching capability during `initialize`, Mercury uses:
 *   - `session/request_permission` — surfaces a Mercury permission-engine ASK to the editor and honors
 *                                    its reply (allow/reject, once/always collapse to allow/deny).
 *   - `fs/read_text_file` / `fs/write_text_file` — client-mediated file access (so the editor serves
 *                                    unsaved buffer contents); falls back to Mercury's disk file tools
 *                                    when the client advertises no `fs` capability.
 *
 * ## Honesty
 * The pure dispatch, every method handler, JSON-RPC framing, capability negotiation, the real
 * `session/cancel` abort path and the error paths are exercised offline by `tests/acp.test.ts` against
 * injected stubs. Real streaming (`agent_message_chunk` from agent deltas plus `tool_call` /
 * `tool_call_update` from the event bus), the `session/request_permission` routing and the
 * client-mediated fs bridge live in the runtime adapter (`packages/runtime/src/backend.ts`), whose
 * pure helpers (`permissionDecision`, `requestPermissionFromClient`, `clientFsBridge`) are unit-tested
 * there. The FULL adapter wired to a real Mercury instance and a real external ACP client (e.g. Zed)
 * has **not** been integration-tested — only the deterministic offline tests.
 */
import { fileURLToPath } from 'node:url';
import type { Readable, Writable } from 'node:stream';
import { errorMessage, newId } from '../types/common.js';
import type { ToolSpec } from '../types/messages.js';
import { MERCURY_VERSION } from '../version.js';

/** The integer ACP protocol version this server implements. */
export const ACP_PROTOCOL_VERSION = 1;

/** JSON-RPC 2.0 standard error codes (plus a couple ACP-relevant ones). */
export const ACP_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  authRequired: -32000,
} as const;

/** A JSON-RPC id (string or integer; never null per ACP). */
export type AcpId = string | number;

/** A parsed JSON-RPC request or notification (no `id` ⇒ notification). */
export interface AcpRequest {
  jsonrpc: '2.0';
  id?: AcpId;
  method: string;
  params?: Record<string, unknown>;
}

/** A JSON-RPC response (success xor error). */
export interface AcpResponse {
  jsonrpc: '2.0';
  id: AcpId | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** Why a prompt turn stopped. Mirrors ACP stop reasons. */
export type AcpStopReason = 'end_turn' | 'cancelled' | 'max_tokens' | 'refusal' | 'error';

/** One content block of a prompt or an agent message (a subset of the ACP/MCP content union). */
export interface AcpContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

/** What a tool call does. Editors choose the icon by it. */
export type AcpToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'fetch' | 'think' | 'other';

/** What a call shows in the editor: text, or a file before and after it. */
export type AcpToolContent = { type: 'content'; content: AcpContentBlock } | { type: 'diff'; path: string; oldText: string | null; newText: string };

/** One line of the task list. */
export interface AcpPlanEntry {
  content: string;
  priority: 'high' | 'medium' | 'low';
  status: 'pending' | 'in_progress' | 'completed';
}

/** A command the editor offers after "/". */
export interface AcpCommand {
  name: string;
  description: string;
  input?: { hint: string };
}

/** A conversation the editor can open again. */
export interface AcpStoredSession {
  sessionId: string;
  cwd: string;
  title?: string;
  updatedAt?: string;
}

/** A `session/update` sub-notification payload the agent streams back during a turn. */
export type AcpSessionUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: AcpContentBlock }
  | { sessionUpdate: 'agent_thought_chunk'; content: AcpContentBlock }
  | { sessionUpdate: 'tool_call'; toolCallId: string; title: string; status: string; kind?: AcpToolKind; locations?: Array<{ path: string }>; rawInput?: unknown }
  | { sessionUpdate: 'tool_call_update'; toolCallId: string; status: string; content?: AcpToolContent[] }
  | { sessionUpdate: 'user_message_chunk'; content: AcpContentBlock }
  | { sessionUpdate: 'plan'; entries: AcpPlanEntry[] }
  | { sessionUpdate: 'available_commands_update'; availableCommands: AcpCommand[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string };

/** The modes a session offers in the editor, and the one it is in (`session/new`, `session/set_mode`). */
export interface AcpModes {
  currentModeId: string;
  availableModes: Array<{ id: string; name: string; description?: string }>;
}

/** The models a session offers in the editor, and the one it works with. */
export interface AcpModels {
  currentModelId: string;
  availableModels: Array<{ id: string; name: string; description?: string }>;
}

/**
 * What the editor shows as menus of a session (`configOptions`, `session/set_config_option`). An editor that knows
 * them ignores `modes`, so the modes are in here as well.
 */
export function configOptions({ modes, models }: Pick<AcpSession, 'modes' | 'models'>): Array<Record<string, unknown>> {
  const menu = (id: string, name: string, currentValue: string, options: Array<{ id: string; name: string; description?: string }>) =>
    ({ id, name, category: id, type: 'select', currentValue, options: options.map(({ id: value, ...o }) => ({ value, ...o })) });
  return [
    ...(modes ? [menu('mode', 'Mode', modes.currentModeId, modes.availableModes)] : []),
    ...(models ? [menu('model', 'Model', models.currentModelId, models.availableModels)] : []),
  ];
}

/**
 * Capabilities the *client* (editor) advertises in `initialize`. Mercury negotiates against these:
 * when the client offers client-mediated filesystem access the agent routes file reads/writes through
 * it (`fs/read_text_file` / `fs/write_text_file`); otherwise it falls back to its own disk file tools.
 */
export interface AcpClientCapabilities {
  fs?: { readTextFile?: boolean; writeTextFile?: boolean };
  terminal?: boolean;
}

/**
 * Issue an **agent→client** JSON-RPC *request* and await the client's matched response. ACP is
 * bidirectional: besides the `session/update` notifications the agent pushes, the agent may call methods
 * *on the client* — `session/request_permission` (ask the editor to approve a tool call) and
 * `fs/read_text_file` / `fs/write_text_file` (client-mediated filesystem). The transport mints a request
 * id, writes the request, and resolves this promise when the response with the same id arrives.
 */
export type AcpClientCaller = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** Options handed to the agent for one prompt turn. */
export interface AcpPromptOptions {
  sessionId: string;
  /** The folder the editor opened the session with. */
  cwd?: string;
  /** The mode chosen in the editor; undefined when the session offers none. */
  mode?: string;
  /** The model chosen in the editor; undefined as long as nobody chose one. */
  model?: string;
  /** Abort signal raised when the client sends `session/cancel`. */
  signal?: AbortSignal;
  /** Push a `session/update` sub-notification (streaming chunks / tool calls). */
  onUpdate?: (update: AcpSessionUpdate) => void;
  /** Capabilities the client advertised at `initialize` (fs / terminal). */
  clientCapabilities?: AcpClientCapabilities;
  /** Call a method ON the client (permission requests, client-mediated fs). Absent in pure offline tests. */
  client?: AcpClientCaller;
}

/**
 * What the ACP server needs from Mercury — the SAME underlying capabilities the MCP backend exposes
 * (agent run + tool surface). Implemented by the runtime, which binds a fixed principal via closure
 * (exactly as `serveStdio` binds a principal for the MCP server). Kept principal-free here so the core
 * dispatch stays decoupled from auth.
 */
export interface AcpAgent {
  /**
   * Run one prompt turn. `output` is the final assistant text. Set `streamed: true` when the agent has
   * already pushed the assistant text incrementally via `opts.onUpdate` (so the dispatch does NOT re-emit
   * `output` as a duplicate final `agent_message_chunk`).
   */
  runPrompt(input: string, opts: AcpPromptOptions): Promise<{ output: string; stopReason?: AcpStopReason; streamed?: boolean }>;
  /** The modes of a session in this folder; undefined when there is nothing to choose. */
  modes?(cwd: string | undefined): AcpModes | undefined;
  /** The models a session in this folder can work with; undefined when there is nothing to choose. */
  models?(cwd: string | undefined): AcpModels | undefined;
  /** The mode was changed, possibly in the middle of a turn. */
  setMode?(sessionId: string, mode: string): void;
  /** The commands a person can type after "/". */
  commands?(): AcpCommand[];
  /** Earlier conversations of this person, the newest first; only those of `cwd` when it is given. */
  storedSessions?(cwd?: string): AcpStoredSession[];
  /** What was said in an earlier conversation of this person; undefined when there is none with this id. */
  history?(sessionId: string): AcpSessionUpdate[] | undefined;
  /** List the Mercury tool specs reachable over ACP (optional extension surface). */
  toolSpecs?(): ToolSpec[];
  /** Invoke one Mercury tool by name (optional extension surface). */
  callTool?(name: string, args: Record<string, unknown>, opts?: { cwd?: string }): Promise<{ content: string; isError?: boolean }>;
}

/** One open ACP session. */
export interface AcpSession {
  id: string;
  cwd?: string;
  modes?: AcpModes;
  models?: AcpModels;
  /** Set once the user chose a model in the editor. */
  model?: string;
  /** Monotonic counter used to mint stable session ids when no id generator is injected. */
  turns: number;
  /** Set when the client cancels the in-flight turn. */
  cancelled: boolean;
  /** The in-flight turn's abort controller, so `session/cancel` can really abort model + tools. */
  controller?: AbortController;
}

/** Server state threaded through the pure dispatch (no globals). */
export interface AcpServerState {
  initialized: boolean;
  protocolVersion: number;
  sessions: Map<string, AcpSession>;
  /** Capabilities the client advertised at `initialize` (fs / terminal). */
  clientCapabilities: AcpClientCapabilities;
  /** Injected id generator (deterministic in tests). */
  nextSessionId: () => string;
}

/** Create a fresh server state. Inject `nextSessionId` for deterministic tests. */
export function createAcpState(nextSessionId?: () => string): AcpServerState {
  let n = 0;
  return {
    initialized: false,
    protocolVersion: ACP_PROTOCOL_VERSION,
    sessions: new Map(),
    clientCapabilities: {},
    nextSessionId: nextSessionId ?? (() => `sess_${++n}`),
  };
}

/** A notification sink: the transport serializes and writes these to the client. */
export type AcpEmit = (method: string, params: Record<string, unknown>) => void;

// ── pure helpers ─────────────────────────────────────────────────────────────

/** Build a success response. */
export function acpResult(id: AcpId | null, result: unknown): AcpResponse {
  return { jsonrpc: '2.0', id, result };
}

/** Build an error response. */
export function acpError(id: AcpId | null, code: number, message: string, data?: unknown): AcpResponse {
  return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
}

/**
 * Parse one raw JSON-RPC message line. Returns the parsed request or an {@link AcpResponse} error
 * (parse / invalid-request) ready to send back. Pure — no IO.
 */
export function parseAcpMessage(line: string): AcpRequest | AcpResponse {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return acpError(null, ACP_ERROR.parse, 'Parse error: invalid JSON');
  }
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) {
    return acpError(null, ACP_ERROR.invalidRequest, 'Invalid Request: expected a JSON-RPC object');
  }
  const m = msg as Record<string, unknown>;
  if (m.jsonrpc !== '2.0') {
    return acpError(idOf(m), ACP_ERROR.invalidRequest, 'Invalid Request: jsonrpc must be "2.0"');
  }
  if (typeof m.method !== 'string' || m.method.length === 0) {
    return acpError(idOf(m), ACP_ERROR.invalidRequest, 'Invalid Request: missing method');
  }
  const req: AcpRequest = { jsonrpc: '2.0', method: m.method };
  if (m.id !== undefined && m.id !== null) req.id = m.id as AcpId;
  if (m.params !== undefined) {
    if (typeof m.params !== 'object' || m.params === null || Array.isArray(m.params)) {
      return acpError(idOf(m), ACP_ERROR.invalidParams, 'Invalid params: expected an object');
    }
    req.params = m.params as Record<string, unknown>;
  }
  return req;
}

function idOf(m: Record<string, unknown>): AcpId | null {
  const id = m.id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

/** A value is a response (already-built error) rather than a request. */
export function isAcpResponse(v: AcpRequest | AcpResponse): v is AcpResponse {
  return 'result' in v || 'error' in v;
}

/**
 * If a raw line is a JSON-RPC *response* to an agent→client request (an object with an `id` and a
 * `result` or `error` but **no** `method`), return its id + payload so the transport can resolve the
 * matching pending request. Returns `null` for anything else (requests, notifications, garbage) — those
 * flow through the normal {@link parseAcpMessage} dispatch. Pure — no IO.
 */
export function clientResponseOf(line: string): { id: AcpId; result?: unknown; error?: { code: number; message: string; data?: unknown } } | null {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) return null;
  const m = msg as Record<string, unknown>;
  if (m.jsonrpc !== '2.0' || typeof m.method === 'string') return null;
  const id = m.id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  if (!('result' in m) && !('error' in m)) return null;
  return { id, result: m.result, error: m.error as { code: number; message: string; data?: unknown } | undefined };
}

/**
 * The text of a message. Files the person dropped in are part of it: a link names the file, an embedded one
 * comes with its text.
 */
export function promptText(blocks: unknown): string {
  if (!Array.isArray(blocks)) return '';
  return blocks.map((b) => (b && typeof b === 'object' ? blockText(b as Record<string, unknown>) : '')).join('');
}

function blockText(b: Record<string, unknown>): string {
  if (typeof b.text === 'string') return b.text;
  if (b.type === 'resource_link' && typeof b.uri === 'string') return ` ${placeOf(b.uri)} `;
  const r = b.type === 'resource' ? (b.resource as { uri?: unknown; text?: unknown } | undefined) : undefined;
  if (typeof r?.text !== 'string') return '';
  return `\n\n${typeof r.uri === 'string' ? `${placeOf(r.uri)}:\n` : ''}\`\`\`\n${r.text.replace(/\n$/, '')}\n\`\`\`\n\n`;
}

function placeOf(uri: string): string {
  try {
    return uri.startsWith('file:') ? fileURLToPath(uri.replace(/#.*$/, '')) + (/#.*$/.exec(uri)?.[0] ?? '') : uri;
  } catch {
    return uri;
  }
}

// ── method dispatch ──────────────────────────────────────────────────────────

function chooseMode(agent: AcpAgent, session: AcpSession, value: unknown): boolean {
  const mode = session.modes?.availableModes.find((x) => x.id === value);
  if (!session.modes || !mode) return false;
  session.modes = { ...session.modes, currentModeId: mode.id };
  agent.setMode?.(session.id, mode.id);
  return true;
}

/** Counts from the next message on: a turn that is going on keeps its model. */
function chooseModel(session: AcpSession, value: unknown): boolean {
  const model = session.models?.availableModels.find((x) => x.id === value);
  if (!session.models || !model) return false;
  session.models = { ...session.models, currentModelId: model.id };
  session.model = model.id;
  return true;
}

const menus = (o: Pick<AcpSession, 'modes' | 'models'>): Record<string, unknown> => ({ ...(o.modes ? { modes: o.modes } : {}), ...(o.modes || o.models ? { configOptions: configOptions(o) } : {}) });

/** After the answer: an editor takes no news about a conversation it does not know yet. */
function offerCommands(agent: AcpAgent, sessionId: string, emit: AcpEmit): void {
  const availableCommands = agent.commands?.();
  if (availableCommands?.length) setImmediate(() => emit('session/update', { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands } }));
}

/**
 * Handle one parsed JSON-RPC message. Pure with respect to IO: all side effects are the returned
 * response and any `emit`ted notifications. Returns `null` for notifications (no response expected).
 */
export async function handleAcpMessage(
  state: AcpServerState,
  agent: AcpAgent,
  req: AcpRequest,
  emit: AcpEmit,
  client?: AcpClientCaller,
): Promise<AcpResponse | null> {
  const id = req.id ?? null;
  const notification = req.id === undefined;
  const params = req.params ?? {};

  try {
    switch (req.method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'number' ? params.protocolVersion : ACP_PROTOCOL_VERSION;
        state.protocolVersion = Math.min(ACP_PROTOCOL_VERSION, requested);
        state.clientCapabilities = parseClientCapabilities(params.clientCapabilities);
        state.initialized = true;
        return respond(id, notification, {
          protocolVersion: state.protocolVersion,
          agentCapabilities: {
            loadSession: !!agent.history,
            promptCapabilities: { image: false, audio: false, embeddedContext: true },
            sessionCapabilities: { list: {} },
          },
          // No auth: an empty authMethods array means auth/login must not be called.
          authMethods: [],
          agentInfo: { name: 'mercury', version: MERCURY_VERSION },
        });
      }

      case 'authenticate':
      case 'auth/login':
      case 'auth/logout':
        return respond(id, notification, undefined, acpError(id, ACP_ERROR.methodNotFound, `${req.method} is not supported (this agent advertises no auth methods)`));

      case 'session/new': {
        if (!state.initialized) return guardInit(id, notification);
        const sid = state.nextSessionId();
        const cwd = typeof params.cwd === 'string' ? params.cwd : undefined;
        const modes = agent.modes?.(cwd);
        const models = agent.models?.(cwd);
        state.sessions.set(sid, { id: sid, cwd, turns: 0, cancelled: false, ...(modes ? { modes } : {}), ...(models ? { models } : {}) });
        offerCommands(agent, sid, emit);
        return respond(id, notification, { sessionId: sid, ...menus({ modes, models }) });
      }

      case 'session/load': {
        if (!state.initialized) return guardInit(id, notification);
        const sid = String(params.sessionId);
        const said = agent.history?.(sid);
        if (!said) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `there is no conversation "${sid}"`));
        const cwd = typeof params.cwd === 'string' ? params.cwd : undefined;
        const modes = agent.modes?.(cwd);
        const models = agent.models?.(cwd);
        state.sessions.set(sid, { id: sid, cwd, turns: 0, cancelled: false, ...(modes ? { modes } : {}), ...(models ? { models } : {}) });
        for (const update of said) emit('session/update', { sessionId: sid, update });
        offerCommands(agent, sid, emit);
        return respond(id, notification, menus({ modes, models }));
      }

      case 'session/set_mode': {
        if (!state.initialized) return guardInit(id, notification);
        const session = state.sessions.get(String(params.sessionId));
        if (!session) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `unknown session "${String(params.sessionId)}"`));
        if (!chooseMode(agent, session, params.modeId)) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `unknown mode "${String(params.modeId)}"`));
        return respond(id, notification, {});
      }

      case 'session/set_config_option': {
        if (!state.initialized) return guardInit(id, notification);
        const session = state.sessions.get(String(params.sessionId));
        if (!session) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `unknown session "${String(params.sessionId)}"`));
        const { configId, value } = params;
        const done = configId === 'mode' ? chooseMode(agent, session, value) : configId === 'model' && chooseModel(session, value);
        if (!done) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `unknown option "${String(configId)}" or value "${String(value)}"`));
        return respond(id, notification, { configOptions: configOptions(session) });
      }

      case 'session/list': {
        if (!state.initialized) return guardInit(id, notification);
        const cwd = typeof params.cwd === 'string' ? params.cwd : undefined;
        const stored = agent.storedSessions?.(cwd) ?? [];
        const known = new Set(stored.map((s) => s.sessionId));
        const open = [...state.sessions.values()].filter((s) => !known.has(s.id) && (!cwd || s.cwd === cwd)).map((s) => ({ sessionId: s.id, cwd: s.cwd }));
        return respond(id, notification, { sessions: [...open, ...stored] });
      }

      case 'session/prompt':
        return await handlePrompt(state, agent, id, notification, params, emit, client);

      case 'session/cancel': {
        const sid = typeof params.sessionId === 'string' ? params.sessionId : undefined;
        const session = sid ? state.sessions.get(sid) : undefined;
        if (session) {
          session.cancelled = true;
          // Really abort the in-flight turn (model generation + tool calls), not just flag it.
          session.controller?.abort();
        }
        // Notification: no response.
        return null;
      }

      case '_mercury/tools/list': {
        if (!state.initialized) return guardInit(id, notification);
        const specs = agent.toolSpecs ? agent.toolSpecs() : [];
        return respond(id, notification, { tools: specs.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) });
      }

      case '_mercury/tools/call': {
        if (!state.initialized) return guardInit(id, notification);
        if (!agent.callTool) return respond(id, notification, undefined, acpError(id, ACP_ERROR.methodNotFound, 'tool invocation is not available'));
        const name = typeof params.name === 'string' ? params.name : undefined;
        if (!name) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, 'missing "name"'));
        const args = (params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
        // `sessionId` is optional here; without it the session opened last tells the folder.
        const session = state.sessions.get(String(params.sessionId)) ?? [...state.sessions.values()].at(-1);
        const r = await agent.callTool(name, args, { cwd: session?.cwd });
        return respond(id, notification, { content: [{ type: 'text', text: r.content }], isError: r.isError === true });
      }

      default:
        return respond(id, notification, undefined, acpError(id, ACP_ERROR.methodNotFound, `Method not found: ${req.method}`));
    }
  } catch (err) {
    if (notification) return null;
    return acpError(id, ACP_ERROR.internal, errorMessage(err));
  }
}

async function handlePrompt(
  state: AcpServerState,
  agent: AcpAgent,
  id: AcpId | null,
  notification: boolean,
  params: Record<string, unknown>,
  emit: AcpEmit,
  client?: AcpClientCaller,
): Promise<AcpResponse | null> {
  if (!state.initialized) return guardInit(id, notification);
  const sid = typeof params.sessionId === 'string' ? params.sessionId : undefined;
  if (!sid) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, 'missing "sessionId"'));
  const session = state.sessions.get(sid);
  if (!session) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, `unknown session "${sid}"`));

  const input = promptText(params.prompt);
  if (!input.trim()) return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidParams, 'prompt has no text content'));

  session.turns += 1;
  session.cancelled = false;
  const controller = new AbortController();
  session.controller = controller;
  const onUpdate = (update: AcpSessionUpdate) => emit('session/update', { sessionId: sid, update });

  let r: { output: string; stopReason?: AcpStopReason; streamed?: boolean };
  try {
    r = await agent.runPrompt(input, {
      sessionId: sid,
      cwd: session.cwd,
      mode: session.modes?.currentModeId,
      model: session.model,
      signal: controller.signal,
      onUpdate,
      clientCapabilities: state.clientCapabilities,
      client,
    });
  } finally {
    // The turn is over — drop the controller so a late session/cancel is a no-op, not a stale abort.
    if (session.controller === controller) session.controller = undefined;
  }

  if (session.cancelled || controller.signal.aborted) return respond(id, notification, { stopReason: 'cancelled' as AcpStopReason });

  // Stream the final assistant text as an agent_message_chunk UNLESS the agent already streamed it
  // incrementally via onUpdate (then re-emitting would duplicate the whole message).
  if (r.output && !r.streamed) onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: r.output } });
  return respond(id, notification, { stopReason: r.stopReason ?? 'end_turn' });
}

/** Parse (defensively) the client capabilities object from an `initialize` request. */
function parseClientCapabilities(raw: unknown): AcpClientCapabilities {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const c = raw as Record<string, unknown>;
  const caps: AcpClientCapabilities = {};
  if (c.fs && typeof c.fs === 'object' && !Array.isArray(c.fs)) {
    const fs = c.fs as Record<string, unknown>;
    caps.fs = { readTextFile: fs.readTextFile === true, writeTextFile: fs.writeTextFile === true };
  }
  if (typeof c.terminal === 'boolean') caps.terminal = c.terminal;
  return caps;
}

/** A request before `initialize` is an error; a notification before init is silently dropped. */
function guardInit(id: AcpId | null, notification: boolean): AcpResponse | null {
  return respond(id, notification, undefined, acpError(id, ACP_ERROR.invalidRequest, 'server not initialized — call "initialize" first'));
}

/**
 * Shape a handler's outcome into the right thing to return: `null` for notifications, the prepared
 * error if one is given, otherwise a success response wrapping `result`.
 */
function respond(id: AcpId | null, notification: boolean, result: unknown, error?: AcpResponse): AcpResponse | null {
  if (notification) return null;
  if (error) return error;
  return acpResult(id, result);
}

// ── thin stdio transport ─────────────────────────────────────────────────────

/**
 * Serve ACP over newline-delimited JSON on a pair of streams (stdio by default). Reads one JSON-RPC
 * message per line, dispatches it, and writes responses + `session/update` notifications back as
 * newline-delimited JSON. Resolves when the input stream ends.
 *
 * Turns and tool calls run one after another. Everything else is answered while a turn is running: a
 * `session/cancel` that waited for the end of the turn could never stop it.
 */
export function serveAcpStdio(
  agent: AcpAgent,
  io: { input: Readable; output: Writable } = { input: process.stdin, output: process.stdout },
  // A conversation is stored under its id: an id used again would continue the one of an earlier editor window.
  nextSessionId: () => string = () => newId('acp'),
): Promise<void> {
  const state = createAcpState(nextSessionId);
  const write = (obj: unknown) => io.output.write(`${JSON.stringify(obj)}\n`);
  const emit: AcpEmit = (method, params) => write({ jsonrpc: '2.0', method, params });

  // Agent→client requests: mint an id, write the request, resolve when the matching response lands.
  const pending = new Map<AcpId, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let reqSeq = 0;
  const client: AcpClientCaller = (method, params) =>
    new Promise<unknown>((resolve, reject) => {
      const id: AcpId = `srv_${++reqSeq}`;
      pending.set(id, { resolve, reject });
      write({ jsonrpc: '2.0', id, method, params });
    });

  let chain: Promise<unknown> = Promise.resolve();
  let turns: Promise<unknown> = Promise.resolve();
  let buffer = '';

  return new Promise<void>((resolve, reject) => {
    io.input.setEncoding('utf8');
    io.input.on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        // A response to one of OUR agent→client requests is routed to the waiting promise, not dispatched.
        const resp = clientResponseOf(line);
        if (resp && pending.has(resp.id)) {
          const p = pending.get(resp.id)!;
          pending.delete(resp.id);
          if (resp.error) p.reject(new Error(resp.error.message || `client error ${resp.error.code}`));
          else p.resolve(resp.result);
          continue;
        }
        const handle = () => processLine(state, agent, line, emit, write, client);
        if (LONG.test(methodOf(line))) turns = Promise.all([turns, chain]).then(handle);
        else chain = chain.then(handle);
      }
    });
    io.input.on('error', reject);
    io.input.on('end', () => {
      for (const p of pending.values()) p.reject(new Error('client disconnected'));
      pending.clear();
      Promise.all([chain, turns]).then(() => resolve(), reject);
    });
  });
}

/** Requests that take as long as the model or a tool takes. */
const LONG = /^(session\/prompt|_mercury\/tools\/call)$/;

function methodOf(line: string): string {
  const m = parseAcpMessage(line);
  return isAcpResponse(m) ? '' : m.method;
}

/** Parse + dispatch one line and write a response if the message was a request. Exported for tests. */
export async function processLine(
  state: AcpServerState,
  agent: AcpAgent,
  line: string,
  emit: AcpEmit,
  write: (obj: unknown) => void,
  client?: AcpClientCaller,
): Promise<void> {
  const parsed = parseAcpMessage(line);
  if (isAcpResponse(parsed)) {
    write(parsed);
    return;
  }
  const res = await handleAcpMessage(state, agent, parsed, emit, client);
  if (res) write(res);
}
