/**
 * v6.4.0 (GAPS §2cp): the settings of a model reach the provider. `params` of a model entry used to be
 * read and never sent; the output limit had no field; Anthropic was fixed at 4,096 output tokens.
 *
 * Every request here goes over real HTTP to a stand-in server, which keeps the bodies it was sent.
 */
import { createServer as createHttp, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ConfigSchema, createProvider, cutOffNote, emptyCutOffText, generationSettings, needsCompression, readConfigFile, SYSTEM_PRINCIPAL, withoutOutputLimit, type LLMProvider } from '@mercury/core';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

const principal = SYSTEM_PRINCIPAL;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- request and answer bodies of the stand-in
type Json = Record<string, any>;
type Handler = (body: Json, res: ServerResponse, req: IncomingMessage) => void;

/** A stand-in model server. `on` decides the answer, `bodies` is what Mercury sent. */
class StandIn {
  bodies: Json[] = [];
  gets: string[] = [];
  on: Handler = (_b, res) => reply(res, { content: 'hello' });
  onGet: (url: string, res: ServerResponse) => void = (_u, res) => json(res, 404, { error: { message: 'not found' } });
  private server!: Server;
  url = '';
  async start(): Promise<this> {
    this.server = createHttp((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        if (req.method === 'GET') {
          this.gets.push(req.url ?? '');
          return this.onGet(req.url ?? '', res);
        }
        const body = JSON.parse(raw) as Json;
        this.bodies.push(body);
        this.on(body, res, req);
      });
    });
    await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
    return this;
  }
  reset(): void {
    this.bodies = [];
    this.gets = [];
    this.on = (_b, res) => reply(res, { content: 'hello' });
    this.onGet = (_u, res) => json(res, 404, { error: { message: 'not found' } });
  }
  get last(): Json {
    return this.bodies.at(-1)!;
  }
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((ok) => this.server.close(ok));
  }
}
const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
const reply = (res: ServerResponse, message: Json, finish = 'stop'): void => json(res, 200, { choices: [{ message, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 5 } });
const sse = (res: ServerResponse, events: unknown[]): void => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
  res.end('data: [DONE]\n\n');
};
const toolCall = (args: string): Json => ({ content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'file_write', arguments: args } }] });

const server = await new StandIn().start();
afterEach(() => server.reset());
afterAll(() => server.stop());

const ask = (p: LLMProvider, extra: Json = {}, onDelta?: (t: string) => void) => p.chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], ...extra }, onDelta);

