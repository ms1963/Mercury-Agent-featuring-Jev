/**
 * Mercury tells its partners (MCP clients, MCP servers, ACP editors) which version it is.
 * That must be the installed release, not a number typed into the code (§2cf).
 * Every check is a real handshake; the expected version comes from the root package.json.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  ConfigSchema,
  MERCURY_VERSION,
  ToolRegistry,
  createAcpState,
  handleAcpMessage,
  silentLogger,
  type AcpAgent,
  type Principal,
} from '@mercury/core';
import { McpClientManager, createMcpServer, type McpBackend } from '@mercury/mcp';

const root = join(import.meta.dirname, '..');
const release = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;

describe('the version Mercury reports to partners', () => {
  it('MERCURY_VERSION is the version of the release', () => {
    expect(MERCURY_VERSION).toBe(release);
  });

  it('as an MCP server: a connecting client sees the release', async () => {
    const server = createMcpServer({} as McpBackend, { userId: 'u', role: 'user', scopes: [] } as unknown as Principal);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(b);
    expect(client.getServerVersion()).toMatchObject({ name: 'mercury', version: release });
    await client.close();
  });

  describe('as an MCP client', () => {
    const seen: Array<{ name: string; version: string }> = [];
    const http = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        void (async () => {
          if (req.method !== 'POST') return void res.writeHead(405).end();
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { method?: string; params?: { clientInfo?: { name: string; version: string } } };
          if (body.method === 'initialize' && body.params?.clientInfo) seen.push(body.params.clientInfo);
          const server = new Server({ name: 'partner', version: '9.9.9' }, { capabilities: { tools: {} } });
          server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
          const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
          await server.connect(transport);
          await transport.handleRequest(req, res, body);
        })();
      });
    });
    beforeAll(() => new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok)));
    afterAll(() => new Promise<void>((ok) => { http.closeAllConnections(); http.close(() => ok()); }));

    it('a server that Mercury connects to sees the release', async () => {
      const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
      const cfg = ConfigSchema.parse({ mcp: { servers: { partner: { transport: 'http', url } } } }).mcp.servers.partner!;
      const manager = new McpClientManager(new ToolRegistry(), silentLogger);
      const status = await manager.connect('partner', cfg);
      expect(status.error).toBeUndefined();
      expect(status.connected).toBe(true);
      expect(seen).toEqual([{ name: 'mercury', version: release }]);
      await manager.disconnect('partner');
    });
  });

  it('as an ACP agent: an editor sees the release', async () => {
    const res = await handleAcpMessage(createAcpState(), {} as AcpAgent, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1 } }, () => {});
    expect((res?.result as { agentInfo: unknown }).agentInfo).toEqual({ name: 'mercury', version: release });
  });

  it('no source file introduces Mercury with a typed-in version', () => {
    const hits: string[] = [];
    for (const pkg of readdirSync(join(root, 'packages'))) {
      const src = join(root, 'packages', pkg, 'src');
      for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
        if (!f.endsWith('.ts')) continue;
        if (/name: *['"`]mercury['"`], *version: *['"`]/.test(readFileSync(join(src, f), 'utf8'))) hits.push(`packages/${pkg}/src/${f}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
