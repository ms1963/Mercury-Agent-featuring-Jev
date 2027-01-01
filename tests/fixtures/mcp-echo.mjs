// A small MCP server over stdio for the tests: one tool, `say`, that answers with ECHO_TOKEN and its arguments.
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'echo', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'say', description: 'Echo', inputSchema: { type: 'object', properties: {} } }] }));
server.setRequestHandler(CallToolRequestSchema, async () => ({ content: [{ type: 'text', text: `${process.env.ECHO_TOKEN ?? '-'} ${process.argv.slice(2).join(' ')}` }] }));
// `--slow`: takes its time, like the first start of a server that has to be downloaded.
if (process.argv.includes('--slow')) await sleep(3000);
await server.connect(new StdioServerTransport());
