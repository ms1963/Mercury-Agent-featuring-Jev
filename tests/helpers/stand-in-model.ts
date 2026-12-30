/** A model server for tests: `next` decides each answer, `bodies` keeps what Mercury sent. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface SentMessage {
  role: string;
  content: string;
  tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

export interface SentBody {
  model: string;
  messages: SentMessage[];
  tools?: Array<{ function: { name: string } }>;
  response_format?: unknown;
  stream?: boolean;
}

/** Text, or calls of tools. */
export type Answer = string | Array<{ name: string; args: Record<string, unknown> }>;

export class StandInModel {
  bodies: SentBody[] = [];
  next: (body: SentBody, n: number) => Answer | Promise<Answer> = () => 'done';
  url = '';
  /** What /models answers, and how often it was asked. */
  listed: Array<{ id: string; context_length?: number | null; context_window?: number }> = [];
  listAsked = 0;
  private server!: Server;
  private calls = 0;

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      if (req.method === 'GET') {
        this.listAsked++;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: this.listed }));
        return;
      }
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as SentBody;
        this.bodies.push(body);
        void Promise.resolve(this.next(body, this.bodies.length)).then((a) => {
          const message = typeof a === 'string' ? { content: a } : { content: '', tool_calls: a.map((c) => ({ id: `call_${++this.calls}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
          const finish = typeof a === 'string' ? 'stop' : 'tool_calls';
          if (body.stream) {
            const delta = { ...message, ...('tool_calls' in message ? { tool_calls: message.tool_calls.map((c, index) => ({ index, ...c })) } : {}) };
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.end(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`);
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message, finish_reason: typeof a === 'string' ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 5 } }));
        });
      });
    });
    await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
    return this;
  }

  reset(): void {
    this.bodies = [];
    this.next = () => 'done';
    this.listed = [];
    this.listAsked = 0;
  }

  get last(): SentBody {
    return this.bodies.at(-1)!;
  }

  /** Settings of an instance that uses this server as its only model. */
  config(contextWindow = 128_000): Record<string, unknown> {
    return {
      llm: { defaultModel: 'acme/m', providers: { acme: { type: 'openai-compatible', baseUrl: this.url, enabled: true } }, models: [{ id: 'acme/m', contextWindow }, { id: 'acme/coder', contextWindow }] },
      router: { fallback: [] },
      reflection: { enabled: false },
    };
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((ok) => this.server.close(ok));
  }
}
