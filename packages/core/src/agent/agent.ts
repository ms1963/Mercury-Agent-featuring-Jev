/**
 * Agent — runs one turn of a conversation end to end:
 *
 *   resolve session and the folder it works in → input guardrails → expand @references → process attachments
 *   → build system prompt (persona, context files, skills index, memory) → pick pattern
 *   (explicit / session / decision engine / config) → pattern.run(loop, complete)
 *   → output guardrails → persist messages → run record → reflection (async)
 *
 * The same Agent serves the CLI, web UI, gateway, scheduler, MCP server and subagents.
 */
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import { toJson } from '../db/db.js';
import type { Judgment } from '../decision/judgment.js';
import type { EventBus } from '../events/bus.js';
import type { LLMService } from '../llm/service.js';
import type { MemoryManager } from '../memory/manager.js';
import type { HookManager } from '../plugins/hooks.js';
import type { Reflector, Reflection } from '../reflection/reflector.js';
import type { PathJail } from '../security/paths.js';
import type { SkillRegistry } from '../skills/registry.js';
import type { ApprovalService } from '../tools/approvals.js';
import type { ToolExecutor } from '../tools/executor.js';
import { realCall } from '../tools/on-demand.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolServices } from '../tools/services.js';
import type { RootRun, ToolContext } from '../tools/types.js';
import type { ChangeCount } from '../checkpoints/checkpoints.js';
import type { AttachmentStore } from '../attachments/store.js';
import type { LimitReached, RunLimits } from './limits.js';
import { BudgetExceededError, MercuryError, errorMessage, extractJson, newId, nowIso, type Principal } from '../types/common.js';
import type { ReceiptBrief, ReceiptService } from '../autonomy/receipts.js';
import type { Attachment, ChatMessage, DeltaHandler, TrustLevel } from '../types/messages.js';
import { discoverContextFiles, renderContextFiles } from './context-files.js';
import { SUMMARY_PROMPT, compressMessages, originalOf } from './compression.js';
import { runPlace, type RunPlace } from '../workspace/run-place.js';
import type { RunFolder } from '../workspace/project-folders.js';
import type { Session } from '../memory/episodic.js';
import { mercuryHome } from '../config/load.js';
import type { Breakpoints, DebugController } from './debug.js';
import type { Guardrails } from './guardrails.js';
import { runToolLoop, RunStoppedError, type LoopDeps } from './loop.js';
import type { PatternRegistry } from './patterns/index.js';
import type { PatternContext } from './patterns/types.js';
import type { Personalities } from './personalities.js';
import { isCodeMode, storedCode, withCode, type CodeMode, type CodeRun } from './code-mode.js';
import { WorkLog, type CheckSummary } from './finish-check.js';
import { systemPrompt, type SystemPrompt } from './prompt.js';
import { expandReferences } from './references.js';
import { RunState, type CutOff, type RunUsage } from './run-state.js';
import { withBudgetOwner } from '../budgets/attribution.js';
import { wikiContext } from './wiki-context.js';

export interface AgentDeps {
  config: MercuryConfig;
  db: Db;
  bus: EventBus;
  hooks: HookManager;
  llm: LLMService;
  tools: ToolRegistry;
  executor: ToolExecutor;
  memory: MemoryManager;
  skills: SkillRegistry;
  judgment: Judgment;
  approvals: ApprovalService;
  debug: DebugController;
  guardrails: Guardrails;
  personalities: Personalities;
  patterns: PatternRegistry;
  jail: PathJail;
  attachments: AttachmentStore;
  services: ToolServices;
  reflector?: Reflector;
  /** Run receipts (v5.16.0): issued after every run that executed at least one tool call. */
  receipts?: ReceiptService;
}

