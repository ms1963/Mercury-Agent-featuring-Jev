/** Core routes: health, auth, users, tokens, chat (SSE), sessions, attachments, voice, approvals. */
import { readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { CODE_MODES, SCOPES, audioFormat, countChanges, ensureUserWorkspace, fromJson, isCodeMode, listUserWorkspace, newId, projectFolder, requireProjectFolder, storedCode, withCode, writeSafely, type Attachment, type ChangedFile, type CodeMode, type RunNotes } from '@mercury/core';
import { HttpError, publicError, type Ctx } from '../http.js';
import { defaultRepoDir, detectServerInstall, getVersionStatus, isUpdateRunning, originWarning, readGithubToken, readOriginUrl, readUpdateProgress, settleProgress, startUpdate, type VersionStatus } from '../self-update.js';
import { AgentOrchestrator, OrchestratorBusyError } from '../agents/orchestrator.js';

type Body = Record<string, unknown>;
const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`);
  return v;
};

/** Product version reported by /health (read once from the server package manifest). */
const VERSION = (() => {
  try {
    return (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

/** The checkout the self-update works on: MERCURY_REPO_DIR, else the repo this server was built from. */
const updateRepoDir = (): string => process.env.MERCURY_REPO_DIR ?? defaultRepoDir();
/** How this server was installed (§2bw); an explicit MERCURY_REPO_DIR always means a git checkout. */
const updateInstall = () => (process.env.MERCURY_REPO_DIR ? undefined : detectServerInstall());
/**
 * The one version lookup behind the Settings panel, the notice bar and the update itself, so the three
 * can never disagree. An npm install asks the npm registry (what it can really be updated to), a copy
 * from a package manager asks for what that one offers, a git checkout asks the GitHub releases. `refresh` ("Check for updates") does not answer from the cache.
 */
const versionStatus = (refresh = false): Promise<VersionStatus> => {
  const install = updateInstall();
  const npm = /^npm-/.test(install?.kind ?? '');
  return getVersionStatus(VERSION, { token: readGithubToken(), source: npm ? 'npm' : 'github', channel: install?.channel, refresh });
};

/** Where the notice bar and the Settings panel link to for "what is new". */
const RELEASES_URL = 'https://github.com/ms1963/Mercury-Agent-featuring-Jev/releases/latest';
/** `?refresh=1`: the person pressed "Check for updates", so do not answer from the cache. */
const wantsRefresh = (query: unknown): boolean => (query as { refresh?: string } | undefined)?.refresh === '1';

/** Changed files that are sent to the browser at once. */
const MAX_CHANGED_FILES = 200;

/** Attachment MIME types that are safe to render inline in the browser (no active content). */
const INLINE_MIME = /^(image\/(png|jpe?g|gif|webp|bmp)|audio\/[\w.+-]+|video\/(mp4|webm|ogg)|application\/pdf)$/i;

export function registerCoreRoutes(app: FastifyInstance, { m, auth, sse }: Ctx): void {
  // Session-scoped background agent orchestrator (§2bb): decouples the generation from the SSE
  // connection so switching sessions no longer aborts an in-flight turn. Config-tunable, sane defaults.
  const orchestrator = new AgentOrchestrator(m.bus, {
    maxConcurrent: (m.config.server as { maxConcurrentAgents?: number }).maxConcurrentAgents ?? 8,
    errorMapper: (err) => publicError(err, 'the request failed; see server logs'),
  });

  /** True iff a background agent is still generating a turn for this session. */
  const sessionRunning = (sessionId: string): { running: boolean; runId?: string } => {
    const a = orchestrator.forSession(sessionId);
    return a ? { running: true, runId: a.runId } : { running: false };
  };

  /**
   * Ownership guard for a session's background agent: non-admins may only control their own
   * sessions. Fails closed with 404 so other users' session ids are not confirmed to exist.
   */
  const assertSessionOwner = (p: { userId: string; role: string }, sessionId: string): void => {
    if (p.role === 'admin') return;
    const row = m.db.get<{ user_id: string | null }>('SELECT user_id FROM sessions WHERE id = ?', sessionId);
    if (!row || row.user_id !== p.userId) throw new HttpError(404, 'session not found');
  };

  /**
   * Ownership guard for run-scoped endpoints: the caller must own the run (or be an admin).
   * The owner comes from the runs table, falling back to the time-travel trace metadata.
   * Fails closed with 404 so run ids of other users are not even confirmed to exist.
   */
  const assertRunOwner = (p: { userId: string; role: string }, runId: string): void => {
    if (p.role === 'admin') return;
    const row = m.db.get<{ user_id: string | null }>('SELECT user_id FROM runs WHERE id = ?', runId);
    const owner = row?.user_id ?? m.traces.getTrace(runId)?.meta?.userId;
    if (!owner || owner !== p.userId) throw new HttpError(404, 'run not found');
  };

  app.get('/health', async () => ({ ok: true, version: VERSION, uptimeSec: Math.round((Date.now() - m.startedAt.getTime()) / 1000) }));

  // Update check (§2af): compare the running version to the latest release. Authenticated (any
  // logged-in user); never throws: on any failure `latest`/`upToDate` come back null.
  app.get('/api/version/latest', async (req) => {
    auth(req);
    const { latest, updateAvailable, error } = await versionStatus(wantsRefresh(req.query));
    return { current: VERSION, latest, upToDate: latest ? !updateAvailable : null, url: RELEASES_URL, ...(error ? { error } : {}) };
  });

  // ---- self-update (§2bg) -------------------------------------------------
  // Version status for the Settings "Updates" panel: running version vs the newest release (npm
  // registry for npm installs, GitHub releases otherwise). Authenticated (any logged-in user); never
  // throws. Admins also get `originWarning` when the checkout's origin is not the release repo (§2bj).
  app.get('/api/update/status', async (req) => {
    const p = auth(req);
    const status = await versionStatus(wantsRefresh(req.query));
    // Installed by a package manager that Mercury cannot run itself (§2cn): the panel shows its command.
    const channel = updateInstall()?.channel;
    const packageManager = channel ? { packageManager: { label: channel.label, command: channel.update, inPlace: channel.inPlace } } : {};
    const warning = p.role === 'admin' && !channel ? originWarning(readOriginUrl(updateRepoDir())) : undefined;
    return { ...status, ...packageManager, ...(warning ? { originWarning: warning } : {}) };
  });
  // Progress of an in-flight/last self-update (admin only — exposes server-side operation detail).
  app.get('/api/update/progress', async (req) => {
    auth(req, 'config.manage');
    return settleProgress(readUpdateProgress(m.config.dataDir), VERSION);
  });
  // Trigger a self-update to the latest release (admin only — runs shell commands and restarts the
  // service). 409 when already up to date, 503 when the latest version can't be determined. Returns
  // immediately; the UI polls /api/update/progress. The restart keeps Mercury running on the new build.
  app.post('/api/update', async (req) => {
    auth(req, 'config.manage');
    if (isUpdateRunning(settleProgress(readUpdateProgress(m.config.dataDir), VERSION))) throw new HttpError(409, 'an update is already running');
    const status = await versionStatus(true);
    if (!status.latest) throw new HttpError(503, status.error ? `cannot determine the latest version: ${status.error}` : 'cannot determine the latest version');
    if (!status.updateAvailable) throw new HttpError(409, `already on the latest version (${VERSION})`);
    const progress = startUpdate({ dataDir: m.config.dataDir, repoDir: updateRepoDir(), install: updateInstall(), tag: status.latest, currentVersion: VERSION });
    // 409, not 500: the message is ours and says what to do (a 5xx would be masked, §2bw).
    if (progress.phase === 'error') throw new HttpError(409, progress.message ?? 'failed to start the update');
    return { started: true, tag: status.latest, mode: process.env.MERCURY_SELF_UPDATE_MODE === 'pathunit' ? 'pathunit' : 'spawn', progress };
  });

  // ---- auth ---------------------------------------------------------------
  app.get('/api/auth/status', async () => ({ users: m.users.count(), allowRegistration: m.config.auth.allowRegistration || m.users.count() === 0 }));
  app.post('/api/auth/register', async (req) => {
    const b = req.body as Body;
    if (!m.config.auth.allowRegistration && m.users.count() > 0) throw new HttpError(403, 'registration is disabled; ask an admin');
    const user = m.users.register(str(b.username, 'username'), str(b.password, 'password'), { displayName: b.displayName as string | undefined });
    return { token: m.users.issueJwt(user), user };
  });
  app.post('/api/auth/login', async (req) => {
    const b = req.body as Body;
    return m.users.login(str(b.username, 'username'), str(b.password, 'password'));
  });
  app.get('/api/auth/me', async (req) => {
    const p = auth(req);
    return { principal: p, user: m.users.get(p.userId), identities: m.users.listIdentities(p.userId) };
  });
  app.patch('/api/auth/me', async (req) => {
    const p = auth(req);
    const b = req.body as Body;
    if (typeof b.password === 'string') {
      // Changing the password requires proof of the current one (stolen session/JWT ≠ account takeover).
      if (p.kind === 'api_client') throw new HttpError(403, 'API tokens cannot change the password');
      if (typeof b.currentPassword !== 'string' || !m.users.verifyPassword(p.userId, b.currentPassword)) throw new HttpError(403, 'current password is incorrect');
      m.users.setPassword(p.userId, b.password);
    }
    const user = m.users.update(p.userId, { displayName: b.displayName as string | undefined, locale: b.locale as string | undefined });
    // Changing the password revokes every outstanding JWT; hand the caller a fresh one so its own session survives.
    return typeof b.password === 'string' ? { ...user, token: m.users.issueJwt(user) } : user;
  });

  // ---- API tokens ---------------------------------------------------------
  app.get('/api/tokens', async (req) => ({ tokens: m.users.listTokens(auth(req).userId), scopes: SCOPES }));
  app.post('/api/tokens', async (req) => {
    const p = auth(req);
    if (p.kind === 'api_client') throw new HttpError(403, 'API tokens cannot mint tokens');
    const b = req.body as Body;
    return m.users.createToken(p.userId, str(b.name, 'name'), (b.scopes as string[] | undefined) ?? ['chat'], b.ttlDays as number | undefined);
  });
  app.delete('/api/tokens/:id', async (req) => {
    const p = auth(req);
    const id = (req.params as Body).id as string;
    if (!m.users.listTokens(p.userId).some((t) => t.id === id) && p.role !== 'admin') throw new HttpError(404, 'token not found');
    m.users.revokeToken(id, p.userId);
    return { ok: true };
  });

  // ---- users (admin) --------------------------------------------------------
  app.get('/api/users', async (req) => (auth(req, 'users.manage'), { users: m.users.list() }));
  app.post('/api/users', async (req) => {
    const p = auth(req, 'users.manage');
    const b = req.body as Body;
    return m.users.register(str(b.username, 'username'), str(b.password, 'password'), { role: (b.role as 'user' | 'admin') ?? 'user' }, p.userId);
  });
  app.patch('/api/users/:id', async (req) => {
    const p = auth(req, 'users.manage');
    const b = req.body as Body;
    const id = (req.params as Body).id as string;
    return m.users.update(id, { role: b.role as 'user' | 'admin' | undefined, disabled: b.disabled as boolean | undefined, policy: b.policy as never }, p.userId);
  });
  app.delete('/api/users/:id', async (req) => {
    const p = auth(req, 'users.manage');
    const id = (req.params as Body).id as string;
    if (id === p.userId) throw new HttpError(400, 'cannot delete yourself');
    m.users.delete(id, p.userId);
    return { ok: true };
  });

  // ---- chat -------------------------------------------------------------------
  app.get('/api/commands', async (req) => (auth(req), { commands: m.commands.list() }));
  /** The project folder a request names: a string sets it, null takes it away, nothing leaves it as it is. */
  const folderOf = (b: Body): string | null | undefined => {
    if (b.folder === undefined || b.folder === null || b.folder === '') return b.folder === undefined ? undefined : null;
    return str(b.folder, 'folder');
  };
  /** The code mode a request names, in the same way: a mode sets it, null or "" is a normal conversation. */
  const codeOf = (b: Body, key: 'codeMode' | 'code'): CodeMode | null | undefined => {
    const v = b[key];
    if (v === undefined || isCodeMode(v)) return v;
    if (v === null || v === '') return null;
    throw new HttpError(400, `unknown code mode: use ${CODE_MODES.join(', ')} or null`);
  };
  app.post('/api/chat', async (req, reply) => {
    const p = auth(req, 'chat');
    const b = req.body as Body;
    const input = str(b.message, 'message');
    const attachments: Attachment[] = [];
    for (const id of (b.attachments as string[] | undefined) ?? []) {
      const att = m.attachments.get(id);
      if (!att || m.attachments.owner(id) !== p.userId) throw new HttpError(404, `attachment ${id} not found`);
      attachments.push(await m.attachments.process(att));
    }
    // Slash/control commands (e.g. /help, /queue) must run inline on the request — they are not a
    // background generation and some have no run at all. A session that is already busy enqueues the
    // turn inside commands.handle; that path returns a quick "queued" ack and the real turn drains
    // detached (commands.handle already strips the request signal/onDelta). Only a brand-new turn on
    // an idle session becomes a background SessionAgent the stream attaches to.
    const rawSessionId = b.sessionId as string | undefined;
    const projectFolder = folderOf(b);
    if (projectFolder) requireProjectFolder(m.config.dataDir, p.username, projectFolder); // before a session is created for it
    const codeMode = codeOf(b, 'codeMode');
    const isControl = m.commands.isControlCommand(input);
    const sessionBusy = rawSessionId ? m.queue.isBusy(rawSessionId) : false;
    const opts = { principal: p, input, platform: 'web', sessionId: rawSessionId, model: b.model as string | undefined, pattern: b.pattern as string | undefined, personality: b.personality as string | undefined, projectFolder, codeMode, attachments };
    if (!b.stream) return m.commands.handle(opts);

    const stream = sse(req, reply);
    // Inline path: control commands and turns that will be queued behind a busy session. These run on
    // the request but — unlike before — a client disconnect NEVER aborts them (no controller wired to
    // onClose), so the fix (passive disconnect must not kill generation) holds here too.
    if (isControl || sessionBusy) {
      try {
        const r = await m.commands.handle({ ...opts, onDelta: (text: string) => stream.send('delta', { text }) });
        stream.send('done', { output: r.output, sessionId: r.sessionId, command: r.command, runId: r.run?.runId, status: r.run?.status, usage: r.run?.usage, model: r.run?.model, pattern: r.run?.pattern, data: r.data, queued: r.queued, receipt: r.run?.receipt, cutOff: r.run?.cutOff, limit: r.run?.limit, codeMode: r.run?.codeMode, check: r.run?.check, changes: r.run?.changes });
      } catch (err) {
        req.log.error({ err }, 'chat stream failed');
        stream.send('error', { error: publicError(err, 'the request failed; see server logs') });
      } finally {
        stream.end();
      }
      return;
    }

    // Background path: a fresh turn on an idle session. Resolve the session id up front (so the agent
    // and later re-attach can be keyed by it) and run the generation inside a SessionAgent that is NOT
    // tied to this request's lifetime. The stream merely attaches; closing it detaches the client only.
    const sessionId = rawSessionId ?? newId('ses');
    try {
      const agent = orchestrator.start({ sessionId, userId: p.userId, run: ({ onDelta, signal }) => m.commands.handle({ ...opts, sessionId, signal, onDelta }) });
      // Detach only — the generation keeps running to completion and persists its message regardless.
      stream.onClose(agent.attach(stream));
      // Keep the SSE response open until the turn finishes (or the client disconnects, which detaches).
      await agent.done;
    } catch (err) {
      req.log.error({ err }, 'chat stream failed');
      stream.send('error', { error: err instanceof OrchestratorBusyError ? err.message : publicError(err, 'the request failed; see server logs') });
    } finally {
      stream.end();
    }
  });

  // Re-attach to an in-flight session agent (§2bb): the web UI calls this on opening a session so a
  // turn that is still generating (because the user had switched away) replays its buffered output and
  // continues live, instead of showing a dead/empty bubble. Lazy: 204 when nothing is running.
  app.post('/api/chat/attach', async (req, reply) => {
    const p = auth(req, 'chat');
    const sessionId = str((req.body as Body).sessionId, 'sessionId');
    assertSessionOwner(p, sessionId);
    const agent = orchestrator.forSession(sessionId);
    if (!agent) return reply.code(204).send();
    const stream = sse(req, reply);
    const detach = agent.attach(stream);
    stream.onClose(detach);
    await agent.done;
    stream.end();
  });
  app.post('/api/runs/:id/stop', async (req) => {
    const p = auth(req, 'chat');
    // Non-admins can only stop their own runs (the agent filters by user id).
    return { stopped: m.agent.stop((req.params as Body).id as string, p.role === 'admin' ? undefined : p.userId) };
  });

  // ---- session-agent orchestrator control (§2bb) ------------------------------
  // List live/recent background session agents. Scoped to the caller; admins see all.
  app.get('/api/agents', async (req) => {
    const p = auth(req, 'chat');
    return { agents: orchestrator.list(p.role === 'admin' ? undefined : p.userId) };
  });
  // Pause / resume / delete a session's background agent. Pause stops forwarding to attached clients
  // but keeps the agent alive and buffering; resume forwards again and replays the buffer; delete
  // aborts and removes it. Non-admins may only control their own sessions.
  app.post('/api/agents/:sessionId/:op', async (req) => {
    const p = auth(req, 'chat');
    const sessionId = (req.params as Body).sessionId as string;
    const op = (req.params as Body).op as string;
    assertSessionOwner(p, sessionId);
    if (op === 'pause') return { ok: orchestrator.pause(sessionId) };
    if (op === 'resume') return { ok: orchestrator.resume(sessionId) };
    if (op === 'delete') return { ok: orchestrator.delete(sessionId) };
    throw new HttpError(400, 'unknown operation; use pause|resume|delete');
  });
  // ---- session turn queue (confirm-and-queue FIFO) ----------------------------
  // Turns submitted via POST /api/chat while a session is already running a turn are
  // enqueued (the response carries { queued: { id, position } }); these endpoints list
  // and cancel the not-yet-started turns. Non-admins are scoped to their own turns.
  app.get('/api/queue', async (req) => {
    const p = auth(req, 'chat');
    const sessionId = (req.query as Body).sessionId as string | undefined;
    const scope = p.role === 'admin' ? undefined : p.userId;
    return { queued: m.queue.list({ sessionId, userId: scope }), busy: sessionId ? m.queue.isBusy(sessionId) : undefined };
  });
  app.post('/api/queue/:id/cancel', async (req) => {
    const p = auth(req, 'chat');
    const scope = p.role === 'admin' ? undefined : p.userId;
    return { cancelled: m.queue.cancel((req.params as Body).id as string, scope) };
  });
  app.post('/api/runs/:id/feedback', async (req) => {
    const p = auth(req);
    const runId = (req.params as Body).id as string;
    assertRunOwner(p, runId);
    const positive = Boolean((req.body as Body).positive);
    const updated = m.reflector.feedback(runId, positive);
    // Self-distilling skills: a 👍 marks this run as a winning path worth distilling.
    let distilled: string | undefined;
    if (positive && m.config.skills.distill.enabled) {
      try {
        distilled = m.distiller.onFeedback(runId, true)?.id;
      } catch {
        /* distillation must never break feedback */
      }
    }
    return { updated, distilled };
  });

  // ---- deterministic run replay & time-travel debugging -----------------------
  // Full ordered trace for a run (steps + metadata + fork lineage). Distinct from the plain
  // audit-trail /api/runs/:id/trace — this view carries time-travel metadata and fork lineage.
  app.get('/api/runs/:id/timetravel', async (req) => {
    const p = auth(req);
    if (!m.config.replay.enabled) throw new HttpError(404, 'run replay is disabled');
    assertRunOwner(p, (req.params as Body).id as string);
    const trace = m.traces.getTrace((req.params as Body).id as string);
    if (!trace) throw new HttpError(404, 'no trace for this run');
    return trace;
  });
  // Reconstructed accumulated state at a given step (scrub/time-travel inspection).
  app.get('/api/runs/:id/state', async (req) => {
    const p = auth(req);
    if (!m.config.replay.enabled) throw new HttpError(404, 'run replay is disabled');
    assertRunOwner(p, (req.params as Body).id as string);
    const step = Number((req.query as Body).step ?? 0) || 0;
    const state = m.traces.getStateAt((req.params as Body).id as string, step);
    if (!state) throw new HttpError(404, 'no trace for this run');
    return state;
  });
  // Recently traced runs (run viewer list).
  app.get('/api/traces', async (req) => {
    const p = auth(req);
    if (!m.config.replay.enabled) throw new HttpError(404, 'run replay is disabled');
    return { traces: m.traces.listTraces(p.userId, Number((req.query as Body).limit ?? 50) || 50) };
  });
  // Fork a run from a chosen step with edited inputs → a new linked run (recomputes downstream).
  app.post('/api/runs/:id/replay', async (req) => {
    const p = auth(req, 'chat');
    if (!m.config.replay.enabled) throw new HttpError(404, 'run replay is disabled');
    assertRunOwner(p, (req.params as Body).id as string);
    const b = req.body as Body;
    const result = await m.traces.replayFrom((req.params as Body).id as string, {
      fromStep: b.fromStep !== undefined ? Number(b.fromStep) : undefined,
      edits: (b.edits as Record<string, unknown>) ?? undefined,
      userId: p.userId,
    });
    if (!result) throw new HttpError(404, 'run replay is disabled');
    return result;
  });

  // ---- project folders ----------------------------------------------------------
  // `codeMode`: what a new conversation in a folder starts with, unless the person chooses something else.
  app.get('/api/folders', async (req) => ({ folders: m.folders.list(auth(req, 'chat')), codeMode: m.config.tools.codeMode.default }));
  // Answers at once: a repository is copied in the background, GET shows `state` until it is done.
  app.post('/api/folders', async (req) => {
    const p = auth(req, 'chat');
    const b = (req.body ?? {}) as Body;
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
    if (!text(b.name) && !text(b.url)) throw new HttpError(400, 'name or url is required');
    return { folder: await m.folders.create(p, { name: text(b.name), url: text(b.url) }) };
  });
  app.delete('/api/folders/:name', async (req) => {
    const p = auth(req, 'chat');
    m.folders.remove(p, (req.params as Body).name as string);
    return { ok: true };
  });

  // ---- sessions ---------------------------------------------------------------
  app.get('/api/sessions', async (req) => {
    const p = auth(req, 'memory.read');
    const q = (req.query as Body).q as string | undefined;
    if (q) return m.memory.searchSessions(p.userId, q, { limit: 20, summarize: false });
    // Admins see every user's sessions (mirrors /api/approvals and /api/runs); regular users see only
    // their own. Without this an admin's Sessions panel looked empty whenever their own runs were under
    // a different principal (e.g. gateway/paired identities), which read as "I see no sessions".
    const sessions = p.role === 'admin'
      ? m.db.all('SELECT id, title, platform, model, created_at, updated_at FROM sessions ORDER BY updated_at DESC LIMIT 200')
      : m.db.all('SELECT id, title, platform, model, created_at, updated_at FROM sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200', p.userId);
    // §2bb: session ids with a background agent still generating → the switcher shows a "processing"
    // badge/spinner on them (scoped to the caller; admins see all live agents).
    const running = orchestrator.list(p.role === 'admin' ? undefined : p.userId).filter((a) => a.state !== 'done').map((a) => a.sessionId);
    // The list above is capped, so the counts "Delete all" names in its question come from here.
    const total = m.memory.episodic.sessionIds(p.role === 'admin' ? undefined : p.userId).length;
    const own = p.role === 'admin' ? m.memory.episodic.sessionIds(p.userId).length : total;
    return { sessions, running, total, own };
  });
  app.get('/api/sessions/:id', async (req) => {
    const p = auth(req, 'memory.read');
    const id = (req.params as Body).id as string;
    const row = m.db.get<Body>('SELECT * FROM sessions WHERE id = ? AND user_id = ?', id, p.userId);
    if (!row) throw new HttpError(404, 'session not found');
    // `meta` also holds the summary of a compacted conversation: only what the client uses leaves the server.
    const { meta: _meta, ...columns } = row;
    const kept = m.memory.episodic.getSession(id)?.meta;
    const session = { ...columns, folder: kept?.folder ?? null, code: (kept?.folder && storedCode(kept)?.mode) || null };
    // Return only user turns and assistant turns that actually carry text; empty assistant
    // rows are intermediate tool-step turns (they hold tool_calls, not a reply) and must not
    // surface as blank bubbles in the Web UI. Double-safety with the client-side skip.
    const messages = m.db.all("SELECT id, role, content, name, attachments, run_id, created_at FROM messages WHERE session_id = ? AND (role = 'user' OR (role = 'assistant' AND TRIM(content) <> '')) ORDER BY seq", id);
    // §2bb: tell the client whether a background agent is still generating a turn for this session,
    // so it can re-attach to the live stream (replay partial output) instead of showing a dead turn.
    const { running, runId } = sessionRunning(id);
    // v5.16.0: run receipts of this session keyed by run id, so restored history shows the receipt cards.
    const receipts = Object.fromEntries(m.receipts.briefsForSession(id, p.userId).map((b) => [b.runId, b]));
    // What stood under the answers: the result of the checks and a reached output limit, also by run id.
    const notes = Object.fromEntries(m.db.all<{ id: string; notes: string }>('SELECT id, notes FROM runs WHERE session_id = ? AND notes IS NOT NULL', id).map((n) => [n.id, fromJson<RunNotes>(n.notes, {})]));
    return { session, messages, running, runId, receipts, notes };
  });
  app.patch('/api/sessions/:id', async (req) => {
    const p = auth(req, 'memory.write');
    const id = (req.params as Body).id as string;
    const b = req.body as Body;
    const folder = folderOf(b);
    const code = codeOf(b, 'code');
    const model = b.model === undefined ? undefined : b.model === null ? null : str(b.model, 'model');
    const session = m.memory.episodic.getSession(id);
    if ((folder !== undefined || code !== undefined || model !== undefined) && (!session || session.userId !== p.userId)) throw new HttpError(404, 'session not found');
    if (model && model !== 'auto') m.providers.resolve(model);
    if (session && folder !== undefined) {
      // A folder that is still being filled can be chosen already; a turn there has to wait for it.
      if (folder && !m.folders.list(p).some((f) => f.name === folder && f.state === 'copying')) requireProjectFolder(m.config.dataDir, p.username, folder);
      // What the person allowed was said about the old folder, so only the mode stays.
      const { folder: old, ...meta } = session.meta;
      const mode = storedCode(session.meta)?.mode;
      if (folder !== old) m.memory.episodic.updateSession(id, { meta: withCode(folder ? { ...meta, folder } : meta, folder && mode ? { mode } : undefined) });
    }
    if (code !== undefined) {
      if (code && !m.memory.episodic.getSession(id)?.meta.folder) throw new HttpError(400, 'code mode needs a project folder: choose one first');
      m.agent.setCodeMode(id, code); // reaches a run that is going on, too
    }
    if (model !== undefined) m.memory.episodic.updateSession(id, { model: model ?? undefined });
    if (b.title !== undefined || (folder === undefined && code === undefined && model === undefined)) m.db.run('UPDATE sessions SET title = ? WHERE id = ? AND user_id = ?', String(b.title ?? ''), id, p.userId);
    return { ok: true };
  });
  // What the conversation changed in its project folder; `?run=` only what one answer changed (v6.8.0).
  const changesOf = (p: { userId: string; username: string }, id: string, runId?: string): ChangedFile[] => {
    const session = m.memory.episodic.getSession(id);
    if (!session || session.userId !== p.userId) throw new HttpError(404, 'session not found');
    const name = session.meta.folder;
    const folder = typeof name === 'string' ? projectFolder(m.config.dataDir, p.username, name) : undefined;
    return folder ? m.checkpoints.changes(id, { runId, within: folder.dir }) : [];
  };
  app.get('/api/sessions/:id/changes', async (req) => {
    const run = (req.query as Body).run;
    const files = changesOf(auth(req, 'memory.read'), (req.params as Body).id as string, typeof run === 'string' && run ? run : undefined);
    return { ...countChanges(files), files: files.slice(0, MAX_CHANGED_FILES).map(({ file: _absolute, ...f }) => f), total: files.length };
  });
  app.post('/api/sessions/:id/changes/undo', async (req) => {
    const p = auth(req, 'chat');
    const id = (req.params as Body).id as string;
    const path = str((req.body as Body | undefined)?.path, 'path');
    const file = changesOf(p, id).find((f) => f.path === path);
    if (!file) throw new HttpError(404, 'this file is not among the changed files');
    if (sessionRunning(id).running || m.agent.activeRuns().some((r) => r.sessionId === id)) throw new HttpError(409, 'Mercury is working in this conversation: wait until it is done, or stop it');
    if (!m.agent.undoFile(id, file.file, file.path)) throw new HttpError(409, 'the folder of this file was moved or replaced, so it was left alone');
    m.audit.record(p.userId, 'changes.undo', path, { sessionId: id });
    return { ok: true };
  });

  // Delete every session the panel lists (v5.22.0): a user's own, or for an admin those of all users.
  // `?confirm=all` keeps a stray or malformed request from emptying the list; the Web UI only sends it
  // after the user approved. Everything below the auth check is synchronous, so no turn starts between.
  app.delete('/api/sessions', async (req) => {
    const p = auth(req, 'memory.write');
    if ((req.query as Body).confirm !== 'all') throw new HttpError(400, 'deleting all sessions needs ?confirm=all');
    const owner = p.role === 'admin' ? undefined : p.userId;
    const ids = new Set(m.memory.episodic.sessionIds(owner));
    // Waiting turns first: stopping a running turn would otherwise start the next one in line.
    let cancelled = 0;
    for (const q of m.queue.list()) if (ids.has(q.sessionId) && m.queue.cancel(q.id)) cancelled++;
    let stopped = 0;
    for (const id of new Set(m.agent.activeRuns().map((r) => r.sessionId))) if (ids.has(id)) stopped += m.agent.stop(id);
    for (const a of orchestrator.list()) if (ids.has(a.sessionId)) orchestrator.delete(a.sessionId);
    const deleted = m.memory.episodic.deleteAllSessions(owner);
    m.audit.record(p.userId, 'sessions.delete_all', owner ?? 'all users', { deleted, stopped, cancelled });
    return { deleted, stopped, cancelled };
  });
  app.delete('/api/sessions/:id', async (req) => {
    const p = auth(req, 'memory.write');
    const id = (req.params as Body).id as string;
    m.db.run('DELETE FROM messages WHERE session_id = ? AND user_id = ?', id, p.userId);
    m.db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', id, p.userId);
    return { ok: true };
  });

  // ---- attachments & voice ----------------------------------------------------
  app.post('/api/attachments', async (req) => {
    const p = auth(req, 'chat');
    const name = String((req.query as Body).name ?? 'upload.bin').replace(/[^\w.\- ]/g, '_');
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));
    if (!data.length) throw new HttpError(400, 'empty upload');
    const att = await m.attachments.save(p.userId, name, data, req.headers['content-type']);
    // Also keep a copy in the user's private workspace (uploads/) so their files live together with
    // any documents the agent produces for them. Best-effort: a copy failure never fails the upload.
    try {
      if (att.path) {
        const ws = ensureUserWorkspace(m.config.dataDir, p.username);
        writeSafely(join(realpathSync(ws), 'uploads', basename(att.path)), readFileSync(att.path));
      }
    } catch {
      /* workspace copy is best-effort */
    }
    return att;
  });
  // ---- per-user workspace (v5.3.0): the user's private files directory --------
  app.get('/api/workspace', async (req) => {
    const p = auth(req, 'chat');
    const dir = ensureUserWorkspace(m.config.dataDir, p.username);
    const { files } = listUserWorkspace(m.config.dataDir, p.username);
    return { dir, subdirs: ['uploads', 'docs'], files };
  });
  app.get('/api/attachments/:id', async (req, reply) => {
    const p = auth(req);
    const att = m.attachments.get((req.params as Body).id as string);
    if (!att?.path || (m.attachments.owner(att.id) !== p.userId && p.role !== 'admin')) throw new HttpError(404, 'not found');
    // Only passive media renders inline; everything else (HTML, SVG, JS, …) is forced to download
    // as an opaque byte stream so an uploaded file can never execute script in the app origin.
    const inline = INLINE_MIME.test(att.mime);
    const fname = encodeURIComponent(att.name ?? 'attachment');
    return reply
      .type(inline ? att.mime : 'application/octet-stream')
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${fname}`)
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .send(readFileSync(att.path));
  });
  // v5.20.0: what the server can do for voice (provider, model, voices); never a key.
  app.get('/api/voice/options', async (req) => {
    auth(req, 'chat');
    return m.voice.describe();
  });
  app.post('/api/voice/speak', async (req, reply) => {
    auth(req, 'chat');
    const body = req.body as Body;
    // `provider: local` (v5.21.0) asks for Mercury's own voice, whatever is configured. Only a voice this
    // server offers is passed on; anything else speaks with the configured voice.
    const local = body.provider === 'local' ? 'local' : undefined;
    const can = m.voice.describe();
    const known = (local ? can.local : can.tts).voices.map((v) => v.id);
    const r = await m.voice.speak(str(body.text, 'text'), known.find((id) => id === body.voice), local);
    return reply.type(r.mime).send(readFileSync(r.path));
  });
  app.post('/api/voice/transcribe', async (req) => {
    const p = auth(req, 'chat');
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!data.length) throw new HttpError(400, 'The recording is empty. Check the microphone and speak again.');
    // Safari records mp4, Chrome and Firefox webm or ogg; some services go by the file name.
    const mime = String(req.headers['content-type'] ?? 'audio/webm');
    const att = await m.attachments.save(p.userId, `recording.${audioFormat(mime, 'x.webm')}`, data, mime);
    const local = (req.query as Body).provider === 'local' ? 'local' : undefined;
    return { text: await m.voice.transcribe(att.path!, att.mime, local), attachment: att };
  });
  // v5.21.0: Mercury's own voice. The download runs in the background; /api/voice/options shows how far it is.
  app.post('/api/voice/local', async (req) => {
    const p = auth(req, 'config.manage');
    const { local } = m.voice;
    const { supported, platform } = local.status();
    if (!supported) throw new HttpError(409, `Mercury's own voice is not available for this kind of computer (${platform}).`);
    m.audit.record(p.userId, 'voice.install', 'local', {});
    void local.install().catch(() => undefined); // the reason stays in the status
    return local.status();
  });
  app.delete('/api/voice/local', async (req) => {
    const p = auth(req, 'config.manage');
    await m.voice.local.remove();
    m.audit.record(p.userId, 'voice.remove', 'local', {});
    return m.voice.local.status();
  });

  // ---- approvals --------------------------------------------------------------
  app.get('/api/approvals', async (req) => {
    const p = auth(req);
    return { approvals: m.approvals.list(p.role === 'admin' ? undefined : p.userId) };
  });
  app.post('/api/approvals/:id', async (req) => {
    const p = auth(req);
    // Only the user who owns the pending call (or an admin) may resolve it.
    // `always`: this and the like for the rest of the conversation (code mode).
    const { approved, always } = req.body as Body;
    return { ok: m.approvals.resolveAs((req.params as Body).id as string, approved && always ? 'always' : Boolean(approved), p) };
  });
}
