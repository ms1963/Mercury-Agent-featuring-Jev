/**
 * Slash commands shared by every front-end (CLI REPL, web chat, messaging gateway).
 * `CommandProcessor.handle()` is the single entry point for a user turn: it executes
 * a slash command, invokes a skill via `/<skill-name> [args]`, or runs the agent.
 */
import { relative, sep } from 'node:path';
import { smallModelText } from '../llm/model-hints.js';
import { changesLine, countChanges, type ChangedFile, type CheckpointManager } from '../checkpoints/checkpoints.js';
import type { HelpSystem } from '../help/help.js';
import type { UserProfileStore } from '../profile/store.js';
import type { Reflector } from '../reflection/reflector.js';
import type { ApprovalService } from '../tools/approvals.js';
import { CODE_MODES, isCodeMode, storedCode, withCode } from './code-mode.js';
import { requireProjectFolder, type ProjectFolderInfo, authorParts, type ProjectFolderService } from '../workspace/project-folders.js';
import type { Agent, RunOptions, RunResult } from './agent.js';
import { formatInsights, formatUsage, insights, sessionUsage } from './insights.js';
import { SessionQueue } from './session-queue.js';

export interface TurnOutput {
  output: string;
  sessionId: string;
  command?: string;
  run?: RunResult;
  data?: unknown;
  /** Present when the turn was enqueued behind a busy session instead of run now. */
  queued?: { id: string; position: number };
}

type Handler = (args: string, opts: RunOptions & { sessionId: string }) => Promise<TurnOutput | string>;

interface CommandDef {
  name: string;
  usage: string;
  description: string;
  handler: Handler;
}

export class CommandProcessor {
  private defs = new Map<string, CommandDef>();

  /** Per-session confirm-and-queue FIFO turn queue (shared with every front-end). */
  readonly queue: SessionQueue;

  constructor(
    private agent: Agent,
    private help: HelpSystem,
    private checkpoints: CheckpointManager,
    private approvals: ApprovalService,
    private reflector?: Reflector,
    queue?: SessionQueue,
    /** Sensitive user-profile store (v5.0.0) — backs the /profile command. */
    private profiles?: UserProfileStore,
    /** Trigger a profile reflection sync (v5.0.0) — backs the /reflect command. */
    private reflectProfile?: (userId: string) => Promise<{ added: number; reinforced: number; observations: number }>,
    /** Generate the morning briefing (v5.1.0) — backs the /briefing command. */
    private briefing?: () => Promise<string>,
  ) {
    this.queue = queue ?? new SessionQueue();
    this.registerBuiltins();
  }

  register(def: CommandDef): void {
    this.defs.set(def.name, def);
  }

  list(): Array<{ name: string; usage: string; description: string }> {
    return [...this.defs.values()].map(({ name, usage, description }) => ({ name, usage, description }));
  }

  isCommand(input: string): boolean {
    const name = /^\/([\w-]+)/.exec(input.trim())?.[1];
    return !!name && (this.defs.has(name) || !!this.agent.deps.skills.get(name));
  }

  /**
   * True for a registered control/slash command (e.g. /help, /queue, /stop) — these bypass the
   * turn queue and run inline. A `/<skill>` invocation is NOT a control command (it is an agent
   * turn), so callers that treat a turn specially (e.g. the web background-agent path) can tell
   * the two apart.
   */
  isControlCommand(input: string): boolean {
    const name = /^\/([\w-]+)/.exec(input.trim())?.[1];
    return !!name && this.defs.has(name);
  }

