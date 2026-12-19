/**
 * External memory providers (v5.18.0, Phase 1): the memory layer between Mercury and a registered
 * MemoryProvider. Offline: providers are in-process fakes, the guarded fetch gets an injected fetcher.
 *
 * Covers outbound redaction, delete propagation (links, prune, pending deletes), error surfacing,
 * merge/dedup/cap, write/recall context, timeouts + the single retry, one-active-provider selection,
 * health/status, governed audit, prefetch + turn sync + context fencing, and egress control.
 */
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createGuardedFetch,
  externalIdOf,
  fenceMemory,
  mergeRecall,
  redactOutbound,
  stripMemoryFences,
  type MemoryItem,
  type MemoryProvider,
  type MercuryConfig,
} from '@mercury/core';
import { makeMercury, tempDir } from './helpers.js';

const SECRET = `sk-${'a1B2'.repeat(8)}`;

interface Calls {
  remember: Array<{ userId: string; content: string; meta?: Record<string, unknown> }>;
  recall: Array<{ userId: string; query: string; k: number; opts?: Record<string, unknown> }>;
  forget: Array<{ userId: string; id: string; opts?: Record<string, unknown> }>;
  sync: Array<{ userId: string; sessionId: string; messages: Array<{ role: string; content: string }> }>;
  health: number;
}

/** A provider double recording every call; `remember` returns `ext-<n>` like a real provider id. */
function fake(name = 'fake', over: Partial<MemoryProvider> = {}): { p: MemoryProvider; calls: Calls } {
  const calls: Calls = { remember: [], recall: [], forget: [], sync: [], health: 0 };
  const p: MemoryProvider = {
    name,
    async remember(userId, content, meta) {
      calls.remember.push({ userId, content, meta });
      return `ext-${calls.remember.length}`;
    },
    async recall(userId, query, k, opts) {
      calls.recall.push({ userId, query, k, opts });
      return [];
    },
    async forget(userId, id, opts) {
      calls.forget.push({ userId, id, opts });
    },
    async syncTurn(userId, sessionId, messages) {
      calls.sync.push({ userId, sessionId, messages });
    },
    async health() {
      calls.health++;
      return { ok: true, detail: 'fine' };
    },
    ...over,
  };
  return { p, calls };
}

const withProvider = (extra: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) =>
  makeMercury({ memory: { external: { provider: 'fake', ...extra } }, ...rest });

describe('outbound redaction helpers', () => {
  it('always scrubs secrets and URL credentials, PII only when asked', () => {
    const text = `key ${SECRET} mail bob@example.com url https://alice:hunter2pass@db.example.com/x?access_token=abc123&ok=1`;
    const r = redactOutbound(text, { pii: true });
    expect(r.text).not.toContain(SECRET);
    expect(r.text).toContain('[REDACTED:openai_key]');
    expect(r.text).not.toContain('hunter2pass');
    expect(r.text).toContain('https://[REDACTED]@db.example.com');
    expect(r.text).not.toContain('abc123');
    expect(r.text).toContain('access_token=[REDACTED]&ok=1');
    expect(r.text).not.toContain('bob@example.com');
    expect(r.redactions).toBeGreaterThanOrEqual(4);
    const noPii = redactOutbound(text, { pii: false });
    expect(noPii.text).toContain('bob@example.com');
    expect(noPii.text).not.toContain(SECRET);
    expect(redactOutbound('nothing to see', { pii: true })).toEqual({ text: 'nothing to see', redactions: 0 });
  });

  it('fences recalled memory and strips it again', () => {
    const fenced = fenceMemory('- (fact) the sky is blue');
    expect(fenced.startsWith('<memory-context>')).toBe(true);
    expect(stripMemoryFences(`before\n${fenced}\nafter`)).toBe('before\n\nafter');
    expect(stripMemoryFences('stray </memory-context> tag')).toBe('stray  tag');
  });

  it('reads the provider id from remember() results', () => {
    expect(externalIdOf('abc')).toBe('abc');
    expect(externalIdOf({ id: 'x1' })).toBe('x1');
    expect(externalIdOf(undefined)).toBeUndefined();
    expect(externalIdOf('  ')).toBeUndefined();
    expect(externalIdOf({ id: 3 })).toBeUndefined();
  });
});

