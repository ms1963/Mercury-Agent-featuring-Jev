/**
 * LLM model and provider configuration routes behind the Web UI LLM panel.
 *
 * v5.5.0: GET lists the configured models and providers; POST adds a model (and its provider).
 * v5.20.0: POST /api/llm/test checks one model; models carry router hints (quality, prices, lane) and
 * can be disabled; a second model of a provider needs no provider settings.
 * v5.17.0 (GAPS §2bt): user-entered models and providers, i.e. the entries in `llm.models` and
 * `llm.providers` (config.yaml, added in the panel or by hand), can be edited (PUT) and deleted
 * (DELETE). Built-in and env-derived entries stay read-only. Rules:
 *
 *  - A model that is the live active model, the configured default (`llm.defaultModel` /
 *    `llm.default`) or part of the fallback or routing chain cannot be deleted (409). Editing it is
 *    allowed; renaming it moves every one of those references (live and persisted) to the new id.
 *  - A provider cannot be deleted (or disabled) while a user-entered model or a model reference still
 *    uses it (409).
 *  - Every change is built and validated BEFORE anything is written, persisted with ONE validated
 *    write of the `llm` section, and only then applied live. A failure never leaves a half-applied state.
 *  - A raw API key is write-only: GET reports `hasApiKey` only; blank keeps the stored key and
 *    `clearApiKey: true` removes it. config.yaml is locked to 0600 while it holds a raw key.
 */
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createProvider, errorMessage, generationSettings, getFallbackChain, guessCapabilities, mercuryHome, normalizeProfile, readConfigFile, setConfigValue, testConnection, UNRATED_QUALITY, withoutOutputLimit, type ConnectionTest, type LLMProvider, type ModelProfile, type ProviderConfig } from '@mercury/core';
import { HttpError, type Ctx } from '../http.js';

type Body = Record<string, unknown>;
type Raw = Record<string, unknown>;
type ModelRef = { provider?: unknown; model?: unknown };

const PROVIDER_ID = /^[\w.-]+$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Model reference kinds, in the order a delete refusal reports them. */
export type ModelRefKind = 'active' | 'default' | 'fallback' | 'routing';

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const refId = (e: unknown): string | undefined => {
  if (!isObj(e)) return undefined;
  const r = e as ModelRef;
  return typeof r.provider === 'string' && typeof r.model === 'string' ? `${r.provider}/${r.model}` : undefined;
};
const providerOf = (id: string): string => id.split('/')[0] ?? '';
/** `{ provider, model }` for a full id (the model part may itself contain '/'). */
const splitId = (id: string): { provider: string; model: string } => {
  const slash = id.indexOf('/');
  return { provider: id.slice(0, slash), model: id.slice(slash + 1) };
};

/** The model id from a wildcard route (`/api/llm/models/*`), so ids with '/' work encoded or not. */
function wildcardId(req: FastifyRequest): string {
  let id = String((req.params as Body)['*'] ?? '');
  if (/%[0-9A-Fa-f]{2}/.test(id)) {
    try {
      id = decodeURIComponent(id);
    } catch {
      /* keep the raw value; the lookup below then reports 404 */
    }
  }
  return id.trim();
}

const REFUSAL: Record<ModelRefKind, (id: string) => string> = {
  active: (id) => `"${id}" is the active model and cannot be deleted. Switch to another model first.`,
  default: (id) => `"${id}" is the configured default model (llm.defaultModel / llm.default) and cannot be deleted. Set another default first.`,
  fallback: (id) => `"${id}" is in the fallback chain and cannot be deleted. Remove it from the fallback chain first (mercury fallback remove).`,
  routing: (id) => `"${id}" is in the routing chain and cannot be deleted. Remove it from the routing chain first (mercury route remove).`,
};

