/**
 * Bundled Hindsight memory provider plugin (plugins/memory-hindsight, v5.18.0), offline against a
 * node:http mock that reproduces the Hindsight REST API (https://hindsight.ai/oss/openapi.json):
 *  - POST /v1/default/banks/{bank_id}/memories (retain: items[], document_id upsert, update_mode append)
 *  - POST .../memories/recall (404 for a bank that does not exist; only writes create banks)
 *  - DELETE .../documents/{document_id} (cascades to the extracted memory units)
 *  - POST .../memories/invalidate (archive memory units), POST .../reflect, GET /health
 *  - Authorization: Bearer <key>
 * The plugin passes the shared conformance kit; the extra tests assert paths, headers and bodies.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { effectiveToolState, type ToolContext } from '@mercury/core';
import { makeMercury } from './helpers.js';
import { SECRET, bootProvider, matches, runMemoryProviderConformance, startMock, type BootedProvider, type ConformanceSpec, type MockServer, type RecordedRequest } from './helpers/memory-provider-conformance.js';

const PLUGIN = join(process.cwd(), 'plugins', 'memory-hindsight', 'index.mjs');
const KEY = 'hs-key-7d1e2c3b4a5f6e7d8c9b';

interface Unit { id: string; text: string; document_id: string; type: string; metadata: Record<string, string>; tags: string[]; context: string | null; mentioned_at: string; invalidated: boolean }
interface Bank { docs: Map<string, string>; units: Map<string, Unit> }
interface Item { content?: unknown; context?: string; document_id?: string; metadata?: Record<string, unknown>; tags?: string[]; update_mode?: string }

const validation = (loc: Array<string | number>) => ({ status: 422, body: { detail: [{ type: 'missing', loc, msg: 'Field required', input: null }] } });

/**
 * Hindsight with a "verbatim" extraction: each retained document becomes one memory unit holding its
 * text (the real server extracts facts with an LLM; HINDSIGHT_API_RETAIN_EXTRACTION_MODE=verbatim
 * keeps the text as is).
 */
