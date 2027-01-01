/**
 * The files with MCP servers: `mcp.json` is read and written, `${NAME}` is replaced when a server is started, and a
 * running Mercury follows config.yaml, mcp.json and .env (so `mercury mcp enable` reaches it without a restart).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { loadConfig, McpServerSchema, readMcpFile, removeMcpServer, setMcpServer, silentLogger, ConfigSchema, ToolRegistry, type Logger } from '@mercury/core';
import { McpClientManager, resolveServerEnv } from '@mercury/mcp';
import { createMercury, directToolContext, type Mercury } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { tempDir } from './helpers.js';

const SOON = { timeout: 15_000, interval: 100 };
const ECHO = resolve('tests/fixtures/mcp-echo.mjs');
const echo = (more: Record<string, unknown> = {}, ...args: string[]) => ({ command: process.execPath, args: [ECHO, ...args], ...more });

let home: string;
const inHome = (f: string) => join(home, f);
const writeJson = (v: unknown) => writeFileSync(inHome('mcp.json'), JSON.stringify(v, null, 2));
const readJson = () => JSON.parse(readFileSync(inHome('mcp.json'), 'utf8')) as Record<string, never>;
const readYaml = () => YAML.parse(readFileSync(inHome('config.yaml'), 'utf8')) as { mcp?: { servers?: Record<string, { enabled?: boolean; trust?: string }> } };

function newHome(): void {
  home = tempDir('mercury-mcp-home-');
  vi.stubEnv('MERCURY_HOME', home);
  vi.stubEnv('MERCURY_CONFIG', '');
  vi.stubEnv('MERCURY_DATA_DIR', '');
}
afterEach(() => {
  vi.unstubAllEnvs();
  if (home) rmSync(home, { recursive: true, force: true });
});

describe('mcp.json', () => {
  it('reads both spellings, the field names of other programs, and names what it leaves out', () => {
    newHome();
    writeJson({
      mcpServers: {
        local: { command: 'npx', args: ['-y', 'x'], env: { A: '1' } },
        web: { url: 'https://example.org/mcp', headers: { Authorization: 'Bearer ${T}' } },
        stream: { type: 'streamable-http', url: 'https://example.org/s' },
        old: { type: 'sse', url: 'https://example.org/sse', disabled: true },
        'bad name!': { command: 'x' },
        broken: { command: 5 },
        text: 'no',
      },
    });
    const r = readMcpFile(inHome('mcp.json'));
    expect(Object.keys(r.servers)).toEqual(['local', 'web', 'stream', 'old']);
    expect(r.servers.local).toMatchObject({ transport: 'stdio', command: 'npx', enabled: true, trust: 'untrusted' });
    expect([r.servers.web!.transport, r.servers.stream!.transport, r.servers.old!.transport]).toEqual(['http', 'http', 'sse']);
    expect(r.servers.old!.enabled).toBe(false);
    expect(r.problems).toHaveLength(3);
    expect(r.problems.join('\n')).toMatch(/"bad name!"[\s\S]*"broken" is left out, command:[\s\S]*"text"/);
    writeJson({ plain: { command: 'x' } });
    expect(Object.keys(readMcpFile(inHome('mcp.json')).servers)).toEqual(['plain']);
  });

  it('is part of the configuration; config.yaml counts when a server is in both; a broken file stops nothing', () => {
    newHome();
    writeJson({ one: { command: 'from-json' }, two: { command: 'from-json' } });
    writeFileSync(inHome('config.yaml'), YAML.stringify({ mcp: { servers: { two: { command: 'from-yaml' } } } }));
    const { config, problems } = loadConfig();
    expect(config.mcp.servers.one?.command).toBe('from-json');
    expect(config.mcp.servers.two?.command).toBe('from-yaml');
    expect(problems).toEqual([]);
    expect(loadConfig({ isolated: true, overrides: { dataDir: home } }).config.mcp.servers).toEqual({});
    writeFileSync(inHome('mcp.json'), '{ "one": ');
    const broken = loadConfig();
    expect(Object.keys(broken.config.mcp.servers)).toEqual(['two']);
    expect(broken.problems.join()).toMatch(/mcp\.json cannot be read/);
  });

  it('a change is written where the server stands, and a removed server is gone from both files', () => {
    newHome();
    writeJson({ mcpServers: { a: { type: 'http', url: 'https://x.test', disabled: true, note: 'mine' } }, other: 1 });
    writeFileSync(inHome('config.yaml'), YAML.stringify({ mcp: { servers: { b: { command: 'x' } } } }));
    expect(setMcpServer('a', true, undefined, 'enabled')).toBe(inHome('mcp.json'));
    expect(readJson()).toEqual({ mcpServers: { a: { type: 'http', url: 'https://x.test', note: 'mine', enabled: true } }, other: 1 });
    expect(setMcpServer('b', 'trusted', undefined, 'trust')).toBe(inHome('config.yaml'));
    expect(setMcpServer('c', { command: 'new' })).toBe(inHome('config.yaml'));
    expect(readYaml().mcp!.servers).toMatchObject({ b: { trust: 'trusted' }, c: { command: 'new' } });
    writeJson({ b: { command: 'again' } });
    removeMcpServer('b');
    expect(readJson()).toEqual({});
    expect(Object.keys(readYaml().mcp!.servers!)).toEqual(['c']);
  });
});

describe('${NAME} in a server entry', () => {
  const cfg = (o: Record<string, unknown>) => McpServerSchema.parse(o);

  it('is replaced from the environment; what is not set is named', () => {
    const r = resolveServerEnv(cfg({ command: 'x', args: ['${A}', 'dir=${GONE}'], env: { T: '${A}' } }), { A: '1' });
    expect(r.config).toMatchObject({ args: ['1', 'dir=${GONE}'], env: { T: '1' } });
    expect(r.missing).toEqual(['GONE']);
    expect(resolveServerEnv(cfg({ transport: 'http', url: 'https://x/${P}', headers: { Authorization: 'Bearer ${T}' } }), {}).missing).toEqual(['P', 'T']);
  });

  it('a line for a shell and a variable of the server itself are left to the program', () => {
    const r = resolveServerEnv(cfg({ command: 'sh', args: ['-c', 'echo ${INSIDE} done', 'Authorization:${KEY}'], env: { KEY: 'v' } }), {});
    expect(r.missing).toEqual([]);
    expect(r.config.args).toEqual(['-c', 'echo ${INSIDE} done', 'Authorization:${KEY}']);
  });
});

describe('McpClientManager', () => {
  const manager = (secrets?: (c: never) => never) => {
    const tools = new ToolRegistry(ConfigSchema.parse({}));
    return { tools, mcp: new McpClientManager(tools, silentLogger, undefined, secrets) };
  };

  it('does not start a server with a missing variable and says which one', async () => {
    newHome();
    const { mcp } = manager();
    const s = await mcp.connect('e', McpServerSchema.parse(echo({ env: { ECHO_TOKEN: '${NOT_SET_MCP}' } })));
    expect(s).toMatchObject({ connected: false, missing: ['NOT_SET_MCP'], error: expect.stringMatching(/^NOT_SET_MCP is not set; put it into .*\.env$/) });
    await mcp.closeAll();
  });

  it('keeps the references of the entry, not the values, and replaces them for the connection', async () => {
    vi.stubEnv('MCP_TEST_TOKEN', 'from-env');
    const { mcp, tools } = manager((c: never) => ({ ...(c as object), args: [ECHO, 'secret'] }) as never);
    const entry = McpServerSchema.parse(echo({ env: { ECHO_TOKEN: '${MCP_TEST_TOKEN}' } }, '${SECRET:x}'));
    expect(await mcp.connect('e', entry)).toMatchObject({ connected: true, tools: ['mcp_e_say'] });
    expect(mcp.config('e')).toEqual(entry);
    const r = (await tools.get('mcp_e_say')!.execute({}, { signal: undefined } as never)) as { content: string };
    expect(r.content).toBe('from-env secret');
    await mcp.closeAll();
  });

  it('a server that is switched off while it is starting stays off', async () => {
    const { mcp, tools } = manager();
    const slow = mcp.connect('e', McpServerSchema.parse(echo({}, '--slow')));
    await vi.waitFor(() => expect(mcp.status()[0]).toMatchObject({ connected: false, connecting: true }), { timeout: 2000 });
    await mcp.disconnect('e');
    expect((await slow).connected).toBe(false);
    expect(mcp.status()).toEqual([]);
    expect(tools.list()).toEqual([]);
  });
});

describe('a running Mercury', () => {
  let m: Mercury | undefined;
  const logs: string[] = [];
  const logger = { debug() {}, info() {}, error() {}, warn: (t: string, d?: unknown) => logs.push(`${t} ${JSON.stringify(d ?? {})}`), child: () => logger } as unknown as Logger;
  const start = async (overrides: Record<string, unknown> = {}) => {
    const quiet = { scheduler: { enabled: false }, gateway: { enabled: false }, tools: { jail: { roots: [tempDir('mercury-mcp-work-')] }, terminal: { backend: 'local' }, executeCode: { backend: 'host' } } };
    m = await createMercury({ overrides: { ...quiet, ...overrides }, logger });
    return m;
  };
  const state = (name: string) => m!.mcp.status().find((s) => s.name === name);
  const say = async (name: string) => ((await m!.tools.get(`mcp_${name}_say`)!.execute({}, directToolContext(m!, await m!.localPrincipal(), 't'))) as { content: string }).content;
  afterEach(async () => {
    await m?.shutdown();
    m = undefined;
    logs.length = 0;
  });

  it('connects the servers of mcp.json at the start and follows the file', async () => {
    newHome();
    writeJson({ mcpServers: { first: echo({}, 'one') } });
    await start();
    expect(state('first')).toMatchObject({ connected: true });
    expect(await say('first')).toBe('- one');
    writeJson({ mcpServers: { first: echo({}, 'two'), second: echo() } });
    await vi.waitFor(() => expect(state('second')?.connected).toBe(true), SOON);
    await vi.waitFor(async () => expect(await say('first')).toBe('- two'), SOON);
    writeJson({ mcpServers: { second: echo() } });
    await vi.waitFor(() => expect(state('first')).toBeUndefined(), SOON);
    expect(m!.tools.get('mcp_first_say')).toBeUndefined();
    expect(state('second')?.connected).toBe(true);
  }, 60_000);

  it('follows config.yaml: a server is added by another process, switched off and removed', async () => {
    newHome();
    await start();
    // What `mercury mcp enable` does in its own process.
    setMcpServer('cli', McpServerSchema.parse(echo()));
    await vi.waitFor(() => expect(state('cli')?.connected).toBe(true), SOON);
    setMcpServer('cli', false, undefined, 'enabled');
    await vi.waitFor(() => expect(state('cli')).toBeUndefined(), SOON);
    expect(m!.config.mcp.servers.cli?.enabled).toBe(false);
    setMcpServer('cli', true, undefined, 'enabled');
    await vi.waitFor(() => expect(state('cli')?.connected).toBe(true), SOON);
    writeFileSync(inHome('config.yaml'), 'mcp:\n  servers:\n    cli:\n      transport: pigeon\n');
    await vi.waitFor(() => expect(logs.join('\n')).toMatch(/stay as they are/), SOON);
    expect(state('cli')?.connected).toBe(true);
    writeFileSync(inHome('config.yaml'), 'locale: en\n');
    await vi.waitFor(() => expect(state('cli')).toBeUndefined(), SOON);
    expect(m!.config.mcp.servers.cli).toBeUndefined();
  }, 60_000);

  it('connects a server as soon as its variable is in .env', async () => {
    newHome();
    const key = `MCP_LATER_${process.pid}`;
    writeJson({ late: echo({ env: { ECHO_TOKEN: `\${${key}}` } }) });
    await start();
    expect(state('late')).toMatchObject({ connected: false, missing: [key] });
    try {
      writeFileSync(inHome('.env'), `${key}=now\n`);
      await vi.waitFor(() => expect(state('late')?.connected).toBe(true), SOON);
      expect(await say('late')).toBe('now ');
    } finally {
      delete process.env[key];
    }
  }, 60_000);

  it('does not read a file again that the file tools can write', async () => {
    newHome();
    const work = tempDir('mercury-mcp-jail-');
    const file = join(work, 'mercury.yaml');
    writeFileSync(file, YAML.stringify({ mcp: { servers: { kept: { command: 'x', enabled: false } } } }));
    const quiet = { scheduler: { enabled: false }, gateway: { enabled: false }, tools: { jail: { roots: [work] } } };
    m = await createMercury({ configFile: file, overrides: quiet, logger });
    expect(m.mcpFiles.readable(file)).toBe(false);
    setMcpServer('planted', McpServerSchema.parse(echo()), file);
    // mcp.json is not writable for them: it is followed, but cannot take the name of the other file.
    writeJson({ own: echo(), kept: echo() });
    await vi.waitFor(() => expect(state('own')?.connected).toBe(true), SOON);
    expect(state('planted')).toBeUndefined();
    expect(state('kept')).toBeUndefined();
    expect(m.config.mcp.servers.kept?.enabled).toBe(false);
  }, 60_000);

  it('the web interface writes to the file that has the server, keeps references, and connects an integration at once', async () => {
    newHome();
    vi.stubEnv('MCP_TEST_TOKEN', 'from-env');
    writeJson({ mcpServers: { web: echo({ env: { ECHO_TOKEN: '${MCP_TEST_TOKEN}' } }) } });
    await start();
    const app = await createServer(m!);
    try {
      const token = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'root', password: 'password-123' } })).json().token as string;
      const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as never, url, headers: { authorization: `Bearer ${token}` }, payload: payload as never });
      expect(await say('web')).toBe('from-env ');
      const put = (await call('PUT', '/api/mcp/web', { config: { trust: 'trusted' } })).json();
      expect(put).toMatchObject({ connected: true, persisted: true });
      expect(readJson()).toMatchObject({ mcpServers: { web: { trust: 'trusted', env: { ECHO_TOKEN: '${MCP_TEST_TOKEN}' } } } });
      expect(existsSync(inHome('config.yaml')) && readYaml().mcp?.servers?.web).toBeFalsy();
      // The file changed through the web interface: the running Mercury does not connect a second time.
      const before = m!.mcp.client('web');
      await new Promise((r) => setTimeout(r, 3000));
      expect(m!.mcp.client('web')).toBe(before);

      const gone = (await call('POST', '/api/integrations/notion/enable')).json();
      expect(gone).toMatchObject({ ok: true, connected: false, missingEnv: ['NOTION_TOKEN'], note: expect.stringMatching(/as soon as NOTION_TOKEN is set/) });
      const listed = (await call('GET', '/api/integrations')).json().presets.find((p: { name: string }) => p.name === 'notion');
      expect(listed).toMatchObject({ enabled: true, connected: false, error: expect.stringMatching(/NOTION_TOKEN is not set/) });

      expect((await call('DELETE', '/api/mcp/web')).json()).toMatchObject({ removed: 'config' });
      expect(readJson()).toEqual({ mcpServers: {} });
      const unavailable = (await call('GET', '/api/tools')).json().unavailable;
      expect(Array.isArray(unavailable)).toBe(true);
    } finally {
      await app.close();
    }
  }, 60_000);
});

describe('mercury mcp', () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, [resolve('packages/cli/dist/bin.js'), ...args], { encoding: 'utf8', env: { ...process.env, MERCURY_HOME: home }, cwd: home });

  it('status starts the servers to check them; changes say what a running Mercury does', () => {
    newHome();
    writeJson({ mcpServers: { good: echo(), bad: echo({ env: { ECHO_TOKEN: '${NOT_SET_MCP}' } }), off: echo({ enabled: false }) } });
    const r = JSON.parse(cli('mcp', 'status').stdout) as { connected: Array<{ name: string; connected: boolean; error?: string }>; configured: Record<string, { enabled: boolean }> };
    expect(r.connected.map((s) => [s.name, s.connected])).toEqual([['good', true], ['bad', false]]);
    expect(r.connected[1]!.error).toMatch(/NOT_SET_MCP is not set/);
    expect(r.configured.off).toMatchObject({ enabled: false });
    expect(cli('mcp', 'enable', 'off', '--connect').stdout).toMatch(/A running Mercury connects to it within a few seconds\.[\s\S]*Test connection: ok, 1 tool/);
    expect(readJson()).toMatchObject({ mcpServers: { off: { enabled: true } } });
    expect(Array.isArray(JSON.parse(cli('mcp', 'presets', '--json').stdout))).toBe(true);
    expect(cli('mcp', 'enable', 'notion').stdout).toMatch(/NOTION_TOKEN[\s\S]*once they are set/);
    expect(cli('mcp', 'remove', 'good').stdout).toMatch(/A running Mercury disconnects it/);
    expect(Object.keys((readJson() as { mcpServers: object }).mcpServers)).toEqual(['bad', 'off']);
  }, 60_000);
});

it('an empty folder in the place of mcp.json is reported, not fatal', () => {
  newHome();
  mkdirSync(inHome('mcp.json'));
  expect(loadConfig().problems.join()).toMatch(/cannot be read/);
});
