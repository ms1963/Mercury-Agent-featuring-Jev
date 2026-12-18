/**
 * v5.17.0 (GAPS §2bt): edit and delete user-entered LLM models and providers from the Web UI LLM panel.
 *
 * Covers PUT/DELETE /api/llm/models/* and PUT/DELETE /api/llm/providers/:id: every editable field is
 * applied live AND persisted; the raw API key is write-only (never in GET, blank keeps it, clearApiKey
 * removes it); a rename moves the active/default/fallback references; the active model, the configured
 * default and fallback models cannot be deleted (409); built-in entries are read-only (400); a provider
 * in use cannot be deleted or disabled (409); invalid provider settings are rejected before anything
 * is written; 401/403 for anonymous/non-admin callers. Plus source guards for the panel wiring and
 * the EN/DE catalogs. setConfigValue writes to mercuryHome() (= MERCURY_HOME), so the whole file runs
 * against a throw-away MERCURY_HOME.
 */
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { readConfigFile, setConfigValue } from '@mercury/core';
import { makeMercury } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let adminToken = '';
let userToken = '';
let home = '';
let prevHome: string | undefined;

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const call = (method: Method, url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });
const modelUrl = (id: string) => `/api/llm/models/${encodeURIComponent(id)}`;
const cfgFile = () => join(home, 'config.yaml');
type RawEntry = Record<string, unknown> & { id: string };
type RawLlm = { defaultModel?: string; fallback?: unknown[]; models: RawEntry[]; providers: Record<string, Record<string, unknown> | undefined> };
const rawLlm = () => (readConfigFile(cfgFile()).llm ?? {}) as RawLlm;
type ModelRow = { id: string; displayName: string; provider: string; model: string; contextWindow: number; tools: boolean; vision: boolean; userDefined: boolean; editable: boolean; active: boolean; inUse: string[]; deletable: boolean };
type ProviderRow = { id: string; type: string; baseUrl: string | null; apiKeyEnv: string | null; hasApiKey: boolean; enabled: boolean; userDefined: boolean; source: string; models: string[]; inUseBy: string[]; deletable: boolean };
const list = async () => (await call('GET', '/api/llm/models', adminToken)).json() as { active: string; models: ModelRow[]; providers: ProviderRow[] };
const modelRow = async (id: string) => (await list()).models.find((x) => x.id === id);
const providerRow = async (id: string) => (await list()).providers.find((x) => x.id === id);
const add = async (provider: string, model: string, extra: Record<string, unknown> = {}) => {
  const res = await call('POST', '/api/llm/models', adminToken, { provider, model, type: 'openai-compatible', baseUrl: 'http://localhost:9/v1', ...extra });
  expect(res.statusCode).toBe(200);
  return res.json().id as string;
};
const setActive = async (model: string, persist: boolean) => {
  const res = await call('POST', '/api/llm/active', adminToken, { model, persist });
  expect(res.statusCode).toBe(200);
};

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

describe('GET /api/llm/models flags', () => {
  it('marks user-entered entries editable and built-in ones read-only', async () => {
    const id = await add('flagco', 'f1', { displayName: 'Flag One', apiKeyEnv: 'FLAGCO_KEY' });
    const body = await list();
    const mine = body.models.find((x) => x.id === id)!;
    expect(mine).toMatchObject({ userDefined: true, editable: true, provider: 'flagco', model: 'f1', displayName: 'Flag One', deletable: true, inUse: [] });
    const builtin = body.models.find((x) => x.id === 'mock/echo')!;
    expect(builtin).toMatchObject({ userDefined: false, editable: false, deletable: false });
    const prov = body.providers.find((x) => x.id === 'flagco')!;
    expect(prov).toMatchObject({ userDefined: true, source: 'config', apiKeyEnv: 'FLAGCO_KEY', hasApiKey: false, models: [id], deletable: false });
    const mock = body.providers.find((x) => x.id === 'mock')!;
    expect(mock).toMatchObject({ userDefined: false, deletable: false });
  });
});

