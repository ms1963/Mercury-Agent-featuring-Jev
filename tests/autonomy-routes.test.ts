/**
 * v5.16.0 Earned Autonomy: the HTTP routes behind the Web UI receipt card and the Settings → Autonomy
 * panel (Fastify inject): the receipt in the chat stream `done` payload, receipts per run in the
 * session detail (restored history), receipt / verify / undo, and the admin-only mode and pin routes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@mercury/server';
import { makeMercury, tempDir } from './helpers.js';

// The mode/pin routes persist to the config file; an isolated test instance has none, so keep the
// fallback (<MERCURY_HOME>/config.yaml) inside a throw-away directory.
const home = tempDir('mercury-autonomy-home-');
process.env.MERCURY_HOME = home;

let ctx: Awaited<ReturnType<typeof makeMercury>>;
let app: FastifyInstance;
let work: string;
let adminToken = '';
let userToken = '';
let sessionId = '';
let receiptId = '';
let runId = '';

const call = (method: 'GET' | 'POST' | 'PUT', url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: payload as never });

/** The JSON of the SSE `done` event. */
const doneOf = (body: string) => JSON.parse(/event: done\ndata: (.*)\n/.exec(body)![1]!) as Record<string, unknown>;

beforeAll(async () => {
  work = tempDir('mercury-autonomy-ws-');
  ctx = await makeMercury({ tools: { approvals: { mode: 'auto' }, jail: { roots: [work] } }, autonomy: { promoteAfter: 3 } });
  app = await createServer(ctx.m);
  adminToken = (await call('POST', '/api/auth/register', undefined, { username: 'root', password: 'pw-123456' })).json().token;
  await call('POST', '/api/auth/register', undefined, { username: 'eve', password: 'pw-654321' });
  userToken = (await call('POST', '/api/auth/login', undefined, { username: 'eve', password: 'pw-654321' })).json().token;
});
afterAll(async () => {
  await app.close();
  await ctx.close();
  rmSync(work, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  delete process.env.MERCURY_HOME;
});

describe('receipt routes', () => {
  it('sends the receipt brief with the chat done event', async () => {
    const s = await call('POST', '/api/chat', userToken, { message: 'call:write_file {"path":"eve.txt","content":"from eve"}', stream: true });
    const done = doneOf(s.body);
    const receipt = done.receipt as Record<string, unknown>;
    expect(receipt).toMatchObject({ actions: 1, approvals: 0, reversible: 1, undoable: true, status: 'issued' });
    expect(receipt.runId).toBe(done.runId);
    receiptId = String(receipt.id);
    runId = String(receipt.runId);
    sessionId = String(done.sessionId);
    expect(readFileSync(join(work, 'eve.txt'), 'utf8')).toBe('from eve');
  });

  it('returns the receipts of a session keyed by run id, for restored history', async () => {
    const plain = (await call('POST', '/api/chat', userToken, { message: 'thanks', sessionId })).json();
    expect(plain.run?.receipt).toBeUndefined();
    const detail = (await call('GET', `/api/sessions/${sessionId}`, userToken)).json();
    expect(Object.keys(detail.receipts)).toEqual([runId]);
    expect(detail.receipts[runId]).toMatchObject({ id: receiptId, actions: 1, undoable: true });
    // The assistant reply of that run carries the run id the UI matches on.
    expect(detail.messages.some((m: { role: string; run_id: string }) => m.role === 'assistant' && m.run_id === runId)).toBe(true);
  });

  it('shows and verifies the receipt for its owner (by receipt id or run id); others get 404', async () => {
    const rc = (await call('GET', `/api/runs/${receiptId}/receipt`, userToken)).json();
    expect(rc).toMatchObject({ id: receiptId, runId, status: 'issued', undoable: true });
    expect(rc.actions[0]).toMatchObject({ tool: 'write_file', outcome: 'ok', reversible: true });
    expect((await call('GET', `/api/runs/${runId}/receipt`, userToken)).json().id).toBe(receiptId);
    const v = (await call('GET', `/api/runs/${runId}/receipt/verify`, userToken)).json();
    expect(v).toMatchObject({ ok: true, hashOk: true, hmacOk: true });
    // Admins see every receipt; the list is scoped for users.
    expect((await call('GET', `/api/runs/${receiptId}/receipt`, adminToken)).statusCode).toBe(200);
    expect((await call('GET', '/api/receipts', userToken)).json().total).toBe(1);
    expect((await call('GET', '/api/runs/r_000000/receipt', userToken)).statusCode).toBe(404);
    expect((await call('GET', `/api/runs/${receiptId}/receipt`)).statusCode).toBe(401);
  });

  it('undoes the run for its owner; force is passed through', async () => {
    const out = (await call('POST', `/api/runs/${receiptId}/undo`, userToken, { force: false })).json();
    expect(out).toMatchObject({ receiptId, status: 'undone', restored: ['eve.txt'], conflicts: [], force: false });
    expect(existsSync(join(work, 'eve.txt'))).toBe(false);
    const again = (await call('POST', `/api/runs/${receiptId}/undo`, userToken, { force: true })).json();
    expect(again).toMatchObject({ alreadyRestored: 1, force: true });
    expect((await call('GET', `/api/runs/${receiptId}/receipt`, userToken)).json()).toMatchObject({ status: 'undone', undoable: false });
    const detail = (await call('GET', `/api/sessions/${sessionId}`, userToken)).json();
    expect(detail.receipts[runId]).toMatchObject({ status: 'undone', undoable: false });
    expect((await call('POST', '/api/runs/r_000000/undo', userToken, {})).statusCode).toBe(404);
  });
});

describe('autonomy routes', () => {
  it('lists the mode, limits and every registered tool', async () => {
    const a = (await call('GET', '/api/autonomy', userToken)).json();
    expect(a).toMatchObject({ mode: 'track', defaultLevel: 1, maxLevel: 2, promoteAfter: 3, undoRetentionDays: 14 });
    const wf = a.tools.find((t: { tool: string }) => t.tool === 'write_file');
    // One clean call, then the undo counted as an incident.
    expect(wf).toMatchObject({ earned: 0, effective: 0, incidents: 1 });
    expect(a.tools.find((t: { tool: string }) => t.tool === 'calculator')).toMatchObject({ earned: 1, cleanCount: 0, toNextPromotion: 3 });
  });

  it('lets only admins change the mode', async () => {
    expect((await call('PUT', '/api/autonomy/mode', userToken, { mode: 'enforce' })).statusCode).toBe(403);
    expect((await call('PUT', '/api/autonomy/mode', adminToken, { mode: 'sometimes' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/autonomy/mode', adminToken, { mode: 'enforce' })).json()).toEqual({ ok: true, mode: 'enforce' });
    expect(ctx.m.config.autonomy.mode).toBe('enforce');
    expect(ctx.m.autonomy.enforcing).toBe(true);
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toMatch(/mode: enforce/);
    expect((await call('PUT', '/api/autonomy/mode', adminToken, { mode: 'track' })).json().mode).toBe('track');
  });

  it('lets only admins pin and reset a tool level', async () => {
    expect((await call('PUT', '/api/autonomy/tools/calculator', userToken, { level: 2 })).statusCode).toBe(403);
    expect((await call('PUT', '/api/autonomy/tools/calculator', adminToken, { level: 3 })).statusCode).toBe(400);
    expect((await call('PUT', '/api/autonomy/tools/no_such_tool', adminToken, { level: 1 })).statusCode).toBe(404);
    const pinned = (await call('PUT', '/api/autonomy/tools/calculator', adminToken, { level: 2 })).json();
    expect(pinned.tool).toMatchObject({ tool: 'calculator', pinned: 2, effective: 2 });
    expect(ctx.m.autonomy.effectiveLevel('calculator')).toBe(2);
    const reset = (await call('PUT', '/api/autonomy/tools/write_file', adminToken, { reset: true })).json();
    expect(reset.tool).toMatchObject({ tool: 'write_file', earned: 1, incidents: 0 });
    expect(reset.tool.pinned).toBeUndefined();
    const unpin = (await call('PUT', '/api/autonomy/tools/calculator', adminToken, { reset: true })).json();
    expect(unpin.tool.pinned).toBeUndefined();
    expect(ctx.m.config.autonomy.pins).toEqual({});
  });
});
