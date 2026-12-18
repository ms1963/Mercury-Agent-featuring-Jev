/**
 * v5.16.0 Earned Autonomy: run receipts. A run that executed a tool call gets a receipt whose body is
 * canonical JSON (stable sha256), signed with the audit HMAC key and anchored by a `receipt.issued`
 * audit entry. Tampering with the stored body or signature is detected by verify().
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReceiptService, receiptCanonicalJson, type RecordedAction } from '@mercury/core';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { makeMercury, tempDir } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof makeMercury>>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function action(seq: number, over: Partial<RecordedAction> = {}): RecordedAction {
  return {
    seq,
    tool: 'read_file',
    risk: 'safe',
    state: 'green',
    argsSha: sha(`args-${seq}`),
    outcome: 'ok',
    approval: { asked: false, decision: 'allowed', reason: 'green' },
    reversible: false,
    evidence: 'hello',
    outputSha: sha(`out-${seq}`),
    durationMs: 3,
    at: new Date().toISOString(),
    ran: true,
    policyDenied: false,
    ...over,
  };
}

describe('receiptCanonicalJson', () => {
  it('sorts keys at every depth and drops undefined values', () => {
    const a = { b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined, z: null } };
    const b = { a: { z: null, d: [1, { x: 1, y: 2 }] }, b: 1 };
    expect(receiptCanonicalJson(a)).toBe(receiptCanonicalJson(b));
    expect(receiptCanonicalJson(a)).toBe('{"a":{"d":[1,{"x":1,"y":2}],"z":null},"b":1}');
    expect(receiptCanonicalJson([undefined, 1])).toBe('[null,1]');
  });
});

describe('ReceiptService', () => {
  let ctx: Ctx;
  let userId: string;
  let work: string;
  beforeEach(async () => {
    // Tool runs write into the first jail root: keep it in a throw-away directory, not the repo.
    work = tempDir('mercury-receipts-ws-');
    ctx = await makeMercury({ tools: { approvals: { mode: 'auto' }, jail: { roots: [work] } } });
    userId = (await ctx.m.localPrincipal()).userId;
  });
  afterEach(async () => {
    await ctx.close();
    rmSync(work, { recursive: true, force: true });
  });

  function issueFor(runId: string, actions: RecordedAction[], extra: Record<string, unknown> = {}) {
    for (const a of actions) ctx.m.receipts.actions.record(runId, a);
    return ctx.m.receipts.issue({ runId, userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 100, outputTokens: 20, cost: 0.0012 }, ...extra });
  }

  it('issues nothing for a run without tool actions', () => {
    expect(ctx.m.receipts.issue({ runId: 'run-empty', userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 1, outputTokens: 1, cost: 0 } })).toBeUndefined();
  });

  it('stores a body whose hash is the sha256 of its canonical JSON', () => {
    const brief = issueFor('run-a', [action(2), action(1, { tool: 'write_file', risk: 'moderate', reversible: true })])!;
    expect(brief).toMatchObject({ runId: 'run-a', actions: 2, approvals: 0, cost: 0.0012, reversible: 1, status: 'issued' });
    expect(brief.id).toMatch(/^r_[0-9a-f]{6}$/);
    const row = ctx.m.db.get<{ body: string; hash: string; hmac: string | null }>('SELECT body, hash, hmac FROM receipts WHERE id = ?', brief.id)!;
    expect(row.hash).toBe(brief.hash);
    expect(sha(row.body)).toBe(row.hash);
    // Stable: re-canonicalising the parsed body (keys in any order) gives the same bytes and hash.
    const parsed = JSON.parse(row.body) as Record<string, unknown>;
    const shuffled = Object.fromEntries(Object.entries(parsed).reverse());
    expect(receiptCanonicalJson(shuffled)).toBe(row.body);
    // Actions are ordered by seq and carry no recorder-only fields.
    const rc = ctx.m.receipts.get(brief.id)!;
    expect(rc.actions.map((a) => a.seq)).toEqual([1, 2]);
    expect(rc.actions[0]).not.toHaveProperty('ran');
    expect(rc.actions[0]).not.toHaveProperty('policyDenied');
    expect(rc.summary).toEqual({ actions: 2, approvals: 0, rejected: 0, errors: 0, denied: 0, reversible: 1 });
    expect(rc.cost).toEqual({ inputTokens: 100, outputTokens: 20, money: 0.0012 });
    // Same receipt by run id.
    expect(ctx.m.receipts.get('run-a')!.id).toBe(brief.id);
  });

  it('signs the hash with the audit key and verifies hash, HMAC, audit entry, anchor and chain', () => {
    const brief = issueFor('run-b', [action(1)])!;
    const rc = ctx.m.receipts.get(brief.id)!;
    expect(rc.hmac).toMatch(/^[0-9a-f]{16,}$/);
    const v = ctx.m.receipts.verify(brief.id)!;
    expect(v).toMatchObject({ ok: true, hashOk: true, hmacOk: true, auditEnabled: true, receiptId: brief.id, runId: 'run-b' });
    expect(v.auditEntry?.seq).toBeGreaterThan(0);
    expect(v.chain.ok).toBe(true);
  });

  it('writes a receipt.issued audit entry carrying the receipt id and hash', () => {
    const brief = issueFor('run-c', [action(1), action(2)])!;
    const e = ctx.m.db.get<{ actor: string; target: string; details: string }>("SELECT * FROM audit WHERE action = 'receipt.issued' AND target = ?", 'run-c')!;
    expect(e).toBeDefined();
    const det = JSON.parse(e.details) as { receiptId: string; hash: string; actions: number; taskType: string };
    expect(det).toMatchObject({ receiptId: brief.id, hash: brief.hash, actions: 2, taskType: 'chat' });
  });

  it('detects a tampered body', () => {
    const brief = issueFor('run-d', [action(1)])!;
    const row = ctx.m.db.get<{ body: string }>('SELECT body FROM receipts WHERE id = ?', brief.id)!;
    const body = JSON.parse(row.body) as { cost: { money: number } };
    body.cost.money = 0;
    ctx.m.db.run('UPDATE receipts SET body = ? WHERE id = ?', receiptCanonicalJson(body), brief.id);
    const v = ctx.m.receipts.verify(brief.id)!;
    expect(v.hashOk).toBe(false);
    expect(v.ok).toBe(false);
  });

  it('detects a tampered signature and a tampered hash', () => {
    const brief = issueFor('run-e', [action(1)])!;
    ctx.m.db.run('UPDATE receipts SET hmac = ? WHERE id = ?', '0'.repeat(64), brief.id);
    let v = ctx.m.receipts.verify(brief.id)!;
    expect(v.hashOk).toBe(true);
    expect(v.hmacOk).toBe(false);
    expect(v.ok).toBe(false);

    const other = issueFor('run-f', [action(1)])!;
    ctx.m.db.run('UPDATE receipts SET hash = ? WHERE id = ?', 'f'.repeat(64), other.id);
    v = ctx.m.receipts.verify(other.id)!;
    expect(v.hashOk).toBe(false);
    expect(v.ok).toBe(false);
  });

  it('keeps the receipt.issued entry tamper-proof (the audit log is append-only)', () => {
    const brief = issueFor('run-g', [action(1)])!;
    expect(() => ctx.m.db.run("UPDATE audit SET details = '{}' WHERE action = 'receipt.issued' AND target = ?", 'run-g')).toThrow(/append-only/);
    expect(ctx.m.receipts.verify(brief.id)!.auditEntry).not.toBeNull();
  });

  it('hides receipts of other users from non-admins', async () => {
    const brief = issueFor('run-h', [action(1)])!;
    const bob = await ctx.m.users.register('bob', 'long-password-123', { role: 'user' });
    expect(ctx.m.receipts.get(brief.id, { userId: bob.id, role: 'user' })).toBeUndefined();
    expect(ctx.m.receipts.verify(brief.id, { userId: bob.id, role: 'user' })).toBeUndefined();
    expect(ctx.m.receipts.get(brief.id, { userId: 'someone', role: 'admin' })).toBeDefined();
    expect(ctx.m.receipts.list({ userId: bob.id }).total).toBe(0);
    expect(ctx.m.receipts.list({ userId }).total).toBe(1);
  });

  it('lists session receipts oldest first for the history view', () => {
    issueFor('run-s1', [action(1, { tool: 'write_file', risk: 'moderate', reversible: true })], { sessionId: 'sess-1' });
    issueFor('run-s2', [action(1)], { sessionId: 'sess-1' });
    issueFor('run-s3', [action(1)], { sessionId: 'sess-2' });
    const briefs = ctx.m.receipts.briefsForSession('sess-1', userId);
    expect(briefs.map((b) => b.runId)).toEqual(['run-s1', 'run-s2']);
    expect(briefs[0]).toMatchObject({ reversible: 1, undoable: false, status: 'issued', actions: 1 });
    expect(ctx.m.receipts.briefsForSession('sess-1', 'other-user')).toEqual([]);
    expect(ctx.m.receipts.briefsForSession('', userId)).toEqual([]);
  });

  it('classifies actions for the track record', () => {
    expect(ReceiptService.classify(action(1))).toEqual({ kind: 'clean' });
    expect(ReceiptService.classify(action(1, { outcome: 'error', ran: true }))).toMatchObject({ kind: 'failure' });
    expect(ReceiptService.classify(action(1, { outcome: 'error', ran: false }))).toEqual({ kind: 'neutral' });
    expect(ReceiptService.classify(action(1, { outcome: 'denied', policyDenied: true, policyRule: 'no-x' }))).toMatchObject({ kind: 'incident', reason: 'policy deny hit (no-x)' });
    expect(ReceiptService.classify(action(1, { outcome: 'denied', approval: { asked: true, decision: 'rejected', reason: 'user' } }))).toMatchObject({ kind: 'incident', reason: 'approval rejected' });
  });

  it('renders a plain-text receipt and summary line for the gateway', () => {
    const brief = issueFor('run-r', [action(1, { tool: 'write_file', risk: 'moderate', reversible: true, policyRule: 'r1', level: 2 })])!;
    const text = ReceiptService.render(ctx.m.receipts.get(brief.id)!);
    expect(text).toContain(`Receipt ${brief.id} for run run-r (chat), status issued`);
    expect(text).toContain('1. write_file (moderate): ok, no prompt, reversible, policy r1, level 2');
    expect(text).toContain('(signed)');
    expect(ReceiptService.summaryLine({ ...brief, undoable: true })).toBe(`Receipt ${brief.id}: 1 action, 0 approvals, $0.0012. Reply /undo ${brief.id} to revert file changes.`);
  });

  it('issues a receipt for a real agent run with a tool call', async () => {
    const p = await ctx.m.localPrincipal();
    const r = await ctx.m.commands.handle({ principal: p, input: 'call:write_file {"path":"notes/r.txt","content":"hi"}', platform: 'cli' });
    const brief = r.run?.receipt;
    expect(brief).toBeDefined();
    expect(brief).toMatchObject({ actions: 1, reversible: 1, undoable: true, status: 'issued' });
    const rc = ctx.m.receipts.get(brief!.id)!;
    expect(rc.actions[0]).toMatchObject({ tool: 'write_file', outcome: 'ok', reversible: true, track: 'clean' });
    expect(rc.sessionId).toBe(r.sessionId);
    expect(ctx.m.receipts.verify(brief!.id)!.ok).toBe(true);
    // A plain chat turn without tools issues no receipt.
    const plain = await ctx.m.commands.handle({ principal: p, input: 'just talk', platform: 'cli', sessionId: r.sessionId });
    expect(plain.run?.receipt).toBeUndefined();
  });
});