export function registerLlmRoutes(app: FastifyInstance, { m, auth }: Ctx): void {
  const configPath = (): string => m.configFile ?? join(mercuryHome(), 'config.yaml');
  /** The config file as written on disk (no defaults, no env overrides); {} when there is none. */
  const readRaw = (): Raw => {
    const file = configPath();
    if (!existsSync(file)) return {};
    try {
      return readConfigFile(file);
    } catch (e) {
      throw new HttpError(500, `cannot read ${file}: ${errorMessage(e)}`);
    }
  };
  const safeRaw = (): Raw => {
    try {
      return readRaw();
    } catch {
      return {};
    }
  };
  const rawLlm = (raw: Raw): Raw => (isObj(raw.llm) ? raw.llm : {});

  /** Why model `id` is referenced (live config and config.yaml); empty when it is free to delete. */
  const modelRefs = (raw: Raw, id: string): ModelRefKind[] => {
    const llm = m.config.llm;
    const rl = rawLlm(raw);
    const out: ModelRefKind[] = [];
    if (llm.defaultModel === id) out.push('active');
    if (rl.defaultModel === id || refId(llm.default) === id || refId(rl.default) === id) out.push('default');
    if (getFallbackChain(m.config).includes(id) || [...llm.fallbacks, ...arr(rl.fallback), ...arr(rl.fallbacks)].some((e) => refId(e) === id)) out.push('fallback');
    if ([...llm.routing, ...arr(rl.routing)].some((e) => refId(e) === id)) out.push('routing');
    return out;
  };
  /** Every model id referenced as active/default/fallback/routing (live + persisted). */
  const referencedIds = (raw: Raw): Set<string> => {
    const llm = m.config.llm;
    const rl = rawLlm(raw);
    const ids = new Set<string>(getFallbackChain(m.config));
    for (const v of [llm.defaultModel, rl.defaultModel]) if (typeof v === 'string' && v !== 'auto') ids.add(v);
    for (const e of [llm.default, rl.default, ...llm.fallbacks, ...llm.routing, ...arr(rl.fallback), ...arr(rl.fallbacks), ...arr(rl.routing)]) {
      const id = refId(e);
      if (id) ids.add(id);
    }
    return ids;
  };
  /** What still uses provider `pid`: user-entered models and referenced model ids. */
  const providerUsers = (raw: Raw, pid: string): { models: string[]; refs: string[] } => ({
    models: m.config.llm.models.filter((x) => providerOf(x.id) === pid).map((x) => x.id),
    refs: [...referencedIds(raw)].filter((id) => providerOf(id) === pid),
  });

  /** 400 for a built-in/derived entry, 404 for an unknown one. */
  const notUserModel = (id: string): HttpError =>
    m.providers.profilesList().some((p) => p.id === id)
      ? new HttpError(400, `model "${id}" is built-in and read-only; only models added in the LLM panel or in config.yaml (llm.models) can be changed`)
      : new HttpError(404, `no model "${id}"`);
  const notUserProvider = (pid: string): HttpError =>
    m.providers.get(pid)
      ? new HttpError(400, `provider "${pid}" is built-in (environment) and read-only; only providers in config.yaml (llm.providers) can be changed`)
      : new HttpError(404, `no provider "${pid}"`);

  /**
   * Provider config from a request, starting from `base` (the current entry, if any). Raw key is
   * write-only: absent/blank keeps the stored key, a new value replaces it, `clearApiKey` removes it.
   */
  const buildProviderConfig = (b: Body, base: ProviderConfig | undefined): ProviderConfig => {
    const str = (k: string): string | undefined => (b[k] != null ? String(b[k]).trim() : undefined);
    const type = str('type') || base?.type || 'openai-compatible';
    const baseUrl = b.baseUrl != null ? str('baseUrl') : base?.baseUrl;
    const apiKeyEnv = b.apiKeyEnv != null ? str('apiKeyEnv') : base?.apiKeyEnv;
    const newKey = b.apiKey != null ? String(b.apiKey).trim() : '';
    const apiKey = newKey || (b.clearApiKey === true ? undefined : base?.apiKey);
    if (b.enabled !== undefined && typeof b.enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
    const enabled = typeof b.enabled === 'boolean' ? b.enabled : (base?.enabled ?? true);
    if (baseUrl) {
      let ok = false;
      try {
        ok = ['http:', 'https:'].includes(new URL(baseUrl).protocol);
      } catch {
        ok = false;
      }
      if (!ok) throw new HttpError(400, 'base URL must be an http:// or https:// URL');
    }
    if (apiKeyEnv && !ENV_NAME.test(apiKeyEnv)) throw new HttpError(400, 'API key env var must be an environment variable NAME (letters, digits, _), not the key itself');
    return { type, enabled, ...(baseUrl ? { baseUrl } : {}), ...(apiKeyEnv ? { apiKeyEnv } : {}), ...(apiKey ? { apiKey } : {}), ...(base?.headers ? { headers: base.headers } : {}) };
  };
  /** Build the provider instance (validates type/baseUrl) without registering it. */
  const instantiate = (pid: string, pc: ProviderConfig): LLMProvider => {
    try {
      return createProvider(pid, pc, m.config.llm.timeoutMs, m.providers.capabilityOverrides(pid));
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : 'invalid provider configuration');
    }
  };
  /** Fields of a model entry that can be emptied. */
  type Clearable = 'displayName' | 'maxOutputTokens' | 'params';
  /** Capability/label fields of a model edit, validated. `clear` names the fields to remove. */
  const profileFields = (b: Body, current?: ModelProfile): { set: Partial<ModelProfile>; clear: Clearable[] } => {
    const out: Partial<ModelProfile> = {};
    const clear: Clearable[] = [];
    if (b.displayName !== undefined) {
      const dn = b.displayName == null ? '' : String(b.displayName).trim();
      if (dn) out.displayName = dn;
      else clear.push('displayName');
    }
    if (b.contextWindow !== undefined && b.contextWindow !== null && b.contextWindow !== '') {
      const n = Number(b.contextWindow);
      if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'context window must be a positive whole number');
      out.contextWindow = n;
    }
    for (const k of ['tools', 'vision'] as const) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== 'boolean') throw new HttpError(400, `${k} must be true or false`);
      out[k] = b[k];
    }
    // Router hints (v5.20.0): absent keeps what is there, blank or null resets it, and the router then
    // estimates the figure again.
    const num = (k: 'quality' | 'costPer1MInput' | 'costPer1MOutput', label: string, max: number): void => {
      if (b[k] === undefined) return;
      if (b[k] === null || b[k] === '') {
        out[k] = k === 'quality' ? UNRATED_QUALITY : 0;
        return;
      }
      const n = Number(b[k]);
      if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, max === 1 ? `${label} must be a number from 0 to 1` : `${label} must be a price of 0 or more`);
      out[k] = n;
    };
    num('quality', 'quality', 1);
    num('costPer1MInput', 'input price', 1e6);
    num('costPer1MOutput', 'output price', 1e6);
    if (b.lane !== undefined) {
      if (b.lane !== 'local' && b.lane !== 'frontier' && b.lane !== 'default') throw new HttpError(400, 'lane must be local, frontier or default');
      out.lane = b.lane;
    }
    if (b.modelEnabled !== undefined) {
      if (typeof b.modelEnabled !== 'boolean') throw new HttpError(400, 'modelEnabled must be true or false');
      out.enabled = b.modelEnabled;
    }
    if (b.params !== undefined) {
      if (b.params !== null && !isObj(b.params)) throw new HttpError(400, 'params must be an object such as { "temperature": 0.7 }');
      const { ignored } = generationSettings({ params: b.params ?? undefined });
      if (ignored.length) throw new HttpError(400, `params can not contain ${ignored.join(', ')}`);
      if (b.params && Object.keys(b.params).length) out.params = b.params;
      else clear.push('params');
    }
    if (b.maxOutputTokens !== undefined) {
      if (b.maxOutputTokens === null || b.maxOutputTokens === '') clear.push('maxOutputTokens');
      else {
        const n = Number(b.maxOutputTokens);
        if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'maximum output tokens must be a positive whole number');
        out.maxOutputTokens = n;
      }
      // One place for the limit: what the field says also replaces (or clears) the same thing in `params`.
      const params = out.params ?? (clear.includes('params') ? undefined : current?.params);
      const rest = withoutOutputLimit(params);
      if (rest) out.params = rest;
      else if (params) {
        delete out.params;
        clear.push('params');
      }
    }
    if (Array.isArray(b.tags)) out.tags = b.tags.map(String);
    return { set: out, clear };
  };
  /** The question has to fit in next to the answer; only checked when one of the two was entered. */
  const checkLimits = (b: Body, p: ModelProfile): void => {
    if (b.maxOutputTokens === undefined && b.params === undefined && b.contextWindow === undefined) return;
    const { maxOutputTokens } = generationSettings(p);
    if (maxOutputTokens && maxOutputTokens >= p.contextWindow) {
      throw new HttpError(400, `maximum output tokens (${maxOutputTokens}) must be smaller than the context window (${p.contextWindow}), which holds the question and the answer`);
    }
  };

  /**
   * ONE validated write of the `llm` section: `mutate` edits a copy of the on-disk section, then
   * setConfigValue validates the whole file before writing it. Locks the file to 0600 when it holds a
   * raw API key. Throws (400) before writing when the result is invalid.
   */
  const persistLlm = (mutate: (rl: Raw) => void): void => {
    const raw = readRaw();
    const rl: Raw = structuredClone(rawLlm(raw));
    mutate(rl);
    let file: string;
    try {
      file = setConfigValue('llm', rl, m.configFile);
    } catch (e) {
      const issues = (e as { issues?: Array<{ path: PropertyKey[]; message: string }> }).issues;
      throw new HttpError(400, `the resulting configuration is invalid: ${issues ? issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; ') : errorMessage(e)}`);
    }
    const providers = isObj(rl.providers) ? Object.values(rl.providers) : [];
    if (providers.some((pc) => isObj(pc) && typeof pc.apiKey === 'string' && pc.apiKey)) {
      try {
        chmodSync(file, 0o600);
      } catch {
        /* best-effort on platforms without POSIX perms */
      }
    }
  };
  const setRawProvider = (rl: Raw, pid: string, pc: ProviderConfig | undefined): void => {
    const providers: Raw = isObj(rl.providers) ? { ...rl.providers } : {};
    if (pc) providers[pid] = { ...pc };
    else delete providers[pid];
    rl.providers = providers;
  };
  /**
   * Move every reference to `oldId` onto `newId` in an llm section: the live config (where
   * `defaultModel` is the active model) or the raw file (where it is the configured default).
   */
  const moveRefs = (llm: Raw, oldId: string, newId: string, defaultModelKind: ModelRefKind): ModelRefKind[] => {
    const moved = new Set<ModelRefKind>();
    const to = splitId(newId);
    if (llm.defaultModel === oldId) {
      llm.defaultModel = newId;
      moved.add(defaultModelKind);
    }
    if (refId(llm.default) === oldId) {
      llm.default = { ...(llm.default as Raw), ...to };
      moved.add('default');
    }
    for (const [key, kind] of [['fallback', 'fallback'], ['fallbacks', 'fallback'], ['routing', 'routing']] as const) {
      if (!Array.isArray(llm[key])) continue;
      llm[key] = (llm[key] as unknown[]).map((e) => {
        if (refId(e) !== oldId) return e;
        moved.add(kind);
        return { ...(e as Raw), ...to };
      });
    }
    return [...moved];
  };

  // ---- list -------------------------------------------------------------------------------------
  // Every model profile with its source and usage flags, plus every provider (user-entered ones with
  // their editable settings, built-in/env-derived ones read-only). Never returns a raw API key.
  app.get('/api/llm/models', async (req) => {
    auth(req);
    const llm = m.config.llm;
    const raw = safeRaw();
    const live = new Set(m.providers.list().map((p) => p.id));
    const userModels = new Set(llm.models.map((p) => p.id));
    const refs = referencedIds(raw);
    const userProviders = Object.entries(llm.providers).map(([id, pc]) => {
      const users = providerUsers(raw, id);
      return {
        id,
        type: pc.type,
        baseUrl: pc.baseUrl ?? null,
        apiKeyEnv: pc.apiKeyEnv ?? null,
        hasApiKey: !!pc.apiKey,
        enabled: pc.enabled,
        live: live.has(id),
        userDefined: true,
        source: 'config',
        models: users.models,
        inUseBy: users.refs,
        deletable: users.models.length === 0 && users.refs.length === 0,
      };
    });
    const builtinProviders = m.providers
      .list()
      .filter((p) => !llm.providers[p.id])
      .map((p) => ({ id: p.id, type: p.type, baseUrl: null, apiKeyEnv: null, hasApiKey: false, enabled: true, live: true, userDefined: false, source: p.type === 'mock' ? 'built-in' : 'environment', models: [], inUseBy: [], deletable: false }));
    // v5.20.1: a model that is only set as active, default, fallback or route has no entry of its own.
    // List it too (marked `listed: false`), so it can be seen, tested and added to the list.
    const profiles = m.providers.profilesList();
    const known = new Set(profiles.map((p) => p.id));
    const unlisted = [...refs]
      .filter((id) => !known.has(id) && id !== 'auto' && !!splitId(id).model)
      .map((id) => (m.providers.get(providerOf(id)) ? m.providers.profile(id) : normalizeProfile({ id })));
    return {
      active: llm.defaultModel,
      default: llm.default ?? null,
      providers: [...userProviders, ...builtinProviders],
      models: [...unlisted, ...profiles].map((p) => {
        const userDefined = userModels.has(p.id);
        const inUse = refs.has(p.id) ? modelRefs(raw, p.id) : [];
        return {
          id: p.id,
          displayName: p.displayName ?? p.id,
          provider: providerOf(p.id),
          model: splitId(p.id).model,
          tags: p.tags,
          contextWindow: p.contextWindow,
          // As it is applied, whether it comes from the field or from `params`. null = the provider decides.
          maxOutputTokens: generationSettings(p).maxOutputTokens ?? null,
          ...(typeof generationSettings(p).temperature === 'number' ? { temperature: generationSettings(p).temperature } : {}),
          tools: p.tools,
          vision: p.vision,
          lane: p.lane,
          // What `auto` works with; estimated values are marked and never written to the config.
          ...m.router.facts(p),
          rated: p.quality,
          costPer1MInput: p.costPer1MInput,
          costPer1MOutput: p.costPer1MOutput,
          ready: m.router.isReady(p.id),
          enabled: p.enabled,
          listed: known.has(p.id),
          userDefined,
          editable: userDefined,
          active: p.id === llm.defaultModel,
          inUse,
          deletable: userDefined && inUse.length === 0,
        };
      }),
    };
  });

  // ---- test the connection to one model (v5.20.0) -------------------------------------------------
  // Body: { model }. Asks exactly this model for one word: no fallback, no router. A failure is a
  // result (200 with status 'error'), not an HTTP error, so the button can always show the reason.
  app.post('/api/llm/test', async (req) => {
    const p = auth(req, 'config.manage');
    const id = String(((req.body as Body) ?? {}).model ?? '').trim();
    if (!id) throw new HttpError(400, 'model is required');
    if (id === 'auto') throw new HttpError(400, '"auto" is the router, not a model; test the models it chooses from');
    const { provider: pid, model } = splitId(id);
    if (!id.includes('/') || !pid || !model) throw new HttpError(400, 'model must be "<provider>/<model>"');
    const profile = m.providers.profilesList().find((x) => x.id === id);
    const pc = m.config.llm.providers[pid];
    let result: ConnectionTest;
    const live = m.providers.get(pid);
    if (!live && !pc) {
      result = { status: 'error', issues: [{ code: 'unknown_provider', detail: `no provider "${pid}"` }], latencyMs: 0 };
    } else {
      // A disabled provider is tested as configured, so it can be checked before it is switched on.
      result = await testConnection(live ?? instantiate(pid, pc!), model, { tools: profile?.tools ?? false, settings: generationSettings(profile) });
      if (result.status !== 'error') {
        if (!live) result.issues.push({ code: 'provider_disabled' });
        if (profile && !profile.enabled) result.issues.push({ code: 'model_disabled' });
        if (result.issues.length) result.status = 'warning';
      }
    }
    m.audit.record(p.userId, 'llm.model.test', id, { status: result.status, issues: result.issues.map((i) => i.code) });
    return { model: id, testedAt: new Date().toISOString(), ...result };
  });

  // ---- add (v5.5.0) -------------------------------------------------------------------------------
  // Add a provider (if new) and a model profile, PERSIST both to config.yaml and register them LIVE so
  // the model is selectable immediately. Prefer apiKeyEnv so no secret is written to disk at all.
  app.post('/api/llm/models', async (req) => {
    const p = auth(req, 'config.manage');
    const b = (req.body as Body) ?? {};
    const providerId = String(b.provider ?? '').trim();
    const modelName = String(b.model ?? b.modelId ?? '').trim();
    if (!providerId || !modelName) throw new HttpError(400, 'provider and model are required');
    if (!PROVIDER_ID.test(providerId)) throw new HttpError(400, 'provider id must be alphanumeric (letters, digits, _ . -)');
    // "gpt-4o-mini" and "acme/gpt-4o-mini" both mean acme/gpt-4o-mini; "deepseek/x" under openrouter
    // becomes openrouter/deepseek/x (OpenRouter-style model names contain a '/').
    const fullId = modelName.startsWith(`${providerId}/`) ? modelName : `${providerId}/${modelName}`;
    if (!splitId(fullId).model) throw new HttpError(400, 'model is required');

    // As before v5.17.0, adding a model (re-)enables its provider unless the request says otherwise.
    if (m.config.llm.models.some((x) => x.id === fullId)) throw new HttpError(409, `a model "${fullId}" already exists; edit that entry instead`);
    // v5.20.0: a further model of a provider that comes from the environment needs no provider entry, as
    // long as the request carries no settings for it.
    const settings = ['type', 'baseUrl', 'apiKeyEnv', 'apiKey', 'clearApiKey'].some((k) => b[k] !== undefined && b[k] !== '');
    const fromEnv = !settings && !m.config.llm.providers[providerId] && !!m.providers.get(providerId);
    const pc = fromEnv ? undefined : buildProviderConfig({ enabled: true, ...b }, m.config.llm.providers[providerId]);
    const instance = pc ? instantiate(providerId, pc) : undefined;
    const { set: fields } = profileFields(b);
    // Unspecified capabilities come from the built-in entry of the same model, or else from the model
    // name (as for any model without a profile) instead of the schema defaults, which would give e.g. a
    // 128k model a context window of 8k.
    const caps = guessCapabilities(splitId(fullId).model);
    const known = m.providers.profilesList().find((x) => x.id === fullId);
    const profile: ModelProfile = normalizeProfile({ ...(known ?? { tools: caps.tools, vision: caps.vision, audio: caps.audio, contextWindow: caps.contextWindow }), id: fullId, ...fields });
    checkLimits(b, profile);

    persistLlm((rl) => {
      if (pc) setRawProvider(rl, providerId, pc);
      rl.models = [...arr(rl.models).filter((e) => !(isObj(e) && e.id === fullId)), { ...profile }];
    });
    // Apply live only after the validated write succeeded.
    if (pc) {
      m.config.llm.providers[providerId] = pc;
      if (pc.enabled && instance) m.providers.register(instance);
    }
    m.providers.upsertProfile(profile);
    m.config.llm.models = [...m.config.llm.models.filter((x) => x.id !== fullId), profile];
    m.audit.record(p.userId, 'llm.model.add', fullId, { provider: providerId, type: pc?.type, apiKey: b.apiKey ? 'set' : undefined });
    return { ok: true, id: fullId, provider: providerId, displayName: profile.displayName ?? fullId };
  });

  // ---- edit a user-entered model (v5.17.0) --------------------------------------------------------
  // Body: provider, model (the name WITHOUT the provider prefix), displayName ('' clears), contextWindow,
  // maxOutputTokens ('' clears), params (null clears),
  // tools, vision, and the shared provider settings type, baseUrl, apiKeyEnv, apiKey (write-only),
  // clearApiKey. Provider settings apply to the provider (every model of it). A rename moves the active,
  // default, fallback and routing references to the new id, live and in config.yaml.
  app.put('/api/llm/models/*', async (req) => {
    const p = auth(req, 'config.manage');
    const oldId = wildcardId(req);
    const llm = m.config.llm;
    const current = llm.models.find((x) => x.id === oldId);
    if (!current) throw notUserModel(oldId);
    const b = (req.body as Body) ?? {};
    const old = splitId(oldId);
    const providerId = b.provider != null ? String(b.provider).trim() : old.provider;
    const modelName = b.model != null ? String(b.model).trim() : old.model;
    if (!providerId || !modelName) throw new HttpError(400, 'provider and model must not be empty');
    if (!PROVIDER_ID.test(providerId)) throw new HttpError(400, 'provider id must be alphanumeric (letters, digits, _ . -)');
    const newId = `${providerId}/${modelName}`;
    const renamed = newId !== oldId;
    if (renamed && (llm.models.some((x) => x.id === newId) || m.providers.profilesList().some((x) => x.id === newId))) {
      throw new HttpError(409, `a model "${newId}" already exists`);
    }

    // Provider: (re)built when its settings are part of the edit, or when the target provider is new.
    const providerKeys = ['type', 'baseUrl', 'apiKeyEnv', 'apiKey', 'clearApiKey'];
    const providerFieldsGiven = providerKeys.some((k) => b[k] !== undefined);
    const existingPc = llm.providers[providerId];
    let pc: ProviderConfig | undefined;
    if (existingPc) {
      if (providerFieldsGiven) pc = buildProviderConfig(b, existingPc);
    } else if (!m.providers.get(providerId)) {
      pc = buildProviderConfig(b, undefined);
    } else if (providerFieldsGiven) {
      throw notUserProvider(providerId);
    }
    const instance = pc ? instantiate(providerId, pc) : undefined;

    const { set, clear } = profileFields(b, current);
    const next: Partial<ModelProfile> & { id: string } = { ...current, ...set, id: newId };
    for (const k of clear) delete next[k];
    const profile = normalizeProfile(next);
    checkLimits(b, profile);
    if (current.enabled && !profile.enabled) {
      const refs = modelRefs(readRaw(), oldId);
      if (refs.length) throw new HttpError(409, `"${oldId}" cannot be disabled while it is in use as: ${refs.join(', ')}. Change that first.`);
    }

    let movedPersisted: ModelRefKind[] = [];
    persistLlm((rl) => {
      const list = arr(rl.models);
      const idx = list.findIndex((e) => isObj(e) && e.id === oldId);
      const entry: Raw = idx >= 0 ? { ...(list[idx] as Raw), ...set, id: newId } : { ...profile };
      for (const k of clear) delete entry[k];
      const rest = list.filter((e, i) => i !== idx && !(isObj(e) && e.id === newId));
      rest.splice(idx >= 0 ? Math.min(idx, rest.length) : rest.length, 0, entry);
      rl.models = rest;
      if (pc) setRawProvider(rl, providerId, pc);
      if (renamed) movedPersisted = moveRefs(rl, oldId, newId, 'default');
    });

    // Apply live.
    if (pc) {
      llm.providers[providerId] = pc;
      if (pc.enabled && instance) {
        m.providers.register(instance);
        m.providers.ensureBuiltinProfiles(providerId);
      } else m.providers.removeProvider(providerId);
    }
    // (A rename onto an existing id was refused above, so this is a 1:1 replacement.)
    llm.models = llm.models.map((x) => (x.id === oldId ? profile : x));
    if (renamed) m.providers.removeProfile(oldId);
    m.providers.upsertProfile(profile);
    const movedLive = renamed ? moveRefs(llm as unknown as Raw, oldId, newId, 'active') : [];
    const moved = [...new Set<ModelRefKind>([...movedLive, ...movedPersisted])];
    m.audit.record(p.userId, 'llm.model.update', oldId, {
      id: newId,
      fields: Object.keys(b).filter((k) => k !== 'apiKey'),
      apiKey: b.apiKey ? 'set' : b.clearApiKey === true ? 'cleared' : undefined,
      movedReferences: moved,
    });
    return { ok: true, id: newId, previousId: oldId, renamed, provider: providerId, providerUpdated: !!pc, movedReferences: moved, displayName: profile.displayName ?? newId };
  });

  // ---- delete a user-entered model (v5.17.0) ------------------------------------------------------
  // 409 while the model is active, the configured default, or in the fallback/routing chain (checked
  // first, so the live active model is always refused, whatever its source).
  app.delete('/api/llm/models/*', async (req) => {
    const p = auth(req, 'config.manage');
    const id = wildcardId(req);
    const raw = readRaw();
    const refs = modelRefs(raw, id);
    if (refs.length) throw new HttpError(409, REFUSAL[refs[0]!](id));
    if (!m.config.llm.models.some((x) => x.id === id)) throw notUserModel(id);
    persistLlm((rl) => {
      rl.models = arr(rl.models).filter((e) => !(isObj(e) && e.id === id));
    });
    m.config.llm.models = m.config.llm.models.filter((x) => x.id !== id);
    m.providers.removeProfile(id);
    m.audit.record(p.userId, 'llm.model.delete', id);
    return { ok: true, id, deleted: true };
  });

  // ---- edit a user-entered provider (v5.17.0) -----------------------------------------------------
  // Body: type, baseUrl, apiKeyEnv, apiKey (write-only), clearApiKey, enabled. Re-created live.
  app.put('/api/llm/providers/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const pid = String((req.params as Body).id ?? '').trim();
    const existing = m.config.llm.providers[pid];
    if (!existing) throw notUserProvider(pid);
    const b = (req.body as Body) ?? {};
    const pc = buildProviderConfig(b, existing);
    if (existing.enabled && !pc.enabled) {
      const refs = providerUsers(readRaw(), pid).refs;
      if (refs.length) throw new HttpError(409, `provider "${pid}" cannot be disabled while "${refs[0]}" (active, default, fallback or routing model) uses it`);
    }
    const instance = instantiate(pid, pc);
    persistLlm((rl) => setRawProvider(rl, pid, pc));
    m.config.llm.providers[pid] = pc;
    if (pc.enabled) {
      m.providers.register(instance);
      m.providers.ensureBuiltinProfiles(pid);
    } else m.providers.removeProvider(pid);
    m.audit.record(p.userId, 'llm.provider.update', pid, {
      type: pc.type,
      enabled: pc.enabled,
      fields: Object.keys(b).filter((k) => k !== 'apiKey'),
      apiKey: b.apiKey ? 'set' : b.clearApiKey === true ? 'cleared' : undefined,
    });
    return { ok: true, id: pid, type: pc.type, baseUrl: pc.baseUrl ?? null, apiKeyEnv: pc.apiKeyEnv ?? null, hasApiKey: !!pc.apiKey, enabled: pc.enabled };
  });

  // ---- delete a user-entered provider (v5.17.0) ---------------------------------------------------
  // 409 while any user-entered model or a referenced model (active/default/fallback/routing) uses it.
  app.delete('/api/llm/providers/:id', async (req) => {
    const p = auth(req, 'config.manage');
    const pid = String((req.params as Body).id ?? '').trim();
    if (!m.config.llm.providers[pid]) throw notUserProvider(pid);
    const users = providerUsers(readRaw(), pid);
    if (users.models.length) throw new HttpError(409, `provider "${pid}" is still used by ${users.models.length} model(s): ${users.models.join(', ')}. Edit or delete them first.`);
    if (users.refs.length) throw new HttpError(409, `provider "${pid}" is still used by "${users.refs[0]}" (active, default, fallback or routing model). Change that first.`);
    persistLlm((rl) => setRawProvider(rl, pid, undefined));
    delete m.config.llm.providers[pid];
    m.providers.removeProvider(pid);
    m.audit.record(p.userId, 'llm.provider.delete', pid);
    return { ok: true, id: pid, deleted: true };
  });
}
