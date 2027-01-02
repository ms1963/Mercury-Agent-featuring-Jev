/**
 * v5.20.0: the LLM panel (add, edit, activate, delete, any number of models), the "Test connection"
 * button (green, yellow, red) and the router behind `auto`.
 *
 * The HTTP part runs against a local stub of an OpenAI-compatible server, where the model name decides
 * how it behaves, so every colour of the button is produced by a real request.
 */
import { createServer as httpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  connectionIssue, guessQuality, inferDifficulty, inferTags, isLocalUrl, isFallbackError, MercuryError, normalizeProfile,
  ProviderError, routingPrice, routingQuality, testConnection, type LLMProvider,
} from '@mercury/core';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

const KEY = 'stub-key-123456';
let stub: Server;
let base = '';
const hits: Record<string, number> = {};
let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let admin = '';
let user = '';
let home = '';
const saved: Record<string, string | undefined> = {};

const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, token = admin) =>
  app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
const model = (id: string) => `/api/llm/models/${encodeURIComponent(id)}`;
const list = async () => (await call('GET', '/api/llm/models')).json().models as Array<Record<string, unknown> & { id: string }>;
const find = async (id: string) => (await list()).find((m) => m.id === id);
const preview = async (task: string) => (await call('POST', '/api/models/route', { task })).json();

