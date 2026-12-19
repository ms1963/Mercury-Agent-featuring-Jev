/**
 * Bundled Mem0 memory provider plugin (plugins/memory-mem0, v5.18.0), offline against node:http mocks
 * that reproduce the real API shapes:
 *  - self-hosted server (mem0ai/mem0 server/main.py, https://docs.mem0.ai/open-source/features/rest-api):
 *    POST /memories, POST /search (filters.user_id), DELETE /memories/{id}, GET /memories, X-API-Key
 *  - Platform (https://docs.mem0.ai/api-reference): POST /v3/memories/add/ (async, event_id),
 *    GET /v1/event/{id}/, POST /v3/memories/search/, DELETE /v1/memories/{id}/, GET /v1/ping/,
 *    Authorization: Token <key>
 * Both modes pass the shared conformance kit; the extra tests assert paths, headers and bodies.
 */
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeMercury } from './helpers.js';
import { bootProvider, matches, runMemoryProviderConformance, startMock, type BootedProvider, type ConformanceSpec, type MockServer, type RecordedRequest } from './helpers/memory-provider-conformance.js';

const PLUGIN = join(process.cwd(), 'plugins', 'memory-mem0', 'index.mjs');
const KEY = 'm0-key-4f9a8b7c6d5e4f3a2b1c';

interface Mem { id: string; memory: string; user_id?: string; agent_id?: string; metadata: Record<string, unknown>; created_at: string }
type Body = Record<string, unknown> & { messages?: Array<{ role: string; content: string }>; filters?: Record<string, unknown>; top_k?: number; query?: string; infer?: boolean };

let seq = 0;
const newId = () => `0b7c${(++seq).toString(16).padStart(4, '0')}-1f2e-4d3c-9b8a-${Date.now().toString(16).slice(-12).padStart(12, '0')}`;
const entityOk = (b: Body) => Boolean(b.user_id || b.agent_id || b.run_id);
const scoped = (m: Mem, f: Record<string, unknown>) => (!f.user_id || m.user_id === f.user_id) && (!f.agent_id || m.agent_id === f.agent_id);

/** Store each message verbatim (infer: false); with infer: true the mock "extracts" nothing. */
function addMessages(store: Map<string, Mem>, b: Body): Array<{ id: string; memory: string; event: 'ADD' }> {
  if (b.infer !== false) return [];
  return (b.messages ?? []).map((msg) => {
    const m: Mem = { id: newId(), memory: msg.content, user_id: b.user_id as string, agent_id: b.agent_id as string | undefined, metadata: (b.metadata as Record<string, unknown>) ?? {}, created_at: new Date().toISOString() };
    store.set(m.id, m);
    return { id: m.id, memory: m.memory, event: 'ADD' as const };
  });
}
function searchStore(store: Map<string, Mem>, b: Body) {
  const hits = [...store.values()].filter((m) => scoped(m, b.filters ?? {}) && matches(m.memory, b.query ?? ''));
  return hits.slice(0, b.top_k ?? 10).map((m, i) => ({ id: m.id, memory: m.memory, score: 0.9 - i * 0.05, metadata: m.metadata, created_at: m.created_at, updated_at: m.created_at }));
}

/** The self-hosted Mem0 server (no /v1 prefix, X-API-Key). */
function ossMock(): Promise<MockServer> {
  const store = new Map<string, Mem>();
  return startMock((r) => {
    if (r.headers['x-api-key'] !== KEY) return { status: 401, body: { detail: 'Invalid API key' } };
    const b = (r.body ?? {}) as Body;
    if (r.method === 'POST' && r.path === '/memories') {
      if (!entityOk(b)) return { status: 400, body: { detail: 'At least one identifier (user_id, agent_id, run_id) is required.' } };
      return { body: { results: addMessages(store, b) } };
    }
    if (r.method === 'POST' && r.path === '/search') return { body: { results: searchStore(store, b) } };
    if (r.method === 'GET' && r.path === '/memories') return { body: { results: searchStore(store, { filters: { user_id: r.query.user_id }, query: '', top_k: 1000 }) } };
    const del = /^\/memories\/([^/]+)$/.exec(r.path);
    if (r.method === 'DELETE' && del) {
      if (!store.delete(del[1]!)) return { status: 404, body: { detail: `Memory with id ${del[1]} not found` } };
      return { body: { message: 'Memory deleted successfully' } };
    }
    return { status: 404, body: { detail: 'Not Found' } };
  });
}