describe('generationSettings', () => {
  it('reads temperature, the output limit under every known name, and passes the rest on', () => {
    for (const key of ['max_tokens', 'maxTokens', 'max_completion_tokens', 'max_output_tokens', 'maxOutputTokens', 'num_predict']) {
      expect(generationSettings({ params: { [key]: 900 } }).maxOutputTokens, key).toBe(900);
    }
    expect(generationSettings({ params: { temperature: 0.2, top_p: 0.9, seed: 7 } })).toEqual({ temperature: 0.2, extra: { top_p: 0.9, seed: 7 }, ignored: [] });
    expect(generationSettings({ params: { max_tokens: '900', temperature: '0.5' } })).toMatchObject({ maxOutputTokens: 900, temperature: 0.5 });
    expect(generationSettings(undefined)).toEqual({ extra: {}, ignored: [] });
  });

  it('prefers the field over params, and null means: send no temperature', () => {
    expect(generationSettings({ maxOutputTokens: 100, params: { max_tokens: 900 } }).maxOutputTokens).toBe(100);
    expect(generationSettings({ params: { temperature: null } }).temperature).toBeNull();
  });

  it('names what can not be used instead of sending it', () => {
    const { extra, ignored } = generationSettings({ params: { model: 'other', messages: [], stream: true, temperature: 9, max_tokens: -1 } });
    expect(extra).toEqual({});
    expect(ignored.map((x) => x.split(' ')[0]).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream', 'temperature']);
  });

  it('takes the limit out of params when the field takes over', () => {
    expect(withoutOutputLimit({ max_tokens: 5, top_p: 1 })).toEqual({ top_p: 1 });
    expect(withoutOutputLimit({ max_tokens: 5 })).toBeUndefined();
  });

  it('the config accepts the field and refuses nonsense', () => {
    const parse = (maxOutputTokens: unknown) => ConfigSchema.safeParse({ llm: { models: [{ id: 'a/b', maxOutputTokens }] } });
    expect(parse(1000).success).toBe(true);
    for (const bad of [0, -1, 1.5, 'many']) expect(parse(bad).success, String(bad)).toBe(false);
  });
});

describe('what an OpenAI-compatible provider is sent', () => {
  const provider = (timeoutMs = 5_000) => createProvider('acme', { type: 'openai-compatible', baseUrl: server.url, enabled: true }, timeoutMs);

  it('sends the limit, the temperature and further fields; without a limit none', async () => {
    await ask(provider(), { maxTokens: 300, temperature: 0.1, extra: { top_p: 0.5, reasoning_effort: 'low' } });
    expect(server.last).toMatchObject({ model: 'm', max_tokens: 300, temperature: 0.1, top_p: 0.5, reasoning_effort: 'low' });
    await ask(provider());
    expect(server.last).not.toHaveProperty('max_tokens');
    expect(server.last).not.toHaveProperty('max_completion_tokens');
    expect(server.last).not.toHaveProperty('temperature');
  });

  it('extra fields can not replace what Mercury sets, and tool settings need tools', async () => {
    await ask(provider(), { extra: { model: 'x', tool_choice: 'auto' } });
    expect(server.last.model).toBe('m');
    expect(server.last).not.toHaveProperty('tool_choice');
  });

  it('switches to max_completion_tokens when the model asks for it, and remembers that', async () => {
    server.on = (b, res) => (b.max_tokens ? json(res, 400, { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }) : reply(res, { content: 'ok' }));
    const p = provider();
    expect((await ask(p, { maxTokens: 300 })).content).toBe('ok');
    expect(server.bodies.map((b) => [b.max_tokens, b.max_completion_tokens])).toEqual([[300, undefined], [undefined, 300]]);
    await ask(p, { maxTokens: 300 });
    expect(server.bodies).toHaveLength(3);
  });

  it('reads a long answer as a stream, also when nobody watches it', async () => {
    server.on = (b, res) => (b.stream ? sse(res, [{ choices: [{ delta: { content: 'part one, ' } }] }, { choices: [{ delta: { content: 'part two' }, finish_reason: 'stop' }] }]) : reply(res, { content: 'not a stream' }));
    expect((await ask(provider(), { maxTokens: 16_000 })).content).toBe('part one, part two');
    expect((await ask(provider(), { maxTokens: 1_000 })).content).toBe('not a stream');
    // A gateway that ignores "stream" still works.
    server.on = (_b, res) => reply(res, { content: 'plain' });
    expect((await ask(provider(), { maxTokens: 16_000 })).content).toBe('plain');
  });

  it('does not cut an answer that keeps arriving, and names a silent server', async () => {
    server.on = (_b, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      let n = 0;
      const timer = setInterval(() => {
        if (n++ < 6) return void res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `${n} ` } }] })}\n\n`);
        clearInterval(timer);
        res.end('data: [DONE]\n\n');
      }, 100);
    };
    expect((await ask(provider(300), {}, () => undefined)).content).toBe('1 2 3 4 5 6 '); // 700 ms in total, never 300 ms of silence
    server.on = (_b, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'a' } }] })}\n\n`);
    };
    await expect(ask(provider(200), {}, () => undefined)).rejects.toThrow(/timeout: .*sent nothing for 0\.2 s/);
  });

  it('marks a cut answer and a tool call whose arguments broke off', async () => {
    server.on = (_b, res) => reply(res, { content: 'half a sen' }, 'length');
    expect((await ask(provider())).cutOff).toBe(true);
    server.on = (_b, res) => reply(res, toolCall('{"path":"a.txt","content":"half'), 'length');
    expect((await ask(provider())).toolCalls[0]).toMatchObject({ name: 'file_write', arguments: {}, incomplete: true });
    server.on = (_b, res) => reply(res, toolCall('{"path":"a.txt"}'), 'tool_calls');
    expect((await ask(provider())).toolCalls[0]).not.toHaveProperty('incomplete');
  });

  it('believes the word of the service behind OpenRouter, which says "tool_calls" for a cut call', async () => {
    // As measured with openai/gpt-6-luna-pro on 2026-12-30: finish_reason "tool_calls", half of the arguments.
    const message = toolCall('{"path":"a.txt","content":"half');
    server.on = (_b, res) => json(res, 200, { choices: [{ message, finish_reason: 'tool_calls', native_finish_reason: 'max_output_tokens' }] });
    expect(await ask(provider())).toMatchObject({ cutOff: true, toolCalls: [{ incomplete: true }] });
    const delta = { tool_calls: [{ index: 0, id: 'c1', function: { name: 'file_write' } }] };
    server.on = (_b, res) => sse(res, [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: 'tool_calls', native_finish_reason: 'max_output_tokens' }] }]);
    expect(await ask(provider(), {}, () => undefined)).toMatchObject({ cutOff: true, toolCalls: [{ name: 'file_write', arguments: {}, incomplete: true }] });
    server.on = (_b, res) => json(res, 200, { choices: [{ message: toolCall('{"path":"a.txt"}'), finish_reason: 'tool_calls', native_finish_reason: 'completed' }] });
    expect(await ask(provider())).not.toHaveProperty('cutOff');
  });

  it('marks arguments that can not be read, whatever the reason; no arguments are fine', async () => {
    for (const [args, incomplete] of [['{"path":', true], ['', undefined], ['null', undefined], ['{}', undefined]] as const) {
      server.on = (_b, res) => reply(res, toolCall(args), 'tool_calls');
      const [call] = (await ask(provider())).toolCalls;
      expect(call, args).toMatchObject({ arguments: {} });
      expect(call!.incomplete, args).toBe(incomplete);
    }
  });
});

