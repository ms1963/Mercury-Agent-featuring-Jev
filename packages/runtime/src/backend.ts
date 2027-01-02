/** McpBackend implementation: what external MCP clients can do with Mercury. */
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  FIND_TOOLS,
  checkLine,
  isCodeMode,
  localRunFolder,
  newId,
  realCall,
  runPlace,
  safeJsonParse,
  type AcpAgent,
  type AcpClientCaller,
  type AcpModels,
  type AcpModes,
  type AcpPlanEntry,
  type AcpPromptOptions,
  type AcpSessionUpdate,
  type AcpStopReason,
  type AcpToolContent,
  type AcpToolKind,
  type ApprovalAnswer,
  type ChatMessage,
  type DeltaHandler,
  type FsBridge,
  type LspAgent,
  type PendingApproval,
  type Principal,
  type RunFolder,
  type ToolContext,
} from '@mercury/core';
import type { McpBackend } from '@mercury/mcp';
import { todosOf } from '@mercury/tools';
import type { Mercury } from './mercury.js';

/** Build a tool context for direct tool calls (MCP, REST "try tool"). */
export function directToolContext(m: Mercury, principal: Principal, platform: string, folder?: RunFolder): ToolContext {
  const place = runPlace(m.config, { principal, platform, folder });
  return {
    principal,
    runId: newId('run'),
    platform,
    workdir: place.workdir,
    folder: place.folder,
    depth: 0,
    services: place.jail ? { ...m.services, jail: place.jail } : m.services,
    emit: (type, data) => m.bus.emit({ type, userId: principal.userId, data }),
    requestApproval: (req) => m.approvals.request(req, { userId: principal.userId, platform }),
    approvalAnswerable: () => m.approvals.isAnswerable(platform),
  };
}

/** The folder an editor has open, when Mercury may work in it. */
const editorFolder = (m: Mercury, cwd: string | undefined): RunFolder | undefined => (cwd ? localRunFolder(cwd, m.config.dataDir, m.config.tools.jail.roots) : undefined);

export function createBackend(m: Mercury): McpBackend {
  return {
    toolSpecs: () => m.tools.specs('mcp'),
    async callTool(principal, name, args) {
      const ctx = directToolContext(m, principal, 'mcp');
      const r = await m.executor.execute({ id: newId('call'), name, arguments: args }, ctx, { untrustedSeen: true, userRequest: `MCP call ${name}` });
      return { content: r.result.content, isError: !r.ok };
    },
    async runAgent(principal, input, opts) {
      const r = await m.agent.run({ principal, input, platform: 'mcp', kind: 'mcp', ...opts });
      return { output: r.output, sessionId: r.sessionId, runId: r.runId, status: r.status };
    },
    async runWorkflow(principal, workflow, input) {
      const r = await m.workflows.run(workflow, input, { principal, platform: 'mcp' });
      return { output: r.output, runId: r.runId };
    },
    listWorkflows: () => m.workflows.list().map((w) => ({ name: w.name, type: w.type, description: w.description })),
    async memorySearch(principal, query, k) {
      return (await m.memory.recall(principal.userId, query, k)).map((i) => ({ id: i.id, content: i.content }));
    },
    async memoryAdd(principal, content) {
      return (await m.memory.remember(principal.userId, content, { source: 'mcp' })).id;
    },
    readCurated: (principal, which) => m.memory.curated.read(principal.userId, which),
    skills: () => m.skills.list().map((s) => ({ name: s.meta.name, description: s.meta.description })),
    skillBody: (name) => m.skills.view(name),
    scheduleList: (principal) => m.scheduler.list(principal.userId) as unknown as Array<Record<string, unknown>>,
    scheduleCreate: (principal, when, task, timezone) => m.scheduler.create(principal.userId, { when, task, timezone }) as unknown as Record<string, unknown>,
  };
}