describe('PUT /api/llm/models/* (edit)', () => {
  it('edits every field live and persists it to config.yaml', async () => {
    const id = await add('editco', 'e1', { displayName: 'Edit One', apiKeyEnv: 'EDITCO_KEY' });
    const res = await call('PUT', modelUrl(id), adminToken, {
      displayName: 'Edited Name', contextWindow: 64000, tools: false, vision: true,
      type: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', apiKeyEnv: 'EDITCO_KEY2',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, id, renamed: false, providerUpdated: true, displayName: 'Edited Name' });
    // Live.
    const row = (await modelRow(id))!;
    expect(row).toMatchObject({ displayName: 'Edited Name', contextWindow: 64000, tools: false, vision: true });
    const prov = (await providerRow('editco'))!;
    expect(prov).toMatchObject({ type: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', apiKeyEnv: 'EDITCO_KEY2' });
    expect(ctx.m.config.llm.providers.editco).toMatchObject({ type: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', apiKeyEnv: 'EDITCO_KEY2' });
    expect(ctx.m.providers.get('editco')).toBeTruthy();
    expect(ctx.m.providers.profilesList().find((p) => p.id === id)).toMatchObject({ displayName: 'Edited Name', contextWindow: 64000, vision: true, tools: false });
    // Persisted.
    const rl = rawLlm();
    expect(rl.providers.editco).toMatchObject({ type: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', apiKeyEnv: 'EDITCO_KEY2' });
    expect(rl.models.find((x: { id: string }) => x.id === id)).toMatchObject({ displayName: 'Edited Name', contextWindow: 64000, vision: true, tools: false });
  });

  it('clears the display name with an empty string and keeps untouched fields', async () => {
    const id = await add('clearco', 'c1', { displayName: 'To Clear' });
    expect((await call('PUT', modelUrl(id), adminToken, { displayName: '' })).statusCode).toBe(200);
    const row = (await modelRow(id))!;
    expect(row.displayName).toBe(id);
    expect(rawLlm().models.find((x: { id: string }) => x.id === id)!.displayName).toBeUndefined();
    expect((await providerRow('clearco'))!.baseUrl).toBe('http://localhost:9/v1');
  });

  it('works for ids that contain a slash, encoded or not', async () => {
    const id = await add('slashco', 'vendor/model-a');
    expect(id).toBe('slashco/vendor/model-a');
    expect((await call('PUT', modelUrl(id), adminToken, { displayName: 'Slashed' })).statusCode).toBe(200);
    expect((await modelRow(id))!.displayName).toBe('Slashed');
    expect((await call('PUT', `/api/llm/models/${id}`, adminToken, { displayName: 'Slashed 2' })).statusCode).toBe(200);
    expect((await modelRow(id))!.displayName).toBe('Slashed 2');
  });

  it('rejects invalid values with 400', async () => {
    const id = await add('badco', 'b1');
    for (const body of [{ contextWindow: -5 }, { contextWindow: 1.5 }, { tools: 'yes' }, { provider: 'bad id' }, { model: '' }, { baseUrl: 'ftp://x' }, { apiKeyEnv: 'sk-not-a-name!' }]) {
      expect((await call('PUT', modelUrl(id), adminToken, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it('refuses a rename onto an existing id (409)', async () => {
    const a = await add('dupco', 'a');
    await add('dupco', 'b');
    expect((await call('PUT', modelUrl(a), adminToken, { model: 'b' })).statusCode).toBe(409);
    expect((await call('PUT', modelUrl(a), adminToken, { provider: 'mock', model: 'echo' })).statusCode).toBe(409);
  });
});

describe('raw API key is write-only', () => {
  const SECRET = 'sk-test-WRITEONLY-0123456789';
  it('never returns the key, blank keeps it, clearApiKey removes it', async () => {
    const id = await add('keyco', 'k1', { apiKey: SECRET });
    let res = await call('GET', '/api/llm/models', adminToken);
    expect(res.body).not.toContain(SECRET);
    expect(res.json().providers.find((p: ProviderRow) => p.id === 'keyco')).toMatchObject({ hasApiKey: true });
    expect(readFileSync(cfgFile(), 'utf8')).toContain(SECRET);
    if (process.platform !== 'win32') expect(statSync(cfgFile()).mode & 0o777).toBe(0o600);

    // Blank key in an edit keeps the stored key.
    expect((await call('PUT', modelUrl(id), adminToken, { apiKey: '', baseUrl: 'http://localhost:11/v1' })).statusCode).toBe(200);
    expect(rawLlm().providers.keyco?.apiKey).toBe(SECRET);
    expect((await providerRow('keyco'))!.hasApiKey).toBe(true);
    // The PUT response does not echo it either.
    res = await call('PUT', `/api/llm/providers/keyco`, adminToken, { apiKey: '' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(SECRET);

    // clearApiKey removes it (live and persisted).
    expect((await call('PUT', modelUrl(id), adminToken, { clearApiKey: true })).statusCode).toBe(200);
    expect(rawLlm().providers.keyco!.apiKey).toBeUndefined();
    expect(ctx.m.config.llm.providers.keyco!.apiKey).toBeUndefined();
    expect((await providerRow('keyco'))!.hasApiKey).toBe(false);
    expect(readFileSync(cfgFile(), 'utf8')).not.toContain(SECRET);
  });
});

describe('rename moves references; active/default/fallback models cannot be deleted', () => {
  it('a rename moves the active, default and fallback references (live and persisted)', async () => {
    const id = await add('refco', 'r1');
    await setActive(id, true); // active (live) + default (llm.defaultModel in config.yaml)
    ctx.m.config.llm.fallback.push({ provider: 'refco', model: 'r1' } as never); // live fallback
    setConfigValue('llm.fallback', [{ provider: 'refco', model: 'r1' }]); // persisted fallback
    const before = (await modelRow(id))!;
    expect(before).toMatchObject({ active: true, deletable: false });
    expect(before.inUse).toEqual(expect.arrayContaining(['active', 'default', 'fallback']));

    const res = await call('PUT', modelUrl(id), adminToken, { model: 'r2' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, id: 'refco/r2', previousId: id, renamed: true });
    expect(res.json().movedReferences).toEqual(expect.arrayContaining(['active', 'default', 'fallback']));
    // Live.
    expect(ctx.m.config.llm.defaultModel).toBe('refco/r2');
    expect((await list()).active).toBe('refco/r2');
    expect(ctx.m.config.llm.fallback.some((e) => e.provider === 'refco' && e.model === 'r2')).toBe(true);
    expect(ctx.m.config.llm.fallback.some((e) => e.provider === 'refco' && e.model === 'r1')).toBe(false);
    expect(await modelRow(id)).toBeUndefined();
    expect(ctx.m.providers.profilesList().some((p) => p.id === id)).toBe(false);
    // Persisted.
    const rl = rawLlm();
    expect(rl.defaultModel).toBe('refco/r2');
    expect(rl.fallback).toEqual([expect.objectContaining({ provider: 'refco', model: 'r2' })]);
    expect(rl.models.some((x: { id: string }) => x.id === id)).toBe(false);
    expect(rl.models.some((x: { id: string }) => x.id === 'refco/r2')).toBe(true);
  });

  it('refuses to delete the active model (409), then the default, then a fallback model', async () => {
    const id = 'refco/r2';
    let res = await call('DELETE', modelUrl(id), adminToken);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/active model/);

    // Switch the LIVE active model away; config.yaml still names it as the default.
    await setActive('mock/echo', false);
    res = await call('DELETE', modelUrl(id), adminToken);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/configured default/);

    // Persist the switch; the model is still in the fallback chain.
    await setActive('mock/echo', true);
    res = await call('DELETE', modelUrl(id), adminToken);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/fallback chain/);

    // Remove it from the fallback chain (live + persisted) and the delete succeeds.
    ctx.m.config.llm.fallback = ctx.m.config.llm.fallback.filter((e) => e.provider !== 'refco');
    setConfigValue('llm.fallback', []);
    expect((await modelRow(id))!.deletable).toBe(true);
    res = await call('DELETE', modelUrl(id), adminToken);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, id, deleted: true });
    expect(await modelRow(id)).toBeUndefined();
    expect(rawLlm().models.some((x: { id: string }) => x.id === id)).toBe(false);
  });

  it('refuses to delete the active model even when it is built-in (409 before 400)', async () => {
    await setActive('mock/echo', false);
    const res = await call('DELETE', modelUrl('mock/echo'), adminToken);
    expect(res.statusCode).toBe(409);
  });

  it('allows editing the active model', async () => {
    const id = await add('actco', 'a1');
    await setActive(id, false);
    const res = await call('PUT', modelUrl(id), adminToken, { displayName: 'Active Edited', baseUrl: 'http://localhost:12/v1' });
    expect(res.statusCode).toBe(200);
    expect((await modelRow(id))).toMatchObject({ active: true, displayName: 'Active Edited' });
    await setActive('mock/echo', true);
  });
});

describe('DELETE /api/llm/models/*', () => {
  it('deletes a user model live and from config.yaml', async () => {
    const id = await add('delco', 'd1');
    const res = await call('DELETE', modelUrl(id), adminToken);
    expect(res.statusCode).toBe(200);
    expect(await modelRow(id)).toBeUndefined();
    expect(ctx.m.config.llm.models.some((x) => x.id === id)).toBe(false);
    expect(rawLlm().models.some((x: { id: string }) => x.id === id)).toBe(false);
  });

  it('built-in entries are read-only (400) and unknown ids are 404', async () => {
    await setActive('auto', true); // mock/echo is then neither active nor the configured default
    expect((await modelRow('mock/echo'))!.inUse).toEqual([]);
    expect((await call('PUT', modelUrl('mock/echo'), adminToken, { displayName: 'x' })).statusCode).toBe(400);
    expect((await call('DELETE', modelUrl('mock/echo'), adminToken)).statusCode).toBe(400);
    expect((await call('PUT', modelUrl('ghost/none'), adminToken, { displayName: 'x' })).statusCode).toBe(404);
    expect((await call('DELETE', modelUrl('ghost/none'), adminToken)).statusCode).toBe(404);
    expect((await call('PUT', '/api/llm/providers/mock', adminToken, { baseUrl: 'http://x/v1' })).statusCode).toBe(400);
    expect((await call('DELETE', '/api/llm/providers/mock', adminToken)).statusCode).toBe(400);
    expect((await call('PUT', '/api/llm/providers/ghost', adminToken, { baseUrl: 'http://x/v1' })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/llm/providers/ghost', adminToken)).statusCode).toBe(404);
  });
});

describe('providers: edit and delete', () => {
  it('edits a provider live and persisted', async () => {
    await add('provco', 'p1');
    const res = await call('PUT', '/api/llm/providers/provco', adminToken, { baseUrl: 'http://localhost:13/v1', apiKeyEnv: 'PROVCO_KEY', type: 'ollama' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, id: 'provco', type: 'ollama', baseUrl: 'http://localhost:13/v1', apiKeyEnv: 'PROVCO_KEY', hasApiKey: false, enabled: true });
    expect(ctx.m.config.llm.providers.provco).toMatchObject({ type: 'ollama', baseUrl: 'http://localhost:13/v1' });
    expect(rawLlm().providers.provco).toMatchObject({ type: 'ollama', baseUrl: 'http://localhost:13/v1', apiKeyEnv: 'PROVCO_KEY' });
    expect(ctx.m.providers.get('provco')).toBeTruthy();
  });

  it('refuses to delete a provider in use (409), deletes it once free', async () => {
    let res = await call('DELETE', '/api/llm/providers/provco', adminToken);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/provco\/p1/);
    expect((await providerRow('provco'))!.deletable).toBe(false);
    expect((await call('DELETE', modelUrl('provco/p1'), adminToken)).statusCode).toBe(200);
    expect((await providerRow('provco'))!.deletable).toBe(true);
    res = await call('DELETE', '/api/llm/providers/provco', adminToken);
    expect(res.statusCode).toBe(200);
    expect(await providerRow('provco')).toBeUndefined();
    expect(ctx.m.config.llm.providers.provco).toBeUndefined();
    expect(ctx.m.providers.get('provco')).toBeUndefined();
    expect(rawLlm().providers.provco).toBeUndefined();
  });

  it('refuses to disable or delete a provider whose model is active (409)', async () => {
    const id = await add('liveco', 'l1');
    await setActive(id, false);
    expect((await call('PUT', '/api/llm/providers/liveco', adminToken, { enabled: false })).statusCode).toBe(409);
    expect((await call('DELETE', '/api/llm/providers/liveco', adminToken)).statusCode).toBe(409);
    await setActive('mock/echo', true);
    // Not referenced any more: disabling is allowed.
    expect((await call('PUT', '/api/llm/providers/liveco', adminToken, { enabled: false })).statusCode).toBe(200);
    expect(rawLlm().providers.liveco?.enabled).toBe(false);
  });

  it('invalid provider settings are rejected before anything is written (no half-applied state)', async () => {
    await add('rollco', 'r1');
    const before = readFileSync(cfgFile(), 'utf8');
    const live = { ...ctx.m.config.llm.providers.rollco };
    // openai-compatible without a base URL cannot be instantiated.
    expect((await call('PUT', '/api/llm/providers/rollco', adminToken, { baseUrl: '' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/llm/providers/rollco', adminToken, { type: 'no-such-type' })).statusCode).toBe(400);
    expect((await call('PUT', modelUrl('rollco/r1'), adminToken, { displayName: 'Should Not Stick', baseUrl: '' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/llm/providers/rollco', adminToken, { enabled: 'nope' })).statusCode).toBe(400);
    expect(readFileSync(cfgFile(), 'utf8')).toBe(before);
    expect(ctx.m.config.llm.providers.rollco).toEqual(live);
    expect((await modelRow('rollco/r1'))!.displayName).toBe('rollco/r1');
  });
});

describe('authorization', () => {
  it('401 without a token, 403 for a non-admin, GET stays readable for users', async () => {
    const id = await add('authco', 'z1');
    expect((await call('GET', '/api/llm/models')).statusCode).toBe(401);
    expect((await call('GET', '/api/llm/models', userToken)).statusCode).toBe(200);
    for (const [method, url] of [['PUT', modelUrl(id)], ['DELETE', modelUrl(id)], ['PUT', '/api/llm/providers/authco'], ['DELETE', '/api/llm/providers/authco']] as const) {
      expect((await call(method, url, undefined, { displayName: 'x' })).statusCode, `${method} ${url} anon`).toBe(401);
      expect((await call(method, url, userToken, { displayName: 'x' })).statusCode, `${method} ${url} user`).toBe(403);
    }
    expect(await modelRow(id)).toBeTruthy();
  });
});

describe('LLM panel wiring (source guards)', () => {
  const panelSrc = readFileSync(join(root, 'packages', 'server', 'public', 'js', 'panels-admin-core.js'), 'utf8');
  const routesSrc = readFileSync(join(root, 'packages', 'server', 'src', 'routes', 'llm.ts'), 'utf8');
  const httpSrc = readFileSync(join(root, 'packages', 'server', 'src', 'http.ts'), 'utf8');

  it('registers the edit/delete routes', () => {
    expect(routesSrc).toContain("app.put('/api/llm/models/*'");
    expect(routesSrc).toContain("app.delete('/api/llm/models/*'");
    expect(routesSrc).toContain("app.put('/api/llm/providers/:id'");
    expect(routesSrc).toContain("app.delete('/api/llm/providers/:id'");
    expect(httpSrc).toContain('registerLlmRoutes(app, ctx)');
  });

  it('renders admin-only Edit/Delete actions wired to the routes', () => {
    expect(panelSrc).toContain("from './modal.js'");
    expect(panelSrc).toContain('openModelForm(r, cfg.providers, reload)');
    expect(panelSrc).toContain('openProviderForm(p, reload)');
    expect(panelSrc).toContain("api(`/api/llm/models/${encodeURIComponent(r.id)}`, { method: 'PUT', body })");
    expect(panelSrc).toContain("api(`/api/llm/models/${encodeURIComponent(r.id)}`, { method: 'DELETE' })");
    expect(panelSrc).toContain("api(`/api/llm/providers/${encodeURIComponent(p.id)}`, { method: 'PUT', body })");
    expect(panelSrc).toContain("api(`/api/llm/providers/${encodeURIComponent(p.id)}`, { method: 'DELETE' })");
    // Actions column only for admins.
    expect(panelSrc).toContain("...(isAdmin() ? [[t('common.actions', 'Actions'), modelActions]] : [])");
    expect(panelSrc).toContain("...(isAdmin() ? [[t('common.actions', 'Actions'), providerActions]] : [])");
    // Deletes go through the typed danger confirm; Delete is disabled (with the reason) when blocked.
    expect(panelSrc).toMatch(/dangerConfirm\(t\('llm\.deleteModelConfirm'/);
    expect(panelSrc).toMatch(/dangerConfirm\(t\('llm\.deleteProviderConfirm'/);
    expect(panelSrc).toContain('disabled: Boolean(block)');
    expect(panelSrc).toContain('deleteButton(deleteModel(r), modelDeleteBlock(r))');
    expect(panelSrc).toContain("t('llm.cannotDeleteActive'");
    // The key field is a write-only password input that starts empty ("leave blank to keep").
    expect(panelSrc).toContain("modalInput('', { type: 'password'");
    expect(panelSrc).toContain("t('llm.apiKeyKeep'");
    expect(panelSrc).toContain("t('llm.providerShared'");
  });

  it('every llm.* key used by the panel exists (non-empty) in EN and DE', () => {
    const en = JSON.parse(readFileSync(join(root, 'locales', 'en.json'), 'utf8')).llm as Record<string, string>;
    const de = JSON.parse(readFileSync(join(root, 'locales', 'de.json'), 'utf8')).llm as Record<string, string>;
    const keys = [...new Set([...panelSrc.matchAll(/t\('llm\.([A-Za-z]+)'/g)].map((x) => x[1]!))];
    expect(keys.length).toBeGreaterThan(40);
    for (const k of keys) {
      expect(typeof en[k] === 'string' && en[k]!.trim().length > 0, `en llm.${k}`).toBe(true);
      expect(typeof de[k] === 'string' && de[k]!.trim().length > 0, `de llm.${k}`).toBe(true);
    }
    // Placeholders survive translation.
    for (const k of ['cannotDeleteInUse', 'providerInUse', 'providerShared', 'providerNew', 'providerReadOnly']) {
      for (const ph of en[k]!.match(/\{\w+\}/g) ?? []) expect(de[k], `de llm.${k} ${ph}`).toContain(ph);
    }
  });
});