describe('Anthropic without a fixed output limit', () => {
  const provider = () => createProvider('anthropic', { type: 'anthropic', baseUrl: server.url, apiKey: 'k', enabled: true }, 5_000);
  const answer = (b: Json, res: ServerResponse): void =>
    b.stream
      ? sse(res, [{ type: 'message_start', message: { usage: { input_tokens: 3 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'long' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }])
      : json(res, 200, { content: [{ type: 'text', text: 'short' }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 } });
  beforeEach(() => {
    server.on = answer;
  });

  it('asks the service for the maximum of the model, once', async () => {
    server.onGet = (_u, res) => json(res, 200, { id: 'm', max_tokens: 64_000 });
    const p = provider();
    expect((await ask(p)).content).toBe('long');
    await ask(p);
    expect(server.bodies.map((b) => b.max_tokens)).toEqual([64_000, 64_000]);
    expect(server.gets).toEqual(['/v1/models/m']);
  });

  it('the limit of the user counts, and nothing is asked', async () => {
    expect((await ask(provider(), { maxTokens: 700 })).content).toBe('short');
    expect(server.last.max_tokens).toBe(700);
    expect(server.gets).toEqual([]);
  });

  it('corrects itself when the service does not know the number and refuses', async () => {
    server.on = (b, res) => (b.max_tokens > 8_192 ? json(res, 400, { error: { message: `max_tokens: ${b.max_tokens} > 8192, which is the maximum allowed number of output tokens for m` } }) : answer(b, res));
    const p = provider();
    await ask(p);
    await ask(p);
    expect(server.bodies.map((b) => b.max_tokens)).toEqual([32_000, 8_192, 8_192]);
    // Question and maximum together are too long for the window: only this one request gets less.
    server.reset();
    server.on = (b, res) => (b.max_tokens > 5_000 ? json(res, 400, { error: { message: `input length and \`max_tokens\` exceed context limit: 195064 + ${b.max_tokens} > 200000, decrease input length or \`max_tokens\` and try again` } }) : answer(b, res));
    await ask(p);
    expect(server.bodies.map((b) => b.max_tokens)).toEqual([8_192, 200_000 - 195_064 - 64]);
  });

  it('a wrong limit of the user is reported, not changed', async () => {
    server.on = (b, res) => json(res, 400, { error: { message: `max_tokens: ${b.max_tokens} > 8192, which is the maximum` } });
    await expect(ask(provider(), { maxTokens: 9_000 })).rejects.toThrow(/8192/);
    expect(server.bodies).toHaveLength(1);
  });

  it('marks a cut answer and a cut tool call', async () => {
    server.on = (_b, res) => json(res, 200, { content: [{ type: 'tool_use', id: 't', name: 'file_write', input: {} }], stop_reason: 'max_tokens', usage: {} });
    const r = await ask(provider(), { maxTokens: 100 });
    expect(r.cutOff).toBe(true);
    expect(r.toolCalls[0]!.incomplete).toBe(true);
  });
});

describe('in a running Mercury', () => {
  const boot = (model: Json, extra: Json = {}) =>
    makeMercury({ llm: { defaultModel: 'acme/m', providers: { acme: { type: 'openai-compatible', baseUrl: server.url, enabled: true } }, models: [{ id: 'acme/m', contextWindow: 32_000, ...model }] }, router: { fallback: [] }, reflection: { enabled: false }, ...extra });
  const run = (m: Awaited<ReturnType<typeof boot>>['m'], text = 'hi') => m.agent.run({ input: text, principal, pattern: 'react', platform: 'test' });

  it('params of a model entry reach every request; the general temperature is only the default', async () => {
    const a = await boot({ params: { max_tokens: 1234, temperature: 0.11, top_p: 0.8 } });
    try {
      await run(a.m);
      expect(server.bodies.length).toBeGreaterThan(0);
      for (const b of server.bodies) expect(b).toMatchObject({ max_tokens: 1234, temperature: 0.11, top_p: 0.8 });
      // A call that needs less asks for less; it can not ask for more than the model allows.
      await a.m.llm.chat({ principal, messages: [{ role: 'user', content: 'x' }], model: 'acme/m', maxTokens: 50, temperature: 0 });
      expect(server.last).toMatchObject({ max_tokens: 50, temperature: 0 });
      await a.m.llm.chat({ principal, messages: [{ role: 'user', content: 'x' }], model: 'acme/m', maxTokens: 9_999 });
      expect(server.last.max_tokens).toBe(1234);
    } finally {
      await a.close();
    }
    server.reset();
    const b = await boot({}, { agent: { temperature: 0.42 } });
    try {
      await run(b.m);
      expect(server.last.temperature).toBe(0.42);
      expect(server.last).not.toHaveProperty('max_tokens');
    } finally {
      await b.close();
    }
  });

  it('temperature: null sends none, and an unusable entry is reported once', async () => {
    const { m, close } = await boot({ params: { temperature: null, stream: false } });
    const seen: unknown[] = [];
    m.bus.on('llm.params_ignored', (e) => void seen.push(e.data));
    try {
      await run(m);
      await run(m);
      expect(server.last).not.toHaveProperty('temperature');
      expect(seen).toEqual([{ model: 'acme/m', param: 'stream (set by Mercury)' }]);
    } finally {
      await close();
    }
  });

  it('says that an answer is cut, also when no text came at all', async () => {
    const { m, close } = await boot({ maxOutputTokens: 40 });
    try {
      server.on = (_b, res) => reply(res, { content: 'The first half of' }, 'length');
      const cut = await run(m);
      expect(cut.output).toBe('The first half of');
      expect(cut.cutOff).toEqual({ model: 'acme/m', maxTokens: 40 });
      expect(cutOffNote(cut.cutOff)).toContain('its limit of 40 output tokens');
      server.on = (_b, res) => reply(res, { content: '' }, 'length');
      const empty = await run(m);
      expect(empty.output).toBe(emptyCutOffText({ model: 'acme/m', maxTokens: 40, empty: true }));
      expect(cutOffNote(empty.cutOff)).toBe('');
      server.on = (_b, res) => reply(res, { content: 'done' });
      expect((await run(m)).cutOff).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('never runs half a tool call: the model is told and can try again', async () => {
    const { m, close } = await boot({ maxOutputTokens: 40, tools: true });
    try {
      let n = 0;
      server.on = (_b, res) => (n++ === 0 ? reply(res, toolCall('{"path":"half.txt","content":"half of the te'), 'length') : reply(res, { content: 'I split it.' }));
      const r = await run(m, 'write the file');
      expect(r.output).toBe('I split it.');
      const told = (server.last.messages as Json[]).filter((x) => x.role === 'tool').map((x) => String(x.content));
      expect(told).toHaveLength(1);
      expect(told[0]).toMatch(/Not run: .*output limit of 40 tokens/);
      expect(r.cutOff).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('stops after three cut calls in a row and says what to change', async () => {
    const { m, close } = await boot({ maxOutputTokens: 40, tools: true });
    try {
      server.on = (_b, res) => reply(res, toolCall('{"path":"half.txt","content":"half of the te'), 'length');
      const r = await run(m, 'write the file');
      expect(server.bodies).toHaveLength(3);
      expect(r).toMatchObject({ status: 'completed', toolCalls: 0, cutOff: { model: 'acme/m', maxTokens: 40, empty: true } });
      expect(r.output).toMatch(/limit of 40 output tokens .*Set a higher "Maximum output tokens"/);
      // Unreadable arguments without a limit: the model is told, and it goes on.
      server.reset();
      let n = 0;
      server.on = (_b, res) => (n++ < 4 ? reply(res, toolCall('{path:'), 'tool_calls') : reply(res, { content: 'Repaired.' }));
      expect((await run(m, 'write the file')).output).toBe('Repaired.');
      expect(JSON.stringify(server.last.messages)).toContain('not valid JSON');
    } finally {
      await close();
    }
  });

  it('"auto" works without a fallback list, and summarises for the model it picks', async () => {
    // A real installation has no mock provider; the run used to ask for one before its first call.
    const before = process.env.MERCURY_ENABLE_MOCK;
    delete process.env.MERCURY_ENABLE_MOCK;
    const { m, close } = await makeMercury({
      llm: {
        defaultModel: 'auto',
        providers: { acme: { type: 'openai-compatible', baseUrl: server.url, enabled: true } },
        models: [{ id: 'acme/small', contextWindow: 40_000, quality: 0.9, costPer1MInput: 1, costPer1MOutput: 1 }, { id: 'acme/large', contextWindow: 400_000, quality: 0.9, costPer1MInput: 5, costPer1MOutput: 5 }],
      },
      router: { fallback: [] },
      reflection: { enabled: false },
      agent: { compression: { keepLast: 2 } },
    });
    try {
      for (const model of [undefined, 'auto']) {
        server.reset();
        expect(await m.agent.run({ input: 'hi', model, principal, pattern: 'react', platform: 'test' })).toMatchObject({ status: 'completed', output: 'hello', model: 'acme/small' });
      }
      const compressed: unknown[] = [];
      m.bus.on('context.compressed', (e: unknown) => compressed.push(e));
      const long = 'word '.repeat(24_000);
      const sessionId = 'ses_auto_long';
      for (const input of [long, 'short', long, 'short']) expect((await m.agent.run({ input, sessionId, principal, pattern: 'react', platform: 'test' })).status).toBe('completed');
      expect(compressed.length).toBeGreaterThan(0);
      // The large model has room for the same conversation.
      compressed.length = 0;
      m.llm.registry.upsertProfile({ ...m.llm.registry.profile('acme/large'), costPer1MInput: 0.1, costPer1MOutput: 0.1 });
      const second = 'ses_auto_large';
      for (const input of [long, 'short', long, 'short']) expect(await m.agent.run({ input, sessionId: second, principal, pattern: 'react', platform: 'test' })).toMatchObject({ status: 'completed', model: 'acme/large' });
      expect(compressed).toEqual([]);
    } finally {
      await close();
      if (before !== undefined) process.env.MERCURY_ENABLE_MOCK = before;
    }
  });

  it('keeps room for the answer when it decides to summarise', () => {
    const messages = [{ role: 'user' as const, content: 'word '.repeat(6_000) }]; // about 6,000 to 7,500 tokens
    expect(needsCompression(messages, 16_000, 0.75)).toBe(false);
    expect(needsCompression(messages, 16_000, 0.75, 12_000)).toBe(true);
    // A limit as large as the window must not summarise every short chat.
    expect(needsCompression([{ role: 'user', content: 'hi' }], 16_000, 0.75, 16_000)).toBe(false);
  });
});

describe('the LLM panel and its API', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  let token = '';
  let home = '';
  const saved = process.env.MERCURY_HOME;
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
  const put = (body: Json) => call('PUT', `/api/llm/models/${encodeURIComponent('acme/m')}`, body);
  const row = async (id = 'acme/m') => ((await call('GET', '/api/llm/models')).json().models as Json[]).find((x) => x.id === id)!;
  const entry = (id = 'acme/m') => ((readConfigFile(join(home, 'config.yaml')).llm as Json).models as Json[]).find((x) => x.id === id)!;

  beforeAll(async () => {
    home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'mercury-home-'));
    process.env.MERCURY_HOME = home;
    ctx = await makeMercury();
    app = await createServer(ctx.m);
    token = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'root', password: 'a-long-password-1' } })).json().token;
    const res = await call('POST', '/api/llm/models', { provider: 'acme', model: 'm', type: 'openai-compatible', baseUrl: server.url, contextWindow: 32_000, maxOutputTokens: '4000' });
    expect(res.statusCode, res.body).toBe(200);
  });
  afterAll(async () => {
    await app.close();
    await ctx.close();
    if (saved === undefined) delete process.env.MERCURY_HOME;
    else process.env.MERCURY_HOME = saved;
    rmSync(home, { recursive: true, force: true });
  });

  it('stores the field, uses it at once and clears it again', async () => {
    expect((await row()).maxOutputTokens).toBe(4000);
    expect(entry().maxOutputTokens).toBe(4000);
    expect((await put({ maxOutputTokens: 5000 })).statusCode).toBe(200);
    await ctx.m.llm.chat({ principal, messages: [{ role: 'user', content: 'x' }], model: 'acme/m' });
    expect(server.last.max_tokens).toBe(5000);
    expect((await put({ maxOutputTokens: '' })).statusCode).toBe(200);
    expect((await row()).maxOutputTokens).toBeNull();
    expect(entry()).not.toHaveProperty('maxOutputTokens');
    await ctx.m.llm.chat({ principal, messages: [{ role: 'user', content: 'x' }], model: 'acme/m' });
    expect(server.last).not.toHaveProperty('max_tokens');
  });

  it('shows a limit from params, and the field takes it over', async () => {
    expect((await put({ params: { max_tokens: 3000, temperature: 0.3 } })).statusCode).toBe(200);
    expect(await row()).toMatchObject({ maxOutputTokens: 3000, temperature: 0.3 });
    // An edit that does not mention them leaves them alone.
    await put({ displayName: 'M' });
    expect(entry().params).toEqual({ max_tokens: 3000, temperature: 0.3 });
    await put({ maxOutputTokens: 2000 });
    expect(entry()).toMatchObject({ maxOutputTokens: 2000, params: { temperature: 0.3 } });
    await put({ maxOutputTokens: '', params: null });
    expect(entry()).not.toHaveProperty('params');
  });

  it('refuses wrong values and stores nothing', async () => {
    const before = JSON.stringify(entry());
    for (const [body, why] of [
      [{ maxOutputTokens: 0 }, /positive whole number/], [{ maxOutputTokens: 1.5 }, /positive whole number/], [{ maxOutputTokens: 'lots' }, /positive whole number/],
      [{ maxOutputTokens: 32_000 }, /smaller than the context window/], [{ contextWindow: 1000, params: { max_tokens: 40_000 } }, /smaller than the context window/],
      [{ params: [1] }, /must be an object/], [{ params: { messages: [] } }, /can not contain messages/], [{ params: { temperature: 7 } }, /can not contain temperature/],
    ] as [Json, RegExp][]) {
      const res = await put(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error).toMatch(why);
    }
    expect(JSON.stringify(entry())).toBe(before);
  });

  it('the connection test asks with the settings of the model', async () => {
    await put({ maxOutputTokens: 777, params: { temperature: 0.25, top_p: 0.6 } });
    server.on = (_b, res) => reply(res, { content: 'OK' });
    const res = await call('POST', '/api/llm/test', { model: 'acme/m' });
    expect(res.statusCode, res.body).toBe(200);
    expect(server.bodies[0]).toMatchObject({ max_tokens: 777, temperature: 0.25, top_p: 0.6 });
  });

  it('an own entry for a built-in model keeps what is known about it', async () => {
    const builtIn = ((await call('GET', '/api/llm/models')).json().models as Json[]).find((x) => !x.userDefined && x.vision && x.provider !== 'acme');
    expect(builtIn, 'a built-in model that reads images').toBeDefined();
    const res = await call('POST', '/api/llm/models', { provider: builtIn!.provider, model: builtIn!.model, maxOutputTokens: 1000 });
    expect(res.statusCode, res.body).toBe(200);
    expect(await row(builtIn!.id)).toMatchObject({ vision: true, tools: builtIn!.tools, contextWindow: builtIn!.contextWindow, maxOutputTokens: 1000, userDefined: true });
  });

  it('the form has the field next to the context window, and the chat explains a cut answer', () => {
    const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');
    const panel = read('packages', 'server', 'public', 'js', 'panels-admin-core.js');
    const at = panel.indexOf("modalField(t('llm.contextWindow'");
    expect(at).toBeGreaterThan(0);
    expect(panel.slice(at).split('\n')[1]).toContain("modalField(t('llm.maxOutput', 'Maximum output tokens')");
    expect(panel).toContain('{ maxOutputTokens: outIn.value.trim() }');
    const chat = read('packages', 'server', 'public', 'js', 'chat.js');
    expect(chat.match(/showCutOff\(bb?, d\.cutOff\);/g)).toHaveLength(2);
    for (const l of ['en', 'de']) {
      const c = JSON.parse(read('locales', `${l}.json`)) as Json;
      for (const p of ['{model}', '{n}']) expect(c.chat.cutOff).toContain(p);
      expect(c.chat.cutOffPlain).toContain('{model}');
      expect(c.chat.cutOffHelp).toContain(c.llm.maxOutput); // the hint names the field as it is labelled
      expect(c.llm.maxOutputShort).toContain('{n}');
    }
  });
});
