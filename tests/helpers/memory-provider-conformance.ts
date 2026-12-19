/**
 * Conformance kit for external memory provider plugins (v5.18.0, Phase 2).
 *
 *  - startMock(handler): a node:http server on 127.0.0.1 (random port) that records every request and
 *    answers through a per-provider handler reproducing that API's real request/response shapes; it
 *    can fail or delay the next answers.
 *  - runMemoryProviderConformance(spec): the behaviours every provider must pass against its mock,
 *    end to end through a real Mercury instance that loads the plugin from `spec.pluginPath`:
 *    remember -> recall -> forget by id -> forget by text, user isolation, error surfacing, timeout,
 *    id mapping (memory_provider_links), outbound redaction and dedup with local facts.
 */
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { fenceMemory, type MemoryProvider } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { makeMercury } from '../helpers.js';

export const SECRET = `sk-${'a1B2'.repeat(8)}`;
export const EMAIL = 'bob@example.com';

export interface RecordedRequest {
  method: string;
  /** Decoded path without the query string. */
  path: string;
  query: Record<string, string>;
  headers: IncomingHttpHeaders;
  /** Parsed JSON body (raw string if not JSON, undefined if empty). */
  body: unknown;
  raw: string;
  url: string;
}

export interface MockReply {
  status?: number;
  body?: unknown;
}

export type MockHandler = (req: RecordedRequest) => MockReply | Promise<MockReply>;

export interface MockServer {
  url: string;
  requests: RecordedRequest[];
  /** Answer the next `times` requests with `status` instead of calling the handler. */
  failNext(status: number, body?: unknown, times?: number): void;
  /** Delay the next `times` answers by `ms`. */
  delayNext(ms: number, times?: number): void;
  close(): Promise<void>;
}

export async function startMock(handler: MockHandler): Promise<MockServer> {
  const requests: RecordedRequest[] = [];
  const fails: MockReply[] = [];
  const delays: number[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      void (async () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const u = new URL(req.url ?? '/', 'http://127.0.0.1');
        let body: unknown;
        if (raw) {
          try {
            body = JSON.parse(raw);
          } catch {
            body = raw;
          }
        }
        const rec: RecordedRequest = { method: req.method ?? 'GET', path: decodeURIComponent(u.pathname), query: Object.fromEntries(u.searchParams), headers: req.headers, body, raw, url: req.url ?? '/' };
        requests.push(rec);
        const delay = delays.shift();
        if (delay) await new Promise((r) => setTimeout(r, delay));
        let reply: MockReply;
        try {
          reply = fails.shift() ?? (await handler(rec));
        } catch (err) {
          reply = { status: 500, body: { error: String(err) } };
        }
        if (res.destroyed) return;
        const status = reply.status ?? 200;
        if (reply.body === undefined) {
          res.writeHead(status).end();
          return;
        }
        res.writeHead(status, { 'content-type': 'application/json' }).end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
      })();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    failNext(status, body = { detail: 'mock failure' }, times = 1) {
      for (let i = 0; i < times; i++) fails.push({ status, body });
    },
    delayNext(ms, times = 1) {
      for (let i = 0; i < times; i++) delays.push(ms);
    },
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

/** Simple keyword match used by the mocks: any query word of 3+ letters occurs in the text. */
export function matches(text: string, query: string): boolean {
  const t = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3)
    .some((w) => t.includes(w));
}

export interface ConformanceSpec {
  /** Registered provider name (`memory.external.provider`). */
  provider: string;
  /** Absolute path of the plugin entry point (index.mjs). */
  pluginPath: string;
  /** A fresh mock with its own in-memory store. */
  createMock(): Promise<MockServer>;
  /** Env vars pointing the plugin at the mock (base URL, API key, ...). */
  env(mock: MockServer): Record<string, string>;
  /** The API key `env` sets: it must never show up in errors, events or request bodies. */
  apiKey: string;
  /** Whether the provider implements syncTurn (default true). */
  syncTurn?: boolean;
}

export interface BootedProvider {
  m: Mercury;
  mock: MockServer;
  p: MemoryProvider;
  close(): Promise<void>;
}

