/**
 * Bundled Supermemory memory provider plugin (plugins/memory-supermemory, v5.18.0), offline against a
 * node:http mock that reproduces the Supermemory API v5 (https://api.supermemory.ai/v5/openapi):
 *  - POST /ns/{namespace}/document ({ content, id, metadata } -> { id, status })
 *  - DELETE /ns/{namespace}/document ({ ids } -> { count, errors })
 *  - POST /ns/{namespace}/search ({ query, searchMode, limit } -> { results: [{ id, memory, metadata, similarity }] })
 *  - DELETE /ns/{namespace}/memories/semantic ({ query, dryRun }) and DELETE /ns/{namespace}/memories ({ ids })
 *  - POST /ns/{namespace}/profile, GET /namespaces; Authorization: Bearer <key>
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { effectiveToolState, type ToolContext } from '@mercury/core';
import { makeMercury } from './helpers.js';
import { bootProvider, matches, runMemoryProviderConformance, startMock, type BootedProvider, type ConformanceSpec, type MockServer, type RecordedRequest } from './helpers/memory-provider-conformance.js';

const PLUGIN = join(process.cwd(), 'plugins', 'memory-supermemory', 'index.mjs');
const KEY = 'sm_key_5c4b3a2f1e0d9c8b7a6f';

interface Mem { id: string; doc: string; memory: string; metadata: Record<string, unknown>; forgotten: boolean }
interface Ns { docs: Map<string, { status: string }>; mems: Map<string, Mem> }

/** Supermemory with an instant "extraction": every document becomes one memory holding its text. */
function supermemoryMock(processing = new Set<string>()): Promise<MockServer> {
  const spaces = new Map<string, Ns>();
  const err = (status: number, error: string) => ({ status, body: { error } });
  return startMock((r) => {
    if (r.headers.authorization !== `Bearer ${KEY}`) return err(401, 'Unauthorized');
    if (r.method === 'GET' && r.path === '/namespaces') return { body: { namespaces: [], pagination: { currentPage: 1, limit: Number(r.query.limit ?? 10), totalItems: 0, totalPages: 0 } } };
    const m = /^\/ns\/([^/]+)(\/.*)$/.exec(r.path);
    if (!m) return err(404, 'Not found');
    const space = spaces.get(m[1]!) ?? { docs: new Map(), mems: new Map() };
    spaces.set(m[1]!, space);
    const b = (r.body ?? {}) as Record<string, unknown>;
    const rest = m[2];
    if (r.method === 'POST' && rest === '/document') {
      if (typeof b.content !== 'string') return err(400, 'content is required');
      const id = (b.id as string) ?? randomUUID();
      for (const [mid, mem] of space.mems) if (mem.doc === id) space.mems.delete(mid);
      space.docs.set(id, { status: processing.has(id) ? 'extracting' : 'done' });
      const mem: Mem = { id: randomUUID(), doc: id, memory: b.content, metadata: (b.metadata as Record<string, unknown>) ?? {}, forgotten: false };
      space.mems.set(mem.id, mem);
      return { body: { id, status: 'queued' } };
    }
    if (r.method === 'DELETE' && rest === '/document') {
      const errors: Array<{ id: string; error: string }> = [];
      let count = 0;
      for (const id of (b.ids as string[]) ?? []) {
        const d = space.docs.get(id);
        if (!d) errors.push({ id, error: 'Document not found' });
        else if (d.status !== 'done') errors.push({ id, error: 'Document is still processing' });
        else {
          space.docs.delete(id);
          for (const [mid, mem] of space.mems) if (mem.doc === id) space.mems.delete(mid);
          count++;
        }
      }
      return { body: { count, errors } };
    }
    if (r.method === 'POST' && rest === '/search') {
      if (typeof b.query !== 'string') return err(400, 'query is required');
      const hits = [...space.mems.values()].filter((mm) => !mm.forgotten && matches(mm.memory, b.query as string)).slice(0, (b.limit as number) ?? 10);
      return { body: { results: hits.map((mm, i) => ({ id: mm.id, memory: mm.memory, metadata: mm.metadata, similarity: 0.9 - i * 0.05, isLatest: true, isInference: false, system: {} })), searchTime: 12 } };
    }
    if (r.method === 'DELETE' && rest === '/memories/semantic') {
      const found = [...space.mems.values()].filter((mm) => !mm.forgotten && matches(mm.memory, String(b.query)));
      if (!b.dryRun) for (const mm of found) mm.forgotten = true;
      return { body: { count: b.dryRun ? 0 : found.length, errors: [], matches: found.map((mm) => ({ id: mm.id, memory: mm.memory })) } };
    }
    if (r.method === 'DELETE' && rest === '/memories') {
      const ids = (b.ids as string[]) ?? [];
      const done = ids.map((id) => space.mems.get(id)).filter((mm): mm is Mem => Boolean(mm));
      for (const mm of done) mm.forgotten = true;
      return { body: { count: done.length, errors: [], matches: done.map((mm) => ({ id: mm.id, memory: mm.memory })) } };
    }
    if (r.method === 'POST' && rest === '/profile') {
      const all = [...space.mems.values()].filter((mm) => !mm.forgotten);
      return { body: { profile: { static: all.filter((mm) => mm.metadata.kind !== 'turn').map((mm) => ({ id: mm.id, memory: mm.memory })), dynamic: all.filter((mm) => mm.metadata.kind === 'turn').map((mm) => ({ id: mm.id, memory: mm.memory })), buckets: {} } } };
    }
    return err(404, 'Not found');
  });
}

