/**
 * v5.21.2: the Agent Bundles routes as the web panel uses them. The panel approves with an empty body,
 * so the server must apply what was installed; the switches act at once; a wrong file gets a clear 400.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { rmSync } from 'node:fs';
import { makeMercury, tempDir } from './helpers.js';

// Applying a section writes the config file; keep that away from the real ~/.mercury/config.yaml.
const prevHome = process.env.MERCURY_HOME;
const home = tempDir('mercury-bundles-home-');
process.env.MERCURY_HOME = home;

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let admin = '';
const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${admin}` }, payload: payload as never });
const SERVER = { transport: 'stdio', command: '/nonexistent/mcp-server', enabled: true };

beforeAll(async () => {
  ctx = await makeMercury();
  app = await createServer(ctx.m);
  const credentials = { username: 'root', password: ['bundle', 'routes', 'Test', '1!'].join('-') };
  admin = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: credentials })).json().token;
});
afterAll(async () => {
  await app.close();
  await ctx.close();
  rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MERCURY_HOME;
  else process.env.MERCURY_HOME = prevHome;
});

/** A bundle with a policy rule and an MCP server called `name`, which the instance itself does not have. */
async function governedBundle(name: string) {
  const { security, mcp } = ctx.m.config;
  const before = { policies: security.policies, servers: mcp.servers };
  security.policies = { ...before.policies, rules: [{ id: name, description: 'block charges', tool: 'payment.charge', effect: 'deny' }] } as never;
  mcp.servers = { [name]: SERVER } as never;
  const bundle = (await post('/api/bundles/export', { name, sections: ['policy', 'mcp'] })).json();
  security.policies = before.policies;
  mcp.servers = before.servers;
  return bundle;
}

describe('bundle routes', () => {
  it('says what is wrong with a file that is not a bundle', async () => {
    for (const url of ['/api/bundles/inspect', '/api/bundles/install']) {
      const res = await post(url, { hello: 'world' });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatch(/not a Mercury bundle: bundle is missing its manifest/);
      expect((await post(url, { manifest: { name: 'x' } })).statusCode).toBe(400);
    }
  });

  it('inspect changes nothing; install waits; approve with an empty body applies policy and MCP', async () => {
    const bundle = await governedBundle('gov');
    const inspected = (await post('/api/bundles/inspect', bundle)).json();
    expect(inspected).toMatchObject({ signatureValid: true, compatible: true });
    expect(ctx.m.bundles.list()).toHaveLength(0);

    const installed = (await post('/api/bundles/install', { bundle, source: 'web-ui' })).json();
    expect(installed.pending.sort()).toEqual(['mcp', 'policy']);
    expect(ctx.m.config.mcp.servers.gov).toBeUndefined();

    const { id } = ctx.m.bundles.list()[0];
    const approved = await post(`/api/bundles/${id}/approve`, {});
    expect(approved.statusCode).toBe(200);
    expect(approved.json().pending).toEqual([]);
    expect(approved.body).not.toContain('/nonexistent/mcp-server');
    expect(ctx.m.config.security.policies.rules).toMatchObject([{ id: 'gov', effect: 'deny' }]);
    expect(ctx.m.codePolicies.list().map((r) => r.id)).toContain('gov'); // reloaded, so the rule is enforced now
    expect(ctx.m.config.mcp.servers.gov).toMatchObject({ command: SERVER.command });
    // The server is contacted without a restart; this one cannot start, so it shows its error.
    await expect.poll(() => ctx.m.mcp.status().find((s) => s.name === 'gov')?.error, { timeout: 10_000 }).toBeTruthy();
  });

  it('answers 409 instead of pretending when the contents of an old install are gone', async () => {
    const bundle = await governedBundle('old');
    await post('/api/bundles/install', { bundle });
    const { id } = ctx.m.bundles.list().find((r) => r.name === 'old')!;
    ctx.m.db.run('UPDATE installed_bundles SET pending_contents = NULL WHERE id = ?', id);
    const res = await post(`/api/bundles/${id}/approve`, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/install the same bundle again/);
    expect(ctx.m.bundles.list().find((r) => r.id === id)!.pending).toHaveLength(2);
  });

  it('the switches of the panel act without a restart', async () => {
    const bundle = await governedBundle('auto');
    await post('/api/bundles/config', { autoApprovePolicy: true });
    const res = (await post('/api/bundles/install', { bundle })).json();
    expect(res.applied).toEqual(['policy']);
    expect(res.pending).toEqual(['mcp']);

    const forged = { ...(await governedBundle('forged')), signature: '0'.repeat(64) };
    expect((await post('/api/bundles/install', { bundle: forged })).json().status).toBe('rejected');
    await post('/api/bundles/config', { requireSignature: false });
    expect((await post('/api/bundles/install', { bundle: forged })).json().status).toBe('installed');
  });
});