interface PlatformState {
  /** New add events stay PENDING (memories invisible) until complete() runs. */
  holdEvents: boolean;
  complete(): void;
}

/** The Mem0 Platform (versioned paths with trailing slashes, Token auth, asynchronous adds). */
function platformMock(state: PlatformState = { holdEvents: false, complete: () => {} }): Promise<MockServer> {
  const store = new Map<string, Mem>();
  const events = new Map<string, { id: string; status: string; results: unknown[]; staged: Mem[] }>();
  state.complete = () => {
    for (const ev of events.values()) {
      if (ev.status !== 'PENDING') continue;
      for (const m of ev.staged) store.set(m.id, m);
      ev.status = 'SUCCEEDED';
    }
  };
  return startMock((r) => {
    if (r.headers.authorization !== `Token ${KEY}`) return { status: 401, body: { detail: 'Invalid API key' } };
    const b = (r.body ?? {}) as Body;
    if (r.method === 'GET' && r.path === '/v1/ping/') return { body: { status: 'ok', org_id: 'org-1', project_id: 'proj-1', user_email: 'owner@example.org' } };
    if (r.method === 'POST' && r.path === '/v3/memories/add/') {
      if (!entityOk(b) && !b.app_id) return { status: 400, body: { detail: 'At least one of user_id, agent_id, app_id or run_id is required' } };
      const staging = new Map<string, Mem>();
      const results = addMessages(staging, b);
      const ev = { id: newId(), status: state.holdEvents ? 'PENDING' : 'SUCCEEDED', results, staged: [...staging.values()] };
      if (!state.holdEvents) for (const m of ev.staged) store.set(m.id, m);
      events.set(ev.id, ev);
      return { body: { message: 'Memory processing has been queued for background execution', status: 'PENDING', event_id: ev.id } };
    }
    const ev = /^\/v1\/event\/([^/]+)\/$/.exec(r.path);
    if (r.method === 'GET' && ev) {
      const e = events.get(ev[1]!);
      if (!e) return { status: 404, body: { detail: 'Event not found' } };
      return { body: { id: e.id, event_type: 'ADD', status: e.status, results: e.status === 'SUCCEEDED' ? e.results : [], error: null } };
    }
    if (r.method === 'POST' && r.path === '/v3/memories/search/') {
      if (b.user_id || b.agent_id) return { status: 400, body: { detail: 'Top-level entity IDs are not permitted; use filters' } };
      if (!b.filters || !entityOk(b.filters as Body)) return { status: 400, body: { detail: 'filters must contain at least one entity id' } };
      return { body: { results: searchStore(store, b) } };
    }
    const del = /^\/v1\/memories\/([^/]+)\/$/.exec(r.path);
    if (r.method === 'DELETE' && del) {
      if (!store.delete(del[1]!)) return { status: 404, body: { detail: 'Memory not found' } };
      return { body: { message: 'Memory deleted successfully!' } };
    }
    return { status: 404, body: { detail: 'Not Found' } };
  });
}

const ossSpec: ConformanceSpec = { provider: 'mem0', pluginPath: PLUGIN, createMock: ossMock, env: (mock) => ({ MEM0_MODE: 'oss', MEM0_BASE_URL: mock.url, MEM0_API_KEY: KEY }), apiKey: KEY };
const platformSpec: ConformanceSpec = { ...ossSpec, createMock: () => platformMock(), env: (mock) => ({ MEM0_MODE: 'platform', MEM0_BASE_URL: mock.url, MEM0_API_KEY: KEY }) };

