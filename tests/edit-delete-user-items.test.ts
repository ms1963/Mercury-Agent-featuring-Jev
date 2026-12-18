/**
 * v5.12.0: user-defined skills, workflows, schedules, distilled skills, synthesized tools, MCP servers
 * and plugins are editable and deletable over the API (owner/admin); built-ins stay read-only; every
 * change is audited. Also covers the admin-only decisions status/check routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeMercury, tempDir } from './helpers.js';

// The MCP persist/edit/delete routes write the config file; an isolated test instance has none, so the
// write falls back to <MERCURY_HOME>/config.yaml. Point MERCURY_HOME at a throw-away directory so a test
// run never touches the real ~/.mercury/config.yaml.
const prevHome = process.env.MERCURY_HOME;
const home = tempDir('mercury-edit-delete-home-');
process.env.MERCURY_HOME = home;

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let admin = '';
let user = '';
let mallory = '';

const call = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT', url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });
const audited = async (action: string, target: string) =>
  ((await call('GET', `/api/audit?action=${encodeURIComponent(action)}&limit=50`, admin)).json().entries as Array<{ target: string }>).some((e) => e.target === target);

beforeAll(async () => {
  ctx = await makeMercury();
  app = await createServer(ctx.m);
  admin = (await call('POST', '/api/auth/register', undefined, { username: 'root', password: 'pw-123456' })).json().token;
  await call('POST', '/api/auth/register', undefined, { username: 'eve', password: 'pw-654321' });
  user = (await call('POST', '/api/auth/login', undefined, { username: 'eve', password: 'pw-654321' })).json().token;
  await call('POST', '/api/auth/register', undefined, { username: 'mallory', password: 'pw-777777' });
  mallory = (await call('POST', '/api/auth/login', undefined, { username: 'mallory', password: 'pw-777777' })).json().token;
});
afterAll(async () => {
  await app.close();
  await ctx.close();
  rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MERCURY_HOME;
  else process.env.MERCURY_HOME = prevHome;
});

describe('skills edit/delete', () => {
  it('lets the author edit body, description and tags; audits it', async () => {
    expect((await call('POST', '/api/skills', user, { name: 'eve-notes', description: 'd1', body: '# v1' })).statusCode).toBe(200);
    const r = await call('PUT', '/api/skills/eve-notes', user, { body: '# v2', description: 'd2', tags: 'a, b' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ description: 'd2', tags: ['a', 'b'] });
    expect((await call('GET', '/api/skills/eve-notes', user)).json().body).toContain('# v2');
    expect(await audited('skill.update', 'eve-notes')).toBe(true);
  });
  it('rejects empty fields, other users and unknown skills', async () => {
    expect((await call('PUT', '/api/skills/eve-notes', user, { description: '  ' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/skills/eve-notes', mallory, { body: 'x' })).statusCode).toBe(403);
    expect((await call('DELETE', '/api/skills/eve-notes', mallory)).statusCode).toBe(403);
    expect((await call('PUT', '/api/skills/nope-nope', user, { body: 'x' })).statusCode).toBe(404);
  });
  it('keeps built-in skills read-only (403, even for admins)', async () => {
    const builtin = (await call('GET', '/api/skills', admin)).json().skills.find((s: { source: string }) => s.source !== 'user');
    if (builtin) {
      expect((await call('PUT', `/api/skills/${builtin.name}`, admin, { body: 'x' })).statusCode).toBe(403);
      expect((await call('DELETE', `/api/skills/${builtin.name}`, admin)).statusCode).toBe(403);
    }
  });
  it('deletes a user skill (admin may delete any user skill) and audits it', async () => {
    expect((await call('DELETE', '/api/skills/eve-notes', admin)).statusCode).toBe(200);
    expect((await call('GET', '/api/skills', user)).json().skills.some((s: { name: string }) => s.name === 'eve-notes')).toBe(false);
    expect(await audited('skill.delete', 'eve-notes')).toBe(true);
  });
});

describe('workflows edit/delete', () => {
  it('edits and deletes an own workflow; others get 403; bundled are read-only', async () => {
    const spec = { name: 'eve-flow', type: 'single', description: 'first', agents: [{ name: 'agent' }] };
    expect((await call('POST', '/api/workflows', user, spec)).statusCode).toBe(200);
    const list = (await call('GET', '/api/workflows', user)).json().workflows as Array<{ name: string; source: string }>;
    expect(list.find((w) => w.name === 'eve-flow')?.source).toBe('user');
    const put = await call('PUT', '/api/workflows/eve-flow', user, { ...spec, description: 'second' });
    expect(put.statusCode).toBe(200);
    expect((await call('GET', '/api/workflows', user)).json().workflows.find((w: { name: string }) => w.name === 'eve-flow').description).toBe('second');
    expect((await call('PUT', '/api/workflows/eve-flow', user, { ...spec, name: 'renamed' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/workflows/eve-flow', mallory, spec)).statusCode).toBe(403);
    expect((await call('DELETE', '/api/workflows/eve-flow', mallory)).statusCode).toBe(403);
    const bundled = list.find((w) => w.source === 'bundled');
    if (bundled) expect((await call('DELETE', `/api/workflows/${bundled.name}`, admin)).statusCode).toBe(403);
    expect((await call('DELETE', '/api/workflows/eve-flow', user)).statusCode).toBe(200);
    expect((await call('DELETE', '/api/workflows/eve-flow', user)).statusCode).toBe(404);
    expect(await audited('workflow.update', 'eve-flow')).toBe(true);
    expect(await audited('workflow.delete', 'eve-flow')).toBe(true);
  });
});

describe('schedules edit/delete are audited', () => {
  it('PATCH and DELETE record audit entries', async () => {
    const s = (await call('POST', '/api/schedules', user, { name: 'nightly', when: '0 3 * * *', task: 'say hi' })).json();
    expect(s.id).toBeTruthy();
    expect((await call('PATCH', `/api/schedules/${s.id}`, user, { task: 'say hello' })).statusCode).toBe(200);
    expect((await call('DELETE', `/api/schedules/${s.id}`, user)).statusCode).toBe(200);
    expect(await audited('schedule.update', s.id)).toBe(true);
    expect(await audited('schedule.delete', s.id)).toBe(true);
  });
});

describe('distilled skills / synthesized tools / plugins (admin)', () => {
  it('distilled PATCH/DELETE: 403 for users, 404 for unknown ids', async () => {
    expect((await call('PATCH', '/api/distilled-skills/x1', user, { name: 'a' })).statusCode).toBe(403);
    expect((await call('DELETE', '/api/distilled-skills/x1', user)).statusCode).toBe(403);
    expect((await call('PATCH', '/api/distilled-skills/x1', admin, { name: 'a' })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/distilled-skills/x1', admin)).statusCode).toBe(404);
  });
  it('selfextend PATCH/DELETE: 403 for users, 404 for unknown ids', async () => {
    expect((await call('PATCH', '/api/selfextend/x1', user, { description: 'd' })).statusCode).toBe(403);
    expect((await call('DELETE', '/api/selfextend/x1', user)).statusCode).toBe(403);
    expect((await call('PATCH', '/api/selfextend/x1', admin, { description: 'd' })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/selfextend/x1', admin)).statusCode).toBe(404);
  });
  it('plugins: list is admin-only, unknown plugin delete is 404', async () => {
    expect((await call('GET', '/api/plugins', user)).statusCode).toBe(403);
    expect((await call('GET', '/api/plugins', admin)).json().plugins).toEqual([]);
    expect((await call('DELETE', '/api/plugins/nope', user)).statusCode).toBe(403);
    expect((await call('DELETE', '/api/plugins/nope', admin)).statusCode).toBe(404);
  });
});

describe('MCP servers edit/delete', () => {
  it('saves, masks secrets, edits (keeping masked values) and deletes a custom server', async () => {
    const config = { transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer s3cret' } };
    expect((await call('POST', '/api/mcp', user, { name: 'demo', config, persist: true })).statusCode).toBe(403);
    expect((await call('POST', '/api/mcp', admin, { name: 'demo', config, persist: true })).statusCode).toBe(200);
    const listed = (await call('GET', '/api/mcp', admin)).json().servers.find((s: { name: string }) => s.name === 'demo');
    expect(listed.persisted).toBe(true);
    expect(listed.config.headers.Authorization).toBe('********');
    expect(JSON.stringify((await call('GET', '/api/mcp', user)).json())).not.toContain('s3cret');
    expect((await call('PUT', '/api/mcp/demo', admin, { config: { headers: { Authorization: '********' }, enabled: false } })).json()).toMatchObject({ enabled: false, persisted: true });
    expect((ctx.m.config.mcp.servers as Record<string, { headers: Record<string, string> }>).demo.headers.Authorization).toBe('Bearer s3cret');
    expect((await call('PUT', '/api/mcp/nope', admin, { config: {} })).statusCode).toBe(404);
    expect((await call('PUT', '/api/mcp/demo', user, { config: {} })).statusCode).toBe(403);
    expect((await call('DELETE', '/api/mcp/demo', admin)).json()).toMatchObject({ ok: true, removed: 'config' });
    expect(ctx.m.config.mcp.servers.demo).toBeUndefined();
    expect(await audited('mcp.edit', 'demo')).toBe(true);
    expect(await audited('mcp.delete', 'demo')).toBe(true);
  });
});

describe('config writes stay in the test home', () => {
  it('persists MCP changes to <MERCURY_HOME>/config.yaml in the temp directory, not ~/.mercury', () => {
    const file = join(home, 'config.yaml');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).not.toContain('s3cret');
  });
});

describe('decisions status / check (admin)', () => {
  it('status is admin-only and carries no secret values', async () => {
    expect((await call('GET', '/api/decisions/status', user)).statusCode).toBe(403);
    const r = await call('GET', '/api/decisions/status', admin);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveProperty('chain');
    expect(r.body).not.toMatch(/sk-[A-Za-z0-9]{8,}/);
  });
  it('check runs one decision and one chat probe', async () => {
    expect((await call('POST', '/api/decisions/check', user, {})).statusCode).toBe(403);
    const r = await call('POST', '/api/decisions/check', admin, {});
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveProperty('jev');
    expect(r.json()).toHaveProperty('llm');
  });
});