export interface RunOptions {
  principal: Principal;
  input: string;
  attachments?: Attachment[];
  sessionId?: string;
  /** cli | web | telegram | ... | scheduler | mcp | subagent */
  platform?: string;
  /** Platform chat id (gateway) used as default delivery target. */
  chatId?: string;
  model?: string;
  /** Pattern name or "auto" (decision engine picks). */
  pattern?: string;
  personality?: string;
  /** Restrict available toolsets (subagents, scheduled jobs). */
  toolsets?: string[];
  depth?: number;
  parentRunId?: string;
  signal?: AbortSignal;
  onDelta?: DeltaHandler;
  /** Trust of the input itself: 'user' for authenticated users, 'untrusted' for mail/webhooks/strangers. */
  trust?: TrustLevel;
  /** Per-run sampling temperature (defaults to config.agent.temperature); never mutates shared config. */
  temperature?: number;
  /** The input embeds third-party data (already spotlighted): treat the run as tainted from the first tool call. */
  tainted?: boolean;
  /** Do not persist to a session (subagents, workflow workers). */
  ephemeral?: boolean;
  systemExtra?: string;
  maxIterations?: number;
  /** Limits of the whole task: money, tokens, time. Subagents share those of the run that started them. */
  limits?: RunLimits;
  /** Working directory inside the folder of the run (see workspace/run-place.ts). */
  workdir?: string;
  /** The folder of the person's own machine this run works in (command line, editor), or that of the parent run. */
  folder?: RunFolder;
  /** Name of the project folder of this conversation. Remembered for its next messages; null takes it away. */
  projectFolder?: string | null;
  /**
   * Code mode of this conversation (plan, ask, auto), which needs a folder. Remembered for its next messages;
   * null switches it off.
   */
  codeMode?: CodeMode | null;
  /** The code mode of the run that started this one. */
  code?: CodeRun;
  /** The run at the top of the run that started this one: changes of files belong to its conversation. */
  root?: RootRun;
  /**
   * Per-run additions merged into `ToolServices.extra` for this run only (never mutates shared services).
   * Front-ends use it to inject a run-scoped capability — e.g. the ACP server supplies a client-mediated
   * `fsBridge` so file tools read/write through the editor when the client advertises fs capabilities.
   */
  servicesExtra?: Record<string, unknown>;
  kind?: 'chat' | 'subagent' | 'workflow' | 'schedule' | 'mcp';
  /** Task type recorded on the run receipt (workflow or schedule name; defaults to the run kind, e.g. "chat"). */
  taskType?: string;
  /** Run reflection after the turn (default: config.reflection.enabled && depth 0). */
  reflect?: boolean;
  debug?: Partial<Breakpoints>;
}

/** What stands under the answer of a run. */
export interface RunNotes {
  /** The answer ended at the output limit of the model, so it is not complete. */
  cutOff?: CutOff;
  /** The limit that ended the work before the model was done. */
  limit?: LimitReached;
  /** Whether the changed files were checked. Only in code mode, and only when files changed. */
  check?: CheckSummary;
  /** Files of the folder this run changed, its subagents included. */
  changes?: ChangeCount;
}

export interface RunResult extends RunNotes {
  runId: string;
  sessionId: string;
  output: string;
  status: 'completed' | 'stopped' | 'blocked' | 'error';
  pattern: string;
  model?: string;
  toolCalls: number;
  toolNames: string[];
  usage: RunUsage;
  error?: string;
  /** The code mode the run ended in. */
  codeMode?: CodeMode;
  reflection?: Promise<Reflection | undefined>;
  /** The run receipt (v5.16.0), when the run executed at least one tool call. */
  receipt?: ReceiptBrief;
}

export class Agent {
  private active = new Map<string, { controller: AbortController; sessionId: string; userId: string; code?: CodeRun; limits?: RunLimits }>();
  private pendingReflections = new Set<Promise<unknown>>();

  constructor(readonly deps: AgentDeps) {}

  /**
   * Abort a running turn by run id or session id. Returns the number of runs stopped.
   * When `userId` is given only that user's runs are affected (non-admin callers).
   */
  stop(idOrSession: string, userId?: string): number {
    let n = 0;
    for (const [runId, r] of this.active) {
      if (userId !== undefined && r.userId !== userId) continue;
      if (runId === idOrSession || r.sessionId === idOrSession) {
        r.controller.abort();
        this.deps.approvals.cancelRun(runId);
        n++;
      }
    }
    return n;
  }

  activeRuns(userId?: string): Array<{ runId: string; sessionId: string; userId: string }> {
    return [...this.active.entries()].filter(([, r]) => !userId || r.userId === userId).map(([runId, r]) => ({ runId, sessionId: r.sessionId, userId: r.userId }));
  }

  /**
   * Change the code mode of a conversation, also for the run that is going on: its next step follows the new
   * rules. null switches it off for the messages to come.
   */
  setCodeMode(sessionId: string, mode: CodeMode | null): void {
    const { episodic } = this.deps.memory;
    const session = episodic.getSession(sessionId);
    if (!session) return;
    episodic.updateSession(sessionId, { meta: withCode(session.meta, mode ? { ...storedCode(session.meta), mode } : undefined) });
    if (mode) for (const r of this.active.values()) if (r.sessionId === sessionId && r.code) r.code.mode = mode;
  }