function hindsightMock(): Promise<MockServer> {
  const banks = new Map<string, Bank>();
  const extract = (bank: Bank, docId: string, item: Item) => {
    for (const [id, u] of bank.units) if (u.document_id === docId) bank.units.delete(id);
    const metadata = Object.fromEntries(Object.entries(item.metadata ?? {}).map(([k, v]) => [k, String(v)]));
    const u: Unit = { id: randomUUID(), text: bank.docs.get(docId)!, document_id: docId, type: 'world', metadata, tags: item.tags ?? [], context: item.context ?? null, mentioned_at: new Date().toISOString(), invalidated: false };
    bank.units.set(u.id, u);
  };
  return startMock((r) => {
    if (r.headers.authorization !== `Bearer ${KEY}`) return { status: 401, body: { detail: 'Invalid or missing API key' } };
    if (r.method === 'GET' && r.path === '/health') return { body: { status: 'healthy', database: 'connected', db_acquire_ms: 0.4, db_pool_waiting: 0 } };
    const m = /^\/v1\/default\/banks\/([^/]+)(\/.*)?$/.exec(r.path);
    if (!m) return { status: 404, body: { detail: 'Not Found' } };
    const bankId = m[1]!;
    const rest = m[2] ?? '';
    const b = (r.body ?? {}) as Record<string, unknown>;
    if (r.method === 'POST' && rest === '/memories') {
      const items = b.items as Item[] | undefined;
      if (!Array.isArray(items) || !items.length) return validation(['body', 'items']);
      if (items.some((i) => typeof i.content !== 'string')) return validation(['body', 'items', 0, 'content']);
      if (items.some((i) => i.metadata && Object.values(i.metadata).some((v) => typeof v !== 'string'))) return validation(['body', 'items', 0, 'metadata']);
      const bank = banks.get(bankId) ?? { docs: new Map(), units: new Map() };
      banks.set(bankId, bank); // only writes create a bank
      for (const item of items) {
        const docId = item.document_id ?? randomUUID();
        const prev = bank.docs.get(docId);
        bank.docs.set(docId, item.update_mode === 'append' && prev ? `${prev}\n${item.content as string}` : (item.content as string));
        extract(bank, docId, item);
      }
      return { body: { success: true, bank_id: bankId, items_count: items.length, async: b.async === true, ...(b.async === true ? { operation_id: randomUUID() } : {}), usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } };
    }
    if (r.method === 'DELETE' && rest === '/memories') return { body: { success: true, message: 'cleared', deleted_count: 0 } }; // clear bank: must never be used
    const bank = banks.get(bankId);
    if (!bank) return { status: 404, body: { detail: `Bank '${bankId}' not found` } };
    if (r.method === 'POST' && rest === '/memories/recall') {
      if (typeof b.query !== 'string') return validation(['body', 'query']);
      const hits = [...bank.units.values()].filter((u) => !u.invalidated && matches(u.text, b.query as string));
      return {
        body: {
          results: hits.map((u, i) => ({ id: u.id, text: u.text, type: u.type, entities: [], context: u.context, occurred_start: null, occurred_end: null, mentioned_at: u.mentioned_at, document_id: u.document_id, metadata: u.metadata, chunk_id: null, tags: u.tags, scores: { final: 0.9 - i * 0.05, semantic: 0.8, keyword: null, reranker: null } })),
          trace: null,
          entities: null,
          chunks: null,
        },
      };
    }
    const doc = /^\/documents\/([^/]+)$/.exec(rest);
    if (r.method === 'DELETE' && doc) {
      const docId = doc[1]!;
      if (!bank.docs.delete(docId)) return { status: 404, body: { detail: `Document '${docId}' not found` } };
      let n = 0;
      for (const [id, u] of bank.units) if (u.document_id === docId && bank.units.delete(id)) n++;
      return { body: { success: true, message: `Document '${docId}' and ${n} associated memory units deleted successfully`, document_id: docId, memory_units_deleted: n } };
    }
    if (r.method === 'POST' && rest === '/memories/invalidate') {
      const ids = b.memory_ids as string[] | undefined;
      if (!Array.isArray(ids) || !ids.length) return validation(['body', 'memory_ids']);
      return {
        body: {
          results: [...new Set(ids)].map((id) => {
            const u = bank.units.get(id);
            if (!u) return { memory_id: id, status: 'not_found' };
            if (u.invalidated) return { memory_id: id, status: 'already_invalidated' };
            u.invalidated = true;
            return { memory_id: id, status: 'invalidated' };
          }),
        },
      };
    }
    if (r.method === 'POST' && rest === '/reflect') {
      if (typeof b.query !== 'string') return validation(['body', 'query']);
      const used = [...bank.units.values()].filter((u) => !u.invalidated && matches(u.text, b.query as string));
      if (!used.length) return { body: { text: 'I do not have enough information to answer that.', abstained: true, based_on: null, usage: { input_tokens: 40, output_tokens: 12, total_tokens: 52 } } };
      return { body: { text: `From memory: ${used.map((u) => u.text).join('; ')}`, abstained: false, based_on: null, usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 } } };
    }
    return { status: 404, body: { detail: 'Not Found' } };
  });
}

const spec: ConformanceSpec = { provider: 'hindsight', pluginPath: PLUGIN, createMock: hindsightMock, env: (mock) => ({ HINDSIGHT_BASE_URL: mock.url, HINDSIGHT_API_KEY: KEY }), apiKey: KEY };

runMemoryProviderConformance(spec);

const req = (mock: MockServer, method: string, path: string | RegExp): RecordedRequest[] =>
  mock.requests.filter((r) => r.method === method && (typeof path === 'string' ? r.path === path : path.test(r.path)));
const BANK = '/v1/default/banks/mercury-alice';

const toolCtx = (userId: string): ToolContext => ({ principal: { userId, username: userId, role: 'user', kind: 'user', scopes: ['*'] }, runId: 'run-1', platform: 'cli', workdir: '/tmp', depth: 0 }) as unknown as ToolContext;

