/** HTTP API smoke test via Fastify inject: auth, chat (JSON + SSE), RBAC, MCP endpoint, metrics, static UI. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let adminToken = '';
let userToken = '';

const call = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT', url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });

beforeAll(async () => {
  ctx = await makeMercury();
  app = await createServer(ctx.m);
});
afterAll(async () => {
  await app.close();
  await ctx.close();
});

describe('server', () => {
  it('serves health and the web UI', async () => {
    expect((await call('GET', '/health')).json()).toMatchObject({ ok: true });
    const html = await call('GET', '/');
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.body).toContain('<title>Mercury</title>');
    expect((await call('GET', '/js/app.js')).headers['content-type']).toContain('javascript');
  });

  it('registers the first user as admin, the second as user', async () => {
    expect((await call('GET', '/api/auth/status')).json()).toMatchObject({ users: 0 });
    const a = (await call('POST', '/api/auth/register', undefined, { username: 'root', password: 'pw-123456' })).json();
    expect(a.user.role).toBe('admin');
    adminToken = a.token;
    const u = (await call('POST', '/api/auth/register', undefined, { username: 'eve', password: 'pw-654321' })).json();
    expect(u.user.role).toBe('user');
    userToken = (await call('POST', '/api/auth/login', undefined, { username: 'eve', password: 'pw-654321' })).json().token;
    expect((await call('POST', '/api/auth/login', undefined, { username: 'eve', password: 'nope' })).statusCode).toBe(401);
  });

  it('enforces authentication and admin-only routes', async () => {
    expect((await call('GET', '/api/sessions')).statusCode).toBe(401);
    expect((await call('GET', '/api/users', userToken)).statusCode).toBe(403);
    expect((await call('GET', '/api/users', adminToken)).json().users.length).toBe(2);
  });

  it('chats (JSON and SSE stream)', async () => {
    const r = (await call('POST', '/api/chat', userToken, { message: 'hi server' })).json();
    expect(r.output).toContain('Echo: hi server');
    const s = await call('POST', '/api/chat', userToken, { message: 'call:calculator {"expression":"40+2"}', stream: true, sessionId: r.sessionId });
    expect(s.headers['content-type']).toContain('text/event-stream');
    expect(s.body).toContain('event: delta');
    expect(s.body).toContain('"type":"tool.call"');
    expect(s.body).toMatch(/event: done\ndata: .*42/);
    const sessions = (await call('GET', '/api/sessions', userToken)).json().sessions;
    expect(sessions.length).toBe(1);
    const detail = (await call('GET', `/api/sessions/${r.sessionId}`, userToken)).json();
    expect(detail.messages.length).toBeGreaterThanOrEqual(4);
    expect((await call('GET', `/api/sessions/${r.sessionId}`, adminToken)).statusCode).toBe(404);
  });

  it('uploads attachments and lists management data', async () => {
    const up = await app.inject({ method: 'POST', url: '/api/attachments?name=note.txt', headers: { authorization: `Bearer ${userToken}`, 'content-type': 'text/plain' }, payload: 'hello file' });
    expect(up.json().id).toBeTruthy();
    for (const url of ['/api/tools', '/api/skills', '/api/memory', '/api/workflows', '/api/schedules', '/api/models', '/api/budgets', '/api/reflections', '/api/decisions', '/api/runs', '/api/gateway', '/api/help', '/api/i18n/de']) {
      expect((await call('GET', url, userToken)).statusCode, url).toBe(200);
    }
    expect((await call('GET', '/api/i18n', userToken)).json().locales).toEqual(expect.arrayContaining(['en', 'de']));
  });

  it('exposes the MCP endpoint only to tokens with the mcp scope', async () => {
    const chatOnly = (await call('POST', '/api/tokens', adminToken, { name: 'chat', scopes: ['chat'] })).json().token;
    const mcp = (await call('POST', '/api/tokens', adminToken, { name: 'mcp', scopes: ['mcp'] })).json().token;
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
    const headers = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' });
    expect((await app.inject({ method: 'POST', url: '/mcp', headers: headers(chatOnly), payload: init })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/mcp', headers: headers(mcp), payload: init });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('serverInfo');
  });

  it('exposes the audit log to admins only, with filtering', async () => {
    expect((await call('GET', '/api/audit', userToken)).statusCode).toBe(403);
    const all = await call('GET', '/api/audit', adminToken);
    expect(all.statusCode).toBe(200);
    expect(Array.isArray(all.json().entries)).toBe(true);
    expect(all.json().integrity.ok).toBe(true);
    // Token issuance earlier in this suite must be audited and filterable by action prefix.
    const tokens = (await call('GET', '/api/audit?action=token', adminToken)).json();
    expect(tokens.entries.length).toBeGreaterThan(0);
    expect(tokens.entries.every((e: { action: string }) => e.action.startsWith('token'))).toBe(true);
    expect(typeof tokens.total).toBe('number');
    // The earlier bad login for 'eve' must be recorded as a failure.
    const fails = (await call('GET', '/api/audit?action=auth.login_failed', adminToken)).json();
    expect(fails.entries.length).toBeGreaterThan(0);
    expect(fails.entries.every((e: { action: string }) => e.action === 'auth.login_failed')).toBe(true);
  });

  it('publishes Prometheus metrics', async () => {
    const r = await call('GET', '/metrics');
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatch(/# TYPE \w+/);
  });

  it('toggles self-extending tools live (regression: Enable button did nothing)', async () => {
    // Keep setConfigValue's file write inside the isolated temp dir, not the real ~/.mercury.
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      // Disabled by default; the GET reflects the live config.
      expect((await call('GET', '/api/selfextend', adminToken)).json().enabled).toBe(false);
      expect(ctx.m.synthesizer.isEnabled()).toBe(false);

      // Enabling must flip BOTH the live subsystem gate and the next GET — not just persist the file.
      const on = await call('POST', '/api/selfextend/toggle', adminToken, { enabled: true });
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({ ok: true, enabled: true });
      expect(ctx.m.synthesizer.isEnabled()).toBe(true);
      expect((await call('GET', '/api/selfextend', adminToken)).json().enabled).toBe(true);

      // Disabling flips it back the same way.
      expect((await call('POST', '/api/selfextend/toggle', adminToken, { enabled: false })).json().enabled).toBe(false);
      expect(ctx.m.synthesizer.isEnabled()).toBe(false);
      expect((await call('GET', '/api/selfextend', adminToken)).json().enabled).toBe(false);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('toggles an MCP integration live (regression: Enable/Disable badge did not update until restart)', async () => {
    // Keep setConfigValue's file write inside the isolated temp dir, not the real ~/.mercury.
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      const enabledOf = (name: string) =>
        (call('GET', '/api/integrations', adminToken) as Promise<{ json: () => { presets: Array<{ name: string; enabled: boolean }> } }>)
          .then((r) => r.json().presets.find((p) => p.name === name)?.enabled);
      // playwright has no required env vars, so enabling it is a clean config-only flip. Off by default.
      expect(await enabledOf('playwright')).toBe(false);

      // Enabling must flip the live config so the very next GET reflects it — not just persist the file.
      const on = await call('POST', '/api/integrations/playwright/enable', adminToken, {});
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({ ok: true, name: 'playwright', enabled: true });
      expect(ctx.m.config.mcp.servers.playwright?.enabled).toBe(true);
      expect(await enabledOf('playwright')).toBe(true);

      // Disabling flips it back the same way.
      const off = await call('POST', '/api/integrations/playwright/disable', adminToken, {});
      expect(off.json()).toMatchObject({ ok: true, name: 'playwright', enabled: false });
      expect(ctx.m.config.mcp.servers.playwright?.enabled).toBe(false);
      expect(await enabledOf('playwright')).toBe(false);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('enables/disables a configured gateway adapter live (regression: adapter buttons did nothing)', async () => {
    // Keep setConfigValue's file write inside the isolated temp dir, not the real ~/.mercury.
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      // webchat is an in-process adapter (no network / credentials), so enabling it actually starts.
      ctx.m.config.gateway.adapters.testchat = { type: 'webchat', enabled: false };
      const statusOf = (name: string) =>
        (call('GET', '/api/gateway', adminToken) as Promise<{ json: () => { adapters: Array<{ name: string; enabled: boolean; status: { connected: boolean } }> } }>)
          .then((r) => r.json().adapters.find((a) => a.name === name));
      // The disabled-but-configured adapter is listed so Enable has something to act on.
      expect((await statusOf('testchat'))?.enabled).toBe(false);

      // Enable must persist the config flip AND start the adapter without a restart.
      const on = await call('POST', '/api/gateway/adapters/testchat/enable', adminToken, {});
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({ ok: true, name: 'testchat', enabled: true, started: true });
      expect(ctx.m.config.gateway.adapters.testchat.enabled).toBe(true);
      expect(ctx.m.gateway.adapters.has('testchat')).toBe(true);
      expect((await statusOf('testchat'))?.enabled).toBe(true);

      // Disable must flip it back and stop the running adapter.
      const off = await call('POST', '/api/gateway/adapters/testchat/disable', adminToken, {});
      expect(off.json()).toMatchObject({ ok: true, name: 'testchat', enabled: false });
      expect(ctx.m.config.gateway.adapters.testchat.enabled).toBe(false);
      expect(ctx.m.gateway.adapters.has('testchat')).toBe(false);
      expect((await statusOf('testchat'))?.enabled).toBe(false);

      // Unknown adapter name is a 404, not a silent no-op.
      expect((await call('POST', '/api/gateway/adapters/nope/enable', adminToken, {})).statusCode).toBe(404);
    } finally {
      delete ctx.m.config.gateway.adapters.testchat;
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('toggles the distiller and edits its settings live (regression: read-only status)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      const get = () => (call('GET', '/api/distilled-skills', adminToken) as Promise<{ json: () => { enabled: boolean; config: { autoApprove: boolean; matchMinSimilarity: number } } }>).then((r) => r.json());
      expect((await get()).enabled).toBe(false);

      // Toggle on: persists skills.distill.enabled AND flips the live config the distiller reads.
      const on = await call('POST', '/api/distilled-skills/toggle', adminToken, { enabled: true });
      expect(on.json()).toMatchObject({ ok: true, enabled: true });
      expect(ctx.m.config.skills.distill.enabled).toBe(true);
      expect((await get()).enabled).toBe(true);

      // Editable settings: auto-approve + match threshold persist and clamp to [0,1].
      const cfg = await call('POST', '/api/distilled-skills/config', adminToken, { autoApprove: true, matchMinSimilarity: 1.5 });
      expect(cfg.json()).toMatchObject({ ok: true, config: { autoApprove: true, matchMinSimilarity: 1 } });
      expect(ctx.m.config.skills.distill.autoApprove).toBe(true);
      expect(ctx.m.config.skills.distill.matchMinSimilarity).toBe(1);
      expect((await get()).config.autoApprove).toBe(true);

      expect((await call('POST', '/api/distilled-skills/toggle', adminToken, { enabled: false })).json().enabled).toBe(false);
      expect(ctx.m.config.skills.distill.enabled).toBe(false);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('edits self-extension policy settings live (regression: read-only grants)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      const get = () => (call('GET', '/api/selfextend', adminToken) as Promise<{ json: () => { config: { autoApprove: boolean; allowNetwork: boolean; missThreshold: number } } }>).then((r) => r.json());
      expect((await get()).config.autoApprove).toBe(false);

      const res = await call('POST', '/api/selfextend/config', adminToken, { autoApprove: true, allowNetwork: true, missThreshold: 7 });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, config: { autoApprove: true, allowNetwork: true, missThreshold: 7 } });
      expect(ctx.m.config.selfExtension.autoApprove).toBe(true);
      expect(ctx.m.config.selfExtension.allowNetwork).toBe(true);
      expect(ctx.m.config.selfExtension.missThreshold).toBe(7);
      const after = await get();
      expect(after.config.autoApprove).toBe(true);
      expect(after.config.missThreshold).toBe(7);

      // A user without config.manage cannot edit the policy.
      expect((await call('POST', '/api/selfextend/config', userToken, { autoApprove: false })).statusCode).toBe(403);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });
});
