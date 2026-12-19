/**
 * Shared scaffolding for external memory provider plugins (v5.18.0, Phase 2):
 *  - the dependency-free HTTP helper plugins get as `api.createHttpClient` (memory/http.ts): URL and
 *    query building, JSON bodies, auth headers, timeout, errors with status + a short key-free excerpt
 *  - tool default states (`Tool.defaultState`): a plugin tool can start YELLOW (approval required)
 *  - the conformance kit (tests/helpers/memory-provider-conformance.ts) run against a reference plugin
 * Offline: a node:http mock on 127.0.0.1.
 */
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApprovalService,
  ConfigSchema,
  EventBus,
  MercuryError,
  PolicyEngine,
  ProviderHttpError,
  ToolExecutor,
  ToolRegistry,
  createGuardedFetch,
  createProviderHttpClientFactory,
  defaultToolState,
  defineTool,
  effectiveToolState,
  type MercuryConfig,
  type Principal,
  type ToolContext,
  type ToolServices,
} from '@mercury/core';
import { parseArgs, toolsCmd } from '@mercury/cli';
import { makeMercury } from './helpers.js';
import { SECRET, matches, runMemoryProviderConformance, startMock, type MockServer } from './helpers/memory-provider-conformance.js';

const KEY = 'ref-key-0123456789abcdef';
const cfg = (ext: Record<string, unknown> = {}): MercuryConfig => ConfigSchema.parse({ memory: { external: { allowPrivateNetworks: true, ...ext } } });