/** How an editor shows the calls of a tool: its kind, and the word before what the call is about. */
const CALLS: Record<string, [kind: AcpToolKind, words: string]> = {
  read_file: ['read', 'Read'], view_image: ['read', 'Look at'], list_dir: ['read', 'List'], repo_map: ['read', 'Map of the project'], notebook_read: ['read', 'Read'],
  search_files: ['search', 'Search for'], find_files: ['search', 'Find'], web_search: ['fetch', 'Search the web for'], web_fetch: ['fetch', 'Open'], docs_lookup: ['fetch', 'Documentation of'], package_info: ['fetch', 'Package'],
  write_file: ['edit', 'Write'], edit_file: ['edit', 'Edit'], multi_edit: ['edit', 'Edit'], apply_patch: ['edit', 'Edit'], notebook_edit: ['edit', 'Edit'],
  delete_file: ['delete', 'Delete'], move_file: ['move', 'Move'],
  run_checks: ['execute', 'Run the checks'], diagnostics: ['execute', 'Check the types'], terminal: ['execute', ''], process_start: ['execute', ''],
  git_status: ['read', 'Git status'], git_diff: ['read', 'Git changes'], git_log: ['read', 'Git history'], git_blame: ['read', 'Git history of'], git_commit: ['other', 'Commit'],
  todo: ['think', 'Task list'], delegate_task: ['think', 'Subagent'], ask_user: ['other', 'Question to you'],
};

/** Title, kind and file of a call for the editor, e.g. "Edit src/price.js". */
export function acpCall(name: string, args: unknown): { title: string; kind: AcpToolKind; path?: string; paths?: string[]; command?: string } {
  const [kind, words] = CALLS[name] ?? ['other', name.replaceAll('_', ' ')];
  const a = (typeof args === 'string' ? safeJsonParse<Record<string, unknown>>(args) : args) as Record<string, unknown> | undefined;
  const text = (key: string): string | undefined => (typeof a?.[key] === 'string' && (a[key] as string).trim() ? (a[key] as string) : undefined);
  const patched = [...(text('patch')?.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm) ?? [])].map((m) => m[1]!.trim());
  const path = text('path') ?? patched[0];
  const command = kind === 'execute' ? text('command') : undefined;
  const about = command ?? (name === 'move_file' && text('from') ? `${text('from')} to ${text('to') ?? '?'}` : undefined) ?? (patched.length > 1 ? patched.join(', ') : undefined)
    ?? text('pattern') ?? text('glob') ?? text('query') ?? text('symbol') ?? text('url') ?? text('library') ?? text('name') ?? text('message') ?? text('goal') ?? path;
  const title = [words, about?.split('\n', 1)[0]].filter(Boolean).join(' ') || name;
  return { title: title.length > 200 ? `${title.slice(0, 197)}...` : title, kind, ...(path ? { path, paths: patched.length ? patched : [path] } : {}), ...(command ? { command } : {}) };
}