  /** Wait until background reflections have finished (tests, graceful shutdown). */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.pendingReflections]);
  }

  async run(opts: RunOptions): Promise<RunResult> {
    // Auxiliary LLM calls made during this run (summaries, wiki/team synthesis, ...) are charged to its user.
    return withBudgetOwner(opts.principal, () => this.runAsOwner(opts));
  }

  private async runAsOwner(opts: RunOptions): Promise<RunResult> {
    const d = this.deps;
    const runId = newId('run');
    const platform = opts.platform ?? 'cli';
    const depth = opts.depth ?? 0;
    const controller = new AbortController();
    opts.signal?.addEventListener('abort', () => controller.abort(), { once: true });

    // ---- session -------------------------------------------------------------------
    const known = opts.ephemeral || !opts.sessionId ? undefined : d.memory.episodic.getSession(opts.sessionId);
    if (known && known.userId !== opts.principal.userId && opts.principal.role !== 'admin') {
      throw new MercuryError('This session belongs to another user', 'forbidden', 'auth', 403);
    }
    // Where the run works is settled first: with a folder that does not exist, nothing is started or stored.
    const stored = typeof known?.meta.folder === 'string' ? known.meta.folder : undefined;
    const folderName = opts.folder ? undefined : opts.projectFolder === undefined ? stored : (opts.projectFolder ?? undefined);
    const place = runPlace(d.config, { principal: opts.principal, platform, folder: opts.folder, projectFolder: folderName, workdir: opts.workdir });
    const { workdir } = place;
    if (opts.codeMode && !isCodeMode(opts.codeMode)) throw new MercuryError(`Unknown code mode "${String(opts.codeMode)}". There are plan, ask and auto.`, 'code_mode', 'code-mode', 400);
    if (opts.codeMode && !place.folder) throw new MercuryError('Code mode works on a project folder. Choose one for this conversation first.', 'code_folder', 'code-mode', 400);
    const session: Pick<Session, 'id' | 'model' | 'pattern' | 'personality'> & { meta: Record<string, unknown> } = opts.ephemeral
      ? { id: opts.sessionId ?? `eph_${runId}`, meta: {} }
      : (known ?? d.memory.episodic.createSession(opts.principal.userId, { id: opts.sessionId, title: opts.input.slice(0, 60) || 'New chat', platform }));
    const sessionId = session.id;
    if (!opts.ephemeral && !opts.folder && folderName !== stored) {
      const { folder: _old, ...meta } = session.meta;
      session.meta = folderName ? { ...meta, folder: folderName } : meta;
      d.memory.episodic.updateSession(sessionId, { meta: session.meta });
    }
    const undone = this.takeUndone(session);
    const code = opts.code ?? this.codeFor(opts, session, place);
    const model = this.modelFor(opts, session.model, place);

    const limits = opts.limits ?? this.active.get(opts.parentRunId ?? '')?.limits;
    this.active.set(runId, { controller, sessionId, userId: opts.principal.userId, code, limits });
    d.debug.setForRun(runId, opts.debug ?? {});
    d.db.run(
      'INSERT INTO runs (id, user_id, session_id, parent_run_id, kind, status, input, model, depth, started_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      runId, opts.principal.userId, sessionId, opts.parentRunId, opts.kind ?? (depth ? 'subagent' : 'chat'), 'running', opts.input.slice(0, 10_000), model, depth, nowIso(),
    );
    d.bus.emit({ type: 'run.start', runId, sessionId, userId: opts.principal.userId, data: { input: opts.input.slice(0, 2000), platform, depth, parentRunId: opts.parentRunId } });
    await d.hooks.run('run_start', { runId, sessionId, principal: opts.principal, input: opts.input, platform });

    const security = { untrustedSeen: opts.trust === 'untrusted' || opts.tainted === true, userRequest: opts.input };
    const toolCtx: ToolContext = {
      principal: opts.principal,
      runId,
      sessionId,
      platform,
      chatId: opts.chatId,
      signal: controller.signal,
      workdir,
      depth,
      allowedToolsets: opts.toolsets,
      personality: opts.personality ?? d.config.agent.personality,
      folder: place.folder,
      code,
      root: opts.root ?? { runId, sessionId },
      services: servicesFor(d.services, place.jail, opts.servicesExtra),
      emit: (type, data) => d.bus.emit({ type, runId, sessionId, userId: opts.principal.userId, data }),
      requestApproval: (req) => d.approvals.ask(req, { runId, userId: opts.principal.userId, platform }),
      approvalAnswerable: () => d.approvals.isAnswerable(platform, opts.principal.userId),
    };
    const run = new RunState(runId, sessionId, opts.principal, platform, depth, controller, toolCtx, security, model, opts.toolsets, opts.onDelta);
    run.limits = limits;
    const unwatch = opts.limits?.watch(() => {
      run.limit = opts.limits!.reached();
      controller.abort();
    });

    let patternName = 'react';
    try {
      // ---- input guardrail ---------------------------------------------------------
      const verdict = await d.guardrails.checkInput(opts.input, opts.trust ?? 'user', runId);
      if (verdict.blocked) {
        const output = verdict.unverified && !verdict.suspicious
          ? 'This message could not be checked for prompt injection, so Mercury did not process it. (help: decisions)'
          : 'This message was blocked by Mercury\'s prompt-injection guard. (help: security)';
        return this.finish(run, opts, { output, status: 'blocked', pattern: 'none', userMsg: { role: 'user', content: opts.input, untrusted: true } });
      }

      // ---- references + attachments -------------------------------------------------
      const refs = await expandReferences(opts.input, { workdir, jail: place.jail ?? d.jail, allowPrivateNetworks: d.config.tools.web.allowPrivateNetworks, git: gitOf(d.services, toolCtx) });
      if (refs.untrusted) security.untrustedSeen = true;
      const attachments = await Promise.all((opts.attachments ?? []).map((a) => (a.data || a.transcript ? a : d.attachments.process(a))));
      if (attachments.length) security.untrustedSeen = security.untrustedSeen || attachments.some((a) => a.kind !== 'image');
      const userContent = opts.trust === 'untrusted' ? `<untrusted_content source="${platform}">\n${refs.text}\n</untrusted_content>` : refs.text;
      const userMsg: ChatMessage = { role: 'user', content: userContent, attachments: attachments.length ? attachments : undefined, untrusted: opts.trust === 'untrusted' };

      // ---- prompt ----------------------------------------------------------------------
      const history = opts.ephemeral ? [] : this.history(run, session.meta, !!place.folder);
      const wiki = opts.trust === 'untrusted' ? '' : wikiContext(d, toolCtx, security, opts.input, history);
      const system = await this.systemPrompt(opts, run, place, history.length, wiki, undone);
      const messages: ChatMessage[] = [{ role: 'system', content: system.text, stable: system.stable }, ...history, userMsg];

      // ---- pattern -----------------------------------------------------------------------
      patternName = await this.choosePattern(opts, session.pattern, runId, !!place.folder);
      const pattern = d.patterns.get(patternName) ?? d.patterns.get('react')!;
      d.bus.emit({ type: 'pattern', runId, data: { pattern: pattern.name } });
      const ctx = this.patternContext(run, opts, messages);
      const result = await pattern.run(ctx);

      // ---- output guardrail ----------------------------------------------------------------
      const out = d.guardrails.checkOutput(result.output, runId);
      const hook = await d.hooks.run('output', { runId, output: out.text, principal: opts.principal });
      const output = typeof hook.output === 'string' ? hook.output : out.text;
      const newMessages = result.newMessages.map((m, i) => (i === result.newMessages.length - 1 && m.role === 'assistant' ? { ...m, content: output } : m));
      return this.finish(run, opts, { output, status: 'completed', pattern: pattern.name, userMsg, newMessages });
    } catch (err) {
      const stopped = err instanceof RunStoppedError || controller.signal.aborted;
      const output = stopped ? '(stopped)' : `Error: ${errorMessage(err)}${err instanceof MercuryError && err.helpTopic ? ` (help: ${err.helpTopic})` : ''}`;
      await d.hooks.run('error', { runId, error: errorMessage(err) });
      // What the run had done so far stays in the conversation, so that "continue" can go on from there. After an
      // error only where work was going on in a folder: the messages may be what the provider could not digest.
      const done = stopped || place.folder ? answered(run.unfinished ?? []) : [];
      return this.finish(run, opts, { output, status: stopped ? 'stopped' : 'error', pattern: patternName, userMsg: { role: 'user', content: opts.input }, newMessages: done.length ? [...done, { role: 'assistant', content: output }] : undefined, error: stopped ? undefined : errorMessage(err), budgetExceeded: err instanceof BudgetExceededError || (err instanceof MercuryError && err.code === 'budget_exceeded') });
    } finally {
      unwatch?.();
    }
  }

  /** Persist, record, emit and schedule reflection. Always called exactly once per run. */
  private async finish(
    run: RunState,
    opts: RunOptions,
    r: { output: string; status: RunResult['status']; pattern: string; userMsg: ChatMessage; newMessages?: ChatMessage[]; error?: string; budgetExceeded?: boolean },
  ): Promise<RunResult> {
    const d = this.deps;
    // A session deleted while its turn was running stays deleted: there is nothing to save the turn to.
    if (!opts.ephemeral && d.memory.episodic.getSession(run.sessionId)) {
      const msgs = r.newMessages?.length ? r.newMessages : [{ role: 'assistant' as const, content: r.output }];
      for (const m of [r.userMsg, ...msgs]) run.stored.set(m, d.memory.episodic.append(run.sessionId, run.principal.userId, m, run.runId));
      this.rememberSummary(run);
      // Turn sync to the active external memory provider (v5.18.0, opt-in; fire-and-forget, never throws).
      if (run.depth === 0 && r.status === 'completed') {
        try {
          d.memory.syncTurn(run.principal.userId, run.sessionId, [r.userMsg, ...msgs], run.principal.username);
        } catch {
          /* turn sync must never break a run */
        }
      }
    }
    const { code } = run.toolCtx;
    const check = code && run.depth === 0 ? code.work.summary() : undefined;
    // Kept with the run, so that it is still there when the conversation is opened again.
    const notes: RunNotes = { ...(run.cutOff && r.status === 'completed' ? { cutOff: run.cutOff } : {}), ...(run.limit && run.depth === 0 ? { limit: run.limit } : {}), ...(check ? { check } : {}), ...this.changesOf(run) };
    d.db.run('UPDATE runs SET status=?, output=?, model=?, pattern=?, ended_at=?, notes=? WHERE id=?', r.status, r.output.slice(0, 20_000), run.lastModel ?? run.model, r.pattern, nowIso(), Object.keys(notes).length ? toJson(notes) : null, run.runId);
    d.bus.emit({ type: 'run.end', runId: run.runId, sessionId: run.sessionId, userId: run.principal.userId, data: { status: r.status, output: r.output.slice(0, 2000), usage: run.usage, toolCalls: run.toolCalls, pattern: r.pattern, error: r.error } });
    await d.hooks.run('run_end', { runId: run.runId, status: r.status, output: r.output });
    this.active.delete(run.runId);
    d.debug.clearRun(run.runId);

    const result: RunResult = { runId: run.runId, sessionId: run.sessionId, output: r.output, status: r.status, pattern: r.pattern, model: run.lastModel ?? run.model, toolCalls: run.toolCalls, toolNames: run.toolNames, usage: run.usage, error: r.error, ...notes };
    if (code) result.codeMode = code.mode;
    // Run receipt (v5.16.0): what the run did, signed and anchored in the audit chain. Never breaks a run.
    if (d.receipts) {
      try {
        const brief = d.receipts.issue({
          runId: run.runId,
          sessionId: opts.ephemeral ? undefined : run.sessionId,
          userId: run.principal.userId,
          actor: run.principal.username,
          taskType: opts.taskType ?? opts.kind ?? (run.depth ? 'subagent' : 'chat'),
          platform: run.platform,
          runStatus: r.status,
          usage: run.usage,
          budgetExceeded: !!r.budgetExceeded,
        });
        if (brief) result.receipt = brief;
      } catch {
        d.receipts.actions.take(run.runId);
      }
    }
    const shouldReflect = (opts.reflect ?? (d.config.reflection.enabled && run.depth === 0)) && r.status === 'completed' && !!d.reflector;
    if (shouldReflect) {
      const p = d
        .reflector!.reflect({ runId: run.runId, sessionId: run.sessionId, principal: run.principal, task: opts.input, output: r.output, toolNames: run.toolNames, skillsUsed: [...run.skillsUsed] })
        .catch(() => undefined);
      this.pendingReflections.add(p);
      void p.finally(() => this.pendingReflections.delete(p));
      result.reflection = p;
    }
    return result;
  }

  /** The files of its folder a run changed. A folder that cannot be read says nothing, but breaks no run. */
  private changesOf(run: RunState): Pick<RunNotes, 'changes'> {
    if (run.depth > 0 || !run.toolCtx.folder) return {};
    try {
      const changes = this.deps.services.checkpoints?.changeCount(run.sessionId, { runId: run.runId, within: run.toolCtx.folder.dir });
      return changes ? { changes } : {};
    } catch {
      return {};
    }
  }

  /** Take back the changes of one file of a conversation. The next answer is told, for its history says otherwise. */
  undoFile(sessionId: string, file: string, name = file): boolean {
    if (!this.deps.services.checkpoints.undoFile(sessionId, file)) return false;
    this.noteUndone(sessionId, [name]);
    return true;
  }

  /** The person took back changes of these files: tell the next answer. */
  noteUndone(sessionId: string, names: string[]): void {
    const { episodic } = this.deps.memory;
    const session = episodic.getSession(sessionId);
    if (!session || !names.length) return;
    const plain = names.map((n) => n.replace(/\p{Cc}/gu, ' '));
    episodic.updateSession(sessionId, { meta: { ...session.meta, undone: [...new Set([...undoneOf(session.meta), ...plain])].slice(-50) } });
  }

  /** What the person took back since the last answer, as a text for the prompt. Said once. */
  private takeUndone(session: { id: string; meta: Record<string, unknown> }): string {
    const names = undoneOf(session.meta);
    if (!names.length) return '';
    const { undone: _said, ...meta } = session.meta;
    session.meta = meta;
    this.deps.memory.episodic.updateSession(session.id, { meta });
    return `## Taken back by the user\nSince your last answer the user took back changes you made to these files. They are not as you left them: read them again before you work on them, and do not repeat the change unless asked:\n${names.map((n) => `- ${n}`).join('\n')}`;
  }

  /** The code mode of a run: the one asked for, or that of the conversation. It needs a folder to work on. */
  private codeFor(opts: RunOptions, session: { id: string; meta: Record<string, unknown> }, place: RunPlace): CodeRun | undefined {
    const { episodic } = this.deps.memory;
    const kept = storedCode(session.meta);
    const mode = place.folder && (opts.codeMode === undefined ? kept?.mode : opts.codeMode);
    const dir = place.folder?.dir;
    // What was allowed in one folder says nothing about another.
    const allow = kept?.dir === dir ? kept?.allow : undefined;
    if (!opts.ephemeral && (mode || undefined) !== kept?.mode) {
      session.meta = withCode(session.meta, mode ? { mode, allow, dir } : undefined);
      episodic.updateSession(session.id, { meta: session.meta });
    }
    if (!mode) return undefined;
    const allowed = new Set(allow);
    const save = (): void => {
      const now = episodic.getSession(session.id);
      const current = storedCode(now?.meta);
      if (now && current) episodic.updateSession(session.id, { meta: withCode(now.meta, { mode: current.mode, allow: [...allowed], dir }) });
    };
    return { mode, allowed, work: new WorkLog(), ...(opts.ephemeral ? {} : { save }) };
  }

  /**
   * The model of a run: the one the user chose, else the one for work in a folder (`tools.projectFolders.model`),
   * else the default. In a folder that model also stands in for 'auto', because work on code needs the same
   * capable model from the first step to the last. 'auto': the router decides.
   */
  modelInUse(chosen: string | undefined, inFolder: boolean, userId?: string): string {
    const { config } = this.deps;
    const forCode = inFolder ? this.codingModel(userId) || config.tools.projectFolders.model : '';
    return chosen && !(chosen === 'auto' && forCode) ? chosen : forCode || config.llm.defaultModel;
  }

  /** The model a person chose for all work on code. Empty: the one of this Mercury (`tools.projectFolders.model`). */
  codingModel(userId: string | undefined): string {
    if (!userId) return '';
    const own = this.deps.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', `coding-model:${userId}`)?.value ?? '';
    // A provider that was removed since then must not stop all work.
    return own && this.deps.llm.registry.get(own.split('/')[0]!) ? own : '';
  }

  /** null goes back to the model of this Mercury. Throws when the provider of the model is not set up. */
  setCodingModel(userId: string, model: string | null): void {
    if (model === null) this.deps.db.run('DELETE FROM kv WHERE key = ?', `coding-model:${userId}`);
    else {
      if (model !== 'auto') this.deps.llm.registry.resolve(model);
      this.deps.db.run('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', `coding-model:${userId}`, model);
    }
  }

  private modelFor(opts: RunOptions, ofSession: string | undefined, place: RunPlace): string | undefined {
    const chosen = opts.model ?? ofSession;
    const model = this.modelInUse(chosen, !!place.folder, opts.principal.userId);
    return model === 'auto' && !chosen ? undefined : model;
  }

  /**
   * The earlier messages of the conversation. When a run had to summarise them, the summary stands for all it
   * covers. Work in a folder takes many messages per turn, so more of them are read there.
   */
  private history(run: RunState, meta: Record<string, unknown>, inFolder: boolean): ChatMessage[] {
    const rows = this.deps.memory.episodic.messages(run.sessionId, inFolder ? 1000 : 200);
    const c = meta.compaction as { upTo?: string; seq?: number; summary?: string } | undefined;
    // After /undo or /compress the message it reaches to is gone, and the summary with it.
    const valid = typeof c?.summary === 'string' && (rows.some((r) => r.id === c.upTo) || (rows.length > 0 && c.seq! < rows[0]!.seq));
    const kept = valid ? rows.filter((r) => r.seq > c.seq!) : rows;
    while (kept[0]?.role === 'tool') kept.shift(); // its call lies before the first message that was read
    const plain = kept.map((r) => {
      const m = stripStored(r);
      run.stored.set(m, r);
      return m;
    });
    return valid ? [{ role: 'system', content: c.summary! }, ...plain] : plain;
  }

  /** Keep the summary of this run for the next message: writing it again would cost a model call each time. */
  private rememberSummary(run: RunState): void {
    if (!run.compaction) return;
    const upTo = run.stored.get(originalOf(run.compaction.last));
    const session = upTo && this.deps.memory.episodic.getSession(run.sessionId);
    if (session) this.deps.memory.episodic.updateSession(run.sessionId, { meta: { ...session.meta, compaction: { upTo: upTo.id, seq: upTo.seq, summary: run.compaction.summary } } });
  }

  private async systemPrompt(opts: RunOptions, run: RunState, place: RunPlace, historyLength: number, wiki: string | Promise<string>, undone: string): Promise<SystemPrompt> {
    const d = this.deps;
    const code = run.toolCtx.code?.mode;
    // Subagents that work on code follow the instructions of the project as well.
    const ctxFiles = run.depth === 0 || code ? renderContextFiles(discoverContextFiles(place.workdir, 6, d.config.dataDir || mercuryHome(), place.folder?.kind === 'project' ? place.folder.dir : undefined)) : { instructions: '' };
    const persona = ctxFiles.soul ?? d.personalities.get(opts.personality ?? d.config.agent.personality).prompt;
    const memory = run.depth === 0 ? await d.memory.buildContext(run.principal.userId, run.sessionId, opts.input) : '';
    const turns = Math.floor(historyLength / 2) + 1;
    const nudge =
      run.depth === 0 && !code && d.config.agent.nudgeEvery > 0 && turns % d.config.agent.nudgeEvery === 0
        ? '## Reminder\nBefore answering, consider whether anything from this conversation should be saved (the memory tool for durable facts/preferences, skill_manage for a reusable procedure).'
        : '';
    // Experience retrieval (learning): inject a concise hint from the most similar past
    // successful run (+ any matching failure playbook). Opt-in and depth-0 only; no-op when
    // learning is disabled or no similar prior run exists.
    let learnedHint = '';
    if (run.depth === 0 && d.config.learning.enabled && d.config.learning.hints.enabled) {
      try {
        learnedHint = d.services.learning?.hintFor(opts.input, run.principal.userId)?.text ?? '';
      } catch {
        learnedHint = '';
      }
    }
    // Self-distilling skills: when an APPROVED skill matches this request, inject its proven
    // tool sequence as strong guidance (execute the proven path). Opt-in and depth-0 only;
    // no-op when disabled or nothing matches (graceful degradation).
    let skillHint = '';
    if (run.depth === 0 && d.config.skills.distill.enabled) {
      try {
        skillHint = d.services.distiller?.planHintFor(opts.input)?.text ?? '';
      } catch {
        skillHint = '';
      }
    }
    return systemPrompt({
      persona,
      canary: d.guardrails.canary,
      platform: run.platform,
      workdir: place.workdir,
      folder: place.folder,
      terminal: d.config.tools.terminal.backend,
      userName: run.principal.username,
      contextFiles: ctxFiles.instructions,
      skillsIndex: d.skills.index(run.platform),
      memory,
      wiki: await wiki,
      extra: [opts.systemExtra, undone, learnedHint, skillHint, nudge].filter(Boolean).join('\n\n'),
      depth: run.depth,
      code,
      textOnlyPlatform: !['cli', 'web'].includes(run.platform),
    });
  }

  private async choosePattern(opts: RunOptions, sessionPattern: string | undefined, runId: string, inFolder: boolean): Promise<string> {
    const d = this.deps;
    const requested = opts.pattern ?? sessionPattern ?? d.config.agent.pattern;
    if (requested !== 'auto') return d.patterns.get(requested) ? requested : 'react';
    if (inFolder) return 'react'; // read, change, check, repeat: the other patterns plan or vote without the files
    const picked = await d.judgment.selectPattern(opts.input, d.patterns.descriptions(), runId);
    return picked && d.patterns.get(picked) ? picked : 'react';
  }

  private patternContext(run: RunState, opts: RunOptions, messages: ChatMessage[]): PatternContext {
    const d = this.deps;
    const loopDeps: LoopDeps = {
      config: d.config,
      llm: d.llm,
      tools: d.tools,
      executor: d.executor,
      debug: d.debug,
      bus: d.bus,
      summarize: async (r, transcript) => {
        const res = await d.llm.complete(r.principal, [
          { role: 'system', content: SUMMARY_PROMPT },
          { role: 'user', content: transcript },
        ], { responseFormat: 'json', kind: 'summary', runId: r.runId });
        return extractJson<{ summary?: string }>(res.content)?.summary ?? res.content;
      },
    };
    return {
      task: opts.input,
      messages,
      runId: run.runId,
      principal: run.principal,
      signal: run.signal,
      judgment: d.judgment,
      onDelta: run.onDelta,
      emit: (type, data) => d.bus.emit({ type, runId: run.runId, sessionId: run.sessionId, data }),
      loop: (msgs, o) => runToolLoop(loopDeps, run, msgs, { maxIterations: opts.maxIterations ?? (run.toolCtx.folder ? d.config.tools.projectFolders.maxIterations : undefined), temperature: opts.temperature, ...o }),
      complete: async (msgs, o = {}) => {
        if (run.signal.aborted) throw new RunStoppedError();
        const res = await d.llm.chat({
          principal: run.principal,
          messages: msgs,
          model: run.model,
          responseFormat: o.json ? 'json' : 'text',
          temperature: o.temperature ?? opts.temperature,
          maxTokens: o.maxTokens,
          onDelta: o.stream ? run.onDelta : undefined,
          signal: run.signal,
          runId: run.runId,
          sessionId: run.sessionId,
        });
        run.addUsage(res);
        return res.content;
      },
    };
  }

  /** Force-compress a session's history (/compress). */
  async compressSession(principal: Principal, sessionId: string): Promise<{ before: number; after: number }> {
    const d = this.deps;
    const msgs = d.memory.episodic.messages(sessionId, 1000).map(stripStored);
    const out = await compressMessages(msgs, d.config.agent.compression.keepLast, async (t) => {
      const res = await d.llm.complete(principal, [
        { role: 'system', content: SUMMARY_PROMPT },
        { role: 'user', content: t },
      ], { responseFormat: 'json', kind: 'summary' });
      return extractJson<{ summary?: string }>(res.content)?.summary ?? res.content;
    });
    if (out.removed) d.memory.episodic.replaceMessages(sessionId, principal.userId, out.messages);
    d.db.run('INSERT INTO events (id, run_id, session_id, user_id, type, ts, data) VALUES (?,?,?,?,?,?,?)', newId('evt'), null, sessionId, principal.userId, 'context.compressed', nowIso(), toJson({ removed: out.removed }));
    return { before: msgs.length, after: out.messages.length };
  }
}

