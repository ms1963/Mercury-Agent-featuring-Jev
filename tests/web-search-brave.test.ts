/**
 * Web search over the Brave Search API or a gateway that speaks it (`tools.web.braveUrl`), and the time
 * limit of MCP calls (GAPS §2cl). A refused key is an error with its reason, never "no results".
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConfigSchema, silentLogger, ToolRegistry, type ToolContext } from '@mercury/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpClientManager } from '@mercury/mcp';
import { webSearch } from '../packages/tools/src/builtin/web.js';
import { tempDir } from './helpers.js';

describe('Brave search', () => {
  let server: Server;
  let base = '';
  let answers: Array<{ status: number; body?: unknown; location?: string }> = [];
  const seen: Array<{ url: string; key: unknown }> = [];
  const before = process.env.BRAVE_API_KEY;
  const ctx = (braveUrl = `${base}/`) => ({ services: { config: ConfigSchema.parse({ tools: { web: { searchProvider: 'brave', braveUrl } } }) } }) as unknown as ToolContext;

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({ url: req.url!, key: req.headers['x-subscription-token'] });
      const a = answers.shift() ?? { status: 200, body: {} };
      res.writeHead(a.status, { 'content-type': 'application/json', ...(a.location ? { location: a.location } : {}) }).end(JSON.stringify(a.body ?? {}));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => {
    answers = [];
    seen.length = 0;
    if (before === undefined) delete process.env.BRAVE_API_KEY;
    else process.env.BRAVE_API_KEY = before;
  });
  afterAll(() => void server.close());

  it('asks the configured address and puts the age of a hit in front of its text', async () => {
    process.env.BRAVE_API_KEY = 'test-key';
    answers = [{ status: 200, body: { web: { results: [{ title: 'A &amp; <b>B</b>', url: 'https://a.test', description: 'Text <strong>here</strong>', age: '2 days ago' }, { title: 'C', url: 'https://c.test' }] } } }];
    expect(await webSearch(ctx(), 'räume & zeit', 5)).toEqual([{ title: 'A & B', url: 'https://a.test', snippet: '(2 days ago) Text here' }, { title: 'C', url: 'https://c.test', snippet: '' }]);
    expect(seen).toEqual([{ url: '/res/v1/web/search?q=r%C3%A4ume+%26+zeit&count=5', key: 'test-key' }]);
  });

  it('a refused key, an exhausted plan and a missing key are errors, not empty results', async () => {
    delete process.env.BRAVE_API_KEY;
    await expect(webSearch(ctx(), 'x', 3)).rejects.toThrow('set BRAVE_API_KEY');
    process.env.BRAVE_API_KEY = 'wrong';
    answers = [{ status: 422, body: { error: { detail: 'invalid' } } }];
    await expect(webSearch(ctx(), 'x', 3)).rejects.toThrow('Brave search: HTTP 422, the key was refused');
    answers = [{ status: 429 }, { status: 429 }];
    await expect(webSearch(ctx(), 'x', 3)).rejects.toThrow('too many searches for this key');
    answers = [{ status: 429 }, { status: 200, body: { web: { results: [{ title: 'ok', url: 'https://a.test' }] } } }];
    expect(await webSearch(ctx(), 'x', 3)).toHaveLength(1);
  });

  it('does not carry the key to another address', async () => {
    process.env.BRAVE_API_KEY = 'test-key';
    answers = [{ status: 302, location: `${base}/elsewhere` }];
    await expect(webSearch(ctx(), 'x', 3)).rejects.toThrow('redirect');
    expect(seen).toHaveLength(1);
  });

  it('accepts only http and https addresses', () => {
    expect(() => ConfigSchema.parse({ tools: { web: { braveUrl: 'file:///etc/passwd' } } })).toThrow('must start with http');
  });
});

describe('time limit of MCP calls', () => {
  it('the limit of the server entry applies, and the library adds none of its own', async () => {
    const dir = tempDir('mercury-mcp-slow-');
    writeFileSync(join(dir, 'server.mjs'), `
      import { createInterface } from 'node:readline';
      const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
      createInterface({ input: process.stdin }).on('line', (line) => {
        const { id, method, params } = JSON.parse(line);
        if (id === undefined) return;
        if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 't', version: '1' } } });
        if (method === 'tools/list') return send({ id, result: { tools: [{ name: 'work', inputSchema: { type: 'object' } }] } });
        send({ id, result: { content: [{ type: 'text', text: 'done' }] } });
      });`);
    const entry = (over: object = {}) => ConfigSchema.parse({ mcp: { servers: { s: { transport: 'stdio', command: process.execPath, args: [join(dir, 'server.mjs')], ...over } } } }).mcp.servers.s!;
    const registry = new ToolRegistry();
    const mcp = new McpClientManager(registry, silentLogger);
    const original = Client.prototype.callTool;
    const limits: Array<number | undefined> = [];
    Client.prototype.callTool = function (this: Client, ...args: Parameters<typeof original>) {
      limits.push(args[2]?.timeout);
      return original.apply(this, args);
    } as typeof original;
    try {
      expect(await mcp.connect('s', entry({ timeoutMs: 1_800_000 }))).toMatchObject({ connected: true });
      expect(registry.get('mcp_s_work')!.timeoutMs).toBe(1_800_000);
      const out = await registry.get('mcp_s_work')!.execute({}, { signal: new AbortController().signal } as ToolContext);
      expect(out).toMatchObject({ content: 'done' });
      expect(limits[0]).toBeGreaterThan(24 * 3_600_000);
      await mcp.connect('s', entry());
      expect(registry.get('mcp_s_work')!.timeoutMs).toBeUndefined();
    } finally {
      Client.prototype.callTool = original;
      await mcp.disconnect('s');
    }
    expect(() => entry({ timeoutMs: 10 })).toThrow();
  });
});
