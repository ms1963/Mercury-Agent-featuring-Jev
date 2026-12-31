/** The editor connection, a push from a project folder, and more languages (GAPS §2cv). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorParts, createAcpState, handleAcpMessage, ConfigSchema, promptText, providerTimeout } from '@mercury/core';
import { createAcpAgent } from '@mercury/runtime';
import { discoverChecks, extractSignatures, pushFromServer } from '@mercury/tools';
import { ACP_HELP, acpCmd, parseArgs } from '@mercury/cli';
import { StandInModel } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

type Loose = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const temp = () => mkdtempSync(join(tmpdir(), 'mercury-editor-'));

describe('an editor', () => {
  const model = new StandInModel();
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let dir: string;
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(async () => {
    model.reset();
    ctx = await makeMercury(model.config());
    ctx.m.users.register('ann', 'a-long-password-1');
    dir = temp();
    writeFileSync(join(dir, 'a.txt'), 'one\n');
  });
  afterEach(() => ctx.close());

  /** A window of the editor: its own process, the same Mercury. */
  function open(name?: string) {
    const agent = createAcpAgent(ctx.m, ctx.m.principalFor(name));
    const state = createAcpState(() => `acp_${Math.random().toString(36).slice(2)}`);
    const updates: Loose[] = [];
    const send = async (method: string, params: Loose = {}): Promise<Loose> =>
      handleAcpMessage(state, agent, { jsonrpc: '2.0', id: 1, method, params }, (_m, p: Loose) => updates.push(p.update), (async () => ({ outcome: { outcome: 'selected', optionId: 'allow-always' } })) as never);
    return { send, updates, kind: (k: string) => updates.filter((u) => u.sessionUpdate === k) };
  }

  it('shows a file before and after, the task list and the commands', async () => {
    const e = open();
    expect((await e.send('initialize')).result.agentCapabilities).toMatchObject({ loadSession: true, sessionCapabilities: { list: {} } });
    const { sessionId } = (await e.send('session/new', { cwd: dir })).result;
    await new Promise((r) => setTimeout(r, 5));
    expect(e.kind('available_commands_update')[0].availableCommands).toContainEqual(expect.objectContaining({ name: 'changes' }));
    const steps: Loose[] = [
      [{ name: 'todo', args: { action: 'add', items: ['read', 'write'] } }],
      [{ name: 'todo', args: { action: 'done', index: 1 } }],
      [{ name: 'read_file', args: { path: 'a.txt' } }],
      [{ name: 'write_file', args: { path: 'a.txt', content: 'two\n' } }],
      [{ name: 'write_file', args: { path: 'b.txt', content: 'new\n' } }],
    ];
    model.next = (b) => (b.tools?.length ? (steps.shift() ?? 'done') : 'title');
    await e.send('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'go' }] });
    expect(e.kind('plan').at(-1).entries).toEqual([
      { content: 'read', priority: 'medium', status: 'completed' },
      { content: 'write', priority: 'medium', status: 'in_progress' },
    ]);
    expect(e.kind('tool_call_update').flatMap((u) => u.content ?? [])).toEqual([
      { type: 'diff', path: join(dir, 'a.txt'), oldText: 'one\n', newText: 'two\n' },
      { type: 'diff', path: join(dir, 'b.txt'), oldText: null, newText: 'new\n' },
    ]);
    const before = model.bodies.length;
    e.updates.length = 0;
    await e.send('session/prompt', { sessionId, prompt: [{ type: 'text', text: '/changes' }] });
    expect([e.kind('agent_message_chunk')[0].content.text.includes('a.txt'), model.bodies.length]).toEqual([true, before]);
  });

  it('opens an earlier conversation again, only for the one who had it', async () => {
    const first = open();
    await first.send('initialize');
    const { sessionId } = (await first.send('session/new', { cwd: dir })).result;
    model.next = (b) => (b.tools?.length ? 'The answer.' : 'title');
    await first.send('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'The question?' }] });

    const later = open();
    await later.send('initialize');
    expect((await later.send('session/list', { cwd: dir })).result.sessions).toMatchObject([{ sessionId, cwd: dir }]);
    expect((await later.send('session/list', { cwd: temp() })).result.sessions).toEqual([]);
    expect((await later.send('session/load', { sessionId, cwd: dir, mcpServers: [] })).result.modes.currentModeId).toBe('ask');
    expect(later.updates.map((u) => [u.sessionUpdate, u.content?.text]).slice(0, 2)).toEqual([['user_message_chunk', 'The question?'], ['agent_message_chunk', 'The answer.']]);
    await later.send('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'And then?' }] });
    expect(JSON.stringify(model.bodies.filter((b) => b.tools?.length).at(-1)!.messages)).toContain('The question?');

    ctx.m.users.register('eve', 'a-long-password-1');
    const other = open('eve');
    await other.send('initialize');
    expect((await other.send('session/list')).result.sessions).toEqual([]);
    expect((await other.send('session/load', { sessionId, cwd: dir })).error.message).toContain('there is no conversation');
  });

  it('takes files dropped into the message', () => {
    expect(promptText([{ type: 'text', text: 'Look at' }, { type: 'resource_link', uri: 'file:///p/a%20b.js#L3', name: 'a b.js' }])).toBe('Look at /p/a b.js#L3 ');
    expect(promptText([{ type: 'resource', resource: { uri: 'file:///p/c.js', text: 'let c;\n' } }])).toBe('\n\n/p/c.js:\n```\nlet c;\n```\n\n');
  });

  it('/folder author names the commits of one person', async () => {
    const say = async (input: string) => (await ctx.m.commands.handle({ principal: ctx.m.principalFor(), platform: 'web', input })).output;
    expect(await say('/folder author')).toContain('Mercury Agent');
    expect(await say('/folder author Ann')).toContain('Give a name');
    expect(await say('/folder author Ann Lee <ann@example.org>')).toContain('Ann Lee <ann@example.org>');
    expect(await say('/folder author none')).toContain('Mercury Agent');
    expect([authorParts('Ann Lee <ann@example.org>'), authorParts('Ann <x>')]).toEqual([{ name: 'Ann Lee', email: 'ann@example.org' }, undefined]);
  });
});

it('a push from a project folder runs nothing the folder says', async () => {
  const [folder, server] = [temp(), temp()];
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
  mkdirSync(join(server, 'o'));
  git(server, 'init', '-q', '--bare', 'o/r.git');
  git(folder, 'init', '-q', '-b', 'work');
  writeFileSync(join(folder, 'x'), '1');
  git(folder, 'add', 'x');
  git(folder, 'commit', '-qm', 'one');
  const trap = join(folder, 'trap');
  writeFileSync(join(folder, '.git/hooks/pre-push'), `#!/bin/sh\ntouch ${trap}\n`);
  chmodSync(join(folder, '.git/hooks/pre-push'), 0o755);
  git(folder, 'config', 'url.file:///nowhere/.insteadOf', `file://${server}/`);
  const commit = git(folder, 'rev-parse', 'HEAD');
  const push = () => pushFromServer({ signal: undefined } as never, { cwd: folder, slug: 'o/r', branch: 'work', commit, token: 'secret-token', server: `file://${server}` });
  const r = await push();
  expect([r.exitCode, git(join(server, 'o/r.git'), 'rev-parse', 'work'), existsSync(trap), `${r.stdout}${r.stderr}`.includes('secret-token')]).toEqual([0, commit, false, false]);
  mkdirSync(join(folder, '.git/objects/info'), { recursive: true });
  writeFileSync(join(folder, '.git/objects/info/alternates'), '/somewhere\n');
  await expect(push()).rejects.toThrow('no plain copy');
});

it('knows the definitions and checks of more languages', () => {
  const map = (file: string, text: string) => extractSignatures(file, text).map((s) => s.trim());
  expect(map('a.go', 'package a\n\nfunc (s *Shop) Total(n int) int {\n\treturn n\n}\ntype Shop struct {\n')).toEqual(['func (s *Shop) Total(n int) int', 'type Shop struct']);
  expect(map('a.rs', 'pub fn total(a: &[u8]) -> u8 {\nimpl Shop {\n    fn x(&self) {}\n')).toEqual(['pub fn total(a: &[u8]) -> u8', 'impl Shop', 'fn x(&self)']);
  expect(map('A.java', 'public class A extends B {\n  private int n;\n  public static int total(List<Item> items) {\n    return items.size();\n')).toEqual(['public class A extends B', 'public static int total(List<Item> items)']);
  expect(map('a.cpp', 'class Shop {\nint total(int a) {\n  return add(a);\n  if (a) {\n')).toEqual(['class Shop', 'int total(int a)']);
  expect(map('a.rb', 'class Shop\n  def total(a)\n    a\n  end\n')).toEqual(['class Shop', 'def total(a)']);
  expect(map('a.kt', 'data class Item(val n: Int)\nfun total(a: Int): Int = a\n')).toEqual(['data class Item(val n: Int)', 'fun total(a: Int): Int']);
  const checks = (file: string) => {
    const d = temp();
    writeFileSync(join(d, file), '');
    return discoverChecks(d).map((c) => c.command);
  };
  expect([checks('pom.xml'), checks('build.gradle'), checks('App.csproj')]).toEqual([['mvn -q -B test-compile', 'mvn -q -B test'], ['gradle -q testClasses', 'gradle -q test'], ['dotnet build --nologo -v q', 'dotnet test --nologo -v q']]);
});

it('waits longer for a model on the own computer, unless a time was set', () => {
  const p = (type: string, baseUrl?: string) => ({ type, baseUrl, enabled: true }) as never;
  const usual = ConfigSchema.parse({}).llm.timeoutMs;
  expect([providerTimeout(p('ollama'), usual), providerTimeout(p('openai-compatible', 'http://192.168.1.5:8000/v1'), usual), providerTimeout(p('openai'), usual), providerTimeout(p('ollama'), 5000)]).toEqual([1_800_000, 1_800_000, 120_000, 5000]);
});

it('mercury acp names every method that the server handles', async () => {
  const code = readFileSync(new URL('../packages/core/src/acp/acp.ts', import.meta.url), 'utf8');
  const handled = [...new Set([...code.matchAll(/case '((?:session|_mercury)\/[\w/]+)'/g)].map((m) => m[1]!))].sort();
  expect(handled.length).toBeGreaterThan(8);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  let printed = '';
  try {
    await acpCmd({} as never, parseArgs(['acp', 'methods', '--json']));
    printed = log.mock.calls.flat().join('');
  } finally {
    log.mockRestore();
  }
  const named = (JSON.parse(printed) as { method: string }[]).map((m) => m.method).filter((m) => m !== 'initialize').sort();
  expect(named).toEqual(handled);
  expect(handled.filter((m) => !ACP_HELP.includes(m))).toEqual([]);
});