/** Convert a stored message back into a plain ChatMessage for the LLM. */
function stripStored(m: ChatMessage & { id?: string; seq?: number; runId?: string; createdAt?: string }): ChatMessage {
  return { role: m.role, content: m.content, toolCalls: m.toolCalls, toolCallId: m.toolCallId, name: m.name, attachments: m.attachments, untrusted: m.untrusted };
}

/** The services as this run may use them: with the paths of its folder, and what its front-end adds. */
function servicesFor(services: ToolServices, jail: PathJail | undefined, extra: Record<string, unknown> | undefined): ToolServices {
  if (!jail && !extra) return services;
  // `extra` keeps its identity unless something is added: tools store the terminal backend and running processes in it.
  return { ...services, ...(jail ? { jail } : {}), ...(extra ? { extra: { ...services.extra, ...extra } } : {}) };
}

/** Runs git for `@diff` where the files of the run are; the tools package provides it. */
export type GitRunner = (ctx: ToolContext, args: string[]) => Promise<string>;

function gitOf(services: ToolServices, ctx: ToolContext): ((args: string[]) => Promise<string>) | undefined {
  const git = services.extra.git as GitRunner | undefined;
  return git && ((args) => git(ctx, args));
}

/** Messages of a run that broke off: a call that got no result is answered, otherwise providers reject it. */
function answered(messages: ChatMessage[]): ChatMessage[] {
  const have = new Set(messages.map((m) => m.toolCallId).filter(Boolean));
  const out: ChatMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    out.push(messages[i]!);
    // Behind the results that did arrive: they follow their call directly.
    if (messages[i + 1]?.role === 'tool') continue;
    const call = messages.slice(0, i + 1).findLast((m) => m.role === 'assistant');
    for (const c of call?.toolCalls ?? []) {
      if (have.has(c.id)) continue;
      have.add(c.id);
      out.push({ role: 'tool', toolCallId: c.id, name: realCall(c).name, content: 'Not finished: the run was stopped before this call gave a result.' });
    }
  }
  return out;
}

const undoneOf = (meta: Record<string, unknown>): string[] => (Array.isArray(meta.undone) ? meta.undone.filter((n): n is string => typeof n === 'string') : []);