/** ACP `session/request_permission` options Mercury offers the client. "Always" says what it covers. */
function permissionOptions({ remember }: PendingApproval): Array<{ optionId: string; name: string; kind: string }> {
  const always = !remember ? 'Allow always' : remember.kind === 'edit' ? 'Allow all file changes' : remember.kind === 'exact' ? 'Always allow this command' : `Always allow ${remember.what}`;
  return [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    // Without something to remember, "always" would promise more than it does.
    ...(remember ? [{ optionId: 'allow-always', name: always, kind: 'allow_always' }] : []),
    { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
  ];
}

/** What the call is about, for the question in the editor: the lines that change, or the whole command, and why Mercury asks. */
function permissionContent({ preview, detail }: PendingApproval, title: string, command: string | undefined): Array<Record<string, unknown>> {
  const why = detail.split('\n', 1)[0]!.trim();
  // One file is already named in the title.
  const texts = preview?.map((p) => `${title.endsWith(p.path) ? '' : `${p.path}\n`}\`\`\`diff\n${p.lines.join('\n')}\n\`\`\`${p.more ? `\n... ${p.more} more lines` : ''}`)
    ?? [...(command && command !== title ? [`\`\`\`sh\n${command}\n\`\`\``] : []), ...(why ? [why[0]!.toUpperCase() + why.slice(1)] : [])];
  return texts.map((text) => ({ type: 'content', content: { type: 'text', text } }));
}

/** Map a `session/request_permission` response to an allow (true) / deny (false) decision. */
export function permissionDecision(resp: unknown): boolean {
  // ACP shape: { outcome: { outcome: 'selected', optionId } } | { outcome: { outcome: 'cancelled' } }.
  const outer = resp && typeof resp === 'object' ? (resp as Record<string, unknown>) : {};
  const outcome = outer.outcome && typeof outer.outcome === 'object' ? (outer.outcome as Record<string, unknown>) : outer;
  if (outcome.outcome === 'cancelled') return false;
  const optionId = typeof outcome.optionId === 'string' ? outcome.optionId : typeof outcome.selected === 'string' ? (outcome.selected as string) : undefined;
  if (optionId) return optionId.startsWith('allow');
  // Lenient fallbacks for clients that answer with a bare boolean / {allowed}.
  if (typeof outer.allowed === 'boolean') return outer.allowed;
  if (typeof resp === 'boolean') return resp;
  return false;
}

/**
 * Route one Mercury approval (the permission engine's ASK outcome) to the editor via ACP
 * `session/request_permission`, honoring the editor's reply (allow-once/allow-always → allow;
 * reject-* / cancelled → deny). "Always" holds for the rest of a session in code mode, where the request
 * says what it covers; elsewhere it counts as "once".
 */
export async function requestPermissionFromClient(client: AcpClientCaller, sessionId: string, pending: PendingApproval): Promise<ApprovalAnswer> {
  try {
    const call = pending.tool ? acpCall(pending.tool, pending.args) : { title: pending.title, kind: 'other', command: undefined };
    const content = permissionContent(pending, call.title, call.command);
    const resp = await client('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: pending.callId ?? pending.id, title: call.title, kind: call.kind, rawInput: pending.args, ...(content.length ? { content } : {}) },
      options: permissionOptions(pending),
    });
    const allowed = permissionDecision(resp);
    const chosen = (resp as { outcome?: { optionId?: unknown } } | undefined)?.outcome?.optionId;
    return allowed && pending.remember && chosen === 'allow-always' ? 'always' : allowed;
  } catch {
    // A transport failure / disconnect during the ask is a denial (fail closed).
    return false;
  }
}

/** Build a client-mediated {@link FsBridge} when the client advertised fs capabilities, else undefined. */
export function clientFsBridge(opts: AcpPromptOptions): Record<string, unknown> | undefined {
  const caps = opts.clientCapabilities?.fs;
  const client = opts.client;
  if (!client || !caps || (!caps.readTextFile && !caps.writeTextFile)) return undefined;
  const bridge: FsBridge = {};
  if (caps.readTextFile) {
    bridge.readText = async (abs) => {
      const r = await client('fs/read_text_file', { sessionId: opts.sessionId, path: abs });
      if (r && typeof r === 'object' && typeof (r as { content?: unknown }).content === 'string') return (r as { content: string }).content;
      return typeof r === 'string' ? r : '';
    };
  }
  if (caps.writeTextFile) {
    bridge.writeText = async (abs, content) => {
      await client('fs/write_text_file', { sessionId: opts.sessionId, path: abs, content });
    };
  }
  return { fsBridge: bridge };
}

/** Commands that make sense inside an editor. The editor itself begins and lists conversations. */
const EDITOR_COMMANDS = new Set(['help', 'model', 'folder', 'changes', 'undo', 'rollback', 'compress', 'usage', 'skills', 'memory']);

/** A call that is going on, with the files it is about as they were before. */
interface Watched {
  name: string;
  before: Map<string, string | null | undefined>;
}