beforeAll(async () => {
  stub = httpServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const name = String(body.model ?? '');
      hits[name] = (hits[name] ?? 0) + 1;
      const send = (status: number, o: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (name === 'badkey') return send(401, { error: { message: 'invalid api key' } });
      if (name === 'broke') return send(402, { error: { message: 'insufficient credits' } });
      if (name === 'gone') return send(404, { error: { message: 'No such "model"', code: 404 }, user_id: 'org_1' });
      if (name === 'flaky' && hits[name]! % 2 === 1) return send(503, { error: { message: 'upstream busy' } });
      if (name === 'notools' && body.tools) return send(400, { error: { message: 'tools are not supported' } });
      return send(200, { model: name, choices: [{ message: { role: 'assistant', content: name === 'empty' ? '' : `answer from ${name}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
    });
  });
  await new Promise<void>((ok) => stub.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`;

  for (const k of ['MERCURY_HOME', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'mercury-home-'));
  process.env.MERCURY_HOME = home;
  ctx = await makeMercury({ server: { rateLimit: { max: 100_000 } } });
  app = await createServer(ctx.m);
  const register = async (username: string) => (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: 'a-long-test-phrase-1' } })).json().token as string;
  admin = await register('root');
  user = await register('eve');
});
afterAll(async () => {
  await app.close();
  await ctx.close();
  await new Promise((ok) => stub.close(ok));
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});

describe('LLM panel: any number of models', () => {
  it('adds the first model with the provider settings, further ones without', async () => {
    expect((await call('POST', '/api/llm/models', { provider: 'stub', type: 'openai-compatible', baseUrl: base, apiKey: KEY, model: 'good' })).statusCode).toBe(200);
    for (const m of ['flaky', 'notools', 'badkey', 'broke', 'gone', 'empty']) {
      const r = await call('POST', '/api/llm/models', { provider: 'stub', model: m });
      expect(r.statusCode, m).toBe(200);
    }
    // The second model must not wipe the key and address the first one brought along.
    expect(ctx.m.config.llm.providers.stub).toMatchObject({ baseUrl: base, apiKey: KEY });
  });

  it('has no limit on the number of models', async () => {
    for (let i = 0; i < 40; i += 1) expect((await call('POST', '/api/llm/models', { provider: 'stub', model: `bulk-${i}`, modelEnabled: false })).statusCode).toBe(200);
    expect((await list()).filter((m) => m.id.startsWith('stub/bulk-'))).toHaveLength(40);
    for (let i = 0; i < 40; i += 1) expect((await call('DELETE', model(`stub/bulk-${i}`))).statusCode).toBe(200);
    expect((await list()).some((m) => m.id.startsWith('stub/bulk-'))).toBe(false);
  });

  it('refuses a duplicate instead of overwriting the entry', async () => {
    const r = await call('POST', '/api/llm/models', { provider: 'stub', model: 'good', displayName: 'other' });
    expect(r.statusCode).toBe(409);
    expect((await find('stub/good'))?.displayName).toBe('stub/good');
  });

  it('stores quality and prices, and blank fields bring back the estimate', async () => {
    expect((await call('PUT', model('stub/good'), { provider: 'stub', model: 'good', quality: '0.8', costPer1MInput: '1.5', costPer1MOutput: 3 })).statusCode).toBe(200);
    expect(await find('stub/good')).toMatchObject({ quality: 0.8, qualityEstimated: false, price: 4.5, priceKnown: true });
    expect((await call('PUT', model('stub/good'), { provider: 'stub', model: 'good', quality: '', costPer1MInput: '', costPer1MOutput: null })).statusCode).toBe(200);
    expect(await find('stub/good')).toMatchObject({ qualityEstimated: true, costPer1MInput: 0, costPer1MOutput: 0 });
    for (const bad of [{ quality: 2 }, { quality: 'high' }, { costPer1MInput: -1 }, { modelEnabled: 'yes' }, { lane: 'fast' }]) {
      expect((await call('PUT', model('stub/good'), { provider: 'stub', model: 'good', ...bad })).statusCode, JSON.stringify(bad)).toBe(400);
    }
  });

  it('activates a model, keeps it from being deleted or disabled, and goes back to auto', async () => {
    expect((await call('POST', '/api/llm/active', { model: 'stub/good', persist: true })).json()).toMatchObject({ active: 'stub/good', persisted: true });
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('defaultModel: stub/good');
    expect((await call('DELETE', model('stub/good'))).statusCode).toBe(409);
    expect((await call('PUT', model('stub/good'), { provider: 'stub', model: 'good', modelEnabled: false })).statusCode).toBe(409);
    const chat = await call('POST', '/api/chat', { message: 'hello there' });
    expect(chat.json().output).toBe('answer from good');
    expect((await call('POST', '/api/llm/active', { model: 'auto', persist: true })).json().active).toBe('auto');
  });

  it('lists a model that is only set as active, so it can be tested and added', async () => {
    expect((await call('POST', '/api/llm/active', { model: 'stub/loose' })).statusCode).toBe(200);
    expect(await find('stub/loose')).toMatchObject({ listed: false, active: true, userDefined: false, ready: true, inUse: ['active'] });
    expect((await call('POST', '/api/llm/test', { model: 'stub/loose' })).json().status).toBe('ok');
    expect((await call('POST', '/api/llm/models', { provider: 'stub', model: 'loose' })).statusCode).toBe(200);
    expect((await list()).filter((x) => x.id === 'stub/loose')).toHaveLength(1);
    expect(await find('stub/loose')).toMatchObject({ listed: true, active: true, userDefined: true, editable: true });
    expect((await call('POST', '/api/llm/active', { model: 'auto' })).statusCode).toBe(200);
    expect((await call('DELETE', model('stub/loose'))).statusCode).toBe(200);
  });

  it('does not activate a disabled model', async () => {
    expect((await call('PUT', model('stub/gone'), { provider: 'stub', model: 'gone', modelEnabled: false })).statusCode).toBe(200);
    expect((await call('POST', '/api/llm/active', { model: 'stub/gone' })).statusCode).toBe(409);
  });

  it('leaves changes and tests to administrators', async () => {
    expect((await call('POST', '/api/llm/models', { provider: 'stub', model: 'x' }, user)).statusCode).toBe(403);
    expect((await call('POST', '/api/llm/active', { model: 'stub/good' }, user)).statusCode).toBe(403);
    expect((await call('POST', '/api/llm/test', { model: 'stub/good' }, user)).statusCode).toBe(403);
  });
});

describe('POST /api/llm/test: the colour of the button', () => {
  const run = async (id: string) => (await call('POST', '/api/llm/test', { model: id })).json();
  const codes = (r: { issues: Array<{ code: string }> }) => r.issues.map((i) => i.code);

  it('green: the model answers', async () => {
    const r = await run('stub/good');
    expect(r).toMatchObject({ status: 'ok', issues: [], replyModel: 'good' });
    expect(Date.parse(r.testedAt)).toBeGreaterThan(0);
  });

  it('can be repeated and asks the model anew every time', async () => {
    const before = hits.good!;
    for (let i = 0; i < 3; i += 1) expect((await run('stub/good')).status).toBe('ok');
    expect(hits.good! - before).toBeGreaterThanOrEqual(3);
  });

  it('yellow: it answers, but something went wrong', async () => {
    hits.flaky = 0;
    expect(codes(await run('stub/flaky'))).toContain('retried');
    const empty = await run('stub/empty');
    expect(empty.status).toBe('warning');
    expect(codes(empty)).toContain('empty_reply');
    expect((await call('PUT', model('stub/notools'), { provider: 'stub', model: 'notools', tools: true })).statusCode).toBe(200);
    const notools = await run('stub/notools');
    expect(notools.status).toBe('warning');
    expect(notools.issues).toEqual([{ code: 'tools_rejected', detail: expect.stringContaining('tools are not supported') }]);
  });

  it('red: no answer, with the reason in the words of the provider and without JSON noise', async () => {
    expect(await run('stub/badkey')).toMatchObject({ status: 'error', issues: [{ code: 'bad_key' }] });
    expect(await run('stub/broke')).toMatchObject({ status: 'error', issues: [{ code: 'no_credit' }] });
    const gone = await run('stub/gone');
    expect(gone).toMatchObject({ status: 'error', issues: [{ code: 'not_found' }] });
    expect(gone.issues[0].detail).toContain('No such "model"');
    expect(gone.issues[0].detail).not.toContain('user_id');
    expect(await run('nowhere/x')).toMatchObject({ status: 'error', issues: [{ code: 'unknown_provider' }] });
  });

  it('red for a server that is not running, and never falls back to another model', async () => {
    await call('POST', '/api/llm/models', { provider: 'offline', type: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', apiKey: KEY, model: 'nobody' });
    const r = await run('offline/nobody');
    expect(r).toMatchObject({ status: 'error', issues: [{ code: 'unreachable' }] });
    expect((await call('DELETE', model('offline/nobody'))).statusCode).toBe(200);
  });

  it('never returns the key', async () => {
    for (const id of ['stub/good', 'stub/badkey']) expect(JSON.stringify(await run(id))).not.toContain(KEY);
  });

  it('rejects "auto" and an id without a provider', async () => {
    expect((await call('POST', '/api/llm/test', { model: 'auto' })).statusCode).toBe(400);
    expect((await call('POST', '/api/llm/test', { model: 'good' })).statusCode).toBe(400);
    expect((await call('POST', '/api/llm/test', {})).statusCode).toBe(400);
  });
});

describe('testConnection() and connectionIssue()', () => {
  const provider = (chat: LLMProvider['chat']) => ({ id: 'p', type: 'openai-compatible', chat, stream: undefined }) as unknown as LLMProvider;

  it('reports a timeout and a slow answer', async () => {
    const hang = provider(({ signal }) => new Promise((_ok, fail) => signal!.addEventListener('abort', () => fail(new Error('aborted')))));
    expect(await testConnection(hang, 'm', { timeoutMs: 20 })).toMatchObject({ status: 'error', issues: [{ code: 'timeout' }] });
    const slow = provider(async () => { await new Promise((ok) => setTimeout(ok, 15)); return { content: 'OK' } as never; });
    expect(await testConnection(slow, 'm', { slowMs: 1 })).toMatchObject({ status: 'warning', issues: [{ code: 'slow' }] });
  });

  it('does not blame a model that only refuses max_tokens', async () => {
    const picky = provider(async (req) => {
      if (req.maxTokens !== undefined) throw new ProviderError('400: use max_completion_tokens instead of max_tokens', 400);
      return { content: 'OK' } as never;
    });
    expect((await testConnection(picky, 'm')).status).toBe('ok');
  });

  it('names a web page behind the base URL', () => {
    expect(connectionIssue(new SyntaxError('Unexpected token <')).code).toBe('not_an_api');
    expect(connectionIssue(new MercuryError('No API key', 'missing_api_key')).code).toBe('missing_key');
  });
});

describe('router (auto)', () => {
  it('estimates the quality of an unrated model and keeps a rating of the user', () => {
    const p = (id: string, o = {}) => normalizeProfile({ id, ...o });
    expect(routingQuality(p('openrouter/anthropic/claude-sonnet-4.5'))).toEqual({ quality: 0.92, estimated: true });
    expect(routingQuality(p('openrouter/openai/gpt-4o-mini')).quality).toBeLessThan(0.8);
    expect(routingQuality(p('openrouter/openai/gpt-4o-mini', { quality: 0.9 }))).toEqual({ quality: 0.9, estimated: false });
    expect(guessQuality('gpt-5-nano')!).toBeLessThan(guessQuality('gpt-5')!);
    expect(guessQuality('something-else')).toBeUndefined();
    // Newer families; "a3b" is the part that works at a time, not the size of the model.
    for (const id of ['openai/gpt-6.1-terra', 'google/gemini-4-hydrogen', 'qwen/qwen4-35b-a3b', 'meta/muse-spark-1.3', 'stepfun/step-5', 'tencent/hy4']) expect(guessQuality(id)!, id).toBeGreaterThanOrEqual(0.8);
    expect(guessQuality('qwen/qwen4-35b-a3b')).toBe(guessQuality('qwen/qwen4-35b'));
    expect(guessQuality('openai/gpt-6-luna')!).toBeLessThan(guessQuality('openai/gpt-6')!);
  });

  it('does not take an unknown cloud price for "free"', () => {
    const p = normalizeProfile({ id: 'openrouter/anthropic/claude-sonnet-4.5' });
    expect(routingPrice(p, false)).toMatchObject({ known: false });
    expect(routingPrice(p, false).price).toBeGreaterThan(0);
    expect(routingPrice(p, true)).toEqual({ price: 0, known: true });
    expect(isLocalUrl('http://192.168.1.4:1234/v1')).toBe(true);
    expect(isLocalUrl('https://openrouter.ai/api/v1')).toBe(false);
  });

  it('reads German requests as well as English ones', () => {
    expect(inferDifficulty('Beweise Schritt für Schritt, dass dieser Algorithmus korrekt ist, und begründe es')).toBeGreaterThan(0.5);
    expect(inferDifficulty('Hallo, wie spät ist es?')).toBeLessThan(0.2);
    expect(inferTags('Schreibe eine Funktion, die zwei Listen zusammenführt')).toContain('code');
    expect(inferTags('Übersetze diesen Text ins Englische')).toContain('writing');
  });

  it('previews the choice with a reason and gives every candidate a state', async () => {
    for (const [m, quality, price] of [['small', 0.4, 0.1], ['strong', 0.97, 20]] as const) {
      expect((await call('POST', '/api/llm/models', { provider: 'stub', model: m, quality, costPer1MInput: price })).statusCode).toBe(200);
    }
    // Leave only the two rated models to `auto`.
    for (const m of await list()) {
      if (m.id.startsWith('stub/') && !/small|strong/.test(m.id) && m.enabled !== false) await call('PUT', model(m.id), { provider: 'stub', model: m.id.slice(5), modelEnabled: false });
    }
    const before = { ...hits };
    const easy = await preview('hello');
    expect(easy).toMatchObject({ autoActive: true });
    expect(['cheapest-sufficient', 'learned']).toContain(easy.step);
    const hard = await preview('Prove step by step that this sorting algorithm in Python is correct and analyse its complexity');
    expect(hard).toMatchObject({ model: 'stub/strong' });
    expect(hard.qualityNeed).toBeGreaterThan(easy.qualityNeed);
    const state = Object.fromEntries(hard.candidates.map((c: { model: string; eligible: boolean; why?: string }) => [c.model, c.eligible ? 'ok' : c.why]));
    expect(state).toMatchObject({ 'stub/strong': 'ok', 'stub/small': 'ok', 'stub/badkey': 'disabled' });
    expect(hits, 'the preview must not call a model').toEqual(before);
  });

  it('answers with the next model when the chosen one fails (key rejected, no credit)', async () => {
    for (const m of ['badkey', 'broke']) {
      await call('PUT', model(`stub/${m}`), { provider: 'stub', model: m, modelEnabled: true, quality: 1, costPer1MInput: 0.01 });
      const task = 'Prove step by step that this sorting algorithm in Python is correct and analyse its complexity';
      expect((await preview(task)).model).toBe(`stub/${m}`);
      const r = (await call('POST', '/api/chat', { message: task })).json();
      expect(r.output).toBe('answer from strong');
      await call('PUT', model(`stub/${m}`), { provider: 'stub', model: m, modelEnabled: false });
    }
  });

  it('skips models of a provider without a key and treats a missing key as unavailable', async () => {
    expect((await call('POST', '/api/llm/models', { provider: 'nokey', type: 'openrouter', model: 'openai/gpt-5', quality: 1, costPer1MInput: 0.001 })).statusCode).toBe(200);
    const r = await preview('Prove step by step that this sorting algorithm in Python is correct and analyse its complexity');
    expect(r.model).toBe('stub/strong');
    expect(r.candidates.find((c: { model: string }) => c.model === 'nokey/openai/gpt-5')).toMatchObject({ eligible: false, why: 'no-key' });
    expect((await call('POST', '/api/llm/test', { model: 'nokey/openai/gpt-5' })).json()).toMatchObject({ status: 'error', issues: [{ code: 'missing_key' }] });
    expect(isFallbackError(new MercuryError('No API key', 'missing_api_key'))).toBe(true);
    await call('DELETE', model('nokey/openai/gpt-5'));
  });

  it('ignores a routing rule with an invalid pattern instead of failing every request', async () => {
    const rules = ctx.m.config.router.rules;
    rules.push({ match: '([', model: 'stub/small' } as never);
    try {
      expect((await call('POST', '/api/models/route', { task: 'hello' })).statusCode).toBe(200);
    } finally {
      rules.pop();
    }
  });
});

describe('llm-tools.js: what the button and the preview say', () => {
  type Tools = typeof import('../packages/server/public/js/llm-tools.js');
  let tools: Tools;
  beforeAll(async () => {
    const g = globalThis as Record<string, unknown>;
    g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    tools = (await import('../packages/server/public/js/llm-tools.js')) as Tools;
  });

  it('maps the status to grey, green, yellow and red', () => {
    expect([undefined, 'ok', 'warning', 'error'].map((s) => tools.testClass(s))).toEqual(['test-none', 'test-ok', 'test-warn', 'test-fail']);
    const css = readFileSync(join(__dirname, '../packages/server/public/styles.css'), 'utf8');
    for (const c of ['test-none', 'test-ok', 'test-warn', 'test-fail']) expect(css).toContain(`.llm-test.${c} { background: #`);
  });

  it('says the result in words too', () => {
    expect(tools.testSummary({ status: 'ok', issues: [], latencyMs: 840 })).toBe('Connected · 840 ms');
    expect(tools.testSummary({ status: 'warning', issues: [{ code: 'empty_reply' }], latencyMs: 2100 })).toBe('Connected, with problems · 2.1 s. It answered, but with an empty text.');
    expect(tools.testSummary({ status: 'error', issues: [{ code: 'bad_key' }], latencyMs: 5 })).toBe('Not available. The provider rejected the API key.');
  });

  it('shows an entered price also for a local server', () => {
    expect(tools.priceText({ local: true, price: 0, priceKnown: true })).toBe('local, free');
    expect(tools.priceText({ local: true, price: 2, priceKnown: true })).toBe('$2.00');
    expect(tools.priceText({ local: false, price: 3, priceKnown: false })).toBe('unknown');
  });

  it('has an English and a German text for every string of the panel', () => {
    const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
    const src = read('packages/server/public/js/llm-tools.js') + read('packages/server/public/js/panels-admin-core.js');
    const keys = [...new Set([...src.matchAll(/\bt\('llm\.([A-Za-z]+)'/g)].map((x) => x[1]!))];
    expect(keys.length).toBeGreaterThan(80);
    for (const lang of ['en', 'de']) {
      const llm = JSON.parse(read(`locales/${lang}.json`)).llm as Record<string, string>;
      expect(keys.filter((k) => !llm[k]), lang).toEqual([]);
    }
  });
});