describe('hindsight request shapes', () => {
  let open: BootedProvider | undefined;
  afterEach(async () => {
    await open?.close();
    open = undefined;
    for (const k of ['HINDSIGHT_BANK_TEMPLATE', 'HINDSIGHT_BUDGET']) delete process.env[k];
  });

  it('retains one document per fact (Bearer, string metadata, sync), recalls by budget, deletes the document, checks /health', async () => {
    const { m, mock } = (open = await bootProvider(spec));
    const fact = await m.memory.remember('alice', 'Alice grows tomatoes', { kind: 'preference' });
    await m.memory.flush();
    const [retain] = req(mock, 'POST', `${BANK}/memories`);
    expect(retain!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(retain!.body).toEqual({
      items: [{ content: 'Alice grows tomatoes', context: 'mercury preference', document_id: `mercury-fact-${fact.id}`, metadata: { source: 'mercury', kind: 'preference', mercury_fact: fact.id } }],
      async: false,
    });
    expect(m.memory.links.get(fact.id, 'hindsight')!.externalId).toBe(`mercury-fact-${fact.id}`);

    const hits = await m.memory.recall('alice', 'tomatoes');
    expect(req(mock, 'POST', `${BANK}/memories/recall`)[0]!.body).toEqual({ query: 'tomatoes', budget: 'mid' });
    expect(hits.filter((h) => h.content === 'Alice grows tomatoes')).toHaveLength(1); // the provider copy maps to the local fact

    await m.memory.forget('alice', fact.id);
    expect(req(mock, 'DELETE', `${BANK}/documents/mercury-fact-${fact.id}`)).toHaveLength(1);
    expect(await m.memory.providerHealth()).toMatchObject({ ok: true, detail: `hindsight at ${mock.url} (healthy)` });
    expect(req(mock, 'GET', '/health')).toHaveLength(1);
    // Never the destructive bank-wide calls.
    expect(mock.requests.some((r) => r.method === 'DELETE' && /\/banks\/[^/]+(\/memories)?$/.test(r.path))).toBe(false);
  });

  it('a user without a bank yet (404 on recall) is an empty result, not an error', async () => {
    const { m, p, mock } = (open = await bootProvider(spec));
    const errors: unknown[] = [];
    m.bus.on('memory.provider.error', (e) => void errors.push(e.data));
    expect(await p.recall('nobody', 'anything at all', 5)).toEqual([]);
    await m.memory.recall('nobody', 'anything at all');
    await m.memory.forget('nobody', 'mercury-fact-unknown');
    expect(req(mock, 'POST', '/v1/default/banks/mercury-nobody/memories/recall').length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  it('HINDSIGHT_BANK_TEMPLATE and HINDSIGHT_BUDGET shape the bank id and the recall budget', async () => {
    process.env.HINDSIGHT_BANK_TEMPLATE = 'team-{userId}-mem';
    process.env.HINDSIGHT_BUDGET = 'high';
    const { p, mock } = (open = await bootProvider(spec));
    await p.remember('carol/ops 1', 'Carol owns the on-call rota', {});
    await p.recall('carol/ops 1', 'on-call rota', 5);
    expect(req(mock, 'POST', '/v1/default/banks/team-carol_ops_1-mem/memories')).toHaveLength(1);
    expect(req(mock, 'POST', '/v1/default/banks/team-carol_ops_1-mem/memories/recall')[0]!.body).toMatchObject({ budget: 'high' });
  });

  it('rejects a bank template without {userId} and an unknown budget at load time', async () => {
    for (const [k, v, msg] of [
      ['HINDSIGHT_BANK_TEMPLATE', 'shared-bank', /must contain \{userId\}/],
      ['HINDSIGHT_BANK_TEMPLATE', 'a/{userId}', /may only use letters/],
      ['HINDSIGHT_BUDGET', 'max', /HINDSIGHT_BUDGET must be low, mid or high/],
    ] as const) {
      process.env[k] = v;
      const { m, close } = await makeMercury({ plugins: [PLUGIN] });
      try {
        expect(m.plugins.find((pl) => pl.path === PLUGIN)?.error).toMatch(msg);
        expect(m.memory.providerNames()).not.toContain('hindsight');
      } finally {
        delete process.env[k];
        await close();
      }
    }
  });

  it('forget by text invalidates memories Mercury did not write instead of deleting their documents', async () => {
    const { m, p, mock } = (open = await bootProvider(spec));
    // Another client retained a note into Alice's bank.
    const res = await fetch(`${mock.url}${BANK}/memories`, {
      method: 'POST',
      headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ content: 'Alice adopted a cat named Miso', document_id: 'notes-2026' }] }),
    });
    expect(res.status).toBe(200);
    const [hit] = await p.recall('alice', 'Miso', 5);
    expect(hit).toMatchObject({ id: 'notes-2026', content: 'Alice adopted a cat named Miso' });

    await m.memory.forget('alice', 'Miso');
    const [inv] = req(mock, 'POST', `${BANK}/memories/invalidate`);
    expect((inv!.body as { memory_ids: string[] }).memory_ids).toHaveLength(1);
    expect(inv!.body).toMatchObject({ reason: 'forgotten in Mercury' });
    expect(req(mock, 'DELETE', /\/documents\//)).toHaveLength(0);
    expect(await p.recall('alice', 'Miso', 5)).toEqual([]);
  });

  it('syncs a session as one growing document (update_mode append, async)', async () => {
    const { m, mock } = (open = await bootProvider(spec, { syncTurns: true }));
    m.memory.syncTurn('alice', 'sess-9', [
      { role: 'user', content: 'I moved to Porto' },
      { role: 'assistant', content: 'Noted.' },
    ]);
    m.memory.syncTurn('alice', 'sess-9', [{ role: 'user', content: 'My sister lives in Braga' }]);
    await m.memory.flush();
    const turns = req(mock, 'POST', `${BANK}/memories`);
    expect(turns[0]!.body).toEqual({
      items: [{ content: 'user: I moved to Porto\nassistant: Noted.', context: 'mercury conversation turn', document_id: 'mercury-session-sess-9', metadata: { source: 'mercury', kind: 'turn', session: 'sess-9' }, update_mode: 'append' }],
      async: true,
    });
    expect(turns).toHaveLength(2);
    expect((await open.p.recall('alice', 'Porto Braga', 5))[0]).toMatchObject({ id: 'mercury-session-sess-9', content: 'user: I moved to Porto\nassistant: Noted.\nuser: My sister lives in Braga' });
  });
});

describe('hindsight_reflect tool', () => {
  let open: BootedProvider | undefined;
  afterEach(async () => {
    await open?.close();
    open = undefined;
  });

  it('asks for approval by default (yellow) and reflects on the current user\'s bank with a scrubbed query', async () => {
    const { m, mock } = (open = await bootProvider(spec));
    const tool = m.tools.get('hindsight_reflect')!;
    expect(tool).toMatchObject({ toolset: 'memory', risk: 'moderate', source: 'plugin:memory-hindsight' });
    expect(effectiveToolState(tool, m.config)).toBe('yellow');

    await m.memory.remember('alice', 'Alice trains for the Lisbon marathon');
    await m.memory.flush();
    const out = await tool.execute({ query: `How is Alice's marathon training going? key ${SECRET}` }, toolCtx('alice'));
    expect(out.content).toBe('From memory: Alice trains for the Lisbon marathon');
    const [call] = req(mock, 'POST', `${BANK}/reflect`);
    expect(call!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call!.body).toMatchObject({ budget: 'low' });
    expect(call!.raw).not.toContain(SECRET);

    expect((await tool.execute({ query: 'Favourite chess opening?', budget: 'high' }, toolCtx('alice'))).content).toMatch(/^Hindsight abstained: /);
    expect(req(mock, 'POST', `${BANK}/reflect`)[1]!.body).toMatchObject({ budget: 'high' });
    expect((await tool.execute({ query: 'Anything about Dave?' }, toolCtx('dave'))).content).toBe('Hindsight has no memories for this user yet.');
  });

  it('sends nothing while Hindsight is not the active provider', async () => {
    const mock = await hindsightMock();
    process.env.HINDSIGHT_BASE_URL = mock.url;
    process.env.HINDSIGHT_API_KEY = KEY;
    const { m, close } = await makeMercury({ plugins: [PLUGIN], memory: { external: { allowPrivateNetworks: true } } });
    try {
      const out = await m.tools.get('hindsight_reflect')!.execute({ query: 'What do you know?' }, toolCtx('alice'));
      expect(out).toMatchObject({ isError: true });
      expect(out.content).toMatch(/not the active memory provider/);
      expect(mock.requests).toHaveLength(0);
    } finally {
      delete process.env.HINDSIGHT_BASE_URL;
      delete process.env.HINDSIGHT_API_KEY;
      await close();
      await mock.close();
    }
  });
});
