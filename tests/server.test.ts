/** HTTP API smoke test via Fastify inject: auth, chat (JSON + SSE), RBAC, MCP endpoint, metrics, static UI. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { MERCURY_VERSION } from '@mercury/core';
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

  it('exposes the companion panel under both /api/companion and the legacy /api/duet (v5.3.0)', async () => {
    const comp = await call('GET', '/api/companion', adminToken);
    expect(comp.statusCode).toBe(200);
    expect(comp.json()).toHaveProperty('suggestions');
    expect(comp.json()).toHaveProperty('enabled');
    const duet = await call('GET', '/api/duet', adminToken);
    expect(duet.statusCode).toBe(200);
    // the alias returns the identical shape
    expect(Object.keys(duet.json()).sort()).toEqual(Object.keys(comp.json()).sort());
    // accept/dismiss/send on a non-existent suggestion 404 via both bases
    expect((await call('POST', '/api/companion/nope/accept', adminToken)).statusCode).toBe(404);
    expect((await call('POST', '/api/duet/nope/send', adminToken)).statusCode).toBe(404);
  });

  it('inspects and live-switches the active LLM model (v5.3.0)', async () => {
    const active = await call('GET', '/api/llm/active', userToken);
    expect(active.statusCode).toBe(200);
    expect(active.json()).toHaveProperty('active');
    expect(active.json()).toHaveProperty('fallbacks');
    // 'auto' is always accepted; a bogus model is rejected 400; config.manage is required.
    expect((await call('POST', '/api/llm/active', userToken, { model: 'auto' })).statusCode).toBe(403);
    expect((await call('POST', '/api/llm/active', adminToken, { model: 'auto' })).json()).toMatchObject({ ok: true, persisted: false });
    expect((await call('POST', '/api/llm/active', adminToken, { model: 'no-such/model' })).statusCode).toBe(400);
  });

  it('serves the per-user private workspace (v5.3.0)', async () => {
    const ws = await call('GET', '/api/workspace', userToken);
    expect(ws.statusCode).toBe(200);
    expect(ws.json().subdirs).toEqual(['uploads', 'docs']);
    expect(Array.isArray(ws.json().files)).toBe(true);
    // the note.txt uploaded above was copied into the uploader's workspace uploads/
    // (the stored filename is prefixed with the attachment id: "<id>_note.txt").
    expect(ws.json().files.some((f: { name: string; subdir: string }) => f.name.endsWith('note.txt') && f.subdir === 'uploads')).toBe(true);
    expect((await call('GET', '/api/workspace')).statusCode).toBe(401); // auth required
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

  it('exposes the update check (§2af): 401 without a token, 200 shape with one', async () => {
    expect((await call('GET', '/api/version/latest')).statusCode).toBe(401);
    const r = await call('GET', '/api/version/latest', userToken);
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(typeof body.current).toBe('string');
    expect(typeof body.url).toBe('string');
    // latest may be null (CI may have no network); upToDate is boolean-or-null.
    expect(body.upToDate === null || typeof body.upToDate === 'boolean').toBe(true);
    expect(body.latest === null || typeof body.latest === 'string').toBe(true);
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
      // Normalize to a known baseline (distilling is on by default as of v5.7.0).
      await call('POST', '/api/distilled-skills/toggle', adminToken, { enabled: false });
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

  it('toggles the learning subsystem live (new: Enable/Disable toggle)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      // Normalize to a known baseline (learning is on by default as of v5.7.0); the GET reflects the live config.
      await call('POST', '/api/learning/toggle', adminToken, { enabled: false });
      expect((await call('GET', '/api/learning', adminToken)).json().enabled).toBe(false);

      // Enabling flips BOTH the live config the LearningService reads and the next GET.
      const on = await call('POST', '/api/learning/toggle', adminToken, { enabled: true });
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({ ok: true, enabled: true });
      expect(ctx.m.config.learning.enabled).toBe(true);
      expect((await call('GET', '/api/learning', adminToken)).json().enabled).toBe(true);

      // Disabling flips it back the same way (start/stop are idempotent).
      expect((await call('POST', '/api/learning/toggle', adminToken, { enabled: false })).json().enabled).toBe(false);
      expect(ctx.m.config.learning.enabled).toBe(false);
      expect((await call('GET', '/api/learning', adminToken)).json().enabled).toBe(false);

      // Requires config.manage — a plain user is rejected.
      expect((await call('POST', '/api/learning/toggle', userToken, { enabled: true })).statusCode).toBe(403);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('toggles the evals subsystem live (new: Enable/Disable toggle)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      // On by default (evals.enabled defaults to true); the GET reflects the live config.
      expect((await call('GET', '/api/evals', adminToken)).json().enabled).toBe(true);

      // Disabling flips BOTH the live config the EvalService reads and the next GET.
      const off = await call('POST', '/api/evals/toggle', adminToken, { enabled: false });
      expect(off.statusCode).toBe(200);
      expect(off.json()).toMatchObject({ ok: true, enabled: false });
      expect(ctx.m.config.evals.enabled).toBe(false);
      expect((await call('GET', '/api/evals', adminToken)).json().enabled).toBe(false);

      // Re-enabling flips it back the same way.
      expect((await call('POST', '/api/evals/toggle', adminToken, { enabled: true })).json().enabled).toBe(true);
      expect(ctx.m.config.evals.enabled).toBe(true);
      expect((await call('GET', '/api/evals', adminToken)).json().enabled).toBe(true);

      // Requires config.manage — a plain user is rejected.
      expect((await call('POST', '/api/evals/toggle', userToken, { enabled: false })).statusCode).toBe(403);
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

  // ---- §2aa Web UI fixes ----
  it('toggles chaos fault-injection and clamps probabilities live (§2aa #2: chaos was read-only)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      expect((await call('GET', '/api/chaos', adminToken)).json().enabled).toBe(false);
      // Enable + out-of-range probabilities must clamp to [0,1] and latency must round & floor at 0.
      const on = await call('POST', '/api/chaos', adminToken, { enabled: true, failureProbability: 2, timeoutProbability: -1, latencyMs: 250.7 });
      expect(on.statusCode).toBe(200);
      expect(on.json().status).toMatchObject({ enabled: true, failureProbability: 1, timeoutProbability: 0, latencyMs: 251 });
      // Live config the ChaosController reads must reflect it, not just the file.
      expect(ctx.m.config.reliability.chaos.enabled).toBe(true);
      expect(ctx.m.config.reliability.chaos.failureProbability).toBe(1);
      expect(ctx.m.config.reliability.chaos.timeoutProbability).toBe(0);
      expect((await call('GET', '/api/chaos', adminToken)).json().enabled).toBe(true);
      // Turn back off (safe default) and confirm the live gate flips.
      expect((await call('POST', '/api/chaos', adminToken, { enabled: false })).json().status.enabled).toBe(false);
      expect(ctx.m.config.reliability.chaos.enabled).toBe(false);
      // A user without config.manage cannot touch chaos.
      expect((await call('POST', '/api/chaos', userToken, { enabled: true })).statusCode).toBe(403);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('edits bundle policy live (§2aa #5: bundle config was read-only)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      const get = () => (call('GET', '/api/bundles', adminToken) as Promise<{ json: () => { enabled: boolean; config: { requireSignature: boolean; autoApprovePolicy: boolean; autoApproveMcp: boolean } } }>).then((r) => r.json());
      const before = await get();
      const res = await call('POST', '/api/bundles/config', adminToken, { requireSignature: true, autoApprovePolicy: true, autoApproveMcp: true });
      expect(res.statusCode).toBe(200);
      expect(res.json().config).toMatchObject({ requireSignature: true, autoApprovePolicy: true, autoApproveMcp: true });
      // Live config is mutated so the very next GET reflects it.
      expect(ctx.m.config.bundles.requireSignature).toBe(true);
      expect(ctx.m.config.bundles.autoApprovePolicy).toBe(true);
      expect((await get()).config.autoApproveMcp).toBe(true);
      // Restore the prior policy so later assertions are unaffected.
      await call('POST', '/api/bundles/config', adminToken, { requireSignature: before.config.requireSignature, autoApprovePolicy: before.config.autoApprovePolicy, autoApproveMcp: before.config.autoApproveMcp });
      // A user without config.manage cannot edit the policy.
      expect((await call('POST', '/api/bundles/config', userToken, { autoApproveMcp: true })).statusCode).toBe(403);
    } finally {
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('exposes and edits adapter & integration settings, masking secrets (§2aa #8)', async () => {
    const prevHome = process.env.MERCURY_HOME;
    process.env.MERCURY_HOME = ctx.dir;
    try {
      // A configured adapter with a secret-like field (apiKey, masked by KEY name) and a plain field.
      const MASK = '[' + 'REDACTED' + ']';
      ctx.m.config.gateway.adapters.settingschat = { type: 'webchat', enabled: false, apiKey: 'configured-value', greeting: 'hi' } as never;
      const got = (await call('GET', '/api/adapters/settings', adminToken)).json();
      const ad = got.gateway.find((a: { name: string }) => a.name === 'settingschat');
      expect(ad).toBeTruthy();
      expect(ad.config.apiKey).toBe(MASK); // secret masked on the way out (by key name)
      expect(ad.config.greeting).toBe('hi');
      expect(got.mcp.some((x: { name: string }) => x.name === 'playwright')).toBe(true); // MCP integrations listed too

      // POST: change the plain field; attempt to overwrite the secret with its own mask (must be ignored).
      const res = await call('POST', '/api/adapters/settings', adminToken, { scope: 'gateway', name: 'settingschat', settings: { greeting: 'hello', apiKey: MASK } });
      expect(res.statusCode).toBe(200);
      expect(res.json().applied).toEqual(['greeting']); // the masked secret is skipped
      expect(ctx.m.config.gateway.adapters.settingschat.greeting).toBe('hello'); // live config mutated
      expect(ctx.m.config.gateway.adapters.settingschat.apiKey).toBe('configured-value'); // secret untouched

      // Bad scope -> 400; unknown adapter -> 404.
      expect((await call('POST', '/api/adapters/settings', adminToken, { scope: 'bogus', name: 'x', settings: {} })).statusCode).toBe(400);
      expect((await call('POST', '/api/adapters/settings', adminToken, { scope: 'gateway', name: 'ghost', settings: { a: 1 } })).statusCode).toBe(404);
      // Non-admins cannot read or write adapter settings.
      expect((await call('GET', '/api/adapters/settings', userToken)).statusCode).toBe(403);
      expect((await call('POST', '/api/adapters/settings', userToken, { scope: 'gateway', name: 'settingschat', settings: { greeting: 'x' } })).statusCode).toBe(403);
    } finally {
      delete ctx.m.config.gateway.adapters.settingschat;
      if (prevHome === undefined) delete process.env.MERCURY_HOME;
      else process.env.MERCURY_HOME = prevHome;
    }
  });

  it('shows admins every session, scopes non-admins to their own (§2aa #6: admin Sessions panel looked empty)', async () => {
    // eve (userToken) created a session earlier in this suite; root (adminToken) has none of their own.
    const mine = (await call('GET', '/api/sessions', userToken)).json().sessions;
    expect(mine.length).toBeGreaterThanOrEqual(1);
    const all = (await call('GET', '/api/sessions', adminToken)).json().sessions;
    // The admin list is no longer scoped to the admin's own user_id — it includes eve's session.
    expect(all.some((s: { id: string }) => mine.some((m: { id: string }) => m.id === s.id))).toBe(true);
    expect(all.length).toBeGreaterThanOrEqual(mine.length);
    // Unauthenticated access is still rejected.
    expect((await call('GET', '/api/sessions')).statusCode).toBe(401);
  });

  // §2am: static assets must revalidate on every load so a Mercury update never serves a mixed
  // stale/fresh set of unversioned ES modules (which broke the inline image-render path). Each
  // served file carries Cache-Control: no-cache + a strong ETag made from its content, and a matching
  // If-None-Match yields a cheap 304.
  it('serves static JS with Cache-Control: no-cache and an ETag (§2am)', async () => {
    const res = await call('GET', '/js/chat.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers.etag).toMatch(/^"[^"]+"$/);
    // npm gives every packaged file the same time stamp, so a time must not decide whether a file is new.
    expect(res.headers['last-modified']).toBeUndefined();
  });

  it('names all files of a page with one tag, from index.html to the last script', async () => {
    const page = (await call('GET', '/')).body;
    const tags = new Set([...page.matchAll(/\?v=([\w.-]+)/g)].map((m) => m[1]!));
    expect(tags.size).toBe(1);
    const [tag] = [...tags];
    expect(tag).toMatch(new RegExp(`^${MERCURY_VERSION.replace(/\./g, '\\.')}-[0-9a-f]{8}$`));
    for (const asked of [tag!, '6.0.0']) {
      const imports = [...(await call('GET', `/js/chat.js?v=${asked}`)).body.matchAll(/from '(\.\/[^']+)'/g)].map((m) => m[1]!);
      expect(imports.length).toBeGreaterThan(4);
      for (const i of imports) expect(i).toBe(`${i.split('?')[0]}?v=${asked}`);
    }
  });

  it('answers a matching If-None-Match with 304 and no body (§2am)', async () => {
    const first = await call('GET', '/js/markdown.js');
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^"[^"]+"$/);
    const second = await app.inject({ method: 'GET', url: '/js/markdown.js', headers: { 'if-none-match': etag } });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
    expect(second.headers.etag).toBe(etag);
    expect(second.headers['cache-control']).toBe('no-cache');
  });

  it('revalidates index.html itself too, so the SPA shell is never stale (§2am)', async () => {
    const res = await call('GET', '/');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers.etag).toMatch(/^"[^"]+"$/);
    const notMod = await app.inject({ method: 'GET', url: '/', headers: { 'if-none-match': res.headers.etag as string } });
    expect(notMod.statusCode).toBe(304);
  });

  it('does not 304 when the ETag no longer matches (stale validator → fresh 200) (§2am)', async () => {
    const res = await app.inject({ method: 'GET', url: '/js/chat.js', headers: { 'if-none-match': '"stale-nomatch"' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
  });
});