describe('mergeRecall', () => {
  const own: MemoryItem[] = [
    { id: 'f1', content: 'The sky is blue', score: 0.02 },
    { id: 'f2', content: 'Tea is green', score: 0.01 },
  ];

  it('dedupes provider hits against local facts and each other (normalised content)', () => {
    const ext: MemoryItem[] = [
      { id: 'e1', content: 'the sky is BLUE!', score: 90 },
      { id: 'e2', content: 'Coffee is black', score: 80 },
      { id: 'e3', content: 'coffee is black', score: 10 },
    ];
    const out = mergeRecall(own, [ext], 10, 10);
    expect(out.map((i) => i.id)).toEqual(['f1', 'e2', 'f2']);
    expect(out[0]!.score).toBe(1);
  });

  it('admits at most maxExternal provider hits and caps at k', () => {
    const ext: MemoryItem[] = Array.from({ length: 6 }, (_, i) => ({ id: `e${i}`, content: `external ${i}`, score: 100 - i }));
    const merged = mergeRecall(own, [ext], 10, 3);
    expect(merged.filter((i) => i.id?.startsWith('e'))).toHaveLength(3);
    expect(merged).toHaveLength(5);
    expect(mergeRecall(own, [ext], 2, 3)).toHaveLength(2);
    expect(mergeRecall(own, [ext], 10, 0).map((i) => i.id)).toEqual(['f1', 'f2']);
  });

  it('normalises sources without usable scores by rank and drops linked local copies', () => {
    const ext: MemoryItem[] = [{ id: 'e1', content: 'copy of f2 with other wording' }, { id: 'e2', content: 'something new' }, { content: '' }];
    const out = mergeRecall(own, [ext], 10, 10, (i) => i.id === 'e1');
    expect(out.map((i) => i.id)).toEqual(['f1', 'e2', 'f2']);
  });
});

