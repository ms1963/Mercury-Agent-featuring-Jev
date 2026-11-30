/**
 * Coding-agent reliability tools (Phase 2): multi_edit, apply_patch, run_checks, diagnostics, the
 * permission-engine modes (plan/default/auto-edit/yolo) and checkpoint_list/checkpoint_restore.
 * Pure-unit tests for the patch parser/applier, the tsc-diagnostics helper, the check discovery and
 * the permission classifier, plus end-to-end tests of the wired tools against a real Mercury
 * (real PathJail + CheckpointManager + services).
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  clearAll,
  // patch
  parsePatch,
  applyHunks,
  PatchParseError,
  PatchApplyError,
  // diagnostics helper
  parseTscOutput,
  collectTsDiagnostics,
  // check discovery
  discoverChecks,
} from '@mercury/tools';
import { classifyPermission, splitCommand, hardDeny } from '@mercury/core';
import type { AnyTool, ToolContext, ToolResult } from '@mercury/core';
import { makeMercury } from './helpers.js';

function asResult(r: string | ToolResult): ToolResult {
  return typeof r === 'string' ? { content: r } : r;
}
function body(r: string | ToolResult): string {
  return String(asResult(r).content);
}
function isError(r: string | ToolResult): boolean {
  return asResult(r).isError === true;
}

// ===========================================================================
// patch.ts — parser + applier (pure)
// ===========================================================================
describe('parsePatch (Codex envelope)', () => {
  it('parses an Add File op', () => {
    const ops = parsePatch('*** Begin Patch\n*** Add File: a/b.txt\n+line1\n+line2\n*** End Patch');
    expect(ops).toEqual([{ kind: 'add', path: 'a/b.txt', content: 'line1\nline2' }]);
  });

  it('parses an Update File op with a hunk', () => {
    const ops = parsePatch('*** Begin Patch\n*** Update File: x.ts\n@@\n keep\n-old\n+new\n*** End Patch');
    expect(ops).toHaveLength(1);
    const op = ops[0]!;
    expect(op.kind).toBe('update');
    if (op.kind === 'update') {
      expect(op.path).toBe('x.ts');
      expect(op.hunks[0]!.lines).toEqual([
        { type: ' ', text: 'keep' },
        { type: '-', text: 'old' },
        { type: '+', text: 'new' },
      ]);
    }
  });

  it('parses Delete and Move ops', () => {
    const del = parsePatch('*** Begin Patch\n*** Delete File: gone.txt\n*** End Patch');
    expect(del).toEqual([{ kind: 'delete', path: 'gone.txt' }]);
    const mv = parsePatch('*** Begin Patch\n*** Move File: old.txt -> new.txt\n*** End Patch');
    expect(mv[0]).toMatchObject({ kind: 'move', from: 'old.txt', to: 'new.txt' });
  });

  it('throws PatchParseError on a missing envelope', () => {
    expect(() => parsePatch('*** Update File: x\n+y')).toThrow(PatchParseError);
  });
  it('throws PatchParseError on an unknown header line', () => {
    expect(() => parsePatch('*** Begin Patch\nrandom junk\n*** End Patch')).toThrow(PatchParseError);
  });
  it('throws PatchParseError on an Update with no hunks', () => {
    expect(() => parsePatch('*** Begin Patch\n*** Update File: x\n*** End Patch')).toThrow(PatchParseError);
  });
});

describe('applyHunks (context-matched, whitespace tolerant)', () => {
  it('applies a matching hunk', () => {
    const { content, added, removed, warnings } = applyHunks('keep\nold\nmore\n', [
      { lines: [{ type: ' ', text: 'keep' }, { type: '-', text: 'old' }, { type: '+', text: 'new' }] },
    ]);
    expect(content).toBe('keep\nnew\nmore\n');
    expect(added).toBe(1);
    expect(removed).toBe(1);
    expect(warnings).toHaveLength(0);
  });

  it('matches with a whitespace warning when only indentation differs', () => {
    const { content, warnings } = applyHunks('alpha\n  beta\ngamma\n', [
      { lines: [{ type: ' ', text: 'alpha' }, { type: '-', text: 'beta' }, { type: '+', text: 'BETA' }, { type: ' ', text: 'gamma' }] },
    ]);
    expect(content).toBe('alpha\nBETA\ngamma\n');
    expect(warnings.join(' ')).toMatch(/whitespace/i);
  });

  it('throws PatchApplyError with an expected-vs-actual diagnostic when context is wrong', () => {
    expect(() =>
      applyHunks('real content\n', [{ lines: [{ type: ' ', text: 'nonexistent context' }, { type: '-', text: 'x' }, { type: '+', text: 'y' }] }]),
    ).toThrow(PatchApplyError);
  });
});

// ===========================================================================
// diagnostics-helper.ts (pure + injected runner)
// ===========================================================================
describe('parseTscOutput', () => {
  it('parses file:line:col severity code message lines', () => {
    const diags = parseTscOutput(
      [
        "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.",
        "src/b.ts(10,2): warning TS6133: 'x' is declared but never used.",
        'not a diagnostic line',
      ].join('\n'),
    );
    expect(diags).toHaveLength(2);
    expect(diags[0]).toEqual({ file: 'src/a.ts', line: 3, col: 5, severity: 'error', code: 'TS2322', message: "Type 'string' is not assignable to type 'number'." });
    expect(diags[1]!.severity).toBe('warning');
  });
});

describe('collectTsDiagnostics (injected tsc runner, scoping + severity)', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mercury-ts-'));
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', '.bin', 'tsc'), '#!/bin/sh\n'); // presence is all findTsc checks
    writeFileSync(join(dir, 'tsconfig.json'), '{}');
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'a.ts'), 'export const a: number = "x";\n');
    writeFileSync(join(dir, 'src', 'b.ts'), 'export const b = 1;\n');
  });

  const fakeTsc = () =>
    Promise.resolve({
      stdout: ['src/a.ts(1,14): error TS2322: Type string is not assignable to type number.', 'src/b.ts(5,1): error TS2304: Cannot find name foo.'].join('\n'),
      stderr: '',
      exitCode: 2,
      timedOut: false,
    });

  it('runs and returns all diagnostics', async () => {
    const res = await collectTsDiagnostics({ workdir: dir, run: fakeTsc as never });
    expect(res.ran).toBe(true);
    expect(res.diagnostics).toHaveLength(2);
  });

  it('scopes diagnostics to the given paths', async () => {
    const res = await collectTsDiagnostics({ workdir: dir, paths: [join(dir, 'src', 'a.ts')], run: fakeTsc as never });
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0]!.file).toMatch(/a\.ts$/);
  });

  it('degrades gracefully when no TypeScript is present', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'mercury-nots-'));
    const res = await collectTsDiagnostics({ workdir: empty });
    expect(res.ran).toBe(false);
    expect(res.note).toMatch(/no TypeScript/i);
  });
});

// ===========================================================================
// discoverChecks (pure)
// ===========================================================================
describe('discoverChecks', () => {
  it('detects npm scripts from package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-dc-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest', lint: 'eslint .', build: 'tsc -b' } }));
    const checks = discoverChecks(dir);
    const kinds = checks.map((c) => c.kind);
    expect(kinds).toContain('test');
    expect(kinds).toContain('lint');
    expect(kinds).toContain('build');
    expect(checks.find((c) => c.kind === 'test')!.command).toBe('npm run test');
  });

  it('prefers .mercury/checks.json over auto-detection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-dc2-'));
    mkdirSync(join(dir, '.mercury'), { recursive: true });
    writeFileSync(join(dir, '.mercury', 'checks.json'), JSON.stringify({ typecheck: 'tsc --noEmit', test: 'jest' }));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
    const checks = discoverChecks(dir);
    expect(checks.find((c) => c.kind === 'typecheck')!.command).toBe('tsc --noEmit');
    // .mercury wins for test too (registered first)
    expect(checks.find((c) => c.kind === 'test')!.command).toBe('jest');
  });

  it('returns nothing for an unconfigured directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-dc3-'));
    expect(discoverChecks(dir)).toEqual([]);
  });
});

// ===========================================================================
// permission engine (pure classifier)
// ===========================================================================
describe('splitCommand / hardDeny', () => {
  it('splits compound commands on &&, ||, ;, |', () => {
    expect(splitCommand('a && b || c ; d | e')).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('extracts command substitutions', () => {
    expect(splitCommand('echo $(rm -rf /)')).toContain('rm -rf /');
  });
  it('hard-denies rm -rf of root even inside a compound command', () => {
    expect(hardDeny('echo hi && rm -rf /')).toBeTruthy();
  });
  it('hard-denies a force push', () => {
    expect(hardDeny('git push --force origin main')).toBeTruthy();
  });
  it('allows an ordinary command', () => {
    expect(hardDeny('echo hello')).toBeUndefined();
  });
});

describe('classifyPermission', () => {
  const read = { name: 'read_file', risk: 'safe' as const };
  const edit = { name: 'multi_edit', risk: 'moderate' as const, sensitive: true };
  const term = { name: 'terminal', risk: 'moderate' as const, hostAccess: true };

  it('yolo auto-approves but still hard-denies', () => {
    expect(classifyPermission('yolo', term, { command: 'echo hi' }).decision).toBe('allow');
    expect(classifyPermission('yolo', term, { command: 'rm -rf /' }).decision).toBe('deny');
  });

  it('plan allows reads and denies edits/shell', () => {
    expect(classifyPermission('plan', read, {}).decision).toBe('allow');
    expect(classifyPermission('plan', edit, {}).decision).toBe('deny');
    expect(classifyPermission('plan', term, { command: 'ls' }).decision).toBe('deny');
  });

  it('auto-edit allows reads + edits + safe shell, asks for risky shell', () => {
    expect(classifyPermission('auto-edit', read, {}).decision).toBe('allow');
    expect(classifyPermission('auto-edit', edit, {}).decision).toBe('allow');
    expect(classifyPermission('auto-edit', term, { command: 'echo hi' }).decision).toBe('allow');
    expect(classifyPermission('auto-edit', term, { command: 'git reset --hard HEAD' }).decision).toBe('ask');
  });

  it('auto-edit asks for a host tool with no inspectable command', () => {
    expect(classifyPermission('auto-edit', { name: 'execute_code', hostAccess: true }, { code: 'x' }).decision).toBe('ask');
  });

  it('default defers every call to the normal pipeline', () => {
    expect(classifyPermission('default', edit, {}).decision).toBe('defer');
    expect(classifyPermission('default', term, { command: 'echo hi' }).decision).toBe('defer');
  });
});

// ===========================================================================
// Wired tools (real jail + CheckpointManager + services)
// ===========================================================================
const readTool = BUILTIN_TOOLS.find((t) => t.name === 'read_file') as AnyTool;
const multiEditTool = BUILTIN_TOOLS.find((t) => t.name === 'multi_edit') as AnyTool;
const applyPatchTool = BUILTIN_TOOLS.find((t) => t.name === 'apply_patch') as AnyTool;
const runChecksTool = BUILTIN_TOOLS.find((t) => t.name === 'run_checks') as AnyTool;
const diagnosticsTool = BUILTIN_TOOLS.find((t) => t.name === 'diagnostics') as AnyTool;
const checkpointListTool = BUILTIN_TOOLS.find((t) => t.name === 'checkpoint_list') as AnyTool;
const checkpointRestoreTool = BUILTIN_TOOLS.find((t) => t.name === 'checkpoint_restore') as AnyTool;

describe('Phase-2 tools are registered', () => {
  it('exposes all six new tools', () => {
    for (const t of [multiEditTool, applyPatchTool, runChecksTool, diagnosticsTool, checkpointListTool, checkpointRestoreTool]) expect(t).toBeTruthy();
  });
});

describe('wired Phase-2 tools', () => {
  let env: Awaited<ReturnType<typeof makeMercury>>;
  let workdir: string;
  let seq = 0;

  function ctxFor(opts: { sessionId?: string; runId?: string; workdir?: string } = {}): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir: opts.workdir ?? workdir,
      depth: 0,
      sessionId: opts.sessionId ?? `s${seq}`,
      runId: opts.runId,
      services: env.m.services,
      emit() {},
      async requestApproval() {
        return true;
      },
    } as unknown as ToolContext;
  }

  beforeAll(async () => {
    env = await makeMercury();
    workdir = join(env.dir, 'workspace');
    mkdirSync(workdir, { recursive: true });
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(() => {
    clearAll();
    seq++;
  });

  // ---- multi_edit --------------------------------------------------------
  it('multi_edit applies several edits atomically', async () => {
    const p = join(workdir, 'me1.txt');
    writeFileSync(p, 'one two three\n');
    const ctx = ctxFor();
    await readTool.execute({ path: 'me1.txt' }, ctx);
    const r = asResult(await multiEditTool.execute({ path: 'me1.txt', edits: [{ old_string: 'one', new_string: '1' }, { old_string: 'three', new_string: '3' }] }, ctx));
    expect(isError(r)).toBe(false);
    expect(readFileSync(p, 'utf8')).toBe('1 two 3\n');
  });

  it('multi_edit is all-or-nothing and reports the failing edit index', async () => {
    const p = join(workdir, 'me2.txt');
    writeFileSync(p, 'alpha beta\n');
    const ctx = ctxFor();
    await readTool.execute({ path: 'me2.txt' }, ctx);
    const r = asResult(await multiEditTool.execute({ path: 'me2.txt', edits: [{ old_string: 'alpha', new_string: 'A' }, { old_string: 'NOPE', new_string: 'X' }] }, ctx));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/edit #2/);
    expect(readFileSync(p, 'utf8')).toBe('alpha beta\n'); // unchanged
  });

  it('multi_edit enforces read-before-write', async () => {
    const p = join(workdir, 'me3.txt');
    writeFileSync(p, 'data\n');
    const r = asResult(await multiEditTool.execute({ path: 'me3.txt', edits: [{ old_string: 'data', new_string: 'DATA' }] }, ctxFor()));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/read/i);
  });

  // ---- apply_patch -------------------------------------------------------
  it('apply_patch adds a new file', async () => {
    const ctx = ctxFor();
    const patch = '*** Begin Patch\n*** Add File: added.txt\n+hello\n+world\n*** End Patch';
    const r = asResult(await applyPatchTool.execute({ patch }, ctx));
    expect(isError(r)).toBe(false);
    expect(readFileSync(join(workdir, 'added.txt'), 'utf8')).toBe('hello\nworld');
  });

  it('apply_patch updates a file via a context hunk', async () => {
    const p = join(workdir, 'upd.txt');
    writeFileSync(p, 'keep\nold\nmore\n');
    const ctx = ctxFor();
    await readTool.execute({ path: 'upd.txt' }, ctx);
    const patch = '*** Begin Patch\n*** Update File: upd.txt\n@@\n keep\n-old\n+new\n more\n*** End Patch';
    const r = asResult(await applyPatchTool.execute({ patch }, ctx));
    expect(isError(r)).toBe(false);
    expect(readFileSync(p, 'utf8')).toBe('keep\nnew\nmore\n');
  });

  it('apply_patch deletes and moves files', async () => {
    const ctx = ctxFor();
    writeFileSync(join(workdir, 'del.txt'), 'bye\n');
    writeFileSync(join(workdir, 'src.txt'), 'content\n');
    await readTool.execute({ path: 'del.txt' }, ctx);
    await readTool.execute({ path: 'src.txt' }, ctx);
    const del = asResult(await applyPatchTool.execute({ patch: '*** Begin Patch\n*** Delete File: del.txt\n*** End Patch' }, ctx));
    expect(isError(del)).toBe(false);
    expect(existsSync(join(workdir, 'del.txt'))).toBe(false);
    const mv = asResult(await applyPatchTool.execute({ patch: '*** Begin Patch\n*** Move File: src.txt -> dst.txt\n*** End Patch' }, ctx));
    expect(isError(mv)).toBe(false);
    expect(existsSync(join(workdir, 'src.txt'))).toBe(false);
    expect(readFileSync(join(workdir, 'dst.txt'), 'utf8')).toBe('content\n');
  });

  it('apply_patch is all-or-nothing on a context mismatch', async () => {
    const p = join(workdir, 'aon.txt');
    writeFileSync(p, 'real content\n');
    const ctx = ctxFor();
    await readTool.execute({ path: 'aon.txt' }, ctx);
    const patch =
      '*** Begin Patch\n*** Add File: should-not-exist.txt\n+nope\n*** Update File: aon.txt\n@@\n wrong context line\n-x\n+y\n*** End Patch';
    const r = asResult(await applyPatchTool.execute({ patch }, ctx));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/does not apply|no files changed/);
    expect(existsSync(join(workdir, 'should-not-exist.txt'))).toBe(false); // nothing written
    expect(readFileSync(p, 'utf8')).toBe('real content\n');
  });

  it('apply_patch warns on a whitespace-only context match', async () => {
    const p = join(workdir, 'ws.txt');
    writeFileSync(p, 'alpha\n  beta\ngamma\n');
    const ctx = ctxFor();
    await readTool.execute({ path: 'ws.txt' }, ctx);
    const patch = '*** Begin Patch\n*** Update File: ws.txt\n@@\n alpha\n-beta\n+BETA\n gamma\n*** End Patch';
    const r = asResult(await applyPatchTool.execute({ patch }, ctx));
    expect(body(r)).toMatch(/^PARTIAL/);
    expect(body(r)).toMatch(/whitespace/i);
    expect(readFileSync(p, 'utf8')).toBe('alpha\nBETA\ngamma\n');
  });

  // ---- run_checks --------------------------------------------------------
  it('run_checks runs configured checks and normalises PASS/FAIL', async () => {
    const rc = join(workdir, 'rc');
    mkdirSync(join(rc, '.mercury'), { recursive: true });
    writeFileSync(join(rc, '.mercury', 'checks.json'), JSON.stringify({ test: 'true', lint: 'false' }));
    const r = asResult(await runChecksTool.execute({}, ctxFor({ workdir: rc })));
    expect(body(r)).toMatch(/\[PASS\] test/);
    expect(body(r)).toMatch(/\[FAIL\] lint/);
    expect(body(r)).toMatch(/^PARTIAL/); // a failing check => partial
  });

  it('run_checks reports a requested-but-unconfigured kind', async () => {
    const rc = join(workdir, 'rc2');
    mkdirSync(join(rc, '.mercury'), { recursive: true });
    writeFileSync(join(rc, '.mercury', 'checks.json'), JSON.stringify({ test: 'true' }));
    const r = asResult(await runChecksTool.execute({ kinds: ['build'] }, ctxFor({ workdir: rc })));
    expect(body(r)).toMatch(/\[SKIP\] build/);
  });

  it('run_checks degrades gracefully with no configuration', async () => {
    const rc = join(workdir, 'rc3');
    mkdirSync(rc, { recursive: true });
    const r = asResult(await runChecksTool.execute({}, ctxFor({ workdir: rc })));
    expect(isError(r)).toBe(false);
    expect(body(r)).toMatch(/no checks detected/);
  });

  // ---- diagnostics -------------------------------------------------------
  it('diagnostics returns a graceful note on a non-TypeScript workspace', async () => {
    const d = join(workdir, 'nots');
    mkdirSync(d, { recursive: true });
    const r = asResult(await diagnosticsTool.execute({}, ctxFor({ workdir: d })));
    expect(isError(r)).toBe(false);
    expect(body(r)).toMatch(/no TypeScript|not available/i);
  });

  // ---- checkpoint_list / checkpoint_restore ------------------------------
  it('checkpoint_list + checkpoint_restore recover file content and are themselves checkpointed', async () => {
    const p = join(workdir, 'cp.txt');
    writeFileSync(p, 'line one\nline two\n');
    const sessionId = `cp${seq}`;
    const ctx1 = ctxFor({ sessionId, runId: `cprun${seq}a` });
    await readTool.execute({ path: 'cp.txt' }, ctx1);
    // An edit snapshots the pre-edit content into checkpoint cp_cprun<seq>a.
    await multiEditTool.execute({ path: 'cp.txt', edits: [{ old_string: 'line two', new_string: 'LINE TWO' }] }, ctx1);
    expect(readFileSync(p, 'utf8')).toBe('line one\nLINE TWO\n');

    const list = asResult(await checkpointListTool.execute({}, ctx1));
    expect(body(list)).toMatch(new RegExp(`cp_cprun${seq}a`));
    expect(body(list)).toMatch(/cp\.txt/);

    // Restore in a new run → content comes back, and the pre-restore state is itself checkpointed.
    const ctx2 = ctxFor({ sessionId, runId: `cprun${seq}b` });
    const r = asResult(await checkpointRestoreTool.execute({ checkpoint_id: `cp_cprun${seq}a` }, ctx2));
    expect(isError(r)).toBe(false);
    expect(readFileSync(p, 'utf8')).toBe('line one\nline two\n');
    const list2 = asResult(await checkpointListTool.execute({}, ctx2));
    expect(body(list2)).toMatch(new RegExp(`cp_cprun${seq}b`)); // restore was checkpointed
  });

  it('checkpoint_restore errors on an unknown id', async () => {
    const r = asResult(await checkpointRestoreTool.execute({ checkpoint_id: 'cp_does_not_exist' }, ctxFor({ runId: 'x' })));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/not found/);
  });

  it('checkpoint_restore refuses paths outside the workspace', async () => {
    const r = asResult(await checkpointRestoreTool.execute({ checkpoint_id: 'cp_whatever', paths: ['../../etc/passwd'] }, ctxFor({ runId: 'y' })));
    expect(isError(r)).toBe(true);
  });
});
