/**
 * v6.7.0 (GAPS §2cu): the user's own model in a project folder. What was chosen wins over the model fixed for
 * folders, in the web interface, the terminal and an editor, and each of them shows the model really used.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createAcpState, guessCapabilities, handleAcpMessage, type Principal } from '@mercury/core';
import { createAcpAgent } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { repl } from '../packages/cli/src/repl.js';
// @ts-expect-error browser module without types
import { modelInUse } from '../packages/server/public/js/chat-helpers.js';
import { StandInModel } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers of routes and of the editor side, checked field by field
type Loose = any;

const model = new StandInModel();
let ctx: Awaited<ReturnType<typeof makeMercury>>;
let me: Principal;
beforeAll(() => model.start());
afterAll(() => model.stop());
beforeEach(async () => {
  model.reset();
  vi.stubEnv('MERCURY_ENABLE_MOCK', undefined); // only the models of this test
  ctx = await makeMercury({ ...model.config(), tools: { projectFolders: { model: 'acme/coder' } }, agent: { compression: { keepLast: 2 } } });
  me = ctx.m.users.principalFor(ctx.m.users.register('ann', 'a-long-password-1'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await ctx.close();
});

const say = (input: string, extra: Record<string, unknown> = {}) => ctx.m.commands.handle({ input, principal: me, platform: 'web', ...extra });
/** The model the last answer came from, as the service was asked for it. */
const asked = () => model.bodies.filter((b) => b.tools?.length).at(-1)!.model;

describe('which model works', () => {
  const settings = { folderModel: 'a/code', defaultModel: 'a/usual' };
  it.each([
    [{ inFolder: true }, 'a/code'],
    [{ inFolder: false }, 'a/usual'],
    [{ inFolder: true, picked: 'b/mine' }, 'b/mine'],
    [{ inFolder: true, picked: 'b/mine', own: 'c/this' }, 'c/this'],
    [{ inFolder: true, picked: 'auto' }, 'a/code'],
    [{ inFolder: false, picked: 'auto' }, 'auto'],
    [{ inFolder: true, folderModel: null }, 'a/usual'],
    [{ inFolder: true, folderModel: null, picked: 'auto' }, 'auto'],
  ])('%j: %s, in the page as on the server', (c, expected) => {
    const set = { ...settings, ...c } as { inFolder: boolean; folderModel: string | null; defaultModel: string; own?: string; picked?: string };
    expect(modelInUse(set)).toBe(expected);
    const { config } = ctx.m;
    config.llm.defaultModel = set.defaultModel;
    config.tools.projectFolders.model = set.folderModel ?? undefined;
    expect(ctx.m.agent.modelInUse(set.own ?? set.picked, set.inFolder)).toBe(expected);
  });
});

describe('/model', () => {
  it('shows what is really used, changes it for the conversation, and goes back', async () => {
    await ctx.m.folders.create(me, { name: 'app' });
    const { sessionId } = await say('hi', { projectFolder: 'app' });
    expect(asked()).toBe('coder');
    const inside = (input: string) => say(input, { sessionId });
    expect((await inside('/model')).output).toBe('Current: acme/coder\nAvailable: acme/m, acme/coder');
    expect(await inside('/model acme/m')).toMatchObject({ output: 'Model for this session: acme/m', data: { model: 'acme/m' } });
    await inside('hi');
    expect(asked()).toBe('m');
    expect(await inside('/model auto')).toMatchObject({ output: 'Model for this session: acme/coder', data: { model: null } });
    await inside('hi');
    expect(asked()).toBe('coder');
    expect((await say('/model')).output).toContain('Current: acme/m'); // outside of a folder: the usual one
  });

  it('refuses a name that cannot work at once, and keeps what was set', async () => {
    const { sessionId } = await say('hi');
    await say('/model acme/coder', { sessionId });
    for (const [typed, reason] of [['coder', /must be "<provider>\/<model>"/], ['nobody/x', /Unknown or unconfigured provider "nobody"/]] as const) {
      const r = await say(`/model ${typed}`, { sessionId });
      expect(r.output).toMatch(reason);
      expect(r.output).toContain('Available: acme/m, acme/coder');
      expect(r.data).toBeUndefined();
    }
    await say('hi', { sessionId });
    expect(asked()).toBe('coder');
  });

  it('a conversation that begins with a command keeps its folder and its code mode', async () => {
    await ctx.m.folders.create(me, { name: 'app' });
    const { sessionId } = await say('/model acme/m', { projectFolder: 'app', codeMode: 'plan' });
    expect(ctx.m.memory.episodic.getSession(sessionId)).toMatchObject({ model: 'acme/m', meta: { folder: 'app', code: { mode: 'plan' } } });
  });
});

