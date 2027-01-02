/**
 * Management routes used by the web UI panels: tools, MCP, skills, memory,
 * workflows, scheduler, gateway, models/router/budgets, reflections, decisions,
 * observability/debug, help, i18n and settings.
 */
import { join, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { assertBundleShape, changeLoading, loadingReport, oftenUsed, installSkills, insights, redactDeep, redactSecrets, setConfigValue, setMcpServer, removeMcpServer, McpServerSchema, type McpServerConfig, listInstalled, smallModelText, errorMessage, buildTrace, getFallbackChain, loadProactiveSkills, effectiveToolState, defaultToolState, isLookupWithoutResult, isPrototypeKey, readableTitle, type Bundle, type MercuryEvent, type ToolTrafficState } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import { enablePresetConfig, mcpPreset, mcpPresets } from '@mercury/mcp';
import { HttpError, publicError, type Ctx } from '../http.js';

type Body = Record<string, unknown>;
/** How long switching an integration on waits for the server before it answers. */
const INTEGRATION_WAIT_MS = 5_000;
const param = (req: { params: unknown }, k = 'id') => (req.params as Body)[k] as string;

export function registerManageRoutes(app: FastifyInstance, { m, auth, sse }: Ctx): void {
  /** True when `p` may see run-scoped data for `runId` (admin, or the run's owner). */
  const ownsRun = (p: { userId: string; role: string }, runId: string): boolean => {
    if (p.role === 'admin') return true;
    const row = m.db.get<{ user_id: string | null }>('SELECT user_id FROM runs WHERE id = ?', runId);
    return !!row && row.user_id === p.userId;
  };
  /** Run events are readable by the owner (runs table, or — for runs without a row — events that name only them). */
  const canSeeRun = (p: { userId: string; role: string }, runId: string, events: Array<{ userId?: string }>): boolean => {
    if (p.role === 'admin') return true;
    if (events.some((e) => e.userId && e.userId !== p.userId)) return false;
    const row = m.db.get<{ user_id: string | null }>('SELECT user_id FROM runs WHERE id = ?', runId);
    return row ? row.user_id === p.userId : events.some((e) => e.userId === p.userId);
  };
  // ---- tools & MCP --------------------------------------------------------
  app.get('/api/tools', async (req) => {
    auth(req);
    const state = new Map(m.tools.toolStates().map((s) => [s.name, s]));
    return {
      toolsets: m.tools.toolsets(),
      // `parameters` (the tool's JSON schema) powers the schema-driven run-tool form in the web UI.
      // `via` ('tool-off'|'tool-on'|'category') lets the UI mark a per-tool override vs its category.
      // `state` is the effective traffic-light (green/yellow/red); `stateExplicit` is true when an admin
      // has set an override (vs the computed default) so the UI can flag defaults distinctly.
      tools: m.tools.list().map((t) => ({ name: t.name, description: t.description, toolset: t.toolset, risk: t.risk, source: t.source, enabled: m.tools.isEnabled(t), via: state.get(t.name)?.via ?? 'category', state: effectiveToolState(t, m.config), stateExplicit: m.config.tools.approvals.toolStates[t.name] !== undefined, parameters: t.parameters })),
      // Installed tools that are left out because a program they need is not on this computer.
      unavailable: m.unavailableTools.map((u) => ({ name: u.name, missing: u.missing })),
    };
  });
  // How the descriptions of the tools reach the model (`tools.loading`, v6.10.0), with the numbers of this installation.
  const toolLoading = (userId: string, admin: boolean) => ({
    ...loadingReport({ config: m.config, tools: m.tools, providers: m.llm.registry }, m.agent.modelInUse(undefined, false, userId)),
    ...(admin ? { often: oftenUsed(m.db, { config: m.config, tools: m.tools }) } : {}),
  });
  app.get('/api/tools/loading', async (req) => {
    const p = auth(req);
    return toolLoading(p.userId, p.role === 'admin');
  });
  app.post('/api/tools/loading', async (req) => {
    const p = auth(req, 'tools.manage');
    const { loading, alwaysLoaded } = (req.body ?? {}) as Body;
    const saved = changeLoading({ config: m.config, tools: m.tools }, { loading, alwaysLoaded });
    for (const [key, value] of saved) setConfigValue(key, value, m.configFile);
    if (saved.length) m.audit.record(p.userId, 'tools.loading', undefined, Object.fromEntries(saved));
    return toolLoading(p.userId, p.role === 'admin');
  });
  app.post('/api/tools/state', async (req) => {
    auth(req, 'tools.manage');
    const b = req.body as Body;
    const name = String(b.tool ?? '');
    const next = String(b.state ?? '') as ToolTrafficState;
    if (!name) throw new HttpError(400, 'a tool name is required');
    if (!['green', 'yellow', 'red'].includes(next)) throw new HttpError(400, 'state must be green, yellow or red');
    const tool = m.tools.list().find((t) => t.name === name);
    if (!tool) throw new HttpError(404, `unknown tool "${name}"`);
    const states = { ...m.config.tools.approvals.toolStates };
    // Keep the override map minimal: storing the default value just clears the explicit entry.
    if (next === defaultToolState(tool)) delete states[name];
    else states[name] = next;
    m.config.tools.approvals.toolStates = states;
    setConfigValue('tools.approvals.toolStates', states, m.configFile);
    return { ok: true, state: next, stateExplicit: states[name] !== undefined };
  });
  app.post('/api/tools/toggle', async (req) => {
    auth(req, 'tools.manage');
    const b = req.body as Body;
    // Persist to the config file (not just the live object) so toggles survive a restart, mirroring
    // the CLI. Category toggle → tools.toolsets.<name>; per-tool toggle → the two override lists.
    if (b.toolset) {
      m.tools.setToolsetEnabled(String(b.toolset), Boolean(b.enabled));
      setConfigValue(`tools.toolsets.${String(b.toolset)}`, Boolean(b.enabled), m.configFile);
    }
    if (b.tool) {
      m.tools.setToolEnabled(String(b.tool), Boolean(b.enabled));
      setConfigValue('tools.disabled', m.config.tools.disabled, m.configFile);
      setConfigValue('tools.enabled', m.config.tools.enabled, m.configFile);
    }
    return { ok: true };
  });
  app.post('/api/tools/:name/run', async (req) => {
    const p = auth(req, 'tool.use');
    const r = await m.executor.execute({ id: 'manual', name: param(req, 'name'), arguments: (req.body as Body) ?? {} }, directToolContext(m, p, 'web'), { untrustedSeen: false, userRequest: 'manual tool run from the web UI' });
    return { ok: r.ok, content: r.result.content, durationMs: r.durationMs };
  });
  // v5.12.0: custom MCP servers are editable/deletable. Credentials (env/headers) are never sent back
  // in clear: plaintext values are masked, `${SECRET:…}` / `${VAR}` references are shown as-is, and a
  // masked value submitted on edit means "keep the stored value".
  const MCP_MASK = '********';
  type McpCfg = Record<string, unknown> & { env?: Record<string, string>; headers?: Record<string, string>; enabled?: boolean; transport?: string };
  const maskMap = (o?: Record<string, string>) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, /^\$\{[^}]+\}$/.test(String(v)) ? v : MCP_MASK]));
  const maskCfg = (c?: McpCfg) => (c ? { ...c, env: maskMap(c.env), headers: maskMap(c.headers) } : undefined);
  const unmask = (next: Record<string, string> | undefined, prev: Record<string, string> | undefined) =>
    Object.fromEntries(Object.entries(next ?? {}).filter(([k]) => k.trim()).map(([k, v]) => [k, v === MCP_MASK ? (prev?.[k] ?? '') : String(v)]));
  const normalizeMcp = (cfg: unknown): McpCfg => {
    try {
      return McpServerSchema.parse(cfg) as McpCfg;
    } catch (err) {
      throw new HttpError(400, `invalid MCP server config: ${errorMessage(err).slice(0, 300)}`);
    }
  };
  const MCP_NAME_RE = /^[\w-]{1,64}$/;
  const persistMcp = (name: string, cfg: McpCfg) => {
    setMcpServer(name, cfg, m.configFile);
    m.config.mcp.servers[name] = cfg as never;
  };
  app.get('/api/mcp', async (req) => {
    const p = auth(req);
    const admin = p.role === 'admin';
    const configured = m.config.mcp.servers as Record<string, McpCfg>;
    const presets = new Set(mcpPresets().map((x) => x.name));
    const live = m.mcp.status();
    const liveNames = new Set(live.map((x) => x.name));
    const servers = [
      ...live.map((x) => ({ ...x, enabled: configured[x.name]?.enabled ?? true, persisted: !!configured[x.name], preset: presets.has(x.name), config: admin ? maskCfg((m.mcp.config(x.name) as McpCfg | undefined) ?? configured[x.name]) : undefined })),
      // Saved custom servers that are disabled (or not connected yet) stay listed so they can be edited/deleted.
      ...Object.entries(configured)
        .filter(([n]) => !liveNames.has(n) && !presets.has(n))
        .map(([n, c]) => ({ name: n, transport: c.transport ?? 'stdio', connected: false, tools: [] as string[], enabled: c.enabled !== false, persisted: true, preset: false, config: admin ? maskCfg(c) : undefined })),
    ];
    return { servers, serverEndpoint: m.config.mcp.server.enabled ? m.config.mcp.server.path : null };
  });
  app.post('/api/mcp', async (req) => {
    const p = auth(req, 'tools.manage');
    const b = req.body as Body;
    const name = String(b.name);
    if (b.persist === true) {
      // Saved servers survive a restart: the name becomes a config key, so it must be a plain slug.
      if (!MCP_NAME_RE.test(name)) throw new HttpError(400, 'server name must be letters, digits, - or _ (max 64) to be saved');
      const cfg = normalizeMcp(b.config);
      persistMcp(name, cfg);
      m.audit.record(p.userId, 'mcp.add', name, { transport: cfg.transport, persisted: true });
      return m.mcp.connect(name, cfg as never);
    }
    m.audit.record(p.userId, 'mcp.add', name, { persisted: false });
    return m.mcp.connect(name, normalizeMcp(b.config) as never);
  });
  // Edit a server's config (v5.12.0): reconnects with the new config; a saved server is re-saved.
  app.put('/api/mcp/:name', async (req) => {
    const p = auth(req, 'tools.manage');
    const name = param(req, 'name');
    const b = (req.body ?? {}) as Body;
    const configured = m.config.mcp.servers as Record<string, McpCfg>;
    const prev = (m.mcp.config(name) as McpCfg | undefined) ?? configured[name];
    if (!prev) throw new HttpError(404, `no MCP server "${name}"`);
    const patch = (b.config ?? {}) as McpCfg;
    const merged = {
      ...prev,
      ...patch,
      env: patch.env !== undefined ? unmask(patch.env, prev.env) : prev.env,
      headers: patch.headers !== undefined ? unmask(patch.headers, prev.headers) : prev.headers,
    };
    const cfg = normalizeMcp(merged);
    const persist = !!configured[name] || b.persist === true;
    if (persist) {
      if (!MCP_NAME_RE.test(name)) throw new HttpError(400, 'server name must be letters, digits, - or _ (max 64) to be saved');
      persistMcp(name, cfg);
    }
    m.audit.record(p.userId, 'mcp.edit', name, { transport: cfg.transport, enabled: cfg.enabled !== false, persisted: persist });
    if (cfg.enabled === false) {
      await m.mcp.disconnect(name);
      return { name, transport: cfg.transport, connected: false, tools: [], enabled: false, persisted: persist };
    }
    return { ...(await m.mcp.connect(name, cfg as never)), enabled: true, persisted: persist };
  });
  // Delete (v5.12.0): disconnects; a saved custom server is removed from its file, a curated preset is
  // disabled instead (presets stay available in Integrations).
  app.delete('/api/mcp/:name', async (req) => {
    const p = auth(req, 'tools.manage');
    const name = param(req, 'name');
    await m.mcp.disconnect(name);
    let removed: 'live' | 'config' | 'disabled' = 'live';
    if (m.config.mcp.servers[name]) {
      if (mcpPreset(name)) {
        setMcpServer(name, false, m.configFile, 'enabled');
        m.config.mcp.servers[name].enabled = false;
        removed = 'disabled';
      } else {
        removeMcpServer(name, m.configFile);
        delete m.config.mcp.servers[name];
        removed = 'config';
      }
    }
    m.audit.record(p.userId, 'mcp.delete', name, { removed });
    return { ok: true, removed };
  });

  // ---- plugins (v5.12.0): list installed plugins and uninstall one live ------------------------
  app.get('/api/plugins', async (req) => {
    auth(req, 'tools.manage');
    return {
      dir: join(m.config.dataDir, 'plugins'),
      plugins: listInstalled(join(m.config.dataDir, 'plugins')).map((x) => {
        const info = m.plugins.find((l) => l.path === x.path || l.path.startsWith(x.path + sep));
        return { ...x, loaded: !!info && !info.error, error: info?.error, description: info?.description };
      }),
    };
  });
  app.delete('/api/plugins/:name', async (req) => {
    const p = auth(req, 'tools.manage');
    try {
      return { ok: true, ...(await m.removePluginLive(param(req, 'name'), p.userId)) };
    } catch (err) {
      const msg = errorMessage(err);
      throw new HttpError(/not installed/.test(msg) ? 404 : 400, msg);
    }
  });

  // ---- optional MCP integrations (curated presets, off by default) ----------
  // Secrets are NOT entered here — they live in ~/.mercury/.env; the UI only toggles enablement and
  // shows which env vars each preset needs. A variable that is added there counts without a restart.
  app.get('/api/integrations', async (req) => {
    auth(req);
    const configured = m.config.mcp.servers;
    const live = new Map(m.mcp.status().map((s) => [s.name, s]));
    return {
      presets: mcpPresets().map((p) => {
        const cfg = configured[p.name];
        const missingEnv = p.requiredEnv.filter((e) => !process.env[e]);
        return {
          name: p.name, description: p.description, provenance: p.provenance, pkg: p.pkg,
          requiredEnv: p.requiredEnv, notes: p.notes,
          configured: !!cfg, enabled: cfg?.enabled ?? false, missingEnv,
          connected: live.get(p.name)?.connected ?? false, tools: live.get(p.name)?.tools?.length ?? 0,
          connecting: live.get(p.name)?.connecting ?? false, error: live.get(p.name)?.error,
        };
      }),
    };
  });
  app.post('/api/integrations/:name/enable', async (req) => {
    auth(req, 'tools.manage');
    const name = param(req, 'name');
    const preset = mcpPreset(name);
    if (!preset) throw new HttpError(404, `unknown preset "${name}"`);
    const resolved = enablePresetConfig(preset);
    const cfg = normalizeMcp(resolved.config);
    persistMcp(name, cfg);
    if (resolved.missingEnv.length) {
      void m.mcp.connect(name, cfg as never);
      return { ok: true, name, enabled: true, connected: false, missingEnv: resolved.missingEnv, note: `Saved. Mercury connects as soon as ${resolved.missingEnv.join(', ')} ${resolved.missingEnv.length > 1 ? 'are' : 'is'} set in ~/.mercury/.env.` };
    }
    // The first start of a server downloads it; the answer does not wait for that.
    const status = await Promise.race([m.mcp.connect(name, cfg as never), sleep(INTEGRATION_WAIT_MS, undefined, { ref: false })]);
    const note = !status ? 'Saved. The server is still starting; its state is shown in the list.' : status.connected ? `Connected: ${status.tools.length} tools.` : `Saved, but the server could not be started: ${status.error ?? 'unknown error'}`;
    return { ok: true, name, enabled: true, connected: status?.connected ?? false, connecting: !status, tools: status?.tools.length ?? 0, error: status?.error, missingEnv: [], note };
  });
  app.post('/api/integrations/:name/disable', async (req) => {
    auth(req, 'tools.manage');
    const name = param(req, 'name');
    if (!m.config.mcp.servers[name]) throw new HttpError(404, `no configured server "${name}"`);
    setMcpServer(name, false, m.configFile, 'enabled');
    // Apply to the LIVE config too so the re-read (GET /api/integrations) reflects the change
    // immediately, mirroring the enable route and the selfExtension toggle.
    m.config.mcp.servers[name].enabled = false;
    await m.mcp.disconnect(name).catch(() => undefined);
    return { ok: true, name, enabled: false };
  });

  // ---- skills --------------------------------------------------------------
  app.get('/api/skills', async (req) => (auth(req), { skills: m.skills.list().map((s) => ({ ...s.meta, source: s.source, stats: s.stats })) }));
  app.get('/api/skills/:name', async (req) => (auth(req), { name: param(req, 'name'), body: m.skills.view(param(req, 'name')), files: m.skills.files(param(req, 'name')) }));
  app.post('/api/skills', async (req) => {
    const p = auth(req, 'skills.manage');
    const b = req.body as Body;
    // Installing third-party skill packs changes the prompt context of every user → admin only.
    if (b.source) return (auth(req, 'tools.manage'), { installed: installSkills(m.skills, String(b.source)) });
    return m.skills.create({ name: String(b.name), description: String(b.description ?? ''), body: String(b.body ?? ''), tags: b.tags as string[] | undefined, author: p.username }).meta;
  });
  /** A user skill the caller may change: 404 unknown, 403 built-in (read-only) or not the author/admin. */
  const ownSkill = (p: { role: string; username: string }, name: string, verb: 'edit' | 'delete') => {
    const existing = m.skills.get(name);
    if (!existing) throw new HttpError(404, `skill "${name}" not found`);
    if (existing.source !== 'user') throw new HttpError(403, `"${existing.meta.name}" is a built-in skill and read-only; create a new skill instead`);
    if (p.role !== 'admin' && existing.meta.author !== p.username) throw new HttpError(403, `only the skill author or an admin may ${verb} this skill`);
    return existing;
  };
  app.put('/api/skills/:name', async (req) => {
    const p = auth(req, 'skills.manage');
    const b = (req.body ?? {}) as Body;
    // Skills are shared: only their author (or an admin) may rewrite them; built-ins are read-only
    // (v5.12.0 — previously an edit silently copied a bundled skill into the user dir).
    const existing = ownSkill(p, param(req, 'name'), 'edit');
    const str = (v: unknown, field: string) => {
      if (v === undefined) return undefined;
      const t = String(v);
      if (!t.trim()) throw new HttpError(400, `${field} must not be empty`);
      return t;
    };
    const tags = Array.isArray(b.tags) ? b.tags.map((x) => String(x).trim()).filter(Boolean)
      : typeof b.tags === 'string' ? b.tags.split(',').map((x) => x.trim()).filter(Boolean) : undefined;
    const meta = m.skills.update(existing.meta.name, { body: str(b.body, 'body'), description: str(b.description, 'description'), tags }).meta;
    m.audit.record(p.userId, 'skill.update', existing.meta.name, { fields: ['body', 'description', 'tags'].filter((k) => b[k] !== undefined), version: meta.version });
    return meta;
  });
  app.delete('/api/skills/:name', async (req) => {
    const p = auth(req, 'skills.manage');
    // Only user-created skills are deletable (built-ins → 403, not the old opaque 500); and like PUT,
    // only the skill's author or an admin may delete it.
    const existing = ownSkill(p, param(req, 'name'), 'delete');
    m.skills.remove(existing.meta.name);
    m.audit.record(p.userId, 'skill.delete', existing.meta.name, { proactive: !!(existing.meta as Record<string, unknown>).proactive });
    return { ok: true };
  });

  // ---- memory ---------------------------------------------------------------
  app.get('/api/memory', async (req) => {
    const p = auth(req, 'memory.read');
    const q = (req.query as Body).q as string | undefined;
    return {
      facts: q ? await m.memory.recall(p.userId, q, 20) : m.memory.facts.list(p.userId, { limit: 200 }),
      curated: { memory: m.memory.curated.read(p.userId, 'memory'), user: m.memory.curated.read(p.userId, 'user') },
      usage: m.memory.curated.usage(p.userId),
      profile: m.memory.userModel.get(p.userId),
      providers: m.memory.providerNames(),
      providerStatus: m.memory.providerStatus(),
    };
  });
  // External memory provider (v5.18.0): selection state, error counts, links + a live health check of
  // the active provider (only the selected provider is ever contacted).
  app.get('/api/memory/provider', async (req) => {
    auth(req, 'memory.read');
    return { ...m.memory.providerStatus(), health: (await m.memory.providerHealth()) ?? null };
  });
  app.post('/api/memory', async (req) => {
    const p = auth(req, 'memory.write');
    const b = req.body as Body;
    return m.memory.remember(p.userId, String(b.content), { kind: b.kind as never, tags: b.tags as string[] | undefined, source: 'web' });
  });
  app.delete('/api/memory/:id', async (req) => ({ removed: await m.memory.forget(auth(req, 'memory.write').userId, param(req)) }));
  app.put('/api/memory/curated/:which', async (req) => {
    const p = auth(req, 'memory.write');
    const which = param(req, 'which');
    if (which !== 'memory' && which !== 'user') throw new HttpError(400, 'which must be memory or user');
    m.memory.curated.write(p.userId, which, String((req.body as Body).content ?? ''));
    return { ok: true };
  });
  app.get('/api/memory/namespaces', async (req) => {
    const p = auth(req, 'memory.read');
    return { namespaces: m.memory.namespaces(p.userId) };
  });
  app.get('/api/memory/audit', async (req) => {
    const p = auth(req, 'memory.read');
    const q = req.query as Body;
    return m.memory.auditLog({
      userId: p.userId,
      namespace: q.namespace as string | undefined,
      action: q.action as never,
      decision: q.decision as never,
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
  });
  app.get('/api/memory/knowledge', async (req) => {
    const p = auth(req, 'memory.read');
    const q = req.query as Body;
    const query = q.q as string | undefined;
    if (query) return { chunks: await m.memory.searchKnowledge(p.userId, query, q.k ? Number(q.k) : undefined, { namespace: q.namespace as string | undefined }) };
    return { sources: m.memory.knowledge.sources(p.userId, q.namespace as string | undefined) };
  });
  app.post('/api/memory/knowledge', async (req) => {
    const p = auth(req, 'memory.write');
    const q = req.query as Body;

    // --- File ingest: raw request body (bytes) with ?ingest=file&name=&title=&uri=&ns= ---
    // Mirrors the POST /api/attachments raw-body convention; the content-type header is the MIME hint.
    if ((q.ingest as string) === 'file') {
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ''));
      if (!data.length) throw new HttpError(400, 'empty upload');
      const filename = String(q.name ?? 'document').replace(/[^\w.\- ]/g, '_');
      const tags = typeof q.tags === 'string' ? q.tags.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      return await m.memory.addKnowledgeFile(
        p.userId,
        { data, filename, mime: req.headers['content-type'], title: q.title as string | undefined, uri: q.uri as string | undefined, tags },
        { namespace: (q.ns ?? q.namespace) as string | undefined, principal: p },
      );
    }

    const b = req.body as Body;

    // --- JSON base64 upload variant: { base64, filename, title?, uri?, tags?, namespace? } ---
    if (typeof b.base64 === 'string' && b.base64.length) {
      const data = Buffer.from(b.base64, 'base64');
      if (!data.length) throw new HttpError(400, 'empty upload');
      return await m.memory.addKnowledgeFile(
        p.userId,
        { data, filename: String(b.filename ?? 'document'), mime: b.mime as string | undefined, title: b.title as string | undefined, uri: b.uri as string | undefined, tags: b.tags as string[] | undefined },
        { namespace: b.namespace as string | undefined, principal: p },
      );
    }

    // --- Server-side path ingest: ONLY when inside the configured ingestDir (realpath jail). ---
    if (typeof b.path === 'string' && b.path.length) {
      const safePath = m.memory.resolveIngestPath(b.path);
      return await m.memory.addKnowledgeFile(
        p.userId,
        { path: safePath, filename: String(b.filename ?? safePath), title: b.title as string | undefined, uri: b.uri as string | undefined, tags: b.tags as string[] | undefined },
        { namespace: b.namespace as string | undefined, principal: p },
      );
    }

    // --- Plain text ingest (existing behaviour). ---
    return await m.memory.addKnowledge(p.userId, { title: b.title as string | undefined, uri: b.uri as string | undefined, content: String(b.content ?? ''), tags: b.tags as string[] | undefined }, { namespace: b.namespace as string | undefined, principal: p });
  });

  // ---- teams ----------------------------------------------------------------
  app.get('/api/teams', async (req) => (auth(req, 'teams.manage'), { teams: m.teams.list() }));
  app.post('/api/teams', async (req) => {
    const p = auth(req, 'teams.manage');
    return m.teams.define(p, req.body as never);
  });
  app.get('/api/teams/runs', async (req) => {
    const p = auth(req, 'teams.run');
    // Non-admins only see the team runs they started.
    return { runs: m.teams.listRuns((req.query as Body).team as string | undefined, undefined, p.role === 'admin' ? undefined : p.userId) };
  });
  app.get('/api/teams/runs/:id', async (req) => {
    const p = auth(req, 'teams.run');
    const r = m.teams.getRun(param(req));
    if (!r || (p.role !== 'admin' && r.userId !== p.userId)) throw new HttpError(404, 'run not found');
    return r;
  });
  app.get('/api/teams/:id', async (req) => {
    auth(req, 'teams.manage');
    const t = m.teams.get(param(req));
    if (!t) throw new HttpError(404, 'team not found');
    return t;
  });
  app.delete('/api/teams/:id', async (req) => { const p = auth(req, 'teams.manage'); return { removed: m.teams.delete(p, param(req)) }; });
  app.post('/api/teams/:id/run', async (req) => {
    const p = auth(req, 'teams.run');
    const b = req.body as Body;
    return await m.teams.run(p, param(req), String(b.task ?? ''), { approve: b.approve as boolean | undefined, budget: b.budget ? Number(b.budget) : undefined });
  });

  // ---- workflows ------------------------------------------------------------
  // `source` (v5.12.0): 'bundled' (read-only), 'user' or 'override' (user file shadowing a bundled one).
  app.get('/api/workflows', async (req) => (auth(req), { workflows: m.workflows.list().map((w) => ({ ...w, source: m.workflows.sourceOf(w.name) })), templates: m.workflows.listTemplates() }));
  app.post('/api/workflows', async (req) => {
    const p = auth(req, 'workflow.run');
    const name = String((req.body as Body)?.name ?? '');
    // Workflows are shared: overwriting an existing (or bundled) one requires an admin.
    const existing = name ? m.workflows.get(name) : undefined;
    if (existing && p.role !== 'admin') throw new HttpError(403, `workflow "${name}" already exists; only an admin may overwrite it`);
    const { source: _source, ...spec } = (req.body ?? {}) as Body;
    // The creator becomes the author (may edit/delete it later); an admin overwrite keeps the author.
    return m.workflows.save({ ...spec, author: existing ? (existing.author ?? p.username) : p.username } as never);
  });
  /** A user workflow the caller may change: 404 unknown, 403 built-in or not its author/admin. */
  const ownWorkflow = (p: { role: string; username: string }, name: string, verb: 'edit' | 'delete') => {
    const existing = m.workflows.get(name);
    if (!existing) throw new HttpError(404, `workflow "${name}" not found`);
    if (m.workflows.sourceOf(name) === 'bundled') throw new HttpError(403, `"${name}" is a built-in workflow and read-only; create a new workflow instead`);
    if (p.role !== 'admin' && existing.author !== p.username) throw new HttpError(403, `only the workflow author or an admin may ${verb} this workflow`);
    return existing;
  };
  app.put('/api/workflows/:name', async (req) => {
    const p = auth(req, 'workflow.run');
    const name = param(req, 'name');
    const existing = ownWorkflow(p, name, 'edit');
    const { source: _source, author: _author, ...spec } = (req.body ?? {}) as Body;
    if (spec.name !== undefined && spec.name !== name) throw new HttpError(400, 'renaming is not supported; create a new workflow and delete this one');
    const saved = m.workflows.save({ ...existing, ...spec, name, author: existing.author } as never);
    m.audit.record(p.userId, 'workflow.update', name, { type: saved.type, agents: saved.agents.length });
    return saved;
  });
  app.delete('/api/workflows/:name', async (req) => {
    const p = auth(req, 'workflow.run');
    const name = param(req, 'name');
    ownWorkflow(p, name, 'delete');
    const res = m.workflows.remove(name);
    m.audit.record(p.userId, 'workflow.delete', name, { reverted: res.reverted });
    return { ok: true, ...res };
  });
  app.post('/api/workflows/:name/run', async (req, reply) => {
    const p = auth(req, 'workflow.run');
    const b = req.body as Body;
    const stream = sse(req, reply);
    const off = m.bus.on('*', (e: MercuryEvent) => {
      // Only this user's events (workflow events without a user id are global progress markers).
      if (e.userId === p.userId || (e.type.startsWith('workflow.') && !e.userId)) stream.send('event', e);
    });
    try {
      const r = await m.workflows.run(param(req, 'name'), String(b.input ?? ''), { principal: p, platform: 'web' });
      stream.send('done', r);
    } catch (err) {
      req.log.error({ err }, 'workflow run failed');
      stream.send('error', { error: publicError(err, 'the workflow failed; see server logs') });
    } finally {
      off();
      stream.end();
    }
  });

  // ---- scheduler ------------------------------------------------------------
  const sched = (req: Parameters<typeof auth>[0]) => {
    const p = auth(req, 'schedule.manage');
    return { p, owner: p.role === 'admin' ? undefined : p.userId };
  };
  app.get('/api/schedules', async (req) => ({ schedules: m.scheduler.list(sched(req).owner), timezone: m.scheduler.effectiveTimezone }));
  app.post('/api/schedules', async (req) => {
    const { p } = sched(req);
    const b = (req.body ?? {}) as Body;
    // '__…__' names/tasks are reserved for runtime-internal jobs (e.g. the proactive digest sentinel).
    if (p.role !== 'admin' && [b.name, b.task].some((v) => typeof v === 'string' && /^__\w+__$/.test(v.trim()))) throw new HttpError(403, 'reserved schedule name/task');
    if (typeof b.when !== 'string' || !b.when.trim() || typeof b.task !== 'string' || !b.task.trim()) throw new HttpError(400, '"when" and "task" are required strings');
    return m.scheduler.create(p.userId, req.body as never);
  });
  app.patch('/api/schedules/:id', async (req) => {
    const { p, owner } = sched(req);
    const b = (req.body ?? {}) as Body;
    if (p.role !== 'admin' && [b.name, b.task].some((v) => typeof v === 'string' && /^__\w+__$/.test(v.trim()))) throw new HttpError(403, 'reserved schedule name/task');
    const updated = m.scheduler.update(param(req), req.body as never, owner);
    m.audit.record(p.userId, 'schedule.update', param(req), { fields: Object.keys(b) });
    return updated;
  });
  app.delete('/api/schedules/:id', async (req) => {
    const { p, owner } = sched(req);
    m.scheduler.delete(param(req), owner);
    m.audit.record(p.userId, 'schedule.delete', param(req));
    return { ok: true };
  });
  app.post('/api/schedules/:id/:action', async (req) => {
    const { owner } = sched(req);
    const id = param(req);
    switch (param(req, 'action')) {
      case 'pause':
        return m.scheduler.pause(id, owner);
      case 'resume':
        return m.scheduler.resume(id, owner);
      case 'run': {
        // A manual run executes the full agent loop, which can take minutes. The server
        // uses synchronous SQLite on a single thread, so awaiting the run here would hold
        // the HTTP request open and starve every other request (pause/refresh/auth hang,
        // panels render blank). Validate ownership synchronously, then fire-and-forget.
        const s = m.scheduler.get(id);
        if (!s || (owner && s.userId !== owner)) throw new HttpError(404, 'schedule not found');
        void m.scheduler.runNow(id, owner).catch((err) => req.log.error({ err, id }, 'manual schedule run failed'));
        return { ok: true, started: true };
      }
      default:
        throw new HttpError(400, 'unknown action');
    }
  });
  app.get('/api/schedules/:id/history', async (req) => {
    const { owner } = sched(req);
    const s = m.scheduler.get(param(req));
    if (!s || (owner && s.userId !== owner)) throw new HttpError(404, 'schedule not found');
    return { runs: m.scheduler.history(param(req)) };
  });

  // ---- gateway ----------------------------------------------------------------
  app.get('/api/gateway', async (req) => {
    const p = auth(req);
    const admin = p.role === 'admin';
    return { enabled: m.config.gateway.enabled, adapters: m.gateway.status(), pairing: admin ? m.pairing.listPending() : [], review: admin ? m.gateway.reviewQueue() : [], identities: m.users.listIdentities(p.userId) };
  });
  app.post('/api/gateway/pair/:code', async (req) => {
    // Pairing grants an outside chat identity a full user principal → admin only (docs/SECURITY.md).
    const p = auth(req, 'gateway.manage');
    const b = req.body as Body;
    if (b.reject) return (m.pairing.reject(param(req, 'code'), p.userId), { ok: true });
    const target = b.userId ? String(b.userId) : p.userId;
    return m.pairing.approve(param(req, 'code'), target, p.userId, { relink: b.relink === true });
  });
  app.post('/api/gateway/review/:id', async (req) => {
    auth(req, 'gateway.manage');
    await m.gateway.resolveReview(param(req), (req.body as Body).action === 'respond' ? 'respond' : 'dismiss');
    return { ok: true };
  });
  // Enable/disable a configured platform adapter. Persists `gateway.adapters.<name>.enabled` to the
  // config FILE and mutates the LIVE config (same object the Gateway holds), then starts/stops the
  // adapter so the change takes effect without a restart — mirroring the §2w self-extension and §2x
  // integrations live-config pattern. Connecting may still need its env/token to be set.
  app.post('/api/gateway/adapters/:name/enable', async (req) => {
    auth(req, 'gateway.manage');
    const name = param(req, 'name');
    const cfg = m.config.gateway.adapters[name];
    if (!cfg) throw new HttpError(404, `no configured adapter "${name}"`);
    setConfigValue(`gateway.adapters.${name}.enabled`, true, m.configFile);
    cfg.enabled = true;
    let started = true;
    let error: string | undefined;
    try {
      await m.gateway.remove(name); // a running adapter of this name would keep polling next to the new one
      await m.gateway.add(name, cfg);
    } catch (err) {
      started = false;
      error = redactSecrets(String(err)).text;
    }
    return { ok: true, name, enabled: true, started, error, note: started ? 'Adapter enabled and started.' : 'Enabled in config; could not start yet (set its token/env, then restart).' };
  });
  app.post('/api/gateway/adapters/:name/disable', async (req) => {
    auth(req, 'gateway.manage');
    const name = param(req, 'name');
    const cfg = m.config.gateway.adapters[name];
    if (!cfg) throw new HttpError(404, `no configured adapter "${name}"`);
    setConfigValue(`gateway.adapters.${name}.enabled`, false, m.configFile);
    cfg.enabled = false;
    await m.gateway.remove(name);
    return { ok: true, name, enabled: false };
  });

  // ---- models, router, budgets, usage -------------------------------------------
  app.get('/api/models', async (req) => {
    const { userId } = auth(req);
    const own = m.agent.codingModel(userId);
    return { defaultModel: m.config.llm.defaultModel, folderModel: own || m.config.tools.projectFolders.model || null, ownFolderModel: own || null, usualFolderModel: m.config.tools.projectFolders.model || m.config.llm.defaultModel, providers: m.providers.list().map((p) => p.id), profiles: m.providers.profilesList(), router: m.config.router, patterns: m.patterns.list().map((p) => ({ name: p.name, description: p.description })), personalities: m.personalities.list().map((p) => ({ name: p.name, title: p.title })) };
  });
  // The model a person uses for all work on code (v6.8.0); null goes back to the one of this Mercury.
  app.put('/api/models/code', async (req) => {
    const p = auth(req, 'chat');
    const { model } = (req.body ?? {}) as Body;
    if (model !== null && (typeof model !== 'string' || !model || model.length > 300)) throw new HttpError(400, 'model must be the id of a model, or null');
    try {
      m.agent.setCodingModel(p.userId, model as string | null);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
    return { model: m.agent.modelInUse(undefined, true, p.userId), note: smallModelText(m.agent.modelInUse(undefined, true, p.userId)).trim() };
  });
  // Preview: which model `auto` picks for a task, for THIS user (criteria, rules, permissions), and what the
  // router knows about every candidate. Uses the same code path as a real request and calls no chat model.
  app.post('/api/models/route', async (req) => {
    const principal = auth(req);
    const b = (req.body as Body) ?? {};
    const task = String(b.task ?? '').trim();
    const needs = { tools: b.tools !== false };
    const route = await m.llm.chooseModel({ task, needs, principal, asAuto: true });
    const active = m.config.llm.defaultModel;
    const eligible = new Set(m.router.candidates({ task, needs, allowed: (id) => m.policy.can(principal, 'model.use', { model: id }) }).map((p) => p.id));
    return {
      ...route,
      active,
      autoActive: active === 'auto',
      candidates: m.providers.profilesList().map((p) => ({
        model: p.id,
        displayName: p.displayName,
        ...m.router.facts(p),
        tools: p.tools,
        eligible: eligible.has(p.id),
        why: eligible.has(p.id) ? undefined : !p.enabled ? 'disabled' : !m.providers.get(p.id.split('/')[0]!) ? 'no-provider' : !m.router.isReady(p.id) ? 'no-key' : 'not-allowed',
      })),
    };
  });
  // ---- LLM: inspect and switch the active provider/model on the fly (v5.3.0) --------------------
  // GET  → the currently-active default model, the configured convenience default, the ordered
  //        fallback chain, the configured providers and the known model profiles (for a picker).
  // POST → set `llm.defaultModel` LIVE (in-memory only, NOT persisted to config.yaml): a fast
  //        operator switch for the running process; a restart reverts to the on-disk config.
  app.get('/api/llm/active', async (req) => {
    auth(req);
    const llm = m.config.llm;
    return {
      active: llm.defaultModel,
      default: llm.default ?? null,
      fallbacks: getFallbackChain(m.config),
      providers: m.providers.list().map((p) => p.id),
      profiles: m.providers.profilesList().map((p) => ({ id: p.id, tags: p.tags, enabled: p.enabled })),
    };
  });
  app.post('/api/llm/active', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const model = String(b.model ?? '').trim();
    if (!model) throw new HttpError(400, 'model is required');
    // 'auto' lets the router decide; any other id must resolve to a configured provider.
    if (model !== 'auto') {
      try {
        m.providers.resolve(model);
      } catch {
        throw new HttpError(400, `model "${model}" does not resolve to a configured provider`);
      }
      // v5.20.0: a model that was switched off in the LLM panel has to be switched on first.
      if (m.config.llm.models.some((x) => x.id === model && !x.enabled)) throw new HttpError(409, `model "${model}" is disabled; enable it first`);
    }
    m.config.llm.defaultModel = model;
    // Optionally persist the choice to config.yaml so it survives a restart (v5.5.0).
    let persisted = false;
    if (b.persist === true) {
      setConfigValue('llm.defaultModel', model, m.configFile);
      persisted = true;
    }
    return { ok: true, active: model, persisted };
  });
  // GET/POST /api/llm/models (list/add) and the v5.17.0 edit/delete routes for models and providers
  // live in routes/llm.ts.
  app.get('/api/budgets', async (req) => {
    const p = auth(req);
    return { rules: m.budgets.rules(), report: m.budgets.report(p.role === 'admin' ? '*' : p.userId, 30), insights: insights(m.db, p.role === 'admin' ? undefined : p.userId, 30) };
  });
  app.post('/api/budgets', async (req) => (auth(req, 'budgets.manage'), m.budgets.setBudget(req.body as never)));
  app.delete('/api/budgets/:id', async (req) => (auth(req, 'budgets.manage'), m.budgets.deleteBudget(param(req)), { ok: true }));

  // ---- per-task economics: hard budgets + running cost-vs-value estimate --------
  app.get('/api/tasks', async (req) => {
    const p = auth(req);
    // Task ids are run ids: non-admins only see the economics of their own runs.
    const tasks = m.taskBudgets.all().filter((t) => ownsRun(p, t.taskId)).map((t) => ({ ...t, costVsValue: m.taskBudgets.costVsValue(t.taskId) }));
    return { config: m.config.budgets.perTask, economics: m.config.router.economics, active: tasks.filter((t) => t.state === 'active'), tasks };
  });
  app.get('/api/tasks/:id', async (req) => {
    const p = auth(req);
    const budget = m.taskBudgets.get(param(req));
    if (!budget || !ownsRun(p, budget.taskId)) throw new HttpError(404, 'task not found');
    return { budget, costVsValue: m.taskBudgets.costVsValue(param(req)) };
  });

  // ---- reflections & decisions (Jev) ---------------------------------------------
  app.get('/api/reflections', async (req) => {
    const p = auth(req);
    return { reflections: m.reflector.list(p.role === 'admin' ? undefined : p.userId) };
  });
  app.get('/api/decisions', async (req) => {
    const p = auth(req);
    const purpose = (req.query as Body).purpose as string | undefined;
    // Decision history spans all users' runs → only admins see the individual records.
    return { chain: m.decisions.chain(), recent: p.role === 'admin' ? m.decisions.recent(100, purpose) : [], calibration: m.decisions.calibration(purpose), thresholds: m.config.decision.thresholds };
  });
  app.post('/api/decisions/try', async (req) => {
    // The playground can call the LLM decision provider as SYSTEM (budget-exempt) → admin only.
    auth(req, 'config.manage');
    const b = req.body as Body;
    return m.decisions.decide({ state: b.state ?? '', questions: b.questions as never, purpose: 'playground' });
  });
  // v5.12.0: is Jev really used? Chain, key presence (never the value), last real Jev call, 24 h counts, fallbacks.
  app.get('/api/decisions/status', async (req) => {
    auth(req, 'config.manage');
    return m.decisionsStatus();
  });
  // v5.12.0: ONE real Jev decision + ONE real completion with the default chat model (spends a few tokens).
  app.post('/api/decisions/check', async (req) => {
    auth(req, 'config.manage');
    return m.decisionsCheck();
  });

  // ---- observability & debug -------------------------------------------------------
  app.get('/api/runs', async (req) => {
    const p = auth(req);
    return { runs: m.recorder.runs(p.role === 'admin' ? undefined : p.userId, 100) };
  });
  app.get('/api/runs/:id/events', async (req) => {
    const p = auth(req);
    const events = m.recorder.replay(param(req));
    if (!canSeeRun(p, param(req), events)) throw new HttpError(404, 'run not found');
    const children = m.db.all('SELECT id, kind, status, depth FROM runs WHERE parent_run_id = ?', param(req));
    // Include the run row so the UI can show the run's input (task) and final output/result —
    // not just the intermediate event stream — for any run, including drilled-into subagents.
    const run = m.db.get(
      'SELECT id, kind, status, parent_run_id, model, workflow, pattern, input, output, started_at, ended_at FROM runs WHERE id = ?',
      param(req),
    );
    return { events, children, run };
  });
  app.get('/api/events', async (req, reply) => {
    const p = auth(req);
    const stream = sse(req, reply);
    stream.onClose(m.bus.on('*', (e: MercuryEvent) => {
      if (e.type === 'llm.delta' || e.type === 'log') return;
      if (p.role === 'admin' || e.userId === p.userId) stream.send('event', e);
    }));
  });
  app.get('/api/debug', async (req) => {
    const p = auth(req, 'debug');
    return { breakpoints: m.debug.getGlobal(), paused: m.debug.list().filter((s) => ownsRun(p, s.runId)) };
  });
  app.post('/api/debug/breakpoints', async (req) => (auth(req, 'config.manage'), m.debug.setGlobal(req.body as never)));
  app.post('/api/debug/resume/:id', async (req) => {
    const p = auth(req, 'debug');
    // Resuming may inject edited messages/tool arguments: only the run's owner (or an admin) may do it.
    const step = m.debug.list().find((s) => s.id === param(req));
    if (!step || !ownsRun(p, step.runId)) throw new HttpError(404, 'paused step not found');
    return { ok: m.debug.resume(step.id, ((req.body as Body) ?? { action: 'continue' }) as never) };
  });
  app.get('/api/audit', async (req) => {
    auth(req, 'audit.read');
    const q = req.query as Body;
    const num = (v: unknown): number | undefined => (v === undefined || v === '' ? undefined : Number(v));
    const filtered = q.actor || q.action || q.target || q.since || q.until || q.limit || q.offset;
    if (!filtered) return { entries: m.audit.list(200), integrity: m.audit.verify() };
    const { entries, total } = m.audit.query({
      actor: q.actor ? String(q.actor) : undefined,
      action: q.action ? String(q.action) : undefined,
      target: q.target ? String(q.target) : undefined,
      since: q.since ? String(q.since) : undefined,
      until: q.until ? String(q.until) : undefined,
      limit: num(q.limit),
      offset: num(q.offset),
    });
    return { entries, total, integrity: m.audit.verify() };
  });

  // ---- replayable audit trail: full ordered "why did you do that?" trace per run -----
  app.get('/api/runs/:id/trace', async (req) => {
    const p = auth(req);
    const events = m.recorder.replay(param(req));
    if (!canSeeRun(p, param(req), events)) throw new HttpError(404, 'run not found');
    return buildTrace(events, param(req));
  });

  // ---- governance: least-privilege capability grants (time-limited, no standing keys) ----
  app.get('/api/grants', async (req) => {
    auth(req, 'audit.read');
    const taskId = (req.query as Body).taskId as string | undefined;
    return { enabled: m.config.security.grants.enabled, config: m.config.security.grants, grants: m.grants.list(taskId) };
  });
  app.post('/api/grants', async (req) => {
    const p = auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.capability || !b.taskId) throw new HttpError(400, 'capability and taskId are required');
    return m.grants.issue({
      capability: String(b.capability),
      taskId: String(b.taskId),
      scope: b.scope ? String(b.scope) : undefined,
      grantedBy: p.username,
      ttlMs: b.ttlMs === undefined ? undefined : Number(b.ttlMs),
      maxUses: b.maxUses === undefined ? undefined : Number(b.maxUses),
    });
  });
  app.delete('/api/grants/:id', async (req) => {
    const p = auth(req, 'config.manage');
    return { revoked: m.grants.revoke(param(req), p.username) };
  });

  // ---- governance: policy-as-code (declarative rules before sensitive actions) --------
  app.get('/api/policies', async (req) => {
    auth(req, 'audit.read');
    return { enabled: m.config.security.policies.enabled, config: m.config.security.policies, rules: m.codePolicies.list() };
  });
  app.post('/api/policies/test', async (req) => {
    auth(req, 'audit.read');
    const b = req.body as Body;
    if (!b.tool) throw new HttpError(400, 'tool is required');
    return m.codePolicies.evaluate(String(b.tool), (b.args as Body) ?? {}, { tainted: Boolean(b.tainted) });
  });

  // ---- built-in verification: evidence-based completion checks + confidence + escalations ----
  app.get('/api/verifications', async (req) => {
    auth(req, 'audit.read');
    const taskId = (req.query as Body).taskId as string | undefined;
    return { enabled: m.config.verification.enabled, config: m.config.verification, verifications: m.verifier.list(taskId) };
  });
  app.get('/api/verifications/:id', async (req) => {
    auth(req, 'audit.read');
    const v = m.verifier.get(param(req));
    if (!v) throw new HttpError(404, 'verification not found');
    return v;
  });
  app.post('/api/verify', async (req) => {
    const p = auth(req);
    const b = req.body as Body;
    if (!Array.isArray(b.checks)) throw new HttpError(400, 'checks (array) is required');
    if (p.role !== 'admin') {
      // `test` checks run shell commands on the host, assertions touch the filesystem/network and
      // the critic spends SYSTEM LLM budget → only pure `schema` checks are available to non-admins.
      const bad = (b.checks as Array<{ type?: unknown }>).filter((c) => !c || c.type !== 'schema');
      if (bad.length) throw new HttpError(403, 'only admins may run test, assertion or critic checks');
      if (b.runId && !ownsRun(p, String(b.runId))) throw new HttpError(404, 'run not found');
      if (b.taskId && !ownsRun(p, String(b.taskId))) throw new HttpError(404, 'task not found');
    }
    return m.verifier.verify({
      taskId: b.taskId ? String(b.taskId) : undefined,
      runId: b.runId ? String(b.runId) : undefined,
      userId: p.userId,
      goal: b.goal ? String(b.goal) : undefined,
      output: b.output ? String(b.output) : undefined,
      result: b.result,
      checks: b.checks as never,
      threshold: b.threshold === undefined ? undefined : Number(b.threshold),
    });
  });
  app.get('/api/escalations', async (req) => {
    auth(req, 'audit.read');
    const status = ((req.query as Body).status as string) ?? 'open';
    return { escalations: m.verifier.escalations(status as never) };
  });
  app.post('/api/escalations/:id/resolve', async (req) => {
    auth(req, 'config.manage');
    return { resolved: m.verifier.resolveEscalation(param(req)) };
  });

  // ---- reliability engineering: SLOs, record/replay regression, chaos status -------------------
  app.get('/api/slo', async (req) => {
    auth(req, 'audit.read');
    const days = (req.query as Body).days;
    return m.slo.compute(days === undefined ? undefined : Number(days));
  });
  app.get('/api/chaos', async (req) => {
    auth(req, 'audit.read');
    return m.chaos.status();
  });
  // Adjust chaos fault-injection live. Only the known keys are accepted; each is written to the config
  // FILE and applied to the LIVE `m.config.reliability.chaos` object the ChaosController reads through
  // (its getters dereference config on every call), so the change takes effect immediately and the
  // subsequent `m.chaos.status()` reflects it — no restart. Probabilities clamp to [0,1]. OFF by default.
  app.post('/api/chaos', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const cc = m.config.reliability.chaos;
    let file = m.configFile;
    const clamp01 = (x: unknown) => Math.max(0, Math.min(1, Number(x)));
    if (b.enabled !== undefined) { const v = Boolean(b.enabled); file = setConfigValue('reliability.chaos.enabled', v, m.configFile); cc.enabled = v; }
    if (b.failureProbability !== undefined) { const v = clamp01(b.failureProbability); file = setConfigValue('reliability.chaos.failureProbability', v, m.configFile); cc.failureProbability = v; }
    if (b.timeoutProbability !== undefined) { const v = clamp01(b.timeoutProbability); file = setConfigValue('reliability.chaos.timeoutProbability', v, m.configFile); cc.timeoutProbability = v; }
    if (b.latencyMs !== undefined) { const v = Math.max(0, Math.round(Number(b.latencyMs))); file = setConfigValue('reliability.chaos.latencyMs', v, m.configFile); cc.latencyMs = v; }
    return { ok: true, file, status: m.chaos.status() };
  });
  app.get('/api/recordings', async (req) => {
    auth(req, 'audit.read');
    return { recordings: m.runRecorder.list() };
  });
  app.post('/api/recordings', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.runId) throw new HttpError(400, 'runId is required');
    const rec = m.runRecorder.record(String(b.runId), b.name ? String(b.name) : undefined);
    if (!rec) throw new HttpError(404, 'run not found');
    return rec;
  });
  app.post('/api/recordings/:id/replay', async (req) => {
    auth(req, 'config.manage');
    return m.replay.replay(param(req));
  });
  app.delete('/api/recordings/:id', async (req) => {
    auth(req, 'config.manage');
    return { removed: m.runRecorder.remove(param(req)) };
  });

  // ---- proactive: event triggers, interrupt-vs-defer priority, digest queue ---------------------
  app.get('/api/proactive', async (req) => {
    auth(req, 'audit.read');
    const pc = m.config.proactive;
    const toggles = pc.skills as Record<string, boolean>;
    // Proactive skills are plain AgentSkills.io entries in the unified SkillRegistry (those with
    // metadata.proactive=true). Resolve them here so the panel lists exactly what the daemon runs,
    // each with its enabled state (per-skill toggle; default on) and provenance.
    const skills = loadProactiveSkills(m.skills).map((s) => ({
      name: s.name,
      description: s.description,
      enabled: toggles[s.id] !== false,
      source: s.source,
      derived: s.derived === true,
      deterministic: s.deterministic === true,
      requiresPlatform: s.requiresPlatform,
      kind: s.kind,
      trigger: s.trigger,
    }));
    return {
      enabled: pc.enabled,
      config: { interruptThreshold: pc.interruptThreshold, digestCron: pc.digestCron },
      daemon: { enabled: pc.daemon.enabled, cron: pc.daemon.cron, maxPerRun: pc.daemon.maxPerRun },
      skills,
      sources: m.proactive.sourceNames(),
      rules: m.proactive.rules(),
      events: m.proactive.events(),
      digest: m.proactive.deferred(),
    };
  });
  // Toggle the Proactive master switch, the companion daemon, and per-skill switches. Persists to
  // the config file AND the live config so it survives a restart and takes effect immediately.
  app.post('/api/proactive/toggle', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const pc = m.config.proactive;
    let file = m.configFile;
    if (b.enabled !== undefined) { const v = Boolean(b.enabled); file = setConfigValue('proactive.enabled', v, m.configFile); pc.enabled = v; }
    if (b.daemon !== undefined) { const v = Boolean(b.daemon); file = setConfigValue('proactive.daemon.enabled', v, m.configFile); pc.daemon.enabled = v; }
    if (b.skill && typeof b.skill === 'string' && b.skillEnabled !== undefined) {
      // Validate against the proactive skills actually loaded in the unified registry.
      const skillKeys = loadProactiveSkills(m.skills).map((s) => s.id);
      const key = String(b.skill);
      if (!skillKeys.includes(key)) throw new HttpError(400, 'unknown skill');
      const v = Boolean(b.skillEnabled);
      file = setConfigValue(`proactive.skills.${key}`, v, m.configFile);
      (pc.skills as Record<string, boolean>)[key] = v;
    }
    return { ok: true, file, enabled: pc.enabled, daemon: pc.daemon.enabled, skills: pc.skills };
  });
  // Manually run one companion-daemon cycle now (admin). Returns what ran/skipped.
  app.post('/api/proactive/daemon/run', async (req) => {
    auth(req, 'config.manage');
    // Manual run: ignore the per-subject rerun gap; content dedup still applies (v5.19.0).
    return m.daemon.runOnce({ force: true });
  });
  // Add a proactive skill from the Proactive panel. It is written as an ordinary AgentSkills.io
  // SKILL.md (so it also appears in the Skills panel) with metadata.proactive=true. An optional
  // trigger.profileField fans the skill out over that profile list (e.g. one plan per interest).
  app.post('/api/proactive/skills', async (req) => {
    const p = auth(req, 'skills.manage');
    const b = req.body as Body;
    const name = String(b.name ?? '').trim();
    const description = String(b.description ?? '').trim();
    const body = String(b.body ?? '').trim();
    if (!name) throw new HttpError(400, 'name is required');
    if (!body) throw new HttpError(400, 'task body is required');
    const metadata: Record<string, unknown> = { proactive: true, kind: `user.${name}` };
    const field = b.profileField ? String(b.profileField) : '';
    if (field) metadata.trigger = { profileField: field };
    if (b.requiresPlatform) metadata.requiresPlatform = String(b.requiresPlatform);
    return m.skills.create({ name, description, body, tags: b.tags as string[] | undefined, author: p.username, metadata }).meta;
  });
  // Ask the companion to derive new proactive skills from the user's current preferences (USER.md +
  // user-profile.json). Best-effort; returns the names created and any intents it skipped.
  app.post('/api/proactive/derive', async (req) => {
    auth(req, 'config.manage');
    return m.daemon.deriveNow();
  });
  app.post('/api/proactive/events', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.source || !b.kind) throw new HttpError(400, 'source and kind are required');
    return m.proactive.ingest({ source: String(b.source), kind: String(b.kind), title: b.title ? String(b.title) : undefined, body: b.body ? String(b.body) : undefined });
  });
  app.post('/api/proactive/digest/flush', async (req) => {
    auth(req, 'config.manage');
    return m.proactive.flushDigest();
  });
  app.post('/api/proactive/poll', async (req) => {
    auth(req, 'config.manage');
    return m.proactive.poll();
  });

  // ---- user profile (v5.0.0): sensitive expectations/preferences/learned ------------------------
  // GET returns a redacted summary for everyone with audit.read; the full document (which contains
  // the user's own expectations/preferences/learned text) is included only for config.manage holders.
  app.get('/api/profile', async (req) => {
    const p = auth(req, 'audit.read');
    const load = m.profile.load();
    const summary = m.profile.redact(load.profile);
    const base = { enabled: m.config.profile.enabled, path: m.profile.filePath, existed: load.existed, error: load.error, summary };
    let full = false;
    try {
      // Only privileged principals see the raw contents.
      if (p.role === 'admin') full = true;
    } catch {
      full = false;
    }
    return full ? { ...base, profile: load.profile } : base;
  });
  // Trigger a profile reflection sync (append durable learned facts). Owner/admin only.
  app.post('/api/profile/reflect', async (req) => {
    const p = auth(req, 'config.manage');
    const result = await m.reflectProfile(p.userId);
    return { ok: true, ...result, summary: m.profile.redact() };
  });

  // ---- Companion: the companion side panel (daemon output + accept/dismiss/send-to-chat) --------
  // Registered under BOTH /api/companion/* (v5.3.0, the "Companion" rename) and the legacy
  // /api/duet/* paths (backward compatibility for older clients/bookmarks). Both call the same
  // handlers below so behaviour is identical.
  const companionState = async (req: FastifyRequest) => {
    auth(req, 'audit.read');
    return {
      enabled: m.config.proactive.enabled && m.config.proactive.daemon.enabled,
      profileSummary: m.profile.redact(),
      suggestions: m.proactive.companionEvents().map((e) => ({ ...e, title: readableTitle(e), noResult: isLookupWithoutResult(e.body) })),
    };
  };
  // Accept a suggestion (keep it, mark handled) or dismiss it (hide from the panel). Both mark the
  // event handled; 'accept' preserves it as notified, 'dismiss' removes it from the surface.
  const companionAck = (status: 'notified' | 'digested') => async (req: FastifyRequest) => {
    auth(req, 'audit.read');
    const ok = m.proactive.acknowledge(param(req), status);
    if (!ok) throw new HttpError(404, 'suggestion not found');
    return { ok };
  };
  // Send a suggestion's body into the main chat: returns the text for the UI to inject, and marks
  // the suggestion handled so it does not keep reappearing.
  const companionSend = async (req: FastifyRequest) => {
    auth(req, 'audit.read');
    const ev = m.proactive.event(param(req));
    if (!ev) throw new HttpError(404, 'suggestion not found');
    m.proactive.acknowledge(ev.id, 'notified');
    return { ok: true, title: ev.title ?? '', body: ev.body ?? '', text: `${ev.title ? ev.title + '\n\n' : ''}${ev.body ?? ''}`.trim() };
  };
  for (const base of ['/api/companion', '/api/duet']) {
    app.get(base, companionState);
    app.post(`${base}/:id/accept`, companionAck('notified'));
    app.post(`${base}/:id/dismiss`, companionAck('digested'));
    app.post(`${base}/:id/send`, companionSend);
  }

  // ---- learning: experience hints, auto-tuned routing stats, failure playbooks ------------------
  app.get('/api/learning', async (req) => {
    auth(req, 'audit.read');
    const lc = m.config.learning;
    // Durable facts Mercury has learned about the user from session reflection (always-on; gated only
    // by the profile switches). Surfaced here so the Learning panel shows real, continuously-produced
    // activity even before routing stats/playbooks accumulate. Newest first; capped for the UI.
    const load = m.profile.load();
    const learned = m.config.profile.enabled
      ? [...load.profile.learned]
          .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
          .slice(0, 200)
      : [];
    return {
      enabled: lc.enabled,
      config: { hints: lc.hints.enabled, routing: lc.routing.enabled, playbooks: lc.playbooks.enabled },
      toolErrors: m.learning.toolLessons(20),
      routeStats: m.learning.routeStats(),
      playbooks: m.learning.playbooks(100),
      learned,
      learnedEnabled: m.config.profile.enabled && m.config.profile.learnFromReflection,
    };
  });
  app.get('/api/learning/stats', async (req) => {
    auth(req, 'audit.read');
    const bucket = (req.query as Body).bucket as string | undefined;
    return { stats: m.learning.routeStats(bucket) };
  });
  app.get('/api/learning/playbooks', async (req) => {
    auth(req, 'audit.read');
    const limit = (req.query as Body).limit;
    return { playbooks: m.learning.playbooks(limit === undefined ? 100 : Number(limit)) };
  });
  app.get('/api/learning/hint', async (req) => {
    const p = auth(req);
    const task = (req.query as Body).task as string | undefined;
    if (!task) throw new HttpError(400, 'task is required');
    return { hint: m.learning.hintFor(task, p.userId) ?? null };
  });
  // Toggle the learning subsystem on/off live. Persists `learning.enabled` to the file and mutates
  // the LIVE config object the LearningService reads (isEnabled()/recordOutcome()/hintFor() all read
  // `this.config.learning` in place), then start()/stop() its `run.end` subscription so the change
  // takes effect without a restart. start()/stop() are idempotent (start no-ops if already
  // subscribed; stop no-ops if not), so repeated toggles are safe.
  app.post('/api/learning/toggle', async (req) => {
    auth(req, 'config.manage');
    const enabled = Boolean((req.body as Body).enabled);
    const file = setConfigValue('learning.enabled', enabled, m.configFile);
    m.config.learning.enabled = enabled;
    if (enabled) m.learning.start(); else m.learning.stop();
    return { ok: true, enabled, file };
  });

  // ---- distilled skills: reusable parameterized skills distilled from winning run traces --------
  app.get('/api/distilled-skills', async (req) => {
    auth(req, 'audit.read');
    const dc = m.config.skills.distill;
    const status = (req.query as Body).status as string | undefined;
    return {
      enabled: dc.enabled,
      config: {
        autoApprove: dc.autoApprove,
        matchMinSimilarity: dc.matchMinSimilarity,
        dedupMinSimilarity: dc.dedupMinSimilarity,
        minRunsBeforeRetire: dc.minRunsBeforeRetire,
        retireBelowSuccessRate: dc.retireBelowSuccessRate,
      },
      skills: m.distiller.list(status as never),
    };
  });
  app.get('/api/distilled-skills/:id', async (req) => {
    auth(req, 'audit.read');
    const skill = m.distiller.get(param(req));
    if (!skill) throw new HttpError(404, 'skill not found');
    return skill;
  });
  app.post('/api/distilled-skills/:id/approve', async (req) => {
    auth(req, 'config.manage');
    const skill = m.distiller.approve(param(req));
    if (!skill) throw new HttpError(404, 'skill not found');
    return skill;
  });
  app.post('/api/distilled-skills/:id/retire', async (req) => {
    auth(req, 'config.manage');
    const skill = m.distiller.retire(param(req));
    if (!skill) throw new HttpError(404, 'skill not found');
    return skill;
  });
  // Edit / delete (v5.12.0). Distilled skills are system-wide planner hints, so these are admin actions.
  app.patch('/api/distilled-skills/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const b = (req.body ?? {}) as Body;
    const skill = m.distiller.edit(param(req), { name: b.name as string | undefined, trigger: b.trigger as string | undefined });
    if (!skill) throw new HttpError(404, 'skill not found');
    m.audit.record(p.userId, 'distilled.update', skill.name, { id: skill.id, version: skill.version });
    return skill;
  });
  app.delete('/api/distilled-skills/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const skill = m.distiller.remove(param(req));
    if (!skill) throw new HttpError(404, 'skill not found');
    m.audit.record(p.userId, 'distilled.delete', skill.name, { id: skill.id });
    return { ok: true, id: skill.id, name: skill.name };
  });
  app.post('/api/distilled-skills/distill', async (req) => {
    auth(req, 'config.manage');
    const runId = (req.body as Body).runId as string | undefined;
    if (!runId) throw new HttpError(400, 'runId is required');
    const skill = m.distiller.distillFromRun(runId, { force: true });
    if (!skill) throw new HttpError(422, 'run not eligible for distillation');
    return skill;
  });
  app.get('/api/distilled-skills/match/preview', async (req) => {
    auth(req, 'audit.read');
    const task = (req.query as Body).task as string | undefined;
    if (!task) throw new HttpError(400, 'task is required');
    return { match: m.distiller.match(task) ?? null };
  });
  // Toggle the distiller on/off live. Persists `skills.distill.enabled` to the file and mutates the
  // LIVE config object the DistillerService reads (isEnabled()/match()/distil all read it in place),
  // then start()/stop() the run.end subscription so the change takes effect without a restart.
  app.post('/api/distilled-skills/toggle', async (req) => {
    auth(req, 'config.manage');
    const enabled = Boolean((req.body as Body).enabled);
    const file = setConfigValue('skills.distill.enabled', enabled, m.configFile);
    m.config.skills.distill.enabled = enabled;
    if (enabled) m.distiller.start(); else m.distiller.stop();
    return { ok: true, enabled, file };
  });
  // Adjust distiller settings live. Only the known keys are accepted; each is written to the file AND
  // applied to the live config so the next GET (and the distiller itself) reflect it immediately.
  app.post('/api/distilled-skills/config', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const dc = m.config.skills.distill;
    let file = m.configFile;
    if (b.autoApprove !== undefined) { const v = Boolean(b.autoApprove); file = setConfigValue('skills.distill.autoApprove', v, m.configFile); dc.autoApprove = v; }
    if (b.matchMinSimilarity !== undefined) { const v = Math.max(0, Math.min(1, Number(b.matchMinSimilarity))); file = setConfigValue('skills.distill.matchMinSimilarity', v, m.configFile); dc.matchMinSimilarity = v; }
    return { ok: true, file, config: { autoApprove: dc.autoApprove, matchMinSimilarity: dc.matchMinSimilarity } };
  });

  // ---- self-extending tools: dynamic tool synthesis (DISABLED by default) -----------------------
  app.get('/api/selfextend', async (req) => {
    auth(req, 'audit.read');
    const sc = m.config.selfExtension;
    const stateArg = (req.query as Body).state as string | undefined;
    return {
      enabled: sc.enabled,
      config: {
        missThreshold: sc.missThreshold,
        autoApprove: sc.autoApprove,
        allowFilesystem: sc.allowFilesystem,
        allowNetwork: sc.allowNetwork,
        allowedHosts: sc.allowedHosts,
        allowShell: sc.allowShell,
        runtimes: sc.runtimes,
        timeoutMs: sc.timeoutMs,
        reflect: sc.reflect,
        autoBuild: sc.autoBuild,
        maxBuildsPerDay: sc.maxBuildsPerDay,
        lookBackHours: sc.lookBackHours,
      },
      tools: m.synthesizer.list(stateArg as never).map((r) => ({ ...r, usage: m.synthUsage(r.draft.name) })),
      gaps: m.gaps.list().map((g) => ({ ...g, firstSeen: g.createdAt, lastSeen: g.updatedAt })),
    };
  });
  app.post('/api/selfextend/toggle', async (req) => {
    auth(req, 'config.manage');
    const enabled = Boolean((req.body as Body).enabled);
    const file = setConfigValue('selfExtension.enabled', enabled, m.configFile);
    // Apply to the LIVE config too, not just the persisted file. `m.config.selfExtension` is the very
    // object the synthesizer holds as its policy (constructor: `policy: config.selfExtension`), and its
    // `isEnabled()`/`recordMiss()` gate reads it live — so mutating in place flips the subsystem on/off
    // immediately AND makes the subsequent GET reflect the new state. Without this the toggle only wrote
    // the file, the re-read returned the stale in-memory value, and the UI button appeared to do nothing.
    m.config.selfExtension.enabled = enabled;
    m.syncSynthesized();
    return { ok: true, enabled, file };
  });
  // Adjust self-extension policy settings live. Only the known booleans / numbers are accepted; each is
  // written to the config FILE and applied to the LIVE `m.config.selfExtension` object the synthesizer
  // holds as its policy, so the change takes effect immediately and the subsequent GET reflects it.
  app.post('/api/selfextend/config', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const sc = m.config.selfExtension;
    let file = m.configFile;
    if (b.autoApprove !== undefined) { const v = Boolean(b.autoApprove); file = setConfigValue('selfExtension.autoApprove', v, m.configFile); sc.autoApprove = v; }
    if (b.allowFilesystem !== undefined) { const v = Boolean(b.allowFilesystem); file = setConfigValue('selfExtension.allowFilesystem', v, m.configFile); sc.allowFilesystem = v; }
    if (b.allowNetwork !== undefined) { const v = Boolean(b.allowNetwork); file = setConfigValue('selfExtension.allowNetwork', v, m.configFile); sc.allowNetwork = v; }
    if (b.allowShell !== undefined) { const v = Boolean(b.allowShell); file = setConfigValue('selfExtension.allowShell', v, m.configFile); sc.allowShell = v; }
    if (b.missThreshold !== undefined) { const v = Math.max(1, Math.round(Number(b.missThreshold))); file = setConfigValue('selfExtension.missThreshold', v, m.configFile); sc.missThreshold = v; }
    for (const k of ['reflect', 'autoBuild'] as const) if (b[k] !== undefined) { const v = Boolean(b[k]); file = setConfigValue(`selfExtension.${k}`, v, m.configFile); sc[k] = v; }
    if (Array.isArray(b.allowedHosts)) {
      const v = [...new Set(b.allowedHosts.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
      if (v.some((x) => !/^(\*|(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*)$/.test(x))) throw new HttpError(400, 'allowedHosts must be host names such as api.example.com or *.example.com');
      file = setConfigValue('selfExtension.allowedHosts', v, m.configFile);
      sc.allowedHosts = v;
    }
    return { ok: true, file, config: { reflect: sc.reflect, autoBuild: sc.autoBuild, allowedHosts: sc.allowedHosts, autoApprove: sc.autoApprove, allowFilesystem: sc.allowFilesystem, allowNetwork: sc.allowNetwork, allowShell: sc.allowShell, missThreshold: sc.missThreshold } };
  });
  // Examine past requests for missing tools (runs in the background; the list shows the result).
  app.post('/api/selfextend/reflect', async (req) => {
    auth(req, 'config.manage');
    if (!m.gaps.isEnabled()) throw new HttpError(409, 'self-extension is off');
    void m.gaps.lookBack({ build: (req.body as Body)?.build !== false }).catch((err: unknown) => m.logger.warn('look-back failed', { error: String(err) }));
    return { ok: true, started: true };
  });
  app.post('/api/selfextend/gaps/:id/build', async (req) => {
    const p = auth(req, 'config.manage');
    if (!m.gaps.isEnabled()) throw new HttpError(409, 'self-extension is off');
    const r = await m.gaps.build(param(req), { actor: p.userId });
    if (!r) throw new HttpError(404, 'no such gap');
    if (!r.ok) throw new HttpError(422, r.reason ?? 'build failed');
    return { ok: true, gap: r.gap, tool: r.record?.draft.name, approval: r.record?.approval };
  });
  app.post('/api/selfextend/gaps/:id/dismiss', async (req) => {
    auth(req, 'config.manage');
    if (!m.gaps.get(param(req))) throw new HttpError(404, 'no such gap');
    m.gaps.dismiss(param(req));
    return { ok: true };
  });
  app.post('/api/selfextend/:id/approve', async (req) => {
    auth(req, 'config.manage');
    const res = m.approveSynthesized(param(req), 'web');
    if (!res.ok) throw new HttpError(422, res.reason ?? 'approve failed');
    return res;
  });
  app.post('/api/selfextend/:id/deny', async (req) => {
    auth(req, 'config.manage');
    const res = m.denySynthesized(param(req), 'web');
    if (!res.ok) throw new HttpError(422, res.reason ?? 'deny failed');
    return res;
  });
  // Edit the description / delete a synthesized tool (v5.12.0). Code + capabilities are immutable.
  app.patch('/api/selfextend/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const res = m.editSynthesized(param(req), { description: (req.body as Body)?.description as string | undefined }, p.userId);
    if (!res.ok) throw new HttpError(/^no synthesized tool/.test(res.reason ?? '') ? 404 : 400, res.reason ?? 'edit failed');
    return res;
  });
  app.delete('/api/selfextend/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const res = m.deleteSynthesized(param(req), p.userId);
    if (!res.ok) throw new HttpError(/^no synthesized tool/.test(res.reason ?? '') ? 404 : 422, res.reason ?? 'delete failed');
    return res;
  });

  // ---- evals: evaluation-driven self-improvement (closed evals + governed auto-tune) -----------
  app.get('/api/evals', async (req) => {
    auth(req, 'audit.read');
    const ec = m.config.evals;
    return {
      enabled: ec.enabled,
      config: {
        retainScores: ec.retainScores,
        weights: ec.weights,
        costCeiling: ec.costCeiling,
        autotune: ec.autotune,
      },
      suites: m.evals.listSuites(),
    };
  });
  // Toggle the evals subsystem on/off live. Persists `evals.enabled` to the file and mutates the LIVE
  // config object the EvalService reads (it reads `this.config.evals` in place via its `cfg` getter),
  // so the change takes effect immediately and the subsequent GET reflects it. Unlike learning, the
  // EvalService has no background subscription to start/stop — it is passive and gated purely on the
  // live config — so persisting + mutating in place is sufficient (mirrors the selfextend pattern).
  app.post('/api/evals/toggle', async (req) => {
    auth(req, 'config.manage');
    const enabled = Boolean((req.body as Body).enabled);
    const file = setConfigValue('evals.enabled', enabled, m.configFile);
    m.config.evals.enabled = enabled;
    return { ok: true, enabled, file };
  });
  app.get('/api/evals/suites/:id', async (req) => {
    auth(req, 'audit.read');
    const suite = m.evals.getSuite(param(req));
    if (!suite) throw new HttpError(404, 'suite not found');
    return { suite, cases: m.evals.listCases(suite.id), trend: m.evals.trend(suite.id) };
  });
  app.post('/api/evals/suites', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.name) throw new HttpError(400, 'name is required');
    return m.evals.createSuite(String(b.name), (b.agent as string) ?? 'default', (b.description as string) ?? '');
  });
  app.post('/api/evals/cases', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.suiteId || !b.name || !b.input) throw new HttpError(400, 'suiteId, name and input are required');
    try {
      return m.evals.addCase({
        suiteId: String(b.suiteId),
        name: String(b.name),
        input: String(b.input),
        expected: b.expected as never,
        tags: b.tags as string[] | undefined,
      });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  });
  app.delete('/api/evals/cases/:id', async (req) => (auth(req, 'config.manage'), { removed: m.evals.removeCase(param(req)) }));
  app.post('/api/evals/promote', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.runId) throw new HttpError(400, 'runId is required');
    try {
      return m.evals.promoteRun(String(b.runId), {
        suiteId: b.suiteId as string | undefined,
        suiteName: b.suiteName as string | undefined,
        name: b.name as string | undefined,
        expected: b.expected as never,
        tags: b.tags as string[] | undefined,
      });
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  });
  app.post('/api/evals/suites/:id/run', async (req) => {
    auth(req, 'config.manage');
    if (!m.evals.getSuite(param(req))) throw new HttpError(404, 'suite not found');
    const b = (req.body as Body) ?? {};
    return m.evals.runSuite(param(req), { label: b.label as string | undefined });
  });
  app.get('/api/evals/suites/:id/trend', async (req) => (auth(req, 'audit.read'), { scores: m.evals.trend(param(req)) }));
  app.post('/api/evals/suites/:id/tune', async (req) => {
    auth(req, 'config.manage');
    if (!m.evals.getSuite(param(req))) throw new HttpError(404, 'suite not found');
    const b = (req.body as Body) ?? {};
    return m.evals.proposeTune(param(req), b.proposals as never);
  });
  app.post('/api/evals/suites/:id/apply-tune', async (req) => {
    auth(req, 'config.manage');
    if (!m.evals.getSuite(param(req))) throw new HttpError(404, 'suite not found');
    const b = req.body as Body;
    if (!b || typeof b !== 'object') throw new HttpError(400, 'a tune evaluation is required');
    try {
      return m.evals.applyTune(param(req), b as never);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  });
  app.get('/api/evals/tunes', async (req) => {
    auth(req, 'audit.read');
    return { tunes: m.evals.listTunes((req.query as Body).suiteId as string | undefined) };
  });
  app.post('/api/evals/tunes/:id/revert', async (req) => {
    auth(req, 'config.manage');
    try {
      return m.evals.revertTune(param(req));
    } catch (e) {
      throw new HttpError(404, (e as Error).message);
    }
  });

  // ---- bundles: sharable agent bundles ("Mercury packs") — export/sign/inspect/install ----------
  app.get('/api/bundles', async (req) => {
    auth(req, 'audit.read');
    const bc = m.config.bundles;
    return {
      enabled: bc.enabled,
      config: { requireSignature: bc.requireSignature, autoApprovePolicy: bc.autoApprovePolicy, autoApproveMcp: bc.autoApproveMcp },
      installed: m.bundles.list(),
    };
  });
  // Adjust bundle policy live. Only the known booleans are accepted; each is written to the config FILE
  // and applied to the LIVE `m.config.bundles` object the bundle service reads, so the change takes
  // effect immediately and the subsequent GET reflects it — no restart. (Mirrors the §2z pattern.)
  app.post('/api/bundles/config', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const bc = m.config.bundles;
    let file = m.configFile;
    if (b.enabled !== undefined) { const v = Boolean(b.enabled); file = setConfigValue('bundles.enabled', v, m.configFile); bc.enabled = v; }
    if (b.requireSignature !== undefined) { const v = Boolean(b.requireSignature); file = setConfigValue('bundles.requireSignature', v, m.configFile); bc.requireSignature = v; }
    if (b.autoApprovePolicy !== undefined) { const v = Boolean(b.autoApprovePolicy); file = setConfigValue('bundles.autoApprovePolicy', v, m.configFile); bc.autoApprovePolicy = v; }
    if (b.autoApproveMcp !== undefined) { const v = Boolean(b.autoApproveMcp); file = setConfigValue('bundles.autoApproveMcp', v, m.configFile); bc.autoApproveMcp = v; }
    return { ok: true, file, config: { enabled: bc.enabled, requireSignature: bc.requireSignature, autoApprovePolicy: bc.autoApprovePolicy, autoApproveMcp: bc.autoApproveMcp } };
  });
  app.post('/api/bundles/export', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    if (!b.name) throw new HttpError(400, 'name is required');
    return m.bundles.export({
      name: String(b.name),
      version: b.version as string | undefined,
      sections: b.sections as never,
      description: b.description as string | undefined,
      author: b.author as string | undefined,
    });
  });
  /** The posted bundle, or a 400 that says what is wrong with the file. */
  const bundleFrom = (value: unknown): Bundle => {
    try {
      assertBundleShape(value);
      return value;
    } catch (err) {
      throw new HttpError(400, `this is not a Mercury bundle: ${errorMessage(err)}`);
    }
  };
  app.post('/api/bundles/inspect', async (req) => {
    auth(req, 'audit.read');
    const b = req.body as Body;
    return m.bundles.inspect(bundleFrom(b));
  });
  app.post('/api/bundles/install', async (req) => {
    auth(req, 'config.manage');
    const b = req.body as Body;
    const before = Object.keys(m.config.mcp.servers);
    const res = m.bundles.install(bundleFrom(b?.bundle ?? b), { source: b.source as string | undefined });
    // Not awaited: a first start of a stdio server can take a while; its state shows under Tools & MCP.
    if (res.status === 'installed' && !res.alreadyInstalled && res.applied.includes('mcp')) void m.connectMcpServers(before);
    return res;
  });
  app.post('/api/bundles/:id/approve', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const before = Object.keys(m.config.mcp.servers);
    const waiting = m.bundles.list().find((r) => r.id === param(req))?.pending ?? [];
    let rec;
    try {
      rec = m.bundles.approvePending(param(req), b.sections as never, b.bundle as never);
    } catch (err) {
      throw new HttpError(409, errorMessage(err).slice(0, 300));
    }
    if (!rec) throw new HttpError(404, 'install record not found');
    if (waiting.includes('mcp') && !rec.pending.includes('mcp')) void m.connectMcpServers(before);
    return rec;
  });

  // ---- help, i18n, settings ---------------------------------------------------------
  app.get('/api/help', async (req) => {
    const q = req.query as Body;
    if (q.topic) return { topic: q.topic, content: m.help.get(String(q.topic), q.locale as string | undefined) ?? 'Topic not found.' };
    return { topics: q.q ? m.help.search(String(q.q)) : m.help.topics() };
  });
  app.get('/api/i18n', async () => ({ locales: m.i18n.locales(), default: m.config.locale }));
  app.get('/api/i18n/:locale', async (req) => m.i18n.catalog(param(req, 'locale')));
  app.get('/api/settings', async (req) => (auth(req, 'config.manage'), { file: m.configFile, config: redactDeep(m.config) }));
  app.post('/api/settings', async (req) => {
    const p = auth(req, 'config.manage');
    const b = req.body as Body;
    const file = setConfigValue(String(b.key), b.value, m.configFile);
    m.audit.record(p.userId, 'config.set', String(b.key));
    return { ok: true, file, note: 'Saved. Restart Mercury to apply.' };
  });

  // ---- adapter & integration settings (editable in the Settings panel) --------------
  // Mercury *adapters* (gateway platform adapters like telegram/discord/webchat) and MCP integration
  // presets (slack, gmail, notion, …) keep their configurable options in `gateway.adapters.<name>` and
  // `mcp.servers.<name>`. Secrets live in ~/.mercury/.env, so values are secret-redacted on the way out
  // and redacted placeholders are never written back. GET exposes the editable config; POST persists the
  // changed keys to the config FILE AND mutates the LIVE config object (so the next GET reflects them).
  app.get('/api/adapters/settings', async (req) => {
    auth(req, 'config.manage');
    const presetMeta = new Map(mcpPresets().map((pr) => [pr.name, pr]));
    const gateway = Object.entries(m.config.gateway.adapters).map(([name, cfg]) => ({ name, config: redactDeep(cfg) }));
    const mcp = Object.entries(m.config.mcp.servers).map(([name, cfg]) => ({
      name, config: redactDeep(cfg),
      description: presetMeta.get(name)?.description, requiredEnv: presetMeta.get(name)?.requiredEnv ?? [],
    }));
    return { gateway, mcp };
  });
  app.post('/api/adapters/settings', async (req) => {
    auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const scope = String(b.scope);
    const name = String(b.name ?? '');
    const settings = (b.settings as Record<string, unknown>) ?? {};
    if (scope !== 'gateway' && scope !== 'mcp') throw new HttpError(400, 'scope must be "gateway" or "mcp"');
    const base = scope === 'gateway' ? 'gateway.adapters' : 'mcp.servers';
    const live = scope === 'gateway' ? m.config.gateway.adapters : m.config.mcp.servers;
    const target = Object.hasOwn(live, name) ? (live[name] as Record<string, unknown>) : undefined;
    if (!target) throw new HttpError(404, `no configured ${scope === 'gateway' ? 'adapter' : 'integration'} "${name}"`);
    const bad = Object.keys(settings).find((k) => k.split('.').some(isPrototypeKey));
    if (bad) throw new HttpError(400, `"${bad}" is not a setting`);
    let file = m.configFile;
    const applied: string[] = [];
    for (const [k, v] of Object.entries(settings)) {
      // Never overwrite a secret with the masked placeholder the GET returned (secrets live in .env).
      if (v === '[REDACTED]' || (typeof v === 'string' && v.includes('[REDACTED:'))) continue;
      file = scope === 'mcp' ? setMcpServer(name, v, m.configFile, k) : setConfigValue(`${base}.${name}.${k}`, v, m.configFile);
      target[k] = v;
      applied.push(k);
    }
    if (scope === 'mcp') {
      // Not awaited: the state of the server is shown under Tools & MCP.
      const cfg = normalizeMcp(target) as McpServerConfig;
      m.config.mcp.servers[name] = cfg;
      void (cfg.enabled ? m.mcp.connect(name, cfg) : m.mcp.disconnect(name));
      return { ok: true, file, scope, name, applied, note: 'Saved. The server is connected again with the new settings.' };
    }
    return { ok: true, file, scope, name, applied, note: 'Saved. Restart Mercury to reconnect an adapter with new settings.' };
  });
}