describe('provider HTTP helper (api.createHttpClient)', () => {
  let mock: MockServer | undefined;
  afterEach(async () => {
    await mock?.close();
    mock = undefined;
  });

  it('joins base URL, path and query, sends JSON with the auth headers and parses JSON', async () => {
    mock = await startMock(() => ({ body: { ok: true, n: 2 } }));
    const http = createProviderHttpClientFactory(createGuardedFetch(cfg()))({ name: 'demo', baseUrl: `${mock.url}/api/`, headers: { 'x-api-key': KEY } });
    expect(await http.request('post', '/v1/items', { body: { text: 'hi' }, query: { user: 'u 1', skip: undefined, limit: 3 } })).toEqual({ ok: true, n: 2 });
    const r = mock.requests[0]!;
    expect(r).toMatchObject({ method: 'POST', path: '/api/v1/items', query: { user: 'u 1', limit: '3' }, body: { text: 'hi' } });
    expect(r.headers['x-api-key']).toBe(KEY);
    expect(r.headers['content-type']).toBe('application/json');
    expect(r.headers.accept).toBe('application/json');
    expect(http.baseUrl).toBe(`${mock.url}/api`);
  });

  it('returns undefined for empty answers, raw text for non-JSON, and undefined for allowed statuses', async () => {
    const replies = [{ status: 204 }, { body: 'plain text' }, { status: 404, body: { detail: 'Not found' } }];
    mock = await startMock(() => replies.shift()!);
    const http = createProviderHttpClientFactory(createGuardedFetch(cfg()))({ name: 'demo', baseUrl: mock.url });
    expect(await http.request('DELETE', '/x')).toBeUndefined();
    expect(await http.request('GET', 'y')).toBe('plain text');
    expect(await http.request('GET', '/z', { allowStatus: [404] })).toBeUndefined();
    expect(mock.requests[0]!.headers['content-type']).toBeUndefined();
    expect(mock.requests[1]!.path).toBe('/y');
  });

  it('throws ProviderHttpError with status and a short excerpt that never contains the key or secrets', async () => {
    mock = await startMock(() => ({ status: 401, body: { detail: `bad key ${KEY} (also ${SECRET}) ${'x'.repeat(400)}` } }));
    const http = createProviderHttpClientFactory(createGuardedFetch(cfg()))({ name: 'demo', baseUrl: mock.url, headers: { authorization: `Token ${KEY}` } });
    const err = (await http.request('POST', '/v1/add?user=a', { body: {} }).catch((e: unknown) => e)) as ProviderHttpError;
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect(err).toBeInstanceOf(MercuryError);
    expect(err).toMatchObject({ code: 'provider_http', upstreamStatus: 401 });
    expect(err.message).toMatch(/^demo POST \/v1\/add\?user=a -> HTTP 401: \{"detail":"bad key \[REDACTED\]/);
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain(SECRET);
    expect(err.message.length).toBeLessThan(300);
    expect(err.message.endsWith('...')).toBe(true);
  });

  it('times out, honours an abort signal and reports an unreachable host without the key', async () => {
    mock = await startMock(async () => {
      await new Promise((r) => setTimeout(r, 1500));
      return { body: {} };
    });
    const make = createProviderHttpClientFactory(createGuardedFetch(cfg()));
    const http = make({ name: 'demo', baseUrl: mock.url, timeoutMs: 200, headers: { 'x-api-key': KEY } });
    await expect(http.request('GET', '/slow')).rejects.toMatchObject({ code: 'provider_unreachable', message: 'demo GET /slow failed: timed out after 200 ms' });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);
    await expect(make({ name: 'demo', baseUrl: mock.url }).request('GET', '/slow', { signal: ac.signal })).rejects.toThrow(/demo GET \/slow failed: aborted/);
    const closed = await startMock(() => ({}));
    const url = closed.url;
    await closed.close();
    const err = (await make({ name: 'demo', baseUrl: url, headers: { 'x-api-key': KEY } }).request('GET', '/h').catch((e: unknown) => e)) as MercuryError;
    expect(err).toMatchObject({ code: 'provider_unreachable' });
    expect(err.message).toMatch(/^demo GET \/h failed: /);
    expect(err.message).not.toContain(KEY);
  });

  it('keeps the egress guard: private addresses (with a hint) and memory.external.allowedHosts', async () => {
    const guarded = createProviderHttpClientFactory(createGuardedFetch(cfg({ allowPrivateNetworks: false })));
    const err = (await guarded({ name: 'demo', baseUrl: 'http://127.0.0.1:9' }).request('GET', '/health').catch((e: unknown) => e)) as MercuryError;
    expect(err).toMatchObject({ code: 'ssrf_blocked' });
    expect(err.message).toMatch(/^demo GET \/health: .*allowPrivateNetworks/);
    const listed = createProviderHttpClientFactory(createGuardedFetch(cfg({ allowedHosts: ['api.mem0.ai'] })));
    await expect(listed({ name: 'demo', baseUrl: 'https://evil.example.org' }).request('GET', '/')).rejects.toMatchObject({ code: 'ssrf_blocked' });
  });
});

describe('tool default states (Tool.defaultState)', () => {
  const principal: Principal = { userId: 'user-1', username: 'user', role: 'user', kind: 'user', scopes: ['*'] };
  const yellowTool = (ran: { value: boolean }) =>
    defineTool({
      name: 'plugin_reflect',
      description: 'plugin tool, approval by default',
      toolset: 'memory',
      risk: 'moderate',
      defaultState: 'yellow',
      parameters: { type: 'object', properties: { q: { type: 'string' } } },
      async execute() {
        ran.value = true;
        return { content: 'ok' };
      },
    });

  it('uses the tool default when no override is set; the built-in RED defaults still win', () => {
    expect(defaultToolState({ name: 'x', toolset: 'memory', defaultState: 'yellow' })).toBe('yellow');
    expect(defaultToolState({ name: 'x', toolset: 'memory', defaultState: 'red' })).toBe('red');
    expect(defaultToolState({ name: 'x', toolset: 'memory' })).toBe('green');
    expect(defaultToolState({ name: 'x', toolset: 'exec', defaultState: 'green' })).toBe('red');
    expect(defaultToolState({ name: 'delete_file', toolset: 'files', defaultState: 'green' })).toBe('red');
    const over = ConfigSchema.parse({ tools: { approvals: { toolStates: { x: 'green' } } } });
    expect(effectiveToolState({ name: 'x', toolset: 'memory', defaultState: 'yellow' }, over)).toBe('green');
  });

  it('a default-yellow tool asks for approval; an admin green override runs it without a prompt', async () => {
    for (const [states, expectAsk] of [[{}, 1], [{ plugin_reflect: 'green' }, 0]] as const) {
      const config = ConfigSchema.parse({ tools: { approvals: { toolStates: states } } });
      const bus = new EventBus();
      const registry = new ToolRegistry(config);
      const executor = new ToolExecutor(config, registry, new PolicyEngine(), bus, undefined, undefined, undefined);
      const approvals = new ApprovalService(bus);
      let asked = 0;
      approvals.setHandler('cli', async () => {
        asked++;
        return true;
      });
      const ran = { value: false };
      registry.register(yellowTool(ran));
      const ctx: ToolContext = {
        principal,
        runId: 'run-1',
        platform: 'cli',
        workdir: '/tmp',
        depth: 0,
        services: {} as unknown as ToolServices,
        emit: () => {},
        requestApproval: (req) => approvals.request(req, { userId: 'user-1', platform: 'cli' }),
        approvalAnswerable: () => approvals.isAnswerable('cli'),
      };
      const res = await executor.execute({ id: 'c1', name: 'plugin_reflect', arguments: { q: 'a' } }, ctx, { untrustedSeen: false, userRequest: 'reflect' });
      expect(res.ok).toBe(true);
      expect(ran.value).toBe(true);
      expect(asked).toBe(expectAsk);
    }
  });
});

describe('reference plugin through Mercury', () => {
  const pluginPath = join(process.cwd(), 'tests', 'fixtures', 'memory-reference-plugin.mjs');

  it('gets api.createHttpClient, and its default-yellow tool shows in mercury tools state/list', async () => {
    process.env.REF_MEMORY_URL = 'http://127.0.0.1:9';
    const { m, dir, close } = await makeMercury({ plugins: [pluginPath] });
    try {
      (m as { configFile?: string }).configFile = join(dir, 'config.yaml');
      expect(m.plugins.find((p) => p.path === pluginPath)?.error).toBeUndefined();
      expect(m.memory.providerNames()).toContain('reference');
      const tool = m.tools.get('reference_reflect')!;
      expect(effectiveToolState(tool, m.config)).toBe('yellow');
      const lines: string[] = [];
      const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
      try {
        await toolsCmd(m, parseArgs(['tools', 'state', 'reference_reflect']));
        await toolsCmd(m, parseArgs(['tools', 'list', '--toolset', 'memory']));
        await toolsCmd(m, parseArgs(['tools', 'state', 'reference_reflect', 'green']));
        await toolsCmd(m, parseArgs(['tools', 'state', 'reference_reflect', 'yellow']));
      } finally {
        spy.mockRestore();
      }
      expect(lines[0]).toBe('reference_reflect: yellow (default)');
      expect(lines[1]).toMatch(/\(yellow\)\s+reference_reflect/);
      expect(lines[2]).toBe('tool reference_reflect set to green (saved to config)');
      expect(lines[3]).toBe('tool reference_reflect set to yellow (default) (saved to config)');
      expect(m.config.tools.approvals.toolStates.reference_reflect).toBeUndefined();
    } finally {
      delete process.env.REF_MEMORY_URL;
      await close();
    }
  });
});

/** In-memory REST backend for the reference plugin (items scoped by `user`). */
function referenceMock(): Promise<MockServer> {
  const items = new Map<string, { id: string; user: string; text: string }>();
  let n = 0;
  return startMock((r) => {
    if (r.headers.authorization !== `Bearer ${KEY}`) return { status: 401, body: { error: 'unauthorized' } };
    const b = (r.body ?? {}) as { user?: string; text?: string; q?: string; limit?: number };
    if (r.method === 'GET' && r.path === '/health') return { body: { status: 'ok' } };
    if (r.method === 'POST' && r.path === '/items') {
      const id = `item-${++n}`;
      items.set(id, { id, user: b.user!, text: b.text! });
      return { status: 201, body: { id } };
    }
    if (r.method === 'POST' && r.path === '/search') {
      const hits = [...items.values()].filter((i) => i.user === b.user && matches(i.text, b.q ?? ''));
      return { body: { items: hits.slice(0, b.limit ?? 10).map((i, idx) => ({ id: i.id, text: i.text, score: 1 - idx / 10 })) } };
    }
    if (r.method === 'DELETE' && r.path.startsWith('/items/')) {
      const it = items.get(r.path.slice('/items/'.length));
      if (!it || it.user !== r.query.user) return { status: 404, body: { error: 'not found' } };
      items.delete(it.id);
      return { status: 204 };
    }
    if (r.method === 'POST' && r.path === '/forget') {
      for (const i of [...items.values()]) if (i.user === b.user && i.text.toLowerCase().includes((b.text ?? '').toLowerCase())) items.delete(i.id);
      return { body: { ok: true } };
    }
    if (r.method === 'POST' && r.path === '/turns') return { body: { ok: true } };
    return { status: 404, body: { error: `no route ${r.method} ${r.path}` } };
  });
}

runMemoryProviderConformance({
  provider: 'reference',
  pluginPath: join(process.cwd(), 'tests', 'fixtures', 'memory-reference-plugin.mjs'),
  createMock: referenceMock,
  env: (mock) => ({ REF_MEMORY_URL: mock.url, REF_MEMORY_KEY: KEY }),
  apiKey: KEY,
});