/** null: there is no such file. undefined: it cannot be shown. */
function contentOf(file: string): string | null | undefined {
  try {
    if (statSync(file).size > 512 * 1024) return undefined;
    const text = readFileSync(file, 'utf8');
    return text.includes('\0') ? undefined : text;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

function changedBy({ before }: Watched): AcpToolContent[] {
  return [...before].flatMap(([path, oldText]) => {
    const now = contentOf(path);
    return oldText === undefined || now === undefined || now === oldText ? [] : [{ type: 'diff' as const, path, oldText, newText: now ?? '' }];
  });
}

const planOf = (todos: Array<{ text: string; done: boolean }>): AcpPlanEntry[] => {
  const next = todos.findIndex((t) => !t.done);
  return todos.map((t, i) => ({ content: t.text, priority: 'medium', status: t.done ? 'completed' : i === next ? 'in_progress' : 'pending' }));
};

/** One stored message as the editor got it the first time. */
function saidBefore(msg: ChatMessage): AcpSessionUpdate[] {
  if (msg.role !== 'user' && msg.role !== 'assistant') return [];
  const text = msg.content.trim();
  return [
    ...(text ? [{ sessionUpdate: msg.role === 'user' ? ('user_message_chunk' as const) : ('agent_message_chunk' as const), content: { type: 'text' as const, text } }] : []),
    ...(msg.toolCalls ?? []).map(realCall).filter((c) => c.name !== FIND_TOOLS).map((c) => {
      const { title, kind } = acpCall(c.name, c.arguments);
      return { sessionUpdate: 'tool_call' as const, toolCallId: c.id, title, kind, status: 'completed' };
    }),
  ];
}

/** What an editor can choose for a session: the code modes, and the normal conversation. */
const acpModes = (m: Mercury): AcpModes => ({
  currentModeId: m.config.tools.codeMode.default === 'off' ? 'chat' : m.config.tools.codeMode.default,
  availableModes: [
    { id: 'plan', name: 'Plan', description: 'Reads the project and answers with a plan. Changes nothing.' },
    { id: 'ask', name: 'Ask', description: 'Shows every change and command first and asks.' },
    { id: 'auto', name: 'Auto', description: 'Works on its own. Asks only for risky commands and before anything leaves the folder.' },
    { id: 'chat', name: 'Chat', description: 'A normal conversation with all tools and the general rules.' },
  ],
});

/** The models this user may work with, the one in use first. `auto` stands for the choice of the router. */
function acpModels(m: Mercury, principal: Principal, inFolder: boolean): AcpModels | undefined {
  const current = m.agent.modelInUse(undefined, inFolder, principal.userId);
  const usable = m.providers.profilesList().filter((p) => {
    const provider = m.providers.get(p.id.split('/')[0]!);
    return p.enabled && !!provider && provider.ready?.() !== false && m.policy.can(principal, 'model.use', { model: p.id });
  });
  const nameOf = (id: string) => (id === 'auto' ? 'Automatic' : (usable.find((p) => p.id === id)?.displayName ?? id));
  const ids = [...new Set([current, ...usable.map((p) => p.id)])];
  return ids.length > 1 ? { currentModelId: current, availableModels: ids.map((id) => ({ id, name: nameOf(id), ...(nameOf(id) === id ? {} : { description: id === 'auto' ? 'Mercury picks a model for each message.' : id }) })) } : undefined;
}

/**
 * ACP agent adapter: exposes the same underlying agent + tool surface as the MCP backend, bound to one
 * authenticated `principal` via closure (exactly as `serveStdio` binds a principal for MCP).
 *
 * Unlike a one-shot runner, this drives a REAL streamed turn:
 *   - assistant text streams incrementally as `agent_message_chunk`s via the agent's `onDelta`;
 *   - every tool execution streams a `tool_call` (on start) + `tool_call_update` (on finish/deny),
 *     correlated by the executor's tool-call id off the event bus (filtered to this session);
 *   - the permission engine's ASK outcome is routed to the editor via `session/request_permission`;
 *   - `opts.signal` (raised by `session/cancel`) is handed to the agent so the turn really aborts;
 *   - when the client advertises fs capabilities, file reads/writes go through a client-mediated
 *     `fsBridge` (`fs/read_text_file` / `fs/write_text_file`); otherwise Mercury's disk tools are used.
 */
export function createAcpAgent(m: Mercury, principal: Principal): AcpAgent {
  return {
    modes: (cwd) => (editorFolder(m, cwd) ? acpModes(m) : undefined),
    models: (cwd) => acpModels(m, principal, !!editorFolder(m, cwd)),
    setMode: (sessionId, mode) => m.agent.setCodeMode(sessionId, isCodeMode(mode) ? mode : null),
    commands: () => m.commands.list().filter((c) => EDITOR_COMMANDS.has(c.name)).map(({ name, usage, description }) => {
      const hint = usage.replace(/^\/\S+\s*/, '');
      return { name, description, ...(hint ? { input: { hint } } : {}) };
    }),
    storedSessions: (cwd) => m.memory.episodic.listSessions(principal.userId, 200)
      .filter((s) => s.platform === 'acp' && typeof s.meta.cwd === 'string' && (!cwd || s.meta.cwd === cwd))
      .map((s) => ({ sessionId: s.id, cwd: s.meta.cwd as string, title: s.title, updatedAt: s.updatedAt })),
    history: (sessionId) => {
      const session = m.memory.episodic.getSession(sessionId);
      return session?.userId === principal.userId && session.platform === 'acp' ? m.memory.episodic.messages(sessionId).flatMap(saidBefore) : undefined;
    },
    async runPrompt(input, opts) {
      const sessionId = opts.sessionId;
      if (/^\/[\w-]+/.test(input.trim()) && m.commands.isControlCommand(input)) {
        if (/^\/(?:new|reset)\b/.test(input.trim())) return { output: 'Begin a new conversation in the editor for that.', stopReason: 'end_turn' };
        const { output } = await m.commands.handle({ principal, input: input.trim(), platform: 'acp', sessionId, folder: editorFolder(m, opts.cwd) });
        return { output, stopReason: 'end_turn' };
      }
      let streamedAny = false;

      // 1. Stream assistant text incrementally as agent_message_chunk.
      const onDelta: DeltaHandler = (text) => {
        if (!text) return;
        streamedAny = true;
        opts.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
      };

      // 2. Stream tool executions. tool.call carries sessionId; tool.result/denied on the failure path
      //    carry only runId, so correlate by the tool-call id captured when the call started.
      const started = new Map<string, Watched>();
      const offCall = m.bus.on('tool.call', (ev) => {
        if (ev.sessionId !== sessionId) return;
        const d = ev.data as { id?: string; name?: string; args?: unknown };
        if (!d.id) return;
        const { title, kind, path, paths } = acpCall(d.name ?? 'tool', d.args);
        const root = editorFolder(m, opts.cwd)?.dir;
        const full = (p: string) => (isAbsolute(p) ? p : root && join(root, p)) || undefined;
        const file = path && full(path);
        const watched = kind === 'edit' || kind === 'delete' ? (paths ?? []).map(full).filter((f) => f !== undefined) : [];
        started.set(d.id, { name: d.name ?? '', before: new Map(watched.map((f) => [f, contentOf(f)])) });
        opts.onUpdate?.({ sessionUpdate: 'tool_call', toolCallId: d.id, title, kind, status: 'in_progress', ...(file ? { locations: [{ path: file }] } : {}), rawInput: d.args });
      });
      const onFinish = (ev: { data: unknown }) => {
        const d = ev.data as { id?: string; ok?: boolean };
        const call = d.id ? started.get(d.id) : undefined;
        if (!d.id || !call) return;
        const content = d.ok ? changedBy(call) : [];
        opts.onUpdate?.({ sessionUpdate: 'tool_call_update', toolCallId: d.id, status: d.ok ? 'completed' : 'failed', ...(content.length ? { content } : {}) });
        if (d.ok && call.name === 'todo') opts.onUpdate?.({ sessionUpdate: 'plan', entries: planOf(todosOf(sessionId)) });
      };
      const offResult = m.bus.on('tool.result', onFinish);
      const offDenied = m.bus.on('tool.denied', onFinish);

      // 3. Route approvals to the editor for this turn (ACP owns the 'acp' platform, so no handler to restore).
      if (opts.client) {
        const client = opts.client;
        m.approvals.setHandler('acp', async (pending) => {
          const answer = await requestPermissionFromClient(client, sessionId, pending);
          // The call of a subagent was not shown before the question, so its end is not reported either.
          if (!pending.callId || !started.has(pending.callId)) opts.onUpdate?.({ sessionUpdate: 'tool_call_update', toolCallId: pending.callId ?? pending.id, status: answer === false ? 'failed' : 'completed' });
          return answer;
        });
      }

      // 4. Client-mediated fs when advertised; else Mercury's disk tools.
      const servicesExtra = clientFsBridge(opts);

      try {
        const r = await m.agent.run({
          principal,
          input,
          platform: 'acp',
          kind: 'mcp',
          sessionId,
          folder: editorFolder(m, opts.cwd),
          ...(opts.model ? { model: opts.model } : {}),
          ...(opts.mode === undefined ? {} : { codeMode: isCodeMode(opts.mode) ? opts.mode : null }),
          signal: opts.signal,
          onDelta,
          ...(servicesExtra ? { servicesExtra } : {}),
        });
        const session = m.memory.episodic.getSession(sessionId);
        if (session && opts.cwd && session.meta.cwd !== opts.cwd) m.memory.episodic.updateSession(sessionId, { meta: { ...session.meta, cwd: opts.cwd } });
        const check = checkLine(r.check);
        if (check && streamedAny) onDelta(`\n\n${check}`);
        const stopReason: AcpStopReason = r.status === 'completed' ? 'end_turn' : r.status === 'stopped' ? 'cancelled' : 'error';
        return { output: r.output, stopReason, streamed: streamedAny };
      } finally {
        offCall();
        offResult();
        offDenied();
        if (opts.client) m.approvals.setHandler('acp', undefined);
      }
    },
    toolSpecs: () => m.tools.specs('mcp'),
    async callTool(name, args, opts) {
      const ctx = directToolContext(m, principal, 'acp', editorFolder(m, opts?.cwd));
      const r = await m.executor.execute({ id: newId('call'), name, arguments: args }, ctx, { untrustedSeen: true, userRequest: `ACP call ${name}` });
      return { content: r.result.content, isError: !r.ok };
    },
  };
}

/**
 * LSP agent adapter: the LSP server (`packages/core/src/lsp`) exposes the same agent + tool surface as
 * the ACP server to LSP-capable editors/IDEs. `LspAgent` aliases `AcpAgent`, so this binds the identical
 * closure over one authenticated `principal`; only the platform tag differs (`lsp`) for attribution.
 */
export function createLspAgent(m: Mercury, principal: Principal): LspAgent {
  return {
    async runPrompt(input, opts) {
      const r = await m.agent.run({ principal, input, platform: 'lsp', kind: 'mcp', sessionId: opts.sessionId });
      const stopReason = r.status === 'completed' ? 'end_turn' : r.status === 'stopped' ? 'cancelled' : 'error';
      return { output: r.output, stopReason };
    },
    toolSpecs: () => m.tools.specs('mcp'),
    async callTool(name, args) {
      const ctx = directToolContext(m, principal, 'lsp');
      const r = await m.executor.execute({ id: newId('call'), name, arguments: args }, ctx, { untrustedSeen: true, userRequest: `LSP call ${name}` });
      return { content: r.result.content, isError: !r.ok };
    },
  };
}