describe('mem0 (self-hosted server)', () => {
  runMemoryProviderConformance(ossSpec);
});
describe('mem0 (platform)', () => {
  runMemoryProviderConformance(platformSpec);
});

const req = (mock: MockServer, method: string, path: string | RegExp): RecordedRequest[] =>
  mock.requests.filter((r) => r.method === method && (typeof path === 'string' ? r.path === path : path.test(r.path)));

describe('mem0 request shapes', () => {
  let open: BootedProvider | undefined;
  afterEach(async () => {
    await open?.close();
    open = undefined;
    for (const k of ['MEM0_AGENT_ID', 'MEM0_INFER']) delete process.env[k];
  });

  it('self-hosted: X-API-Key, verbatim adds (infer false), filters.user_id search, DELETE /memories/{id}, health', async () => {
    const { m, mock } = (open = await bootProvider(ossSpec));
    const fact = await m.memory.remember('alice', 'Alice grows tomatoes', { kind: 'preference' });
    await m.memory.flush();
    const [add] = req(mock, 'POST', '/memories');
    expect(add!.headers['x-api-key']).toBe(KEY);
    expect(add!.headers.authorization).toBeUndefined();
    expect(add!.body).toEqual({ messages: [{ role: 'user', content: 'Alice grows tomatoes' }], user_id: 'alice', metadata: { source: 'mercury', kind: 'preference', mercury_fact: fact.id }, infer: false });
    const id = m.memory.links.get(fact.id, 'mem0')!.externalId;

    await m.memory.recall('alice', 'tomatoes');
    const [search] = req(mock, 'POST', '/search');
    expect(search!.body).toMatchObject({ query: 'tomatoes', filters: { user_id: 'alice' } });
    expect(search!.body).not.toHaveProperty('user_id');
    expect(typeof (search!.body as Body).top_k).toBe('number');

    await m.memory.forget('alice', fact.id);
    expect(req(mock, 'DELETE', `/memories/${id}`)).toHaveLength(1);
    expect(await m.memory.providerHealth()).toMatchObject({ ok: true });
    expect(req(mock, 'GET', '/memories').at(-1)!.query).toEqual({ user_id: 'mercury-health-check', top_k: '1' });
  });

  it('MEM0_AGENT_ID scopes writes and searches; MEM0_INFER=true lets Mem0 extract; turns go with infer true', async () => {
    process.env.MEM0_AGENT_ID = 'mercury-agent';
    process.env.MEM0_INFER = 'true';
    const { m, mock } = (open = await bootProvider(ossSpec, { syncTurns: true }));
    await m.memory.remember('alice', 'Alice likes jazz');
    await m.memory.recall('alice', 'jazz');
    m.memory.syncTurn('alice', 'sess-9', [
      { role: 'user', content: 'I moved to Porto' },
      { role: 'assistant', content: 'Noted.' },
    ]);
    await m.memory.flush();
    const adds = req(mock, 'POST', '/memories');
    expect(adds[0]!.body).toMatchObject({ user_id: 'alice', agent_id: 'mercury-agent', infer: true });
    expect(req(mock, 'POST', '/search')[0]!.body).toMatchObject({ filters: { user_id: 'alice', agent_id: 'mercury-agent' } });
    expect(adds[1]!.body).toEqual({
      messages: [
        { role: 'user', content: 'I moved to Porto' },
        { role: 'assistant', content: 'Noted.' },
      ],
      user_id: 'alice',
      agent_id: 'mercury-agent',
      metadata: { source: 'mercury', kind: 'turn', session: 'sess-9' },
      infer: true,
    });
  });

  it('platform: Token auth, async add resolved through /v1/event/{id}/, v3 search, trailing-slash delete, ping', async () => {
    const { m, mock } = (open = await bootProvider(platformSpec));
    const fact = await m.memory.remember('alice', 'Alice runs marathons');
    await m.memory.flush();
    const [add] = req(mock, 'POST', '/v3/memories/add/');
    expect(add!.headers.authorization).toBe(`Token ${KEY}`);
    expect(add!.headers['x-api-key']).toBeUndefined();
    expect(add!.body).toMatchObject({ messages: [{ role: 'user', content: 'Alice runs marathons' }], user_id: 'alice', infer: false });
    expect(req(mock, 'GET', /^\/v1\/event\/[^/]+\/$/).length).toBeGreaterThan(0);
    const id = m.memory.links.get(fact.id, 'mem0')!.externalId;
    expect(id).not.toMatch(/^evt:/);

    await m.memory.recall('alice', 'marathons');
    expect(req(mock, 'POST', '/v3/memories/search/')[0]!.body).toMatchObject({ query: 'marathons', filters: { user_id: 'alice' } });
    await m.memory.forget('alice', fact.id);
    expect(req(mock, 'DELETE', `/v1/memories/${id}/`)).toHaveLength(1);
    expect(await m.memory.providerHealth()).toMatchObject({ ok: true });
    expect(req(mock, 'GET', '/v1/ping/')).toHaveLength(1);
    expect(JSON.stringify(m.memory.providerStatus())).not.toContain('owner@example.org');
  });

  it('platform: a still-processing add is linked as evt:<id>; its delete stays pending until the event finished', async () => {
    const state: PlatformState = { holdEvents: true, complete: () => {} };
    const { m, mock } = (open = await bootProvider(platformSpec, {}, await platformMock(state)));
    const errors: string[] = [];
    m.bus.on('memory.provider.error', (e) => void errors.push(String((e.data as { message?: string }).message)));
    const fact = await m.memory.remember('alice', 'Alice sails on weekends');
    await m.memory.flush();
    const link = m.memory.links.get(fact.id, 'mem0')!;
    expect(link.externalId).toMatch(/^evt:/);

    await m.memory.forget('alice', fact.id);
    expect(m.memory.links.pendingCount('mem0')).toBe(1);
    expect(errors.at(-1)).toMatch(/still pending; the delete is retried later/);
    expect(req(mock, 'DELETE', /^\/v1\/memories\//)).toHaveLength(0);

    state.complete();
    expect(await m.memory.retryPendingDeletes()).toBe(1);
    expect(m.memory.links.pendingCount('mem0')).toBe(0);
    expect(req(mock, 'DELETE', /^\/v1\/memories\/[^/]+\/$/)).toHaveLength(1);
  });

  it('platform without MEM0_API_KEY: health says so and nothing is sent', async () => {
    const mock = await platformMock();
    const spec: ConformanceSpec = { ...platformSpec, env: (mk) => ({ MEM0_MODE: 'platform', MEM0_BASE_URL: mk.url, MEM0_API_KEY: '' }) };
    const { m } = (open = await bootProvider(spec, {}, mock));
    expect(await m.memory.providerHealth()).toMatchObject({ ok: false, detail: 'mem0 platform: MEM0_API_KEY is not set' });
    const errors: string[] = [];
    m.bus.on('memory.provider.error', (e) => void errors.push(String((e.data as { message?: string }).message)));
    await m.memory.recall('alice', 'anything');
    expect(errors[0]).toMatch(/MEM0_API_KEY is not set/);
    expect(mock.requests).toHaveLength(0);
  });

  it('rejects an unknown MEM0_MODE at load time', async () => {
    process.env.MEM0_MODE = 'cloud';
    const { m, close } = await makeMercury({ plugins: [PLUGIN] });
    try {
      expect(m.plugins.find((p) => p.path === PLUGIN)?.error).toMatch(/MEM0_MODE must be oss or platform/);
      expect(m.memory.providerNames()).not.toContain('mem0');
    } finally {
      delete process.env.MEM0_MODE;
      await close();
    }
  });
});