  /**
   * Handle one user turn. Creates a session when none is given.
   *
   * Slash commands (control verbs like /stop, /queue, /help, /new ...) always run
   * immediately — they must work even while a turn is in flight. Agent turns (plain
   * input and /<skill> invocations) go through the per-session FIFO queue: if the
   * session is already running a turn, the new turn is enqueued and an immediate
   * "queued" acknowledgement with its position is returned; otherwise it runs now and
   * the queue drains any turns submitted while it was busy, strictly in order.
   */
  async handle(opts: RunOptions): Promise<TurnOutput> {
    const mem = this.agent.deps.memory.episodic;
    // A conversation can begin with a command: the folder chosen for it must not get lost.
    const meta = opts.projectFolder ? withCode({ folder: opts.projectFolder }, opts.codeMode ? { mode: opts.codeMode } : undefined) : undefined;
    const sessionId = opts.sessionId && mem.getSession(opts.sessionId) ? opts.sessionId : mem.createSession(opts.principal.userId, { id: opts.sessionId, platform: opts.platform, title: opts.input.slice(0, 60), meta }).id;
    const o = { ...opts, sessionId };
    const m = /^\/([\w-]+)\s*([\s\S]*)$/.exec(opts.input.trim());
    if (m) {
      const [, name] = m as unknown as [string, string];
      // Registered control commands bypass the queue and run immediately.
      if (this.defs.has(name)) {
        const args = (m as unknown as [string, string, string])[2];
        const def = this.defs.get(name)!;
        const r = await def.handler(args.trim(), o);
        return typeof r === 'string' ? { output: r, sessionId, command: name } : { command: name, ...r };
      }
    }
    // Agent turn (plain input or /<skill>): subject to the confirm-and-queue FIFO queue.
    if (this.queue.isBusy(sessionId)) {
      // Strip per-request transients so a client disconnecting after the "queued" ack
      // (which aborts its signal / detaches its onDelta) cannot kill the queued turn;
      // the drained turn runs to completion and records to the session.
      const bg: RunOptions & { sessionId: string } = { ...o, signal: undefined, onDelta: undefined };
      const { id, position } = this.queue.enqueue(sessionId, () => this.runTurn(bg), {
        userId: opts.principal.userId,
        preview: opts.input,
      });
      return {
        output: `Busy with the current turn — queued at position ${position}. It will run in order in this session (with the current turn's result in context). Use /queue to list or /queue cancel ${id} to drop it.`,
        sessionId,
        queued: { id, position },
      };
    }
    this.queue.tryBegin(sessionId);
    try {
      return await this.runTurn(o);
    } finally {
      this.queue.finish(sessionId);
    }
  }

  /** Run one agent turn (skill invocation or plain input). No queue coordination here. */
  private async runTurn(o: RunOptions & { sessionId: string }): Promise<TurnOutput> {
    const m = /^\/([\w-]+)\s*([\s\S]*)$/.exec(o.input.trim());
    if (m) {
      const [, name, args] = m as unknown as [string, string, string];
      const skill = this.agent.deps.skills.get(name);
      if (skill) {
        const run = await this.agent.run({
          ...o,
          input: args.trim() || `Apply the "${skill.meta.name}" skill.`,
          systemExtra: `## Active skill: ${skill.meta.name}\nFollow these instructions:\n${skill.body}`,
        });
        this.agent.deps.skills.recordUse(skill.meta.name, run.status === 'completed');
        return { output: run.output, sessionId: run.sessionId, run, command: name };
      }
    }
    const run = await this.agent.run(o);
    return { output: run.output, sessionId: run.sessionId, run };
  }

