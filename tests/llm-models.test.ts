/** Feature (c): per-session LLM selection + model configuration via the LLM panel.
 * Covers GET/POST /api/llm/models (list + add, ownership-guarded), POST /api/llm/active (select +
 * persist), and that a session runs on the model selected for it. setConfigValue writes to
 * mercuryHome() (=MERCURY_HOME), so we point MERCURY_HOME at a throw-away dir for the whole file. */
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let adminToken = '';
let userToken = '';
let home = '';
let prevHome: string | undefined;

const call = (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });

beforeAll(async () => {
  prevHome = process.env.MERCURY_HOME;
  home = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'mercury-home-'));
  process.env.MERCURY_HOME = home;
  ctx = await makeMercury();
  app = await createServer(ctx.m);
  adminToken = (await call('POST', '/api/auth/register', undefined, { username: 'root', password: 'pw-admin-123' })).json().token;
  userToken = (await call('POST', '/api/auth/register', undefined, { username: 'eve', password: 'pw-user-123' })).json().token;
});
afterAll(async () => {
  await app.close();
  await ctx.close();
  if (prevHome === undefined) delete process.env.MERCURY_HOME;
  else process.env.MERCURY_HOME = prevHome;
  rmSync(home, { recursive: true, force: true });
});

describe('LLM model configuration + per-session selection', () => {
  it('lists configured models and providers', async () => {
    const res = await call('GET', '/api/llm/models', userToken);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('active');
    expect(Array.isArray(body.models)).toBe(true);
    expect(Array.isArray(body.providers)).toBe(true);
    // The offline mock model is enabled in the test env.
    expect(body.models.some((mo: { id: string }) => mo.id === 'mock/echo')).toBe(true);
  });

  it('requires config.manage to add a model (user forbidden, admin allowed)', async () => {
    const payload = { provider: 'acme', model: 'acme-large', type: 'openai-compatible', baseUrl: 'http://localhost:9/v1', apiKeyEnv: 'ACME_KEY', displayName: 'ACME Large' };
    expect((await call('POST', '/api/llm/models', userToken, payload)).statusCode).toBe(403);
    const res = await call('POST', '/api/llm/models', adminToken, payload);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ ok: true, id: 'acme/acme-large', provider: 'acme', displayName: 'ACME Large' });
  });

  it('shows the added provider + model on the next list, and persists to config.yaml', async () => {
    const body = (await call('GET', '/api/llm/models', adminToken)).json();
    expect(body.providers.some((p: { id: string }) => p.id === 'acme')).toBe(true);
    const added = body.models.find((mo: { id: string }) => mo.id === 'acme/acme-large');
    expect(added).toBeTruthy();
    expect(added.displayName).toBe('ACME Large');
    expect(added.provider).toBe('acme');
    // Persisted to the user config file under MERCURY_HOME.
    const cfgFile = join(home, 'config.yaml');
    expect(existsSync(cfgFile)).toBe(true);
    const text = readFileSync(cfgFile, 'utf8');
    expect(text).toContain('acme/acme-large');
    expect(text).toContain('ACME_KEY');
  });

  it('rejects an invalid provider id and missing fields', async () => {
    expect((await call('POST', '/api/llm/models', adminToken, { provider: 'bad id', model: 'x', type: 'openai-compatible', baseUrl: 'http://x/v1' })).statusCode).toBe(400);
    expect((await call('POST', '/api/llm/models', adminToken, { provider: 'acme' })).statusCode).toBe(400);
  });

  it('selects and persists the active/default model', async () => {
    expect((await call('POST', '/api/llm/active', userToken, { model: 'mock/echo' })).statusCode).toBe(403);
    const res = await call('POST', '/api/llm/active', adminToken, { model: 'mock/echo', persist: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, active: 'mock/echo', persisted: true });
    // Persisted into config.yaml under MERCURY_HOME.
    const text = readFileSync(join(home, 'config.yaml'), 'utf8');
    expect(text).toContain('mock/echo');
    // Reflected in the GET snapshot.
    expect((await call('GET', '/api/llm/models', adminToken)).json().active).toBe('mock/echo');
  });

  it('rejects selecting a model that does not resolve to a provider', async () => {
    expect((await call('POST', '/api/llm/active', adminToken, { model: 'ghost/nope' })).statusCode).toBe(400);
  });

  it('runs a session on the model selected for it (per-session override)', async () => {
    const res = await call('POST', '/api/chat', userToken, { message: 'hi there', model: 'mock/echo' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.run?.model).toBe('mock/echo');
  });
});
