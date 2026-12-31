/** Everybody chooses the model for work on code, in the cloud or on the own computer (GAPS §2cv). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deepMerge, localRunFolder, modelSize, smallModelText } from '@mercury/core';
import { createAcpAgent, type Mercury } from '@mercury/runtime';
import { createServer as createApp } from '@mercury/server';
import { StandInModel } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

describe('the model for work on code', () => {
  const model = new StandInModel();
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let m: Mercury;
  let dir: string;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(async () => {
    model.reset();
    ctx = await makeMercury(model.config());
    ({ m } = ctx);
    m.users.register('ann', 'a-long-password-1');
    m.users.register('bob', 'a-long-password-1');
    dir = mkdtempSync(join(tmpdir(), 'mercury-model-'));
    writeFileSync(join(dir, 'package.json'), '{}');
  });
  afterEach(() => ctx.close());

  const say = (input: string, name = 'ann', folder = true) => m.commands.handle({ principal: m.principalFor(name), platform: 'cli', input, ...(folder ? { folder: localRunFolder(dir, ctx.dir)!, codeMode: 'auto' as const } : {}) });
  const used = async (name: string, folder = true) => (await say('hello', name, folder), model.last.model);

  it('is that of the person, only in folders, and gives way to the choice for one conversation', async () => {
    expect((await say('/model code acme/coder')).output).toContain('Your model for work on code: acme/coder');
    expect([await used('ann'), await used('ann', false), await used('bob')]).toEqual(['coder', 'm', 'm']);
    const own = await say('/model acme/m');
    await m.agent.run({ principal: m.principalFor('ann'), input: 'x', sessionId: own.sessionId, folder: localRunFolder(dir, ctx.dir)! });
    expect(model.last.model).toBe('m');
    // The editor starts with it, too.
    expect(createAcpAgent(m, m.principalFor('ann')).models!(dir)!.currentModelId).toBe('acme/coder');
    expect((await say('/model code nowhere/x')).output).toContain('Unknown or unconfigured provider');
    expect((await say('/model code auto')).output).toContain('(the one of this Mercury)');
    expect(await used('ann')).toBe('m');
  });

  it('is kept over the web, for the account alone', async () => {
    const app = await createApp(m);
    try {
      const auth = async (username: string) => ({ authorization: `Bearer ${(await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password: 'a-long-password-1' } })).json().token as string}` });
      const [ann, bob] = [await auth('ann'), await auth('bob')];
      const put = (value: unknown) => app.inject({ method: 'PUT', url: '/api/models/code', headers: ann, payload: { model: value } });
      expect((await put('acme/coder')).json()).toEqual({ model: 'acme/coder', note: '' });
      const seen = async (headers: Record<string, string>) => (await app.inject({ url: '/api/models', headers })).json() as Record<string, unknown>;
      expect(await seen(ann)).toMatchObject({ folderModel: 'acme/coder', ownFolderModel: 'acme/coder', usualFolderModel: 'acme/m' });
      expect(await seen(bob)).toMatchObject({ folderModel: null, ownFolderModel: null });
      expect([(await put('nowhere/x')).statusCode, (await put(7)).statusCode, (await put(null)).statusCode]).toEqual([400, 400, 200]);
      expect(await seen(ann)).toMatchObject({ ownFolderModel: null });
    } finally {
      await app.close();
    }
  });

  it('warns of small models by their size', () => {
    expect([modelSize('ollama/qwen3:4b'), modelSize('ollama/qwen2.5-coder:1.5b'), modelSize('x/qwen3-coder-30b-a3b'), modelSize('chatllm/claude-sonnet-5-6')]).toEqual([4, 1.5, 30, undefined]);
    expect(smallModelText('ollama/qwen3:4b')).toContain('is a small model');
    expect(smallModelText('ollama/qwen3-coder:30b') + smallModelText('chatllm/route-llm')).toBe('');
  });

  it('believes Ollama about the size it gives a model, and says when that is too little', async () => {
    let size = 4096;
    let loaded = false;
    const server: Server = createServer((req, res) => {
      if (req.url === '/api/generate') loaded = true;
      if (req.url === '/api/ps') return void res.end(JSON.stringify({ models: loaded ? [{ name: 'tiny:3b', context_length: size }] : [] }));
      res.end(JSON.stringify({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const ask = async () => {
      const own = await makeMercury(deepMerge(model.config(), { llm: { defaultModel: 'ollama/tiny:3b', providers: { ollama: { type: 'ollama', baseUrl: at, enabled: true } }, models: [{ id: 'ollama/tiny:3b', contextWindow: 128_000 }] } }));
      try {
        own.m.users.register('ann', 'a-long-password-1');
        return await own.m.agent.run({ principal: own.m.principalFor('ann'), input: 'hello', folder: localRunFolder(dir, own.dir)!, codeMode: 'auto' });
      } finally {
        await own.close();
      }
    };
    try {
      const little = await ask();
      expect(little.status).toBe('error');
      expect(little.output).toContain('lets ollama/tiny:3b read only 4096 tokens');
      expect(little.output).toContain('OLLAMA_CONTEXT_LENGTH=32768');
      size = 32_768;
      expect((await ask()).output).toBe('hi');
    } finally {
      server.close();
    }
  });
});