describe('web', () => {
  let app: FastifyInstance;
  let call: (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => Promise<{ status: number; body: Loose }>;
  beforeEach(async () => {
    app = await createServer(ctx.m);
    const { token } = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ann', password: 'a-long-password-1' } })).json();
    call = async (method, url, payload) => {
      const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
      return { status: r.statusCode, body: r.json() };
    };
  });
  afterEach(() => app.close());

  it('says which model folders use, and changes the one of a conversation', async () => {
    expect((await call('GET', '/api/models')).body).toMatchObject({ defaultModel: 'acme/m', folderModel: 'acme/coder' });
    await call('POST', '/api/folders', { name: 'app' });
    const { sessionId } = (await call('POST', '/api/chat', { message: 'hi', folder: 'app' })).body;
    const url = `/api/sessions/${sessionId}`;
    const own = async () => (await call('GET', url)).body.session.model ?? null;
    expect([asked(), await own()]).toEqual(['coder', null]);
    await call('POST', '/api/chat', { message: 'hi', sessionId, model: 'acme/m' }); // chosen in the settings of the chat
    expect([asked(), await own()]).toEqual(['m', null]);

    expect((await call('PATCH', url, { model: 'acme/m' })).status).toBe(200);
    expect(await own()).toBe('acme/m');
    await call('POST', '/api/chat', { message: 'hi', sessionId });
    expect(asked()).toBe('m');
    // A wrong name changes nothing, not even what came with it.
    for (const bad of ['coder', 'nobody/x', 7]) expect((await call('PATCH', url, { model: bad, code: 'auto' })).status, String(bad)).toBe(400);
    expect((await call('GET', url)).body.session).toMatchObject({ model: 'acme/m', code: null });
    expect((await call('PATCH', '/api/sessions/ses_none', { model: 'acme/m' })).status).toBe(404);
    const { title } = (await call('GET', url)).body.session;
    expect((await call('PATCH', url, { model: null })).status).toBe(200);
    expect((await call('GET', url)).body.session).toMatchObject({ title });
    expect(await own()).toBeNull();
  });

  it("another user's conversation keeps its model", async () => {
    const ben = ctx.m.users.register('ben', 'a-long-password-2');
    const theirs = ctx.m.memory.episodic.createSession(ben.id, { platform: 'web' });
    expect((await call('PATCH', `/api/sessions/${theirs.id}`, { model: 'acme/coder' })).status).toBe(404);
    expect(ctx.m.memory.episodic.getSession(theirs.id)!.model).toBeUndefined();
  });
});

describe('editor and terminal', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-model-')));
  writeFileSync(join(dir, 'a.txt'), 'x\n');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('editor: offers modes and models as menus, and works with the chosen one', async () => {
    const state = createAcpState();
    const agent = createAcpAgent(ctx.m, ctx.m.principalFor());
    const send = async (method: string, params: Record<string, unknown> = {}) => (await handleAcpMessage(state, agent, { jsonrpc: '2.0', id: 1, method, params }, () => undefined)) as { result?: Loose; error?: { message: string } };
    await send('initialize');
    const { sessionId, modes, configOptions } = (await send('session/new', { cwd: dir })).result;
    expect(modes.currentModeId).toBe('ask'); // for editors that know no menus
    expect(configOptions).toMatchObject([
      { id: 'mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'plan', name: 'Plan' }, { value: 'ask' }, { value: 'auto' }, { value: 'chat' }] },
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'acme/coder', options: [{ value: 'acme/coder', name: 'acme/coder' }, { value: 'acme/m' }] },
    ]);
    const prompt = async () => {
      await send('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'go' }] });
      return asked();
    };
    expect(await prompt()).toBe('coder');
    const choose = (configId: unknown, value: unknown) => send('session/set_config_option', { sessionId, configId, value });
    expect((await choose('model', 'acme/m')).result.configOptions).toMatchObject([{ id: 'mode', currentValue: 'ask' }, { id: 'model', currentValue: 'acme/m' }]);
    expect(await prompt()).toBe('m');
    // The answer names all menus, and the mode is the same one that session/set_mode changes.
    expect((await choose('mode', 'plan')).result.configOptions).toMatchObject([{ currentValue: 'plan' }, { currentValue: 'acme/m' }]);
    await send('session/set_mode', { sessionId, modeId: 'auto' });
    expect((await choose('model', 'acme/coder')).result.configOptions).toMatchObject([{ currentValue: 'auto' }, { currentValue: 'acme/coder' }]);
    for (const [id, value] of [['model', 'nobody/x'], ['mode', 'root'], ['speed', 'fast'], [undefined, 1]]) expect((await choose(id, value)).error!.message).toMatch(/unknown option/);
    expect((await send('session/set_config_option', { sessionId: 'x', configId: 'mode', value: 'ask' })).error!.message).toMatch(/unknown session/);

    // Without a project there are no modes, and the usual model is the current one.
    expect((await send('session/new', {})).result.configOptions).toMatchObject([{ id: 'model', currentValue: 'acme/m' }]);
  });

  it('editor: offers only models this user may use and that are switched on, and no menu for a single one', () => {
    const models = (p = ctx.m.principalFor()) => createAcpAgent(ctx.m, p).models!(dir)?.availableModels.map((x) => x.id);
    expect(models()).toEqual(['acme/coder', 'acme/m']);
    ctx.m.providers.upsertProfile({ ...ctx.m.providers.profile('acme/m'), enabled: false });
    expect(models()).toBeUndefined();
    ctx.m.providers.upsertProfile({ ...ctx.m.providers.profile('acme/m'), enabled: true, displayName: 'The usual one' });
    expect(createAcpAgent(ctx.m, ctx.m.principalFor()).models!(dir)!.availableModels[1]).toEqual({ id: 'acme/m', name: 'The usual one', description: 'acme/m' });
  });

  it('terminal: shows the model of the folder, and /model wins over --model', async () => {
    const typed = ['hi', '/model acme/coder', 'hi'];
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((x = '') => void lines.push(String(x)));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const used: string[] = [];
    try {
      await repl(ctx.m, me, { folder: { kind: 'local', dir }, codeMode: 'ask', model: 'acme/m' } as Loose, {
        on: () => undefined,
        close: () => undefined,
        question: async () => {
          if (model.bodies.length) used.push(asked());
          if (!typed.length) throw new Error('closed');
          return typed.shift();
        },
      } as Loose);
    } finally {
      log.mockRestore();
      write.mockRestore();
    }
    expect(lines.join('\n')).toContain('Model: acme/m. /model shows and changes it, /model code <provider/model> sets yours for all work on code.');
    expect(used).toEqual(['m', 'm', 'coder']);
  });
});

describe('how much a model can read', () => {
  it('is known for current names', () => {
    for (const id of ['gpt-5', 'gpt-6.2-sol', 'gpt-10', 'route-llm']) expect(guessCapabilities(id).contextWindow, id).toBe(128_000);
    expect(guessCapabilities('gpt-6.2-sol').vision).toBe(true);
    expect(guessCapabilities('gpt-4').contextWindow).toBe(guessCapabilities('whatever').contextWindow);
  });

  it('is asked for before a conversation is shortened, once', async () => {
    const compressed: unknown[] = [];
    ctx.m.bus.on('context.compressed', (e: unknown) => compressed.push(e));
    const long = 'word '.repeat(9_000); // more than the 8,192 tokens that are assumed for an unknown name
    const talk = async (id: string, sessionId: string) => {
      for (const input of [long, 'short', 'short', 'short']) expect((await say(input, { sessionId, model: id })).run?.status).toBe('completed');
    };
    model.listed = [{ id: 'new', context_length: 200_000 }, { id: 'other', context_window: 100_000 }, { id: 'silent', context_length: null }];
    await talk('acme/new', 'ses_new');
    await talk('acme/other', 'ses_other');
    expect(compressed).toEqual([]);
    expect(ctx.m.providers.capabilities('acme/new').contextWindow).toBe(200_000);
    await talk('acme/silent', 'ses_silent');
    expect(compressed.length).toBeGreaterThan(0);
    expect(model.listAsked).toBe(1);
    // What the settings say about a model counts more than the list.
    model.listed = [{ id: 'm', context_length: 5 }];
    await ctx.m.providers.get('acme')!.listModels!();
    expect(ctx.m.providers.capabilities('acme/m').contextWindow).toBe(128_000);
  });
});