/** Start the mock and a Mercury instance that loads the plugin with it as the active provider. */
export async function bootProvider(spec: ConformanceSpec, external: Record<string, unknown> = {}, mock?: MockServer): Promise<BootedProvider> {
  const server = mock ?? (await spec.createMock());
  const saved = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(spec.env(server))) {
    saved.set(k, process.env[k]);
    process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const ctx = await makeMercury({
      plugins: [spec.pluginPath],
      memory: { external: { provider: spec.provider, allowPrivateNetworks: true, timeoutMs: 3000, retryDelayMs: 60_000, ...external } },
    });
    const load = ctx.m.plugins.find((pl) => pl.path === spec.pluginPath);
    if (load?.error) throw new Error(`plugin failed to load: ${load.error}`);
    const p = ctx.m.memory.activeProvider();
    if (!p || p.name !== spec.provider) throw new Error(`provider ${spec.provider} is not active`);
    return {
      m: ctx.m,
      mock: server,
      p,
      close: async () => {
        await ctx.close();
        restore();
        await server.close();
      },
    };
  } catch (err) {
    restore();
    await server.close();
    throw err;
  }
}

/** The behaviours every external memory provider plugin must pass against its mock. */
export function runMemoryProviderConformance(spec: ConformanceSpec): void {
  describe(`${spec.provider}: memory provider conformance`, () => {
    let open: BootedProvider | undefined;
    afterEach(async () => {
      await open?.close();
      open = undefined;
    });
    const boot = async (external: Record<string, unknown> = {}) => (open = await bootProvider(spec, external));
    const contents = (items: Array<{ content: string }>) => items.map((i) => i.content);

    it('loads, registers the provider and reports health ok', async () => {
      const { m } = await boot();
      expect(m.memory.providerStatus()).toMatchObject({ state: 'active', active: spec.provider });
      expect(await m.memory.providerHealth()).toMatchObject({ provider: spec.provider, ok: true, checked: true });
    });

    it('remember -> recall -> forget by id -> forget by text', async () => {
      const { m, p } = await boot();
      const fact = await m.memory.remember('alice', 'Alice drinks green tea every morning');
      await m.memory.flush();
      const link = m.memory.links.get(fact.id, spec.provider);
      expect(link?.externalId).toBeTruthy();
      expect(contents(await p.recall('alice', 'green tea', 5))).toContain('Alice drinks green tea every morning');

      // A provider-only memory (no local fact) comes back through Mercury's recall.
      await p.remember('alice', 'Alice was born in Lisbon', {});
      const merged = await m.memory.recall('alice', 'Lisbon');
      expect(merged.find((i) => i.content === 'Alice was born in Lisbon')?.source).toBe(spec.provider);

      expect(await m.memory.forget('alice', fact.id)).toBe(1);
      expect(m.memory.links.get(fact.id, spec.provider)).toBeUndefined();
      expect(m.memory.links.pendingCount(spec.provider)).toBe(0);
      expect(contents(await p.recall('alice', 'green tea', 5))).not.toContain('Alice drinks green tea every morning');

      await m.memory.forget('alice', 'Lisbon');
      expect(contents(await p.recall('alice', 'Lisbon', 5))).not.toContain('Alice was born in Lisbon');
      expect(m.memory.providerStatus().providers.find((s) => s.name === spec.provider)?.errors).toBe(0);
    });

    it('maps ids: recall reports the id remember returned (memory_provider_links)', async () => {
      const { m, p } = await boot();
      const fact = await m.memory.remember('alice', 'Alice keeps a vegetable garden');
      await m.memory.flush();
      const externalId = m.memory.links.get(fact.id, spec.provider)!.externalId;
      const hit = (await p.recall('alice', 'vegetable garden', 5)).find((i) => i.content === 'Alice keeps a vegetable garden');
      expect(hit?.id).toBe(externalId);
      expect(m.memory.links.byExternal(spec.provider, externalId, 'alice')?.factId).toBe(fact.id);
    });

    it('isolates users', async () => {
      const { m, p } = await boot();
      await m.memory.remember('alice', 'Alice plays the cello');
      await m.memory.remember('bob', 'Bob plays the trumpet');
      await m.memory.flush();
      expect(contents(await p.recall('bob', 'plays cello trumpet', 10))).toEqual(['Bob plays the trumpet']);
      expect(contents(await p.recall('alice', 'plays cello trumpet', 10))).toEqual(['Alice plays the cello']);
      await m.memory.forget('bob', 'plays');
      expect(contents(await p.recall('alice', 'plays cello', 10))).toEqual(['Alice plays the cello']);
    });

    it('surfaces HTTP errors as memory.provider.error without the API key, and retries the write once', async () => {
      const { m, mock } = await boot();
      const events: Array<Record<string, unknown>> = [];
      m.bus.on('memory.provider.error', (e) => void events.push(e.data as Record<string, unknown>));
      mock.failNext(500, { detail: `internal error, key ${spec.apiKey}` });
      const fact = await m.memory.remember('alice', 'Alice repairs old bicycles');
      await m.memory.flush();
      expect(events[0]).toMatchObject({ provider: spec.provider, op: 'write' });
      expect(String(events[0]!.message)).toMatch(/HTTP 500/);
      expect(m.memory.links.get(fact.id, spec.provider)?.externalId).toBeTruthy(); // the single retry worked

      mock.failNext(503, { detail: 'unavailable' }, 5);
      const hits = await m.memory.recall('alice', 'bicycles');
      expect(contents(hits)).toContain('Alice repairs old bicycles'); // local memory still answers
      expect(events.some((e) => e.op === 'recall' && /HTTP 503/.test(String(e.message)))).toBe(true);
      const health = await m.memory.providerHealth();
      expect(health?.ok).toBe(false);
      for (const e of events) expect(JSON.stringify(e)).not.toContain(spec.apiKey);
      expect(JSON.stringify(m.memory.providerStatus())).not.toContain(spec.apiKey);
    });

    it('times out a slow provider without blocking recall', async () => {
      const { m, mock } = await boot({ timeoutMs: 300 });
      await m.memory.remember('alice', 'Alice collects vinyl records');
      await m.memory.flush();
      const events: Array<Record<string, unknown>> = [];
      m.bus.on('memory.provider.error', (e) => void events.push(e.data as Record<string, unknown>));
      mock.delayNext(1500, 3);
      const started = Date.now();
      const hits = await m.memory.recall('alice', 'vinyl records');
      expect(Date.now() - started).toBeLessThan(1400);
      expect(contents(hits)).toContain('Alice collects vinyl records');
      expect(events.find((e) => e.op === 'recall')?.message).toMatch(/timed out/);
    });

    it('never sends secrets or PII (writes, recall queries, text forgets, synced turns) and sends no key in bodies', async () => {
      const { m, mock } = await boot({ syncTurns: true });
      await m.memory.remember('alice', `Alice's deploy key is ${SECRET}, mail ${EMAIL}`);
      await m.memory.recall('alice', `deploy key ${SECRET} ${EMAIL}`);
      await m.memory.forget('alice', `token ${SECRET}`);
      m.memory.syncTurn('alice', 'sess-1', [
        { role: 'user', content: `my key is ${SECRET}, write to ${EMAIL}` },
        { role: 'assistant', content: `${fenceMemory('- recalled: Alice once lived in Oslo')}\nNoted.` },
      ]);
      await m.memory.flush();
      expect(mock.requests.length).toBeGreaterThan(2);
      for (const r of mock.requests) {
        const seen = `${r.url}\n${r.raw}`;
        expect(seen).not.toContain(SECRET);
        expect(seen).not.toContain(EMAIL);
        expect(seen).not.toContain('Oslo');
        expect(seen).not.toContain(spec.apiKey);
      }
      if (spec.syncTurn !== false) expect(mock.requests.some((r) => r.raw.includes('Noted.'))).toBe(true);
    });

    it('dedups provider copies against local facts', async () => {
      const { m, p } = await boot();
      await m.memory.remember('alice', 'Alice speaks Portuguese fluently');
      await m.memory.flush();
      expect(contents(await p.recall('alice', 'Portuguese', 5))).toContain('Alice speaks Portuguese fluently');
      const hits = await m.memory.recall('alice', 'Portuguese');
      expect(hits.filter((i) => i.content === 'Alice speaks Portuguese fluently')).toHaveLength(1);
    });
  });
}
