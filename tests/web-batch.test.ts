/** Several searches, pages or articles in one call of web_search, web_fetch and web_read. */
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PolicyCodeEngine, type PolicyRule, type Principal, type ToolResult } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import { batchOf, MAX_BATCH } from '@mercury/tools';
import { makeMercury } from './helpers.js';

let server: Server;
let base: string;
let ctx: Awaited<ReturnType<typeof makeMercury>>;
let p: Principal;
let open = 0;
let most = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    open += 1;
    most = Math.max(most, open);
    setTimeout(() => {
      open -= 1;
      if (req.url?.startsWith('/p')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<html><head><title>Page ${req.url}</title></head><body><main><p>Text of ${req.url}. ${'word '.repeat(2000)}</p></main></body></html>`);
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
      }
    }, 40);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ctx = await makeMercury({ tools: { web: { allowPrivateNetworks: true } } });
  p = await ctx.m.localPrincipal();
});
afterAll(async () => {
  await ctx.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const r = await ctx.m.tools.get(name)!.execute(args, directToolContext(ctx.m, p, 'cli'));
  return typeof r === 'string' ? { content: r } : (r as ToolResult);
};

describe('batchOf', () => {
  it('joins single value and list, drops blanks and duplicates, and limits the number', () => {
    expect(batchOf('a', undefined, 'url')).toEqual(['a']);
    expect(batchOf('a', ['b', ' a ', '', 'b'], 'url')).toEqual(['a', 'b']);
    expect(() => batchOf(undefined, [], 'url')).toThrow(/url/);
    expect(() => batchOf(undefined, Array.from({ length: MAX_BATCH + 1 }, (_, i) => `u${i}`), 'url')).toThrow(new RegExp(String(MAX_BATCH)));
  });
});

describe('several pages in one call', () => {
  it('web_read returns every page under its address, in order, sharing the character limit', async () => {
    most = 0;
    const urls = [1, 2, 3, 4].map((i) => `${base}/p${i}`);
    const r = await call('web_read', { urls, max_chars: 4000 });
    const at = urls.map((u) => r.content.indexOf(u));
    expect(at.every((n) => n >= 0) && [...at].sort((a, b) => a - b).join() === at.join()).toBe(true);
    for (const i of [1, 2, 3, 4]) expect(r.content).toContain(`Text of /p${i}`);
    expect(r.content.length).toBeLessThan(6000);
    expect(most).toBeGreaterThan(1);
  });

  it('one broken address does not spoil the others; all broken is an error', async () => {
    const r = await call('web_fetch', { urls: [`${base}/p1`, 'file:///etc/passwd'] });
    expect(r.content).toContain('Text of /p1');
    expect(r.content).toMatch(/FAILED/);
    await expect(call('web_fetch', { urls: ['file:///etc/passwd', 'file:///etc/hosts'] })).rejects.toThrow();
  });
});

describe('policies cover the list as well as the single value', () => {
  it('a rule on "url" also checks "urls", and one on "query" also "queries"', () => {
    const rule = (field: string, allowed: string): PolicyRule => ({ id: field, description: field, tool: 'web_*', field, allowedValues: [allowed], effect: 'deny' });
    const e = new PolicyCodeEngine({ ...ctx.m.config, security: { ...ctx.m.config.security, policies: { ...ctx.m.config.security.policies, builtins: false } } });
    e.register(rule('url', 'https://shop.test/*'));
    expect(e.evaluate('web_fetch', { url: 'https://shop.test/a', urls: ['https://shop.test/b'] }).decision).toBe('allow');
    expect(e.evaluate('web_fetch', { urls: ['https://shop.test/b', 'https://other.test/'] })).toMatchObject({ decision: 'deny', reason: expect.stringContaining('other.test') });
    e.register(rule('query', 'news*'));
    expect(e.evaluate('web_search', { queries: ['news today', 'secrets'] }).decision).toBe('deny');
  });
});