  private registerBuiltins(): void {
    const a = this.agent;
    const d = a.deps;
    const mem = d.memory.episodic;
    const add = (name: string, usage: string, description: string, handler: Handler) => this.register({ name, usage, description, handler });

    add('help', '/help [topic]', 'Show commands or a help topic', async (args) => {
      if (args) return this.help.get(args) ?? `No help topic "${args}". Topics:\n${this.help.index()}`;
      return `Commands:\n${this.list().map((c) => `  ${c.usage.padEnd(28)} ${c.description}`).join('\n')}\n\nSkills can be invoked with /<skill-name>. Help topics:\n${this.help.index()}`;
    });
    add('new', '/new', 'Start a new session', async (_args, o) => {
      const s = mem.createSession(o.principal.userId, { platform: o.platform });
      return { output: `New session ${s.id}`, sessionId: s.id, data: { sessionId: s.id } };
    });
    add('reset', '/reset', 'Clear the current session history', async (_args, o) => {
      mem.truncateFrom(o.sessionId, 0);
      return 'Session history cleared.';
    });
    add('model', '/model [code] [provider/model|auto]', 'Show or switch the model: of this session, or with "code" your own for all work on code', async (args, o) => {
      const session = mem.getSession(o.sessionId);
      const inFolder = !!o.folder || typeof session?.meta.folder === 'string';
      const available = () => `Available: ${d.llm.registry.profilesList().filter((p) => p.enabled).map((p) => p.id).join(', ')}`;
      if (!args) return `Current: ${a.modelInUse(o.model ?? session?.model, inFolder, o.principal.userId)}\n${available()}`;
      const code = /^code(?:\s+(\S+))?$/.exec(args);
      if (code) {
        try {
          if (code[1]) a.setCodingModel(o.principal.userId, code[1] === 'auto' ? null : code[1]);
        } catch (e) {
          return `${(e as Error).message}\n${available()}`;
        }
        const now = a.modelInUse(undefined, true, o.principal.userId);
        return `Your model for work on code: ${now}${a.codingModel(o.principal.userId) ? '' : ' (the one of this Mercury)'}. A conversation with a model of its own keeps that one.${smallModelText(now)}`;
      }
      const chosen = args === 'auto' ? undefined : args;
      try {
        if (chosen) d.llm.registry.resolve(chosen);
      } catch (e) {
        return `${(e as Error).message}\n${available()}`; // now, not at the next message
      }
      mem.updateSession(o.sessionId, { model: chosen });
      return { output: `Model for this session: ${a.modelInUse(chosen, inFolder, o.principal.userId)}${inFolder && chosen ? smallModelText(d.llm.registry.profile(chosen).id) : ''}`, sessionId: o.sessionId, data: { model: chosen ?? null } };
    });
    add('pattern', '/pattern [name|auto]', 'Show or switch the reasoning pattern', async (args, o) => {
      if (!args) return `Current: ${mem.getSession(o.sessionId)?.pattern ?? d.config.agent.pattern}\nAvailable: auto, ${d.patterns.list().map((p) => p.name).join(', ')}`;
      if (args !== 'auto' && !d.patterns.get(args)) return `Unknown pattern "${args}".`;
      mem.updateSession(o.sessionId, { pattern: args });
      return `Pattern for this session: ${args}`;
    });
    add('folder', '/folder [name|new <name> [git-address]|author <name> <address>|none]', 'Show or choose the project folder of this conversation', async (args, o) => {
      const folders = d.services.extra.projectFolders as ProjectFolderService | undefined;
      const author = /^author(?:\s+(.+))?$/.exec(args);
      if (author && folders) {
        const me = o.principal.userId;
        if (author[1] === 'none') folders.setAuthor(me, '');
        else if (author[1]) {
          if (!authorParts(author[1])) return 'Give a name and an e-mail address: /folder author Ann Lee <ann@example.org>';
          folders.setAuthor(me, author[1].trim());
        }
        return folders.author(me) ? `Your commits in project folders name ${folders.author(me)}.` : 'Your commits in project folders name Mercury Agent. Set yours: /folder author Ann Lee <ann@example.org>';
      }
      if (o.folder) return `This conversation works in ${o.folder.dir}.`;
      const session = mem.getSession(o.sessionId);
      if (!folders || !session) return 'Project folders are not available here.';
      const { folder: current, ...others } = session.meta;
      /** In the web interface a folder brings the usual code mode along, as the button for the folder does. */
      const { default: usual } = d.config.tools.codeMode;
      const choose = (name?: string) => {
        const mode = !name ? undefined : (storedCode(session.meta)?.mode ?? (o.platform === 'web' && !current && usual !== 'off' ? usual : undefined));
        mem.updateSession(o.sessionId, { meta: withCode(name ? { ...others, folder: name } : others, mode && (name === current ? { ...storedCode(session.meta), mode } : { mode })) }); // what was allowed ends with the old folder
        return { folder: name ?? null, code: mode ?? null };
      };
      const [first = '', ...words] = args.split(/\s+/);
      if (!first) return folderList(folders.list(o.principal), typeof current === 'string' ? current : undefined);
      if (first === 'none') {
        return { output: 'This conversation works without a project folder.', sessionId: o.sessionId, data: choose() };
      }
      if (first === 'new') {
        const address = words.find((w) => /[/:@]/.test(w));
        const made = await folders.create(o.principal, { name: words.filter((w) => w !== address).join(' ') || undefined, url: address });
        const data = choose(made.name);
        const output = made.state === 'copying'
          ? `Copying ${made.remote} into the project folder "${made.name}". /folder shows when it is ready. This conversation will work there.`
          : `Created the project folder "${made.name}". This conversation works there now.`;
        return { output, sessionId: o.sessionId, data };
      }
      const found = folders.list(o.principal).find((f) => f.name === first && f.state !== 'failed');
      if (!found) return `There is no project folder "${first}". /folder lists yours, /folder new ${first} creates it.`;
      return { output: `This conversation works in the project folder "${found.name}" now.`, sessionId: o.sessionId, data: choose(found.name) };
    });
    add('code', '/code [plan|ask|auto|off]', 'Work on the project folder: plan only, ask before changes, or on its own', async (args, o) => {
      const session = mem.getSession(o.sessionId);
      const inFolder = !!o.folder || typeof session?.meta.folder === 'string';
      const wanted = args.trim().toLowerCase();
      const now = o.codeMode === undefined ? storedCode(session?.meta)?.mode : o.codeMode;
      if (!wanted) return `Code mode of this conversation: ${now ?? 'off'}\n/code plan   reads and checks, changes nothing, answers with a plan\n/code ask    asks before each change of a file and each other command\n/code auto   works on its own, asks for risky commands and for what leaves the folder\n/code off    normal chat`;
      if (wanted === 'off') {
        a.setCodeMode(o.sessionId, null);
        return { output: 'Code mode is off for this conversation.', sessionId: o.sessionId, data: { code: null } };
      }
      if (!isCodeMode(wanted)) return `There is no code mode "${wanted}". Choose ${CODE_MODES.join(', ')} or off.`;
      if (!inFolder || !session) return 'Code mode works on a project folder. Choose one first: /folder';
      a.setCodeMode(o.sessionId, wanted);
      return { output: `Code mode of this conversation: ${wanted}`, sessionId: o.sessionId, data: { code: wanted } };
    });
    add('personality', '/personality [name]', 'Show or switch the personality', async (args, o) => {
      if (!args) return `Personalities: ${d.personalities.list().map((p) => `${p.name} (${p.title})`).join(', ')}`;
      if (!d.personalities.has(args)) return `Unknown personality "${args}".`;
      mem.updateSession(o.sessionId, { personality: args });
      return `Personality: ${args}`;
    });
    add('retry', '/retry', 'Re-run the last user message', async (_args, o) => {
      const msgs = mem.messages(o.sessionId);
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
      if (!lastUser) return 'Nothing to retry.';
      mem.truncateFrom(o.sessionId, lastUser.seq);
      const run = await a.run({ ...o, input: lastUser.content.replace(/^<untrusted_content[^>]*>\n?|\n?<\/untrusted_content>$/g, ''), attachments: lastUser.attachments });
      return { output: run.output, sessionId: o.sessionId, run };
    });
    add('undo', '/undo', 'Remove the last exchange from the session', async (_args, o) => {
      const lastUser = [...mem.messages(o.sessionId)].reverse().find((m) => m.role === 'user');
      if (!lastUser) return 'Nothing to undo.';
      const n = mem.truncateFrom(o.sessionId, lastUser.seq);
      return `Removed ${n} message(s).`;
    });
    add('stop', '/stop', 'Stop the running turn in this session', async (_args, o) => `Stopped ${a.stop(o.sessionId, o.principal.role === 'admin' ? undefined : o.principal.userId)} run(s).`);
    add('queue', '/queue [list|cancel <id>]', 'List or cancel turns queued behind a busy session', async (args, o) => {
      const [sub = 'list', id] = args.split(/\s+/).filter(Boolean);
      const scope = o.principal.role === 'admin' ? undefined : o.principal.userId;
      if (sub === 'cancel') {
        if (!id) return 'usage: /queue cancel <id>';
        return this.queue.cancel(id, scope) ? `Cancelled queued turn ${id}.` : `No queued turn ${id}.`;
      }
      const turns = this.queue.list({ sessionId: o.sessionId, userId: scope });
      const running = this.queue.isBusy(o.sessionId) ? 'A turn is running in this session.\n' : 'No turn is running in this session.\n';
      if (!turns.length) return `${running}Queue is empty.`;
      return running + turns.map((t, i) => `  ${i + 1}. ${t.id}  ${t.enqueuedAt.slice(11, 19)}  ${t.preview.slice(0, 60)}`).join('\n');
    });
    add('compress', '/compress', 'Summarise older messages to free context', async (_args, o) => {
      const r = await a.compressSession(o.principal, o.sessionId);
      return r.before === r.after ? 'Nothing to compress yet.' : `Compressed ${r.before} → ${r.after} messages.`;
    });
    add('usage', '/usage', 'Token usage and cost of this session', async (_args, o) => formatUsage(sessionUsage(d.db, o.sessionId)));
    add('insights', '/insights [days]', 'Usage insights over time', async (args, o) => formatInsights(insights(d.db, o.principal.role === 'admin' && args.includes('all') ? undefined : o.principal.userId, Number.parseInt(args, 10) || 30)));
    add('skills', '/skills [name]', 'List skills or show one', async (args) => {
      if (args) return d.skills.get(args) ? `${d.skills.get(args)!.meta.description}\n\n${d.skills.view(args)}` : `No skill "${args}".`;
      const list = d.skills.list();
      return list.length ? list.map((s) => `  /${s.meta.name.padEnd(24)} ${s.meta.description.slice(0, 80)} (used ${s.stats.uses}×)`).join('\n') : 'No skills installed.';
    });
    /** The project folder of a conversation. */
    const dirOf = (o: RunOptions & { sessionId: string }): string | undefined => {
      const name = mem.getSession(o.sessionId)?.meta.folder;
      return o.folder?.dir ?? (typeof name === 'string' ? requireProjectFolder(d.config.dataDir, o.principal.username, name).dir : undefined);
    };
    const working = (o: RunOptions & { sessionId: string }): string | undefined => (a.activeRuns().some((r) => r.sessionId === o.sessionId) ? 'Mercury is working in this conversation. Wait until it is done, or stop it with /stop.' : undefined);
    add('changes', '/changes [file|all|undo <file>|undo all]', 'Show what this conversation changed in the project folder, or take it back', async (args, o) => {
      const dir = dirOf(o);
      if (!dir) return 'This shows the changes in a project folder. Choose one first: /folder';
      const files = this.checkpoints.changes(o.sessionId, { within: dir });
      if (!files.length) return 'This conversation changed no files here.';
      if (!args) return `${changesLine(countChanges(files))}\n${changeList(files)}\n/changes <file> shows the lines, /changes all shows them for every file, /changes undo <file> takes the changes of a file back.`;
      const [, undo, wanted = ''] = /^(undo\s+)?([\s\S]*)$/.exec(args)!;
      const chosen = wanted === 'all' ? files : files.filter((f) => f.path === wanted || f.path.endsWith(`/${wanted}`));
      if (!chosen.length) return `"${wanted}" is not among the changed files:\n${changeList(files)}`;
      if (!undo) return chosen.map((f) => changeText(f)).join('\n\n');
      if (wanted !== 'all' && chosen.length > 1) return `More than one file ends with "${wanted}". Give the whole path:\n${changeList(chosen)}`;
      const busy = working(o);
      if (busy) return busy;
      const done = chosen.filter((f) => a.undoFile(o.sessionId, f.file, f.path));
      return done.length ? `As before this conversation:\n${done.map((f) => `  ${f.path}`).join('\n')}\n/rollback brings the last one back.` : 'Nothing could be taken back: the folder of the file was moved or replaced.';
    });
    add('rollback', '/rollback [checkpoint-id]', 'Undo file changes made by the agent', async (args, o) => {
      if (args === 'list') return this.checkpoints.list(o.sessionId).map((c) => `${c.id}  ${c.createdAt}  ${c.entries.length} file(s)  ${c.label}`).join('\n') || 'No checkpoints.';
      const busy = working(o);
      if (busy) return busy;
      const { restored, left } = this.checkpoints.rollback(args || undefined, o.sessionId);
      const dir = dirOf(o);
      const names = (paths: string[]): string[] => paths.map((p) => (dir && p.startsWith(dir + sep) ? relative(dir, p).split(sep).join('/') : p));
      a.noteUndone(o.sessionId, names(restored));
      const parts = [
        ...(restored.length ? [`Restored ${restored.length} file(s):`, ...names(restored)] : []),
        ...(left.length ? [`Not restored, because the folder was moved or replaced: ${names(left).join(', ')}. Put the folder back and use /rollback again.`] : []),
      ];
      return parts.join('\n') || 'No checkpoint to roll back.';
    });
    add('approve', '/approve <id> [always]', 'Approve a pending tool call', async (args, o) => {
      const [id = '', always] = args.split(/\s+/);
      return this.approvals.resolveAs(id, always === 'always' ? 'always' : true, o.principal) ? 'Approved.' : `No pending approval ${id}.`;
    });
    add('deny', '/deny <id>', 'Deny a pending tool call', async (args, o) => (this.approvals.resolveAs(args, false, o.principal) ? 'Denied.' : `No pending approval ${args}.`));
    add('approvals', '/approvals', 'List pending approvals', async (_a, o) => this.approvals.list(o.principal.userId).map((p) => `${p.id}  ${p.title}  ${p.detail.split('\n')[0]}`).join('\n') || 'No pending approvals.');
    add('memory', '/memory [query]', 'Show curated memory or search memories', async (args, o) => {
      if (!args) return `${d.memory.curated.read(o.principal.userId, 'memory') || '(MEMORY.md empty)'}\n${d.memory.curated.read(o.principal.userId, 'user') || '(USER.md empty)'}`;
      const hits = await d.memory.recall(o.principal.userId, args);
      return hits.map((h) => `- [${h.id}] ${h.content}`).join('\n') || 'No memories found.';
    });
    add('feedback', '/feedback good|bad', 'Rate the last answer (feeds reflection + calibration)', async (args, o) => {
      const last = d.db.get<{ id: string }>("SELECT id FROM runs WHERE session_id = ? AND status = 'completed' ORDER BY started_at DESC LIMIT 1", o.sessionId);
      if (!last || !this.reflector) return 'Nothing to rate.';
      const n = this.reflector.feedback(last.id, /^(good|\+|yes|👍)/i.test(args));
      return `Thanks! Feedback recorded (${n} decision(s) calibrated).`;
    });
    add('debug', '/debug on|off|llm|tool|list|resume <id>|skip <id>', 'Debug breakpoints', async (args) => {
      const [cmd, id] = args.split(/\s+/);
      if (cmd === 'on') d.debug.setGlobal({ llm: true, tool: true });
      else if (cmd === 'off') d.debug.setGlobal({ llm: false, tool: false });
      else if (cmd === 'llm') d.debug.setGlobal({ llm: !d.debug.getGlobal().llm });
      else if (cmd === 'tool') d.debug.setGlobal({ tool: !d.debug.getGlobal().tool });
      else if (cmd === 'resume' && id) return d.debug.resume(id) ? 'Resumed.' : 'Not paused.';
      else if (cmd === 'skip' && id) return d.debug.resume(id, { action: 'skip' }) ? 'Skipped.' : 'Not paused.';
      else if (cmd === 'list') return d.debug.list().map((p) => `${p.id} ${p.kind} ${JSON.stringify(p.payload).slice(0, 120)}`).join('\n') || 'Nothing paused.';
      return `Breakpoints: ${JSON.stringify(d.debug.getGlobal())}`;
    });
    add('tools', '/tools', 'List enabled toolsets for this platform', async (_a, o) =>
      d.tools.toolsets(o.platform).map((t) => `  ${t.enabled ? '✓' : '✗'} ${t.name.padEnd(12)} ${t.tools.length} tool(s)`).join('\n'),
    );
    add('sessions', '/sessions [query]', 'List or search past sessions', async (args, o) => {
      if (args) return mem.search(o.principal.userId, args).map((h) => `${h.sessionId}  ${h.title}: ${h.snippet}`).join('\n') || 'No matches.';
      return mem.listSessions(o.principal.userId, 20).map((s) => `${s.id}  ${s.updatedAt.slice(0, 16)}  ${s.title}`).join('\n');
    });
    add('profile', '/profile', 'Show your user profile (expectations, preferences, learned facts)', async () => {
      const profiles = this.profiles;
      if (!profiles) return 'User profile is not available.';
      const p = profiles.read();
      const lines: string[] = [];
      lines.push(`Expectations (${p.expectations.length}):`);
      lines.push(...(p.expectations.length ? p.expectations.map((e) => `  - ${e}`) : ['  (none — edit ' + profiles.filePath + ')']));
      const prefKeys = Object.keys(p.preferences);
      lines.push(`\nPreferences (${prefKeys.length} key(s)):`);
      lines.push(...(prefKeys.length ? prefKeys.map((k) => `  - ${k}: ${JSON.stringify((p.preferences as Record<string, unknown>)[k])}`) : ['  (none)']));
      lines.push(`\nLearned facts (${p.learned.length}):`);
      lines.push(...(p.learned.length ? p.learned.slice(0, 40).map((l) => `  - [${l.category}] ${l.value} (${l.confidence.toFixed(2)})`) : ['  (none yet — run /reflect)']));
      return lines.join('\n');
    });
    add('reflect', '/reflect', 'Learn from recent sessions and append facts to your profile', async (_args, o) => {
      if (!this.reflectProfile) return 'Profile reflection is not available.';
      const r = await this.reflectProfile(o.principal.userId);
      return `Reflected over ${r.observations} observation(s): ${r.added} new fact(s) added, ${r.reinforced} reinforced.`;
    });
    add('briefing', '/briefing', 'Generate your morning briefing (priorities, meetings, pending items)', async () => {
      if (!this.briefing) return 'Briefing is not available.';
      return this.briefing();
    });
  }
}