describe('memory manager with an external provider', () => {
  it('redacts every outbound write and recall even with governance off; local storage is unchanged', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const content = `key ${SECRET} mail bob@example.com url https://alice:hunter2pass@db.example.com/?token=abc123`;
      const f = await m.memory.remember('u1', content, { tags: ['bob@example.com'], source: `chat ${SECRET}` });
      await m.memory.flush();
      expect(m.memory.facts.get(f.id)?.content).toBe(content);
      const sent = calls.remember[0]!;
      for (const leak of [SECRET, 'bob@example.com', 'hunter2pass', 'abc123']) expect(sent.content).not.toContain(leak);
      expect(sent.content).toContain('[REDACTED_EMAIL]');
      expect(sent.meta?.tags).toEqual(['[REDACTED_EMAIL]']);
      expect(String(sent.meta?.source)).not.toContain(SECRET);

      await m.memory.recall('u1', `what was the key ${SECRET} of bob@example.com`);
      expect(calls.recall[0]!.query).not.toContain(SECRET);
      expect(calls.recall[0]!.query).not.toContain('bob@example.com');
    } finally {
      await close();
    }
  });

  it('keeps PII when memory.external.redactPii is false, but still scrubs secrets', async () => {
    const { m, close } = await withProvider({ redactPii: false });
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      await m.memory.remember('u1', `mail bob@example.com key ${SECRET}`);
      await m.memory.flush();
      expect(calls.remember[0]!.content).toContain('bob@example.com');
      expect(calls.remember[0]!.content).not.toContain(SECRET);
    } finally {
      await close();
    }
  });

  it('passes write and recall context (namespace, scope, tags, source, factId, sessionId, signal)', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', 'Prefers dark roast', { kind: 'preference', namespace: 'work', scope: 'proj', tags: ['coffee'], source: 'chat' });
      await m.memory.flush();
      const meta = calls.remember[0]!.meta!;
      expect(meta).toMatchObject({ kind: 'preference', namespace: 'work', scope: 'proj', tags: ['coffee'], source: 'chat', factId: f.id });
      expect(meta.signal).toBeInstanceOf(AbortSignal);
      await m.memory.recall('u1', 'roast', 4, 'proj', { namespace: 'work', sessionId: 's1' });
      const r = calls.recall[0]!;
      expect(r.k).toBe(4);
      expect(r.opts).toMatchObject({ namespace: 'work', scope: 'proj', sessionId: 's1' });
      expect(r.opts?.signal).toBeInstanceOf(AbortSignal);
    } finally {
      await close();
    }
  });

  it('never contacts a provider that is not selected (none / unknown name / another provider)', async () => {
    const { m, close } = await makeMercury();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      m.memory.syncTurn('u1', 's1', [{ role: 'user', content: 'hi' }]);
      const f = await m.memory.remember('u1', 'The sky is blue');
      await m.memory.recall('u1', 'sky');
      await m.memory.buildContext('u1', 's1', 'sky');
      await m.memory.forget('u1', f.id);
      await m.memory.forget('u1', 'sky');
      expect(await m.memory.providerHealth()).toBeUndefined();
      await m.memory.flush();
      expect(calls).toEqual({ remember: [], recall: [], forget: [], sync: [], health: 0 });
      expect(m.memory.providerStatus()).toMatchObject({ configured: 'none', active: null, state: 'off' });

      m.config.memory.external.provider = 'mem0';
      await m.memory.remember('u1', 'Tea is green');
      await m.memory.flush();
      expect(calls.remember).toHaveLength(0);
      expect(m.memory.providerStatus().state).toBe('missing');

      const other = fake('other');
      m.memory.addProvider(other.p);
      m.config.memory.external.provider = 'OTHER';
      await m.memory.remember('u1', 'Milk is white');
      await m.memory.flush();
      expect(calls.remember).toHaveLength(0);
      expect(other.calls.remember).toHaveLength(1);
      expect(m.memory.providerStatus().providers.map((x) => [x.name, x.active])).toEqual([['fake', false], ['other', true]]);
    } finally {
      await close();
    }
  });

  it('still supports legacy providers (remember/recall only, remember returns void)', async () => {
    const { m, close } = await withProvider();
    try {
      const seen: string[] = [];
      m.memory.addProvider({
        name: 'fake',
        async remember(_u, content) {
          seen.push(content);
        },
        async recall() {
          return [{ content: 'Legacy hit', score: 0.5 }];
        },
      });
      const f = await m.memory.remember('u1', 'Legacy write');
      await m.memory.flush();
      expect(seen).toEqual(['Legacy write']);
      expect(m.memory.links.forFact(f.id)).toEqual([]);
      const hits = await m.memory.recall('u1', 'legacy');
      expect(hits.some((h) => h.content === 'Legacy hit' && h.source === 'fake')).toBe(true);
      expect(await m.memory.forget('u1', f.id)).toBe(1);
      expect(m.memory.providerStatus().providers[0]!.capabilities).toEqual({ forget: false, health: false, syncTurn: false });
      expect(await m.memory.providerHealth()).toEqual({ provider: 'fake', ok: true, checked: false });
    } finally {
      await close();
    }
  });

  it('surfaces provider errors as a bus event, a warning and a counter (never thrown, redacted)', async () => {
    const { m, close } = await withProvider({ retryQueueMax: 0 });
    try {
      const { p } = fake('fake', {
        async remember() {
          throw new Error(`upstream rejected key ${SECRET}`);
        },
        async recall() {
          throw new Error('recall down');
        },
      });
      m.memory.addProvider(p);
      const events: Array<Record<string, unknown>> = [];
      m.bus.on('memory.provider.error', (e) => void events.push(e.data as Record<string, unknown>));
      const warn = vi.spyOn(m.memory.logger!, 'warn');
      await m.memory.remember('u1', 'The sky is blue');
      await m.memory.flush();
      const hits = await m.memory.recall('u1', 'sky');
      expect(hits.some((h) => h.content === 'The sky is blue')).toBe(true);
      expect(events.map((e) => e.op)).toEqual(['write', 'write', 'recall']);
      expect(events[0]).toMatchObject({ provider: 'fake', op: 'write' });
      expect(String(events[0]!.message)).not.toContain(SECRET);
      expect(warn).toHaveBeenCalledWith('memory provider error', expect.objectContaining({ provider: 'fake', op: 'recall' }));
      const st = m.memory.providerStatus().providers[0]!;
      expect(st.errors).toBe(3);
      expect(st.dropped).toBe(1);
      expect(st.lastOp).toBe('recall');
      expect(st.lastError).toContain('recall down');
    } finally {
      await close();
    }
  });

  it('caps provider hits with maxRecall and does not duplicate local facts', async () => {
    const { m, close } = await withProvider({ maxRecall: 2 });
    try {
      const { p } = fake('fake', {
        async recall() {
          return [
            { id: 'x0', content: 'the sky is blue', score: 9 },
            { id: 'x1', content: 'Sky fact one', score: 8 },
            { id: 'x2', content: 'Sky fact two', score: 7 },
            { id: 'x3', content: 'Sky fact three', score: 6 },
          ];
        },
      });
      m.memory.addProvider(p);
      await m.memory.remember('u1', 'The sky is blue');
      const hits = await m.memory.recall('u1', 'sky', 10);
      expect(hits.filter((h) => /sky is blue/i.test(h.content))).toHaveLength(1);
      expect(hits.filter((h) => h.source === 'fake')).toHaveLength(2);
      m.config.memory.external.maxRecall = 0;
      expect((await m.memory.recall('u1', 'sky', 10)).every((h) => h.source !== 'fake')).toBe(true);
    } finally {
      await close();
    }
  });

  it('does not block on a hanging provider: writes are background, recalls time out', async () => {
    const { m, close } = await withProvider({ timeoutMs: 100, retryQueueMax: 0 });
    try {
      let aborted = 0;
      const hang = (signal?: AbortSignal) =>
        new Promise<never>(() => {
          signal?.addEventListener('abort', () => aborted++);
        });
      m.memory.addProvider({ name: 'fake', remember: (_u, _c, meta) => hang(meta?.signal), recall: (_u, _q, _k, opts) => hang(opts?.signal) });
      const t0 = Date.now();
      await m.memory.remember('u1', 'The sky is blue');
      expect(Date.now() - t0).toBeLessThan(80);
      const hits = await m.memory.recall('u1', 'sky');
      expect(hits).toHaveLength(1);
      expect(Date.now() - t0).toBeLessThan(2000);
      await m.memory.flush();
      expect(aborted).toBe(2);
      expect(m.memory.providerStatus().providers[0]!.lastError).toMatch(/timed out after 100 ms/);
    } finally {
      await close();
    }
  });

  it('retries a failed write once (then links it); a full queue drops and counts', async () => {
    const { m, close } = await withProvider({ retryDelayMs: 0 });
    try {
      let n = 0;
      const { p } = fake('fake', {
        async remember() {
          n++;
          if (n === 1) throw new Error('flaky');
          return { id: 'ok-1' };
        },
      });
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', 'The sky is blue');
      await m.memory.flush();
      expect(n).toBe(2);
      expect(m.memory.links.get(f.id, 'fake')?.externalId).toBe('ok-1');
      expect(m.memory.providerStatus().providers[0]).toMatchObject({ errors: 1, dropped: 0, links: 1 });

      m.config.memory.external.retryQueueMax = 0;
      n = 0;
      await m.memory.remember('u1', 'Tea is green');
      await m.memory.flush();
      expect(n).toBe(1);
      expect(m.memory.providerStatus().providers[0]!.dropped).toBe(1);
    } finally {
      await close();
    }
  });

  it('drops a queued retry when the provider was deselected meanwhile', async () => {
    const { m, close } = await withProvider({ retryDelayMs: 60_000 });
    try {
      let n = 0;
      m.memory.addProvider({
        name: 'fake',
        async remember() {
          n++;
          throw new Error('down');
        },
        async recall() {
          return [];
        },
      });
      await m.memory.remember('u1', 'The sky is blue');
      m.config.memory.external.provider = 'none';
      await m.memory.flush();
      expect(n).toBe(1);
      expect(m.memory.providerStatus().providers[0]!.dropped).toBe(1);
    } finally {
      await close();
    }
  });

  it('propagates deletes by id and by text, and removes the links', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', 'The sky is blue');
      await m.memory.flush();
      expect(m.memory.links.get(f.id, 'fake')).toMatchObject({ externalId: 'ext-1', userId: 'u1' });
      expect(await m.memory.forget('u1', f.id)).toBe(1);
      expect(calls.forget).toHaveLength(1);
      expect(calls.forget[0]).toMatchObject({ userId: 'u1', id: 'ext-1', opts: { match: 'id' } });
      expect(m.memory.links.forFact(f.id)).toEqual([]);

      const g = await m.memory.remember('u1', 'I like green tea');
      await m.memory.flush();
      calls.forget.length = 0;
      expect(await m.memory.forget('u1', 'green tea')).toBe(1);
      expect(calls.forget.map((c) => [c.id, c.opts?.match])).toEqual([
        ['ext-2', 'id'],
        ['green tea', 'text'],
      ]);
      expect(m.memory.links.forFact(g.id)).toEqual([]);
    } finally {
      await close();
    }
  });

  it('removes the provider copy of a fact deleted while its write was still in flight', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake('fake', {
        async remember() {
          await new Promise((r) => setTimeout(r, 30));
          return 'late-1';
        },
      });
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', 'The sky is blue');
      await m.memory.forget('u1', f.id);
      expect(calls.forget).toHaveLength(0);
      await m.memory.flush();
      expect(calls.forget.map((c) => c.id)).toEqual(['late-1']);
      expect(m.memory.links.count('fake')).toBe(0);
    } finally {
      await close();
    }
  });

  it('propagates governed retention pruning to the provider', async () => {
    const { m, close } = await withProvider({}, { memory: { external: { provider: 'fake' }, governance: { mode: 'soft' }, retention: { maxItemsPerNamespace: 2 } } });
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const ids: string[] = [];
      for (const c of ['Fact one', 'Fact two', 'Fact three']) {
        ids.push((await m.memory.remember('u1', c)).id);
        await m.memory.flush();
      }
      const gone = ids.filter((id) => !m.memory.facts.get(id));
      expect(gone).toHaveLength(1);
      const extOfGone = `ext-${ids.indexOf(gone[0]!) + 1}`;
      expect(calls.forget.map((c) => c.id)).toEqual([extOfGone]);
      expect(m.memory.links.count('fake')).toBe(2);
    } finally {
      await close();
    }
  });

  it('keeps failed or deselected deletes pending and retries them', async () => {
    const { m, close } = await withProvider();
    try {
      let failing = true;
      const { p, calls } = fake('fake', {
        async forget(userId, id, opts) {
          if (failing) throw new Error('provider offline');
          calls.forget.push({ userId, id, opts });
        },
      });
      m.memory.addProvider(p);
      const a = await m.memory.remember('u1', 'Fact alpha');
      const b = await m.memory.remember('u1', 'Fact beta');
      await m.memory.flush();
      await m.memory.forget('u1', a.id);
      m.config.memory.external.provider = 'none';
      await m.memory.forget('u1', b.id);
      m.config.memory.external.provider = 'fake';
      expect(m.memory.providerStatus().providers[0]!.pendingDeletes).toBe(2);
      // Deleted facts never come back through the provider either.
      expect(await m.memory.recall('u1', 'fact')).toEqual([]);

      failing = false;
      expect(await m.memory.retryPendingDeletes()).toBe(2);
      expect(calls.forget.map((c) => c.id).sort()).toEqual(['ext-1', 'ext-2']);
      expect(m.memory.providerStatus().providers[0]).toMatchObject({ pendingDeletes: 0, links: 0 });
    } finally {
      await close();
    }
  });

  it('hides provider copies of deleted local facts from recall', async () => {
    const { m, close } = await withProvider();
    try {
      const { p } = fake('fake', {
        async forget() {
          throw new Error('offline');
        },
        async recall() {
          return [{ id: 'ext-1', content: 'Stale provider copy', score: 1 }, { id: 'zzz', content: 'Provider only memory', score: 0.5 }];
        },
      });
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', 'Original wording of the fact');
      await m.memory.flush();
      await m.memory.forget('u1', f.id);
      const hits = await m.memory.recall('u1', 'memory');
      expect(hits.map((h) => h.content)).toEqual(['Provider only memory']);
    } finally {
      await close();
    }
  });

  it('reports status and health of the active provider only', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      const other = fake('other');
      m.memory.addProvider(p);
      m.memory.addProvider(other.p);
      const h = await m.memory.providerHealth();
      expect(h).toMatchObject({ provider: 'fake', ok: true, checked: true, detail: 'fine' });
      expect(typeof h?.latencyMs).toBe('number');
      expect(calls.health).toBe(1);
      expect(other.calls.health).toBe(0);
      const st = m.memory.providerStatus();
      expect(st).toMatchObject({ configured: 'fake', active: 'fake', state: 'active', queue: 0 });
      expect(st.settings).toEqual({ redactPii: true, maxRecall: 3, timeoutMs: 5000, prefetch: true, syncTurns: false });
      expect(st.providers[0]!.capabilities).toEqual({ forget: true, health: true, syncTurn: true });

      m.memory.addProvider({ ...fake('sick').p, health: async () => ({ ok: false, detail: `bad key ${SECRET}` }) });
      m.config.memory.external.provider = 'sick';
      const sick = await m.memory.providerHealth();
      expect(sick?.ok).toBe(false);
      expect(sick?.detail).not.toContain(SECRET);
      expect(m.memory.providerStatus().providers.find((x) => x.name === 'sick')?.errors).toBe(1);
    } finally {
      await close();
    }
  });

  it('records provider traffic in the governed audit ledger', async () => {
    const { m, close } = await withProvider({}, { memory: { external: { provider: 'fake' }, governance: { mode: 'soft' } } });
    try {
      const { p } = fake();
      m.memory.addProvider(p);
      const f = await m.memory.remember('u1', `my key is ${SECRET}`);
      await m.memory.flush();
      await m.memory.recall('u1', 'key');
      await m.memory.forget('u1', f.id);
      const entries = m.memory.auditLog({ limit: 100 }).entries;
      const write = entries.find((e) => e.action === 'provider.write');
      expect(write).toMatchObject({ decision: 'redact', target: f.id });
      expect(write!.redactions).toBeGreaterThan(0);
      expect(entries.some((e) => e.action === 'provider.recall')).toBe(true);
      expect(entries.some((e) => e.action === 'provider.forget' && e.target === f.id)).toBe(true);
    } finally {
      await close();
    }
  });

  it('fences recalled memory and runs provider context engines only for the active provider (prefetch)', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const own = vi.fn(async ({ query }: { query: string }) => `PREFETCHED for ${query}`);
      const stranger = vi.fn(async () => 'FROM OTHER PROVIDER');
      const plain = vi.fn(async () => 'PLAIN ENGINE');
      m.memory.addContextEngine({ name: 'fake-prefetch', provider: 'fake', contribute: own });
      m.memory.addContextEngine({ name: 'other-prefetch', provider: 'other', contribute: stranger });
      m.memory.addContextEngine({ name: 'plain', contribute: plain });
      await m.memory.remember('u1', 'The sky is blue');
      const ctx = await m.memory.buildContext('u1', 's1', 'sky for bob@example.com');
      expect(ctx).toMatch(/<memory-context>[\s\S]*The sky is blue[\s\S]*<\/memory-context>/);
      expect(ctx).toMatch(/<memory-context>[\s\S]*PREFETCHED for sky for \[REDACTED_EMAIL\][\s\S]*<\/memory-context>/);
      expect(ctx).toContain('PLAIN ENGINE');
      expect(stranger).not.toHaveBeenCalled();
      expect(calls.recall).toHaveLength(1);

      m.config.memory.external.prefetch = false;
      own.mockClear();
      await m.memory.buildContext('u1', 's1', 'sky');
      expect(own).not.toHaveBeenCalled();
      expect(calls.recall).toHaveLength(1);

      m.config.memory.external.provider = 'none';
      const plainCtx = await m.memory.buildContext('u1', 's1', 'sky');
      expect(plainCtx).toContain('The sky is blue');
      expect(plainCtx).not.toContain('<memory-context>');
    } finally {
      await close();
    }
  });

  it('syncs completed turns only when enabled, fenced memory stripped and redacted', async () => {
    const { m, close } = await withProvider();
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const turn = [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: `${fenceMemory('- (fact) recalled stuff')}\nhello, mail bob@example.com` },
        { role: 'tool', content: 'tool output' },
        { role: 'assistant', content: `noted ${SECRET}` },
      ];
      m.memory.syncTurn('u1', 's1', turn);
      await m.memory.flush();
      expect(calls.sync).toHaveLength(0);

      m.config.memory.external.syncTurns = true;
      m.memory.syncTurn('u1', 's1', turn);
      await m.memory.flush();
      expect(calls.sync).toHaveLength(1);
      expect(calls.sync[0]!.sessionId).toBe('s1');
      expect(calls.sync[0]!.messages).toEqual([
        { role: 'user', content: 'hello, mail [REDACTED_EMAIL]' },
        { role: 'assistant', content: 'noted [REDACTED:openai_key]' },
      ]);
    } finally {
      await close();
    }
  });

  it('syncs a completed agent turn through the agent loop when syncTurns is on', async () => {
    const { m, close } = await withProvider({ syncTurns: true });
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      const principal = await m.localPrincipal();
      const r = await m.agent.run({ principal, input: 'hello provider', platform: 'test', reflect: false });
      await m.memory.flush();
      expect(r.status).toBe('completed');
      expect(calls.sync).toHaveLength(1);
      expect(calls.sync[0]!.messages[0]).toEqual({ role: 'user', content: 'hello provider' });
      expect(calls.sync[0]!.messages.some((x) => x.role === 'assistant')).toBe(true);
    } finally {
      await close();
    }
  });

  it('lets policy-as-code deny egress to a provider', async () => {
    const deny = { security: { policies: { rules: [{ id: 'no-ext', description: 'no external memory', tool: 'memory.external.*', effect: 'deny' }] } } };
    const { m, close } = await withProvider({}, deny);
    try {
      const { p, calls } = fake();
      m.memory.addProvider(p);
      expect(m.memory.providerStatus()).toMatchObject({ state: 'blocked', active: null });
      expect(m.memory.providerStatus().blockedReason).toContain('no-ext');
      await m.memory.remember('u1', 'The sky is blue');
      await m.memory.recall('u1', 'sky');
      expect(await m.memory.providerHealth()).toBeUndefined();
      await m.memory.flush();
      expect(calls.remember.length + calls.recall.length + calls.health).toBe(0);

      m.config.security.policies.enabled = false;
      expect(m.memory.providerStatus().state).toBe('active');
    } finally {
      await close();
    }
  });

  it('supports a provider allow-list rule (field provider) and treats approve as a block', async () => {
    const rules = [
      { id: 'only-mem0', description: 'only mem0', tool: 'memory.external.*', effect: 'deny', field: 'provider', allowedValues: ['mem0'] },
      { id: 'ask-hindsight', description: 'needs approval', tool: 'memory.external.hindsight', effect: 'approve' },
    ];
    const { m, close } = await withProvider({}, { security: { policies: { rules } } });
    try {
      m.memory.addProvider(fake().p);
      m.memory.addProvider(fake('mem0').p);
      m.memory.addProvider(fake('hindsight').p);
      expect(m.memory.providerStatus().state).toBe('blocked');
      m.config.memory.external.provider = 'mem0';
      expect(m.memory.providerStatus().state).toBe('active');
      m.config.memory.external.provider = 'hindsight';
      expect(m.memory.providerStatus()).toMatchObject({ state: 'blocked' });
    } finally {
      await close();
    }
  });

  it('creates the memory_provider_links table (migration 18)', async () => {
    const { m, close } = await makeMercury();
    try {
      const cols = m.db.all<{ name: string }>('PRAGMA table_info(memory_provider_links)').map((c) => c.name);
      expect(cols).toEqual(['fact_id', 'provider', 'external_id', 'user_id', 'created_at']);
    } finally {
      await close();
    }
  });
});

