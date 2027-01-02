/**
 * v6.10.0 (GAPS §2db): tools on demand. What a model gets to see, how it finds and runs the other tools, and
 * that approvals, modes, receipts and events only ever know the real tool.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_TOKENS, CORE_TOOLS, ConfigSchema, FIND_TOOLS, ToolOffer, USE_TOOL, buildTrace, changeLoading, defineTool, loadingReport, oftenUsed, realCall, suitsOnDemand, toolText, withToolNote,
  type AnyTool, type ChatMessage, type MercuryConfig, type RunResult,
} from '@mercury/core';
import { localRunFolder } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { promptSizeCmd, toolsCmd } from '../packages/cli/src/commands.js';
import { parseArgs } from '../packages/cli/src/args.js';
import { activityParts, buildActivityTrace } from '../packages/server/public/js/chat-helpers.js';
import { StandInModel, type Answer, type SentBody } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const GOOD = 'acme/claude-sonnet-5';
const SMALL = 'acme/qwen3.5-9b';

const make = (name: string, more: Partial<AnyTool> = {}): AnyTool => defineTool({ name, description: `does ${name.replace(/_/g, ' ')}`, toolset: 'misc', risk: 'safe', parameters: { type: 'object', properties: { text: { type: 'string', description: 'x'.repeat(200) } } }, execute: async () => 'ok', ...more } as never) as AnyTool;
const settings = (loading: string, alwaysLoaded: string[] = []): MercuryConfig => ConfigSchema.parse({ tools: { loading, alwaysLoaded } });
const core = (n: string): boolean => CORE_TOOLS.includes(n);
const offerOf = (tools: AnyTool[], loading = 'on-demand', keep: string[] = [], suits = (_: string) => true, reserved = false): ToolOffer => new ToolOffer(tools, settings(loading, keep), core, suits, reserved);
const names = (o: ToolOffer, model = GOOD): string[] => o.for(model).tools.map((t) => t.name);
const many = Array.from({ length: 40 }, (_, i) => make(`thing_${i}`));

describe('the call a model means', () => {
  const call = (args: Record<string, unknown>, name = USE_TOOL) => realCall({ id: 'c', name, arguments: args });
  it('is the tool that use_tool names', () => {
    expect(call({ name: 'archive', arguments: { a: 1 } })).toEqual({ id: 'c', name: 'archive', arguments: { a: 1 } });
    expect(call({ name: ' archive ', arguments: '{"a":1}' })).toMatchObject({ name: 'archive', arguments: { a: 1 } });
    expect(call({ name: 'archive', a: 1 })).toMatchObject({ name: 'archive', arguments: { a: 1 } });
    expect(call({ name: 'archive', arguments: '' })).toMatchObject({ name: 'archive', arguments: {} });
    expect(call({ name: 'archive' })).toMatchObject({ name: 'archive', arguments: {} });
  });
  it('never runs with arguments that cannot be read', () => {
    for (const bad of ['{"a":', '[1]', 7, [1]]) expect(call({ name: 'archive', arguments: bad }), String(bad)).toMatchObject({ name: 'archive', incomplete: true });
  });
  it('stays as it is for every other call', () => {
    for (const c of [{ id: 'c', name: 'archive', arguments: { name: 'x', arguments: {} } }, { id: 'c', name: USE_TOOL, arguments: {} }, { id: 'c', name: USE_TOOL, arguments: { name: 'x' }, incomplete: true }]) expect(realCall(c as never)).toBe(c);
  });
});

describe('what a model gets', () => {
  const tools = [make('read_file'), ...many];
  it('is everything with "all", and the daily tools plus two with "on-demand"', () => {
    expect(names(offerOf(tools, 'all'))).toHaveLength(41);
    expect(offerOf(tools, 'all').for(GOOD).note).toBeUndefined();
    const o = offerOf(tools);
    expect(names(o)).toEqual(['read_file', FIND_TOOLS, USE_TOOL]);
    for (let i = 0; i < 40; i++) expect(o.for(GOOD).note).toContain(`thing_${i}`);
    expect(o.tokens(GOOD)).toBeLessThan(offerOf(tools, 'all').tokens(GOOD) / 3);
    expect(o.for(GOOD)).toBe(o.for(GOOD)); // the same object each time, so the prompt cache of the provider holds
  });
  it('"auto" looks at the size and at the model', () => {
    const large = Array.from({ length: 150 }, (_, i) => make(`thing_${i}`));
    const suits = (m: string): boolean => m === GOOD;
    expect(names(offerOf(large, 'auto', [], suits))).toEqual([FIND_TOOLS, USE_TOOL]);
    expect(names(offerOf(large, 'auto', [], suits), SMALL)).toHaveLength(150);
    const few = offerOf(many, 'auto', [], suits);
    expect(few.leftOut).toBeLessThan(AUTO_TOKENS);
    expect(names(few)).toHaveLength(40);
    expect(names(offerOf(large, 'on-demand', [], suits), SMALL)).toHaveLength(2); // the user decided
    expect(names(offerOf([make('read_file'), make('one')]))).toEqual(['read_file', 'one']); // nothing to gain
  });
  it('keeps the tools and categories of the own list, and everything when a name is taken', () => {
    const mixed = [...many, make('mail_send', { toolset: 'mail' }), make('mail_read', { toolset: 'mail' })];
    expect(names(offerOf(mixed, 'on-demand', ['thing_3', 'mail']))).toEqual(['thing_3', 'mail_send', 'mail_read', FIND_TOOLS, USE_TOOL]);
    expect(names(offerOf(mixed, 'on-demand', [], undefined, true))).toHaveLength(42);
  });
  it('suits good models, not small ones and not those that give up instead of looking', () => {
    const suits = (id: string, more = {}): boolean => suitsOnDemand({ id, quality: 0.5, tools: true, ...more } as never);
    for (const id of ['x/claude-haiku-5.5', 'x/claude-sonnet-5.6', 'x/gemini-3.8-flash', 'x/gemini-4-neon', 'x/gpt-6.1-terra', 'x/gpt-6-luna-pro', 'x/deepseek-v4.1-flash', 'x/qwen3.8-27b', 'x/qwen4-35b-a3b', 'chatllm/route-llm']) expect(suits(id), id).toBe(true);
    for (const id of ['x/qwen3.5-9b', 'x/gpt-5.4-mini', 'x/gpt-5-nano', 'x/gpt-oss-120b', 'x/gpt-oss-20b', 'x/o4-mini', 'meta-llama/llama-3.3-70b-instruct', 'mistralai/mistral-medium-3-5', 'x/gemma-3-27b', 'x/nobody-knows']) expect(suits(id), id).toBe(false);
    expect(suits('x/nobody-knows', { quality: 0.8 })).toBe(true); // the user rated it
    expect(suits('x/claude-haiku-5.5', { tools: false })).toBe(false);
  });
  it('writes the note behind the stable part of the system message', () => {
    const before: ChatMessage[] = [{ role: 'system', content: 'AB', stable: 1 }, { role: 'user', content: 'hi' }];
    const after = withToolNote(before, 'note');
    expect(after[0]).toEqual({ role: 'system', content: 'A\n\nnoteB', stable: 7 });
    expect(before[0]!.content).toBe('AB');
    expect(withToolNote([{ role: 'user', content: 'hi' }], 'note')[0]).toEqual({ role: 'system', content: 'note' });
    expect(withToolNote(before, undefined)).toBe(before);
  });
  it('stays within what providers accept and what is worth it', () => {
    const o = offerOf(many);
    for (const t of o.for(GOOD).tools.slice(-2)) expect(t.description.length, t.name).toBeLessThan(1024);
    const server = Array.from({ length: 3000 }, (_, i) => make(`mcp_big_operation_number_${i}`, { toolset: 'mcp:big', source: 'mcp:big' }));
    const { note } = offerOf(server).for(GOOD);
    expect(note).toContain('3000 tools, for example operation_number_0');
    expect(note!.length).toBeLessThan(13_000);
    const sets = Array.from({ length: 900 }, (_, i) => make(`tool_with_a_long_name_${i}`, { toolset: `category_${i}` }));
    expect(offerOf(sets).for(GOOD).note!.length).toBeLessThan(13_000);
  });
});

describe('find_tools', () => {
  const tools = [
    make('read_file'), ...many,
    make('archive', { description: 'Create or extract zip and tar archives' }),
    make('schedule_create', { description: 'Run a prompt at a later time', toolset: 'schedule' }),
    make('mcp_web_click', { description: 'Click an element', toolset: 'mcp:web', source: 'mcp:web' }),
    make('mcp_shop_click', { description: 'Click a product', toolset: 'mcp:shop', source: 'mcp:shop' }),
    make('mcp_shop_order', { description: 'Order a product', toolset: 'mcp:shop', source: 'mcp:shop' }),
  ];
  const o = offerOf(tools);
  it('shows tools by name, also by the short one of an MCP tool', () => {
    const r = o.find({ names: ['archive', 'order'] });
    expect(r.names).toEqual(['archive', 'mcp_shop_order']);
    expect(r.text).toContain('"parameters"');
    expect(o.find({ names: 'archive, schedule_create' }).names).toEqual(['archive', 'schedule_create']);
    expect(o.find({ names: ['click'] }).names).toEqual(['mcp_web_click', 'mcp_shop_click']);
    expect(o.nameOf('order')).toBe('mcp_shop_order');
    expect(o.nameOf('click')).toBe('click'); // two of them: nobody knows which
    const { note } = o.for(GOOD);
    expect(note).toContain('mcp:shop: mcp_shop_click, order');
  });
  it('searches by what a tool does', () => {
    expect(o.find({ query: 'extract a zip file' }).names[0]).toBe('archive');
    expect(o.find({ query: 'scheduling' }).names[0]).toBe('schedule_create');
    expect(o.find({ query: 'order products' }).names[0]).toBe('mcp_shop_order');
  });
  it('helps when nothing fits', () => {
    expect(o.find({ names: ['create_archive'] })).toMatchObject({ names: expect.arrayContaining(['archive']), text: expect.stringContaining('There is no tool named create_archive') });
    expect(o.find({ names: ['read_file'] })).toEqual({ names: [], text: 'Already in your list, call directly: read_file.' });
    expect(o.find({ query: 'quantum' }).text).toContain('Nothing found');
    expect(o.find({}).text).toContain('Nothing to look for');
    expect(o.find({ names: [3, null], query: 5 }).names).toEqual([]);
    const all = o.find({ names: many.map((t) => t.name) });
    expect(all.names).toHaveLength(10);
    expect(all.text).toContain('Left out: thing_10');
  });
});

describe('a conversation', () => {
  const model = new StandInModel();
  let m: Mercury;
  let dir: string;
  let close: () => Promise<void>;
  let ran: Array<Record<string, unknown>>;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  const start = async (loading = 'on-demand', over: Record<string, unknown> = {}): Promise<void> => {
    const llm = { defaultModel: GOOD, providers: { acme: { type: 'openai-compatible', baseUrl: model.url, enabled: true }, gone: { type: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', enabled: true } }, models: [GOOD, SMALL, 'gone/claude-opus-5'].map((id) => ({ id, contextWindow: 128_000 })) };
    ({ m, dir, close } = await makeMercury({ llm, router: { fallback: [SMALL] }, reflection: { enabled: false }, tools: { loading }, ...over }));
    process.env.MERCURY_HOME = dir; // settings that are saved go there, not to the home of this computer
    m.users.register('ann', 'a-long-password-1');
    ran = [];
    m.tools.register(make('ship_parcel', { description: 'Send a parcel to an address', toolset: 'post', risk: 'moderate', parameters: { type: 'object', properties: { address: { type: 'string' } }, required: ['address'] }, execute: async (a: Record<string, unknown>) => (ran.push(a), 'parcel 7 is on its way') } as never));
  };
  beforeEach(() => model.reset());
  const home = process.env.MERCURY_HOME;
  afterEach(async () => {
    await close();
    if (home === undefined) delete process.env.MERCURY_HOME;
    else process.env.MERCURY_HOME = home;
  });

  const steps = (): SentBody[] => model.bodies.filter((b) => b.tools?.length);
  const say = (...answers: Answer[]): void => void (model.next = (b) => (b.tools?.length ? answers[Math.min(steps().length, answers.length) - 1]! : 'title'));
  const run = (input = 'send it', over: Record<string, unknown> = {}): Promise<RunResult> => m.agent.run({ principal: m.principalFor(), input, platform: 'cli', ...over });
  const results = (): string[] => steps().at(-1)!.messages.filter((x) => x.role === 'tool').map((x) => x.content);
  const sent = (b: SentBody): string[] => b.tools!.map((t) => t.function.name);
  const look: Answer = [{ name: FIND_TOOLS, args: { names: ['ship_parcel'] } }];
  const ship: Answer = [{ name: USE_TOOL, args: { name: 'ship_parcel', arguments: { address: 'Main St 1' } } }];

  it('finds and runs a tool, and everything that is kept about it names the real one', async () => {
    await start();
    const events: Array<{ type: string; data?: Record<string, unknown> }> = [];
    m.bus.on('*', (e) => void events.push(e as never));
    say(look, ship, 'sent');
    const r = await run();
    expect(r.output).toBe('sent');
    expect(ran).toEqual([{ address: 'Main St 1' }]);
    expect(sent(steps()[0]!).length).toBeLessThan(25);
    expect(steps()[0]!.messages[0]!.content).toContain('## More tools');
    expect(steps()[0]!.messages[0]!.content).toContain('post: ship_parcel');
    expect(results()[0]).toContain('"address"');
    expect(results()[1]).toContain('parcel 7');
    // The beginning of every request is the same, so the prompt cache of the provider works.
    for (const b of steps()) expect([b.tools, b.messages[0]]).toEqual([steps()[0]!.tools, steps()[0]!.messages[0]]);
    const of = (type: string) => events.filter((e) => e.type === type).map((e) => e.data);
    expect(of('tools.found')).toMatchObject([{ names: ['ship_parcel'] }]);
    expect(of('tool.call')).toMatchObject([{ name: 'ship_parcel', args: '{"address":"Main St 1"}' }]);
    expect(of('tool.result')).toMatchObject([{ name: 'ship_parcel', ok: true }]);
    expect(of('tool.miss')).toEqual([]);
    expect(of('llm.request')[0]).toMatchObject({ onDemand: true, tools: sent(steps()[0]!).length });
    expect(of('llm.response')[1]).toMatchObject({ toolCalls: ['ship_parcel'] });
    const receipt = m.receipts.get(r.runId)!;
    expect(receipt.actions.map((a) => a.tool)).toEqual(['ship_parcel']);
    expect(JSON.stringify(receipt)).not.toContain(USE_TOOL);
    const shown = activityParts(buildActivityTrace(events as never)[0]!)!;
    expect(shown).toMatchObject({ word: 'found', about: 'ship_parcel' });
    expect(JSON.stringify(buildTrace(events as never))).toContain('ship_parcel');

    // The next question: the conversation goes on with what the model already knows.
    model.reset();
    say(ship, 'again');
    await run('once more', { sessionId: r.sessionId });
    expect(ran).toHaveLength(2);
    expect(steps().at(-1)!.messages.some((x) => x.tool_calls?.some((c) => c.function.name === FIND_TOOLS))).toBe(true);
  });

  it('asks before the real tool, and red stays red', async () => {
    await start();
    const asked: Array<string | undefined> = [];
    m.approvals.setHandler('cli', async (req) => (asked.push(req.tool), false));
    m.config.tools.approvals.toolStates.ship_parcel = 'yellow';
    say(ship, 'no');
    await run();
    expect(asked).toEqual(['ship_parcel']);
    expect(ran).toEqual([]);
    m.config.tools.approvals.toolStates.ship_parcel = 'red';
    await run();
    expect(asked).toHaveLength(1);
    expect(ran).toEqual([]);
  });

  it('in code mode the mode decides about the real tool', async () => {
    await start('on-demand', { tools: { loading: 'on-demand', codeMode: { extraTools: ['ship_parcel', ...many.map((t) => t.name)] } } });
    for (const t of many) m.tools.register(t);
    const asked: Array<string | undefined> = [];
    m.approvals.setHandler('cli', async (req) => (asked.push(req.tool), true));
    say(look, ship, 'done');
    await run('plan it', { folder: localRunFolder(dir), codeMode: 'plan' });
    expect(results()[1]).toMatch(/plan/i);
    expect([ran, asked]).toEqual([[], []]);
    model.reset();
    say(look, ship, 'done');
    await run('do it', { folder: localRunFolder(dir), codeMode: 'ask' });
    expect(steps()[0]!.messages[0]!.content).toContain('ship_parcel');
    expect(asked).toEqual(['ship_parcel']);
    expect(ran).toHaveLength(1);
  });

  it('a switched-off tool is neither named, found nor run', async () => {
    await start('on-demand', { tools: { loading: 'on-demand', disabled: ['ship_parcel'] } });
    say(look, ship, 'no');
    await run();
    expect(steps()[0]!.messages[0]!.content).not.toContain('ship_parcel');
    expect(results()[0]).toContain('There is no tool named ship_parcel');
    expect(ran).toEqual([]);
  });

  it('tells the parameters after wrong arguments, and where to look after a wrong name', async () => {
    await start();
    say([{ name: USE_TOOL, args: { name: 'ship_parcel', arguments: { to: 'x' } } }], [{ name: 'send_parcel', args: {} }], 'ok');
    await run();
    expect(results()[0]).toContain('Parameters of ship_parcel: {"type":"object"');
    expect(results()[1]).toMatch(/Tools that come close: .*ship_parcel.*find_tools/);
  });

  it('a tool of its own list is called directly, a tool on demand may be too', async () => {
    await start('on-demand', { tools: { loading: 'on-demand', alwaysLoaded: ['post'] } });
    say([{ name: 'ship_parcel', args: { address: 'A' } }], [{ name: 'calculator', args: { expression: '2+3' } }], 'ok');
    await run();
    expect(sent(steps()[0]!)).toContain('ship_parcel');
    expect(ran).toEqual([{ address: 'A' }]);
    expect(results()[1]).toContain('5');
  });

  it('looking for a tool does not use up the steps of a run', async () => {
    await start('on-demand', { agent: { maxIterations: 2 } });
    say(look, [{ name: FIND_TOOLS, args: { query: 'parcel' } }], ship, 'sent');
    expect((await run()).output).toBe('sent');
    say(look);
    const r = await run();
    expect(steps().length).toBeLessThan(14);
    expect(r.limit).toBeTruthy();
  });

  it('every model that may answer gets what suits it', async () => {
    await start('auto');
    say('a');
    await run('hi', { model: GOOD });
    await run('hi', { model: SMALL });
    const [good, small] = steps();
    expect(sent(good!)).toContain(FIND_TOOLS);
    expect(sent(small!)).not.toContain(FIND_TOOLS);
    expect(sent(small!).length).toBeGreaterThan(100);
    expect(small!.messages[0]!.content).not.toContain('## More tools');
    // The first model does not answer, so a small one takes over in the same step.
    model.reset();
    say('b');
    expect((await run('hi', { model: 'gone/claude-opus-5' })).output).toBe('b');
    expect(sent(steps()[0]!).length).toBe(sent(small!).length);
  }, 60_000);

  it('a change of the setting holds from the next step on, also in a conversation that began with the other one', async () => {
    await start();
    say(look, ship, 'sent');
    const r = await run();
    model.reset();
    say([{ name: 'calculator', args: { expression: '1+1' } }], ship, 'sent');
    const off = m.bus.on('*', (e) => { if (e.type === 'tool.call') changeLoading({ config: m.config, tools: m.tools }, { loading: 'all' }); });
    await run('again', { sessionId: r.sessionId });
    off();
    expect(sent(steps()[0]!)).toContain(USE_TOOL);
    expect(sent(steps()[1]!)).not.toContain(USE_TOOL);
    expect(ran).toHaveLength(2);
  });

  it('leaves a tool of the same name alone', async () => {
    await start();
    let asked = 0;
    m.tools.register(make(FIND_TOOLS, { execute: async () => (asked++, 'my own') } as never));
    say([{ name: FIND_TOOLS, args: { text: 'x' } }], 'ok');
    await run();
    expect(asked).toBe(1);
    expect(sent(steps()[0]!)).toContain('ship_parcel');
    expect(steps()[0]!.messages[0]!.content).not.toContain('## More tools');
  });

  it('web and terminal show the numbers and change the setting', async () => {
    await start('all');
    const app = await createServer(m);
    const login = async (username: string, password: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })).json().token as string;
    const admin = await login('ann', 'a-long-password-1');
    m.users.register('bob', 'a-long-password-2');
    const bob = await login('bob', 'a-long-password-2');
    const call = async (method: 'GET' | 'POST', token: string, payload?: object) => {
      const r = await app.inject({ method, url: '/api/tools/loading', payload, headers: { authorization: `Bearer ${token}` } });
      return { status: r.statusCode, body: r.json() };
    };
    const now = (await call('GET', bob)).body;
    expect(now).toMatchObject({ loading: 'all', model: GOOD, suits: true, active: false, alwaysLoaded: [] });
    expect(now.onDemand.tokens).toBeLessThan(now.all.tokens / 3);
    expect(now.leftOut).toBeGreaterThan(AUTO_TOKENS);
    expect(now.often).toBeUndefined();
    expect((await call('POST', bob, { loading: 'auto' })).status).toBe(403);
    expect((await call('POST', admin, { loading: 'sometimes' })).status).toBe(400);
    expect((await call('POST', admin, { alwaysLoaded: 'archive' })).status).toBe(400);
    expect((await call('POST', admin, { alwaysLoaded: ['no_such_tool'] })).status).toBe(404);
    expect(m.config.tools).toMatchObject({ loading: 'all', alwaysLoaded: [] });
    expect((await call('POST', admin, { loading: 'auto', alwaysLoaded: ['post', 'archive', 'post'] })).body).toMatchObject({ loading: 'auto', active: true, alwaysLoaded: ['post', 'archive'], often: [] });
    for (let i = 0; i < 5; i++) m.bus.emit({ type: 'tool.call', data: { name: 'calculator' } });
    for (let i = 0; i < 9; i++) for (const name of ['read_file', 'archive', 'gone_tool']) m.bus.emit({ type: 'tool.call', data: { name } });
    expect(oftenUsed(m.db, { config: m.config, tools: m.tools })).toEqual([{ name: 'calculator', calls: 5 }]);
    await app.close();

    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((s: string) => void lines.push(String(s)));
    const cli = async (...a: string[]): Promise<string> => { lines.length = 0; await toolsCmd(m, parseArgs(['tools', ...a])); return lines.join('\n'); };
    try {
      expect(await cli('loading')).toMatch(/loading {8}auto[\s\S]*gets its tools on demand[\s\S]*post, archive/);
      expect(await cli('keep', 'calculator')).toContain('post, archive, calculator');
      expect(await cli('unkeep', 'post')).toContain('archive, calculator');
      expect(await cli('loading', 'on-demand')).toMatch(/loading {8}on-demand/);
      expect(JSON.parse(await cli('loading', '--json'))).toMatchObject({ loading: 'on-demand', alwaysLoaded: ['archive', 'calculator'] });
      await expect(cli('unkeep', 'post')).rejects.toThrow('not in your list');
      await expect(cli('keep', 'nothing')).rejects.toThrow('unknown tool or toolset');
      await expect(cli('loading', 'never')).rejects.toThrow('must be all, auto or on-demand');
      lines.length = 0;
      promptSizeCmd(m, parseArgs(['prompt-size', '--json']));
      const part = (JSON.parse(lines.join('\n')) as { components: Array<{ name: string; chars: number }> }).components.find((c) => c.name === 'tool descriptions')!;
      const deps = { config: m.config, tools: m.tools, providers: m.llm.registry };
      expect(part.chars).toBe(toolText(deps, GOOD).length);
      changeLoading(deps, { loading: 'all' });
      expect(toolText(deps, GOOD).length).toBeGreaterThan(part.chars * 2);
      // Without a known model the router decides, and nothing is said about one.
      expect(loadingReport(deps, 'auto')).not.toHaveProperty('model');
      changeLoading(deps, { loading: 'auto' });
      expect(toolText(deps, 'auto').length).toBeGreaterThan(part.chars * 2);
    } finally {
      log.mockRestore();
    }
  });
});