const KIND_SIGN: Record<ChangedFile['kind'], string> = { added: 'A', changed: 'M', deleted: 'D' };

const changeList = (files: ChangedFile[]): string => files.map((f) => `  ${KIND_SIGN[f.kind]} ${f.path}  +${f.added} -${f.removed}`).join('\n');

/** One file with its lines. A terminal gives them colours, see `changesText` of the command line. */
function changeText(f: ChangedFile): string {
  const lines = f.lines.map((l) => (l[0] === '@' ? `... line ${l.slice(1).trim()}` : l));
  if (f.more) lines.push(`... ${f.more} more lines`);
  if (!lines.length) lines.push('(no text to compare)');
  return `${KIND_SIGN[f.kind]} ${f.path}  +${f.added} -${f.removed}\n${lines.join('\n')}`;
}

function folderList(folders: ProjectFolderInfo[], current: string | undefined): string {
  const head = current ? `This conversation works in the project folder "${current}".` : 'This conversation has no project folder.';
  if (!folders.length) return `${head} You have none yet: /folder new <name> creates an empty one, /folder new <git-address> copies a repository.`;
  const line = (f: ProjectFolderInfo): string => {
    const about = f.state === 'copying' ? `copying ${f.remote}` : f.state === 'failed' ? `not copied: ${f.error}` : [f.branch, f.remote].filter(Boolean).join('  ');
    return `  ${f.name.padEnd(24)} ${about}`.trimEnd();
  };
  return `${head}\n${folders.map(line).join('\n')}\n/folder <name> switches, /folder none works without one.`;
}
