/**
 * v5.16.0 Earned Autonomy: undo of a run's workspace file changes.
 *
 * UndoStore keeps the pre-image of every file a file-writing tool touches and the post-image hash after
 * it ran. Restore applies pre-images in reverse order; a file changed after the run is a conflict and
 * is skipped unless forced. ReceiptService.undo() wraps it: plain-language result, receipt status,
 * `run.undo` audit entry, non-reversible actions reported, retention pruning.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundError, UndoStore, type RecordedAction } from '@mercury/core';
import { makeMercury, tempDir } from './helpers.js';

const read = (p: string) => readFileSync(p, 'utf8');

describe('UndoStore', () => {
  let data: string;
  let ws: string;
  let store: UndoStore;
  beforeEach(() => {
    data = tempDir('mercury-undo-data-');
    ws = tempDir('mercury-undo-ws-');
    store = new UndoStore(data);
  });
  afterEach(() => {
    rmSync(data, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  });

  /** Capture, run `change`, finalize — like the executor does around one tool call. */
  function act(runId: string, seq: number, tool: string, paths: string[], change: () => void) {
    const cap = store.capture(runId, seq, tool, paths, ws);
    change();
    store.finalize(cap);
    return cap;
  }

  it('restores an overwritten file from its pre-image, once', () => {
    const f = join(ws, 'a.txt');
    writeFileSync(f, 'original');
    const cap = act('run-1', 1, 'write_file', [f], () => writeFileSync(f, 'changed'));
    expect(cap).toEqual({ runId: 'run-1', action: 1, reversible: true });
    expect(store.hasChanges('run-1')).toBe(true);
    expect(store.manifest('run-1')!.entries[0]).toMatchObject({ rel: 'a.txt', pre: 'file', tool: 'write_file' });

    expect(store.restore('run-1')).toEqual({ restored: ['a.txt'], conflicts: [], alreadyRestored: 0 });
    expect(read(f)).toBe('original');
    expect(store.hasChanges('run-1')).toBe(false);
    // Idempotent: a second restore applies nothing.
    expect(store.restore('run-1')).toEqual({ restored: [], conflicts: [], alreadyRestored: 1 });
    expect(read(f)).toBe('original');
  });

  it('removes a file the run created and recreates a file the run deleted', () => {
    const created = join(ws, 'sub', 'new.txt');
    const doomed = join(ws, 'old.txt');
    writeFileSync(doomed, 'keep me');
    act('run-2', 1, 'write_file', [created], () => {
      mkdirSync(join(ws, 'sub'), { recursive: true });
      writeFileSync(created, 'new');
    });
    act('run-2', 2, 'delete_file', [doomed], () => rmSync(doomed));
    const res = store.restore('run-2');
    expect(res.restored.sort()).toEqual(['old.txt', join('sub', 'new.txt')].sort());
    expect(existsSync(created)).toBe(false);
    expect(read(doomed)).toBe('keep me');
  });

  it('applies several changes to the same file in reverse order and reverts a move', () => {
    const f = join(ws, 'doc.md');
    const moved = join(ws, 'moved.md');
    writeFileSync(f, 'v0');
    act('run-3', 1, 'write_file', [f], () => writeFileSync(f, 'v1'));
    act('run-3', 2, 'edit_file', [f], () => writeFileSync(f, 'v2'));
    act('run-3', 3, 'move_file', [f, moved], () => {
      writeFileSync(moved, read(f));
      rmSync(f);
    });
    expect(store.restore('run-3').restored).toHaveLength(4);
    expect(read(f)).toBe('v0');
    expect(existsSync(moved)).toBe(false);
  });

  it('reports a file changed after the run as a conflict and leaves it alone; force overwrites it', () => {
    const f = join(ws, 'c.txt');
    writeFileSync(f, 'before');
    act('run-4', 1, 'write_file', [f], () => writeFileSync(f, 'by the run'));
    writeFileSync(f, 'edited later by a person');
    expect(store.restore('run-4')).toEqual({ restored: [], conflicts: ['c.txt'], alreadyRestored: 0 });
    expect(read(f)).toBe('edited later by a person');
    expect(store.hasChanges('run-4')).toBe(true);
    expect(store.restore('run-4', true)).toEqual({ restored: ['c.txt'], conflicts: [], alreadyRestored: 0 });
    expect(read(f)).toBe('before');
  });

  it('drops entries of a call that did not change the file', () => {
    const f = join(ws, 'same.txt');
    writeFileSync(f, 'same');
    act('run-5', 1, 'write_file', [f], () => writeFileSync(f, 'same'));
    act('run-5', 2, 'write_file', [join(ws, 'never.txt')], () => {});
    expect(store.manifest('run-5')!.entries).toEqual([]);
    expect(store.hasChanges('run-5')).toBe(false);
    expect(store.restore('run-5')).toEqual({ restored: [], conflicts: [], alreadyRestored: 0 });
  });

  it('marks paths outside the workspace, directories and bad run ids as not reversible', () => {
    const outside = tempDir('mercury-undo-outside-');
    try {
      expect(store.capture('run-6', 1, 'write_file', [join(outside, 'x.txt')], ws)).toMatchObject({ reversible: false, reason: expect.stringMatching(/^outside the workspace/) });
      mkdirSync(join(ws, 'dir'));
      expect(store.capture('run-6', 2, 'write_file', [join(ws, 'dir')], ws)).toMatchObject({ reversible: false, reason: 'not a regular file: dir' });
      expect(store.capture('../evil', 3, 'write_file', [join(ws, 'a')], ws)).toMatchObject({ reversible: false, reason: 'no run id' });
      expect(store.capture('run-6', 4, 'write_file', [], ws)).toMatchObject({ reversible: false, reason: 'no target path' });
      expect(store.capture('run-6', 5, 'write_file', [ws], ws)).toMatchObject({ reversible: false });
      expect(store.hasChanges('run-6')).toBe(false);
      expect(store.manifest('../evil')).toBeUndefined();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('knows the target paths of the file-writing tools', () => {
    expect(UndoStore.targets('write_file', { path: 'a.txt', content: 'x' })).toEqual(['a.txt']);
    expect(UndoStore.targets('move_file', { from: 'a', to: 'b' })).toEqual(['a', 'b']);
    expect(UndoStore.targets('apply_patch', { patch: '*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: b.ts\n*** Delete File: c.ts\n*** End Patch' })).toEqual(['src/a.ts', 'b.ts', 'c.ts']);
    expect(UndoStore.targets('shell', { command: 'rm -rf x' })).toBeUndefined();
    expect(UndoStore.targets('write_file', {})).toEqual([]);
  });

  it('prunes the undo data of runs older than the retention period', () => {
    expect(new UndoStore(join(data, 'missing')).prune(14)).toBe(0);
    const f = join(ws, 'p.txt');
    writeFileSync(f, 'x');
    act('run-old', 1, 'write_file', [f], () => writeFileSync(f, 'y'));
    act('run-new', 1, 'write_file', [f], () => writeFileSync(f, 'z'));
    const old = new Date(Date.now() - 20 * 86_400_000);
    utimesSync(join(store.root, 'run-old'), old, old);
    expect(store.prune(14)).toBe(1);
    expect(store.manifest('run-old')).toBeUndefined();
    expect(store.hasChanges('run-old')).toBe(false);
    expect(store.hasChanges('run-new')).toBe(true);
  });
});

describe('ReceiptService.undo', () => {
  type Ctx = Awaited<ReturnType<typeof makeMercury>>;
  let ctx: Ctx;
  let work: string;
  beforeEach(async () => {
    work = tempDir('mercury-undo-e2e-');
    ctx = await makeMercury({ tools: { approvals: { mode: 'auto' }, jail: { roots: [work] } }, autonomy: { undoRetentionDays: 3 } });
  });
  afterEach(async () => {
    await ctx.close();
    rmSync(work, { recursive: true, force: true });
  });

  /** A real agent run whose model calls write_file. Existing files are appended to (overwriting needs a prior read). */
  async function writeRun(rel: string, content: string) {
    const p = await ctx.m.localPrincipal();
    const append = existsSync(join(work, rel));
    const r = await ctx.m.commands.handle({ principal: p, input: `call:write_file ${JSON.stringify({ path: rel, content, ...(append ? { append } : {}) })}`, platform: 'cli' });
    expect(r.run?.receipt).toBeDefined();
    return { p, brief: r.run!.receipt! };
  }

  it('reverts a real write_file run, records it and counts it against the tool', async () => {
    const f = join(work, 'notes.txt');
    writeFileSync(f, 'my notes');
    const { p, brief } = await writeRun('notes.txt', ' + agent wrote this');
    expect(read(f)).toBe('my notes + agent wrote this');
    expect(brief.undoable).toBe(true);
    expect(ctx.m.autonomy.describe('write_file').cleanCount).toBe(1);

    const out = ctx.m.receipts.undo(brief.id, p);
    expect(out).toMatchObject({ receiptId: brief.id, status: 'undone', restored: ['notes.txt'], conflicts: [], notReversible: [], force: false });
    expect(out.message).toBe(`Undo ${brief.id}: 1 file restored.`);
    expect(read(f)).toBe('my notes');

    const rc = ctx.m.receipts.get(brief.id)!;
    expect(rc.status).toBe('undone');
    expect(rc.undoneAt).toBeTruthy();
    expect(rc.undoResult?.restored).toEqual(['notes.txt']);
    expect(rc.undoable).toBe(false);
    const audit = ctx.m.db.get<{ details: string }>("SELECT details FROM audit WHERE action = 'run.undo' AND target = ?", brief.runId)!;
    expect(JSON.parse(audit.details)).toMatchObject({ receiptId: brief.id, restored: 1, conflicts: 0, status: 'undone' });
    expect(ctx.m.autonomy.describe('write_file')).toMatchObject({ earned: 0, incidents: 1, lastIncidentReason: `run undone (${brief.id})` });

    // Again: nothing new, already restored; the receipt is found by run id too.
    const again = ctx.m.receipts.undo(brief.runId, p);
    expect(again).toMatchObject({ restored: [], alreadyRestored: 1, status: 'undone' });
  });

  it('skips a file changed after the run, then overwrites it with force', async () => {
    const f = join(work, 'plan.md');
    writeFileSync(f, 'v1');
    const { p, brief } = await writeRun('plan.md', ' v2 by agent');
    expect(read(f)).toBe('v1 v2 by agent');
    writeFileSync(f, 'v3 by a person');

    const out = ctx.m.receipts.undo(brief.id, p);
    expect(out).toMatchObject({ status: 'partial', restored: [], conflicts: ['plan.md'], force: false });
    expect(out.message).toContain('1 conflict skipped (changed since the run; use force to overwrite): plan.md');
    expect(read(f)).toBe('v3 by a person');
    expect(ctx.m.receipts.get(brief.id)!.status).toBe('partial');

    const forced = ctx.m.receipts.undo(brief.id, p, true);
    expect(forced).toMatchObject({ status: 'undone', restored: ['plan.md'], conflicts: [], force: true });
    expect(read(f)).toBe('v1');
  });

  it('reports actions that cannot be undone', async () => {
    const p = await ctx.m.localPrincipal();
    const f = join(work, 'mix.txt');
    writeFileSync(f, 'start');
    const undo = ctx.m.receipts.undoStore;
    const cap = undo.capture('run-mix', 1, 'write_file', [f], [work]);
    writeFileSync(f, 'end');
    undo.finalize(cap);
    const base = { argsSha: 'a'.repeat(64), evidence: '', outputSha: 'b'.repeat(64), durationMs: 1, at: new Date().toISOString(), ran: true, policyDenied: false, approval: { asked: false, decision: 'allowed' as const, reason: 't' } };
    const acts: RecordedAction[] = [
      { ...base, seq: 1, tool: 'write_file', risk: 'moderate', outcome: 'ok', reversible: true },
      { ...base, seq: 2, tool: 'send_message', risk: 'moderate', outcome: 'ok', reversible: false, reversibleNote: 'not a workspace file change' },
      { ...base, seq: 3, tool: 'read_file', risk: 'safe', outcome: 'ok', reversible: false },
      { ...base, seq: 4, tool: 'shell', risk: 'dangerous', outcome: 'denied', ran: false, reversible: false },
    ];
    for (const a of acts) ctx.m.receipts.actions.record('run-mix', a);
    const brief = ctx.m.receipts.issue({ runId: 'run-mix', userId: p.userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 0, outputTokens: 0, cost: 0 } })!;
    expect(brief).toMatchObject({ reversible: 1, undoable: true });

    const out = ctx.m.receipts.undo(brief.id, p);
    // read_file (safe) and the denied shell call changed nothing; send_message did and cannot be reverted.
    expect(out).toMatchObject({ status: 'partial', restored: ['mix.txt'], notReversible: ['send_message'] });
    expect(out.message).toContain('not reversible: send_message');
    expect(read(f)).toBe('start');
  });

  it('says so when a run made no file changes', async () => {
    const p = await ctx.m.localPrincipal();
    ctx.m.receipts.actions.record('run-none', {
      seq: 1, tool: 'http_request', risk: 'moderate', argsSha: 'a'.repeat(64), outcome: 'ok', approval: { asked: false, decision: 'allowed', reason: 't' },
      reversible: false, evidence: '', outputSha: 'b'.repeat(64), durationMs: 1, at: new Date().toISOString(), ran: true, policyDenied: false,
    });
    const brief = ctx.m.receipts.issue({ runId: 'run-none', userId: p.userId, taskType: 'chat', runStatus: 'completed', usage: { inputTokens: 0, outputTokens: 0, cost: 0 } })!;
    expect(brief.undoable).toBe(false);
    const out = ctx.m.receipts.undo(brief.id, p);
    expect(out.message).toBe(`Nothing to undo for ${brief.id}: the run made no workspace file changes (not reversible: http_request).`);
    expect(out.status).toBe('issued');
    expect(ctx.m.receipts.get(brief.id)!.status).toBe('issued');
  });

  it('refuses another user and unknown receipts with NotFoundError', async () => {
    const { brief } = await writeRun('x.txt', 'x');
    const bob = await ctx.m.users.register('bob', 'long-password-123', { role: 'user' });
    expect(() => ctx.m.receipts.undo(brief.id, { userId: bob.id, username: 'bob', role: 'user' })).toThrow(NotFoundError);
    expect(() => ctx.m.receipts.undo('r_nope00', { userId: bob.id, username: 'bob', role: 'admin' })).toThrow(NotFoundError);
    expect(existsSync(join(work, 'x.txt'))).toBe(true);
  });

  it('prunes undo data after autonomy.undoRetentionDays; the run is then no longer undoable', async () => {
    const f = join(work, 'old.txt');
    writeFileSync(f, 'old');
    const { p, brief } = await writeRun('old.txt', ' newer');
    const store = ctx.m.receipts.undoStore;
    expect(ctx.m.receipts.pruneUndo()).toBe(0);
    const old = new Date(Date.now() - 4 * 86_400_000);
    utimesSync(join(store.root, brief.runId), old, old);
    expect(ctx.m.receipts.pruneUndo()).toBe(1);
    expect(ctx.m.receipts.get(brief.id)!.undoable).toBe(false);
    expect(ctx.m.receipts.undo(brief.id, p).message).toMatch(/^Nothing to undo/);
    expect(read(f)).toBe('old newer');
  });
});