const spec: ConformanceSpec = { provider: 'supermemory', pluginPath: PLUGIN, createMock: () => supermemoryMock(), env: (mock) => ({ SUPERMEMORY_BASE_URL: mock.url, SUPERMEMORY_API_KEY: KEY }), apiKey: KEY };

runMemoryProviderConformance(spec);

const req = (mock: MockServer, method: string, path: string | RegExp): RecordedRequest[] =>
  mock.requests.filter((r) => r.method === method && (typeof path === 'string' ? r.path === path : path.test(r.path)));
const NS = '/ns/mercury-alice';
const toolCtx = (userId: string): ToolContext => ({ principal: { userId, username: userId, role: 'user', kind: 'user', scopes: ['*'] }, runId: 'run-1', platform: 'cli', workdir: '/tmp', depth: 0 }) as unknown as ToolContext;

describe('supermemory request shapes', () => {
  let open: BootedProvider | undefined;
  afterEach(async () => {
    await open?.close();
    open = undefined;
    for (const k of ['SUPERMEMORY_NAMESPACE', 'SUPERMEMORY_SEARCH_MODE']) delete process.env[k];
  });

  it('adds one document per fact (Bearer, custom id, metadata), searches the namespace, deletes the document, checks /namespaces', async () => {
    const { m, mock } = (open = await bootProvider(spec));
    const fact = await m.memory.remember('alice', 'Alice grows tomatoes', { kind: 'preference' });
    await m.memory.flush();
    const [add] = req(mock, 'POST', `${NS}/document`);
    expect(add!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(add!.body).toEqual({ content: 'Alice grows tomatoes', id: `mercury-fact-${fact.id}`, metadata: { source: 'mercury', mercury_doc: `mercury-fact-${fact.id}`, kind: 'preference' } });
    expect(m.memory.links.get(fact.id, 'supermemory')!.externalId).toBe(`mercury-fact-${fact.id}`);
    await m.memory.recall('alice', 'tomatoes');
    expect(req(mock, 'POST', `${NS}/search`)[0]!.body).toMatchObject({ query: 'tomatoes', searchMode: 'hybrid' });
    await m.memory.forget('alice', fact.id);
    expect(req(mock, 'DELETE', `${NS}/document`)[0]!.body).toEqual({ ids: [`mercury-fact-${fact.id}`] });
    expect(await m.memory.providerHealth()).toMatchObject({ ok: true });
    expect(req(mock, 'GET', '/namespaces')[0]!.query).toEqual({ limit: '1' });
  });

  it('SUPERMEMORY_NAMESPACE and SUPERMEMORY_SEARCH_MODE; a bad template or mode fails at load time', async () => {
    process.env.SUPERMEMORY_NAMESPACE = 'team_{userId}';
    process.env.SUPERMEMORY_SEARCH_MODE = 'memories';
    const { p, mock } = (open = await bootProvider(spec));
    await p.recall('carol@ops', 'rota', 5);
    expect(req(mock, 'POST', '/ns/team_carol_ops/search')[0]!.body).toMatchObject({ searchMode: 'memories', limit: 5 });
    await open.close();
    open = undefined;
    for (const [k, v, msg] of [
      ['SUPERMEMORY_NAMESPACE', 'shared', /must contain \{userId\}/],
      ['SUPERMEMORY_SEARCH_MODE', 'documents', /must be hybrid, memories or chunks/],
    ] as const) {
      process.env[k] = v;
      const { m, close } = await makeMercury({ plugins: [PLUGIN] });
      try {
        expect(m.plugins.find((pl) => pl.path === PLUGIN)?.error).toMatch(msg);
      } finally {
        delete process.env[k];
        await close();
      }
    }
  });

  it('a document still processing keeps the delete pending until it can be deleted', async () => {
    const processing = new Set<string>();
    const { m, mock } = (open = await bootProvider(spec, {}, await supermemoryMock(processing)));
    const fact = await m.memory.remember('alice', 'Alice sails on weekends');
    await m.memory.flush();
    processing.add(`mercury-fact-${fact.id}`);
    await fetch(`${mock.url}${NS}/document`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Alice sails on weekends', id: `mercury-fact-${fact.id}` }) });
    await m.memory.forget('alice', fact.id);
    expect(m.memory.links.pendingCount('supermemory')).toBe(1);
    processing.clear();
    await fetch(`${mock.url}${NS}/document`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Alice sails on weekends', id: `mercury-fact-${fact.id}` }) });
    expect(await m.memory.retryPendingDeletes()).toBe(1);
    expect(m.memory.links.pendingCount('supermemory')).toBe(0);
  });

  it('forget by text: semantic dry run, then forgets only the matches that contain the text', async () => {
    const { m, p, mock } = (open = await bootProvider(spec));
    await p.remember('alice', 'Alice adopted a cat named Miso', {});
    await p.remember('alice', 'Alice likes miso soup', {});
    await m.memory.forget('alice', 'cat named Miso');
    expect(req(mock, 'DELETE', `${NS}/memories/semantic`)[0]!.body).toEqual({ query: 'cat named Miso', dryRun: true });
    expect((req(mock, 'DELETE', `${NS}/memories`)[0]!.body as { ids: string[] }).ids).toHaveLength(1);
    expect((await p.recall('alice', 'miso', 5)).map((i) => i.content)).toEqual(['Alice likes miso soup']);
  });

  it('without SUPERMEMORY_API_KEY: health says so and nothing is sent', async () => {
    const mock = await supermemoryMock();
    const { m } = (open = await bootProvider({ ...spec, env: (mk) => ({ SUPERMEMORY_BASE_URL: mk.url, SUPERMEMORY_API_KEY: '' }) }, {}, mock));
    expect(await m.memory.providerHealth()).toMatchObject({ ok: false, detail: 'supermemory: SUPERMEMORY_API_KEY is not set' });
    await m.memory.recall('alice', 'anything');
    expect(mock.requests).toHaveLength(0);
  });

  it('supermemory_profile is read-only and green; it returns the static and dynamic profile', async () => {
    const { m, mock } = (open = await bootProvider(spec, { syncTurns: true }));
    const tool = m.tools.get('supermemory_profile')!;
    expect(tool).toMatchObject({ toolset: 'memory', risk: 'safe', source: 'plugin:memory-supermemory' });
    expect(effectiveToolState(tool, m.config)).toBe('green');
    expect((await tool.execute({}, toolCtx('alice'))).content).toBe('Supermemory has no profile for this user yet.');
    await m.memory.remember('alice', 'Alice lives in Porto');
    m.memory.syncTurn('alice', 'sess-1', [{ role: 'user', content: 'Planning a trip to Braga' }]);
    await m.memory.flush();
    expect(req(mock, 'POST', `${NS}/document`).at(-1)!.body).toMatchObject({ content: 'user: Planning a trip to Braga', metadata: { source: 'mercury', kind: 'turn', session: 'sess-1' } });
    expect((await tool.execute({}, toolCtx('alice'))).content).toBe('Static:\n- Alice lives in Porto\n\nDynamic:\n- user: Planning a trip to Braga');
    expect(req(mock, 'POST', `${NS}/profile`)).toHaveLength(2);
  });
});