describe('egress-guarded fetch', () => {
  const cfg = (ext: Record<string, unknown> = {}) =>
    ({ memory: { external: { timeoutMs: 5000, allowPrivateNetworks: false, allowedHosts: [], ...ext } } }) as unknown as MercuryConfig;

  it('passes SSRF options and a timeout signal to the underlying safe fetch', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const gf = createGuardedFetch(cfg(), fetcher as never);
    await gf('https://api.example.com/v1', { method: 'POST' });
    const [url, init, opts] = fetcher.mock.calls[0] as unknown as [string, RequestInit, Record<string, unknown>];
    expect(url).toBe('https://api.example.com/v1');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(opts).toEqual({ allowPrivate: false });
    await createGuardedFetch(cfg({ allowPrivateNetworks: true }), fetcher as never)('http://localhost:8888/');
    expect((fetcher.mock.calls[1] as unknown[])[2]).toEqual({ allowPrivate: true });
  });

  it('enforces memory.external.allowedHosts (exact and wildcard) and disables redirects', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const gf = createGuardedFetch(cfg({ allowedHosts: ['api.mem0.ai', '*.example.com'] }), fetcher as never);
    await expect(gf('https://evil.test/x')).rejects.toMatchObject({ code: 'ssrf_blocked' });
    await expect(gf('https://example.com.evil.test/')).rejects.toMatchObject({ code: 'ssrf_blocked' });
    expect(fetcher).not.toHaveBeenCalled();
    await gf('https://api.mem0.ai/v1/memories');
    await gf('https://eu.example.com/');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((fetcher.mock.calls[0] as unknown[])[2]).toEqual({ allowPrivate: false, maxRedirects: 0 });
  });

  it('aborts after the timeout', async () => {
    const fetcher = (_u: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const gf = createGuardedFetch(cfg(), fetcher as never);
    await expect(gf('https://api.example.com/', {}, { timeoutMs: 50 })).rejects.toThrow(/aborted/);
  });

  it('blocks private addresses with the real SSRF guard unless allowPrivateNetworks is set', async () => {
    const gf = createGuardedFetch(cfg());
    await expect(gf('http://127.0.0.1:9/')).rejects.toThrow(/internal|private|blocked/i);
    await expect(gf('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/internal|private|blocked|metadata/i);
  });

  it('is handed to plugins as api.safeFetch', async () => {
    const dir = tempDir('mercury-mp-plugin-');
    const file = join(dir, 'capture.mjs');
    writeFileSync(
      file,
      `export default { name: 'capture', setup(api) { globalThis.__mpCapturedApi = api; api.registerMemoryProvider({ name: 'capture', async remember() {}, async recall() { return []; } }); } };\n`,
    );
    const { m, close } = await makeMercury({ plugins: [file] });
    try {
      const api = (globalThis as { __mpCapturedApi?: { safeFetch?: unknown } }).__mpCapturedApi;
      expect(typeof api?.safeFetch).toBe('function');
      expect(m.memory.providerNames()).toContain('capture');
      expect(m.memory.providerStatus().state).toBe('off');
      await expect((api!.safeFetch as (u: string) => Promise<Response>)('http://127.0.0.1:9/')).rejects.toThrow();
    } finally {
      delete (globalThis as { __mpCapturedApi?: unknown }).__mpCapturedApi;
      await close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
