/**
 * Coding-agent reliability backbone (Phase 1): path policy, read-before-write file-state tracker,
 * output limiter, OK/ERROR/PARTIAL result conventions, edit_file hardening helpers, the AGENTS.md
 * loader, and the ask_user tool. Unit tests for the pure modules plus end-to-end tests of the wired
 * read_file/write_file/edit_file tools against a real Mercury (real PathJail + services).
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  // path policy
  assertAllowed,
  PathPolicyError,
  toWorkspaceRelative,
  denyPatterns,
  // file state
  signatureOf,
  recordRead,
  recordWrite,
  assertReadBeforeWrite,
  ReadBeforeWriteError,
  wasRead,
  clearAll,
  // output limit
  limitOutput,
  stripAnsi,
  collapseCarriageReturns,
  DEFAULT_OUTPUT_CAP,
  // result format
  ok,
  partial,
  errorResult,
  // edit helpers
  stripLineNumberPrefixes,
  findMatches,
  diagnoseMiss,
  unifiedDiffSnippet,
} from '@mercury/tools';
import { discoverContextFiles } from '@mercury/core';
import type { AnyTool, ToolContext, ToolResult } from '@mercury/core';
import { makeMercury } from './helpers.js';

function asResult(r: string | ToolResult): ToolResult {
  return typeof r === 'string' ? { content: r } : r;
}
function body(r: string | ToolResult): string {
  return String(asResult(r).content);
}

// ---------------------------------------------------------------------------
// path-policy (§0.1)
// ---------------------------------------------------------------------------
describe('path policy (deny-list + workspace-relative)', () => {
  it('allows ordinary source files', () => {
    expect(() => assertAllowed('/ws/src/index.ts')).not.toThrow();
    expect(() => assertAllowed('/ws/src/index.ts', { write: true })).not.toThrow();
  });

  it.each([
    '/ws/.env',
    '/ws/.env.local',
    '/ws/.env.production',
    '/ws/server.pem',
    '/ws/tls/server.key',
    '/ws/.ssh/id_rsa',
    '/ws/secrets/id_ed25519',
    '/home/u/.aws/credentials',
    '/ws/.gnupg/secring.gpg',
    '/ws/.netrc',
    '/ws/.git-credentials',
    '/ws/.npmrc',
    '/ws/credentials.json',
  ])('denies secret/credential path %s for all access', (p) => {
    expect(() => assertAllowed(p)).toThrow(PathPolicyError);
    expect(() => assertAllowed(p, { write: true })).toThrow(PathPolicyError);
  });

  it('allows reading inside .git but denies writing into it', () => {
    expect(() => assertAllowed('/ws/.git/config')).not.toThrow();
    expect(() => assertAllowed('/ws/.git/config', { write: true })).toThrow(PathPolicyError);
  });

  it('toWorkspaceRelative returns compact relative paths and leaves escapes absolute', () => {
    expect(toWorkspaceRelative('/ws', '/ws/src/a.ts')).toBe('src/a.ts');
    expect(toWorkspaceRelative('/ws', '/ws')).toBe('.');
    expect(toWorkspaceRelative('/ws', '/other/x')).toBe('/other/x');
  });

  it('exposes read-only copies of the deny patterns', () => {
    const p = denyPatterns();
    expect(p.all.length).toBeGreaterThan(5);
    expect(p.write.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// file-state (§0.2)
// ---------------------------------------------------------------------------
describe('file-state read-before-write guard', () => {
  let dir: string;
  const ctx = { sessionId: 's1' };
  beforeEach(() => {
    clearAll();
    dir = join(process.env.TMPDIR ?? '/tmp', `mercury-fs-${Math.random().toString(36).slice(2)}`);
    mkdirSync(dir, { recursive: true });
  });

  it('fails when the file was never read this session', () => {
    const f = join(dir, 'a.txt');
    writeFileSync(f, 'hello');
    expect(wasRead(ctx, f)).toBe(false);
    expect(() => assertReadBeforeWrite(ctx, f)).toThrow(ReadBeforeWriteError);
  });

  it('passes after a read when the file is unchanged', () => {
    const f = join(dir, 'b.txt');
    writeFileSync(f, 'hello');
    recordRead(ctx, f);
    expect(wasRead(ctx, f)).toBe(true);
    expect(() => assertReadBeforeWrite(ctx, f)).not.toThrow();
  });

  it('detects external modification after the read with the exact message', () => {
    const f = join(dir, 'c.txt');
    writeFileSync(f, 'hello');
    recordRead(ctx, f);
    writeFileSync(f, 'hello world changed'); // external change (different size + hash)
    expect(() => assertReadBeforeWrite(ctx, f)).toThrow(/File modified externally - re-read before editing/);
  });

  it('recordWrite lets a subsequent edit in the same session pass', () => {
    const f = join(dir, 'd.txt');
    writeFileSync(f, 'v1');
    recordWrite(ctx, f);
    expect(() => assertReadBeforeWrite(ctx, f)).not.toThrow();
  });

  it('is session-scoped: another session has no record', () => {
    const f = join(dir, 'e.txt');
    writeFileSync(f, 'x');
    recordRead({ sessionId: 's1' }, f);
    expect(wasRead({ sessionId: 's2' }, f)).toBe(false);
  });

  it('signatureOf reflects content', () => {
    const f = join(dir, 'f.txt');
    writeFileSync(f, 'abc');
    const s1 = signatureOf(f);
    writeFileSync(f, 'abcd');
    const s2 = signatureOf(f);
    expect(s1.sha256).not.toBe(s2.sha256);
    expect(s2.size).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// output-limit (§0.3)
// ---------------------------------------------------------------------------
describe('output limiter', () => {
  it('returns short text unchanged (minus normalisation)', () => {
    expect(limitOutput('hello')).toBe('hello');
  });

  it('strips ANSI escape codes', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m')).toBe('red');
    expect(limitOutput('\u001b[1;32mok\u001b[0m')).toBe('ok');
  });

  it('collapses carriage-return progress bars to the final state', () => {
    expect(collapseCarriageReturns('10%\r50%\r100%')).toBe('100%');
    expect(collapseCarriageReturns('a\nb\r c\nd')).toBe('a\n c\nd');
  });

  it('truncates with a head+tail marker when over the cap', () => {
    const big = 'A'.repeat(20_000) + 'B'.repeat(20_000);
    const out = limitOutput(big, 1000);
    expect(out.length).toBeLessThan(big.length);
    expect(out).toMatch(/truncated/);
    expect(out.startsWith('A')).toBe(true); // head kept
    expect(out.endsWith('B')).toBe(true); // tail kept
  });

  it('default cap is 30000 chars', () => {
    expect(DEFAULT_OUTPUT_CAP).toBe(30_000);
  });
});

// ---------------------------------------------------------------------------
// result-format (§0.7)
// ---------------------------------------------------------------------------
describe('result formatting conventions', () => {
  it('ok() prefixes OK and is not an error', () => {
    expect(ok().content).toBe('OK');
    expect(ok('created x').content).toBe('OK: created x');
    const r = ok('h', 'line1\nline2');
    expect(r.content).toBe('OK: h\nline1\nline2');
    expect(r.isError).toBeFalsy();
  });
  it('partial() prefixes PARTIAL and is not an error', () => {
    const r = partial('truncated', 'data');
    expect(r.content).toBe('PARTIAL: truncated\ndata');
    expect(r.isError).toBeFalsy();
  });
  it('errorResult() prefixes ERROR and sets isError', () => {
    const r = errorResult('bad path — check it');
    expect(r.content).toBe('ERROR: bad path — check it');
    expect(r.isError).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// edit-helpers
// ---------------------------------------------------------------------------
describe('edit helpers', () => {
  it('strips line-number prefixes only when every line carries one', () => {
    expect(stripLineNumberPrefixes('  12| const a = 1;\n  13| const b = 2;')).toBe('const a = 1;\nconst b = 2;');
    expect(stripLineNumberPrefixes('1\tfoo\n2\tbar')).toBe('foo\nbar');
    // mixed / real content: leave untouched
    expect(stripLineNumberPrefixes('const a = 1;\nconst b = 2;')).toBe('const a = 1;\nconst b = 2;');
  });

  it('findMatches returns 1-based line numbers for each occurrence', () => {
    const hay = 'a\nfoo\nb\nfoo\n';
    const m = findMatches(hay, 'foo');
    expect(m).toHaveLength(2);
    expect(m[0]!.line).toBe(2);
    expect(m[1]!.line).toBe(4);
    expect(findMatches(hay, 'zzz')).toHaveLength(0);
    expect(findMatches(hay, '')).toHaveLength(0);
  });

  it('diagnoseMiss distinguishes whitespace, indentation, and no-match', () => {
    expect(diagnoseMiss('const  a   =  1', 'const a = 1')).toMatch(/whitespace/i);
    // multiline case where only per-line trimming (not space-collapsing) produces a match
    expect(diagnoseMiss('foo\n    bar', 'foo\nbar')).toMatch(/indentation/i);
    expect(diagnoseMiss('completely different', 'nothing alike here')).toMatch(/no close match/i);
  });

  it('unifiedDiffSnippet shows removed/added lines with context', () => {
    const before = 'l1\nl2\nTARGET\nl4\nl5';
    const idx = before.indexOf('TARGET');
    const snip = unifiedDiffSnippet(before, idx, 'TARGET', 'REPLACED');
    expect(snip).toMatch(/^@@ /m);
    expect(snip).toMatch(/-TARGET/);
    expect(snip).toMatch(/\+REPLACED/);
    expect(snip).toMatch(/ l2/); // context line
  });
});

// ---------------------------------------------------------------------------
// AGENTS.md loader (§0.6)
// ---------------------------------------------------------------------------
describe('AGENTS.md context loader', () => {
  let base: string;
  let ws: string;
  let home: string;
  beforeAll(() => {
    base = join(process.env.TMPDIR ?? '/tmp', `mercury-agents-${Math.random().toString(36).slice(2)}`);
    ws = join(base, 'ws');
    home = join(base, 'home');
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });
    // make ws a repo root so the walk stops here
    mkdirSync(join(ws, '.git'), { recursive: true });
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  it('loads both user and project AGENTS.md (user first)', () => {
    writeFileSync(join(ws, 'AGENTS.md'), 'PROJECT RULES');
    writeFileSync(join(home, 'AGENTS.md'), 'USER RULES');
    const files = discoverContextFiles(ws, 6, home);
    const names = files.map((f) => f.name);
    expect(names).toContain('AGENTS.md (user)');
    expect(names).toContain('AGENTS.md');
    // user entry is unshifted to the front
    expect(files[0]!.name).toBe('AGENTS.md (user)');
    expect(files.find((f) => f.name === 'AGENTS.md (user)')!.content).toMatch(/USER RULES/);
    expect(files.find((f) => f.name === 'AGENTS.md')!.content).toMatch(/PROJECT RULES/);
  });

  it('absent user file: only project AGENTS.md is returned', () => {
    rmSync(join(home, 'AGENTS.md'), { force: true });
    const files = discoverContextFiles(ws, 6, home);
    expect(files.some((f) => f.name === 'AGENTS.md (user)')).toBe(false);
    expect(files.some((f) => f.name === 'AGENTS.md')).toBe(true);
  });

  it('no userHome arg: behaves as before (project only)', () => {
    const files = discoverContextFiles(ws, 6);
    expect(files.some((f) => f.name === 'AGENTS.md (user)')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Wired tools end-to-end (read_file / write_file / edit_file / ask_user)
// ---------------------------------------------------------------------------
const readTool = BUILTIN_TOOLS.find((t) => t.name === 'read_file') as AnyTool;
const writeTool = BUILTIN_TOOLS.find((t) => t.name === 'write_file') as AnyTool;
const editTool = BUILTIN_TOOLS.find((t) => t.name === 'edit_file') as AnyTool;
const askTool = BUILTIN_TOOLS.find((t) => t.name === 'ask_user') as AnyTool;

describe('wired file tools (real jail + services)', () => {
  let env: Awaited<ReturnType<typeof makeMercury>>;
  let workdir: string;
  let sessionSeq = 0;

  function ctxFor(sessionId: string): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir,
      depth: 0,
      sessionId,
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
    sessionSeq++;
  });

  it('read_file returns an OK header with workspace-relative path and numbered lines', async () => {
    writeFileSync(join(workdir, 'r.txt'), 'line1\nline2\nline3');
    const r = body(await readTool.execute({ path: 'r.txt' }, ctxFor(`s${sessionSeq}`)));
    expect(r).toMatch(/^OK: r\.txt \(lines 1-3 of 3\)/);
    expect(r).toMatch(/1\| line1/);
  });

  it('read_file errors (not throws) on the credential deny-list', async () => {
    writeFileSync(join(workdir, '.env'), 'SECRET=1');
    const r = asResult(await readTool.execute({ path: '.env' }, ctxFor(`s${sessionSeq}`)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/^ERROR:/);
    expect(String(r.content)).toMatch(/denied/i);
  });

  it('write_file creates a NEW file without a prior read (exempt)', async () => {
    const r = asResult(await writeTool.execute({ path: 'new.txt', content: 'hi' }, ctxFor(`s${sessionSeq}`)));
    expect(r.isError).toBeFalsy();
    expect(String(r.content)).toMatch(/^OK: created new\.txt/);
  });

  it('write_file BLOCKS overwrite of an existing file that was not read this session', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'exist.txt'), 'old');
    const r = asResult(await writeTool.execute({ path: 'exist.txt', content: 'new' }, ctxFor(sid)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/not read in this session/i);
  });

  it('write_file allows overwrite after a read, and detects external modification', async () => {
    const sid = `s${sessionSeq}`;
    const p = join(workdir, 'ow.txt');
    writeFileSync(p, 'old');
    await readTool.execute({ path: 'ow.txt' }, ctxFor(sid));
    const okR = asResult(await writeTool.execute({ path: 'ow.txt', content: 'new' }, ctxFor(sid)));
    expect(okR.isError).toBeFalsy();
    expect(String(okR.content)).toMatch(/^OK: overwrote ow\.txt/);
    // external change after the write's recorded signature
    writeFileSync(p, 'changed-on-disk-externally');
    const blocked = asResult(await writeTool.execute({ path: 'ow.txt', content: 'again' }, ctxFor(sid)));
    expect(blocked.isError).toBe(true);
    expect(String(blocked.content)).toMatch(/File modified externally - re-read before editing/);
  });

  it('edit_file requires a prior read', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e1.txt'), 'alpha beta');
    const r = asResult(await editTool.execute({ path: 'e1.txt', old_text: 'alpha', new_text: 'ALPHA' }, ctxFor(sid)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/not read in this session/i);
  });

  it('edit_file replaces a unique match and returns a diff snippet', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e2.txt'), 'one\ntwo\nthree');
    await readTool.execute({ path: 'e2.txt' }, ctxFor(sid));
    const r = asResult(await editTool.execute({ path: 'e2.txt', old_text: 'two', new_text: 'TWO' }, ctxFor(sid)));
    expect(r.isError).toBeFalsy();
    expect(String(r.content)).toMatch(/^OK: replaced 1 occurrence/);
    expect(String(r.content)).toMatch(/-two/);
    expect(String(r.content)).toMatch(/\+TWO/);
  });

  it('edit_file errors on a non-unique match without replace_all, listing the lines', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e3.txt'), 'x\nx\nx');
    await readTool.execute({ path: 'e3.txt' }, ctxFor(sid));
    const r = asResult(await editTool.execute({ path: 'e3.txt', old_text: 'x', new_text: 'y' }, ctxFor(sid)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/matches 3 times/);
    expect(String(r.content)).toMatch(/lines 1, 2, 3/);
  });

  it('edit_file replace_all replaces every occurrence', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e4.txt'), 'x\nx\nx');
    await readTool.execute({ path: 'e4.txt' }, ctxFor(sid));
    const r = asResult(await editTool.execute({ path: 'e4.txt', old_text: 'x', new_text: 'y', replace_all: true }, ctxFor(sid)));
    expect(r.isError).toBeFalsy();
    expect(String(r.content)).toMatch(/replaced 3 occurrence/);
  });

  it('edit_file errors with a diagnosis when old_text is not found', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e5.txt'), 'const a = 1;');
    await readTool.execute({ path: 'e5.txt' }, ctxFor(sid));
    const r = asResult(await editTool.execute({ path: 'e5.txt', old_text: 'const  a   =  1;', new_text: 'const a = 2;' }, ctxFor(sid)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/not found/i);
    expect(String(r.content)).toMatch(/whitespace/i);
  });

  it('edit_file strips accidental line-number prefixes copied from read_file output', async () => {
    const sid = `s${sessionSeq}`;
    writeFileSync(join(workdir, 'e6.txt'), 'hello world');
    await readTool.execute({ path: 'e6.txt' }, ctxFor(sid));
    // model pasted "    1| hello world" as old_text
    const r = asResult(await editTool.execute({ path: 'e6.txt', old_text: '    1| hello world', new_text: 'goodbye world' }, ctxFor(sid)));
    expect(r.isError).toBeFalsy();
    expect(String(r.content)).toMatch(/replaced 1 occurrence/);
  });

  it('edit_file errors on a missing file with an actionable message', async () => {
    const r = asResult(await editTool.execute({ path: 'nope.txt', old_text: 'a', new_text: 'b' }, ctxFor(`s${sessionSeq}`)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/file not found/i);
  });

  it('path jail still rejects escapes outside the workspace', async () => {
    const r = asResult(await readTool.execute({ path: '../../../etc/passwd' }, ctxFor(`s${sessionSeq}`)));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/^ERROR:/);
  });
});

// ---------------------------------------------------------------------------
// ask_user tool
// ---------------------------------------------------------------------------
describe('ask_user tool', () => {
  function ctxFor(events: Array<{ type: string; payload: unknown }>): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir: '/tmp',
      depth: 0,
      services: {} as unknown,
      emit(type: string, payload: unknown) {
        events.push({ type, payload });
      },
      async requestApproval() {
        return true;
      },
    } as unknown as ToolContext;
  }

  it('is registered under the agents toolset at safe risk', () => {
    expect(askTool).toBeTruthy();
    expect(askTool.toolset).toBe('agents');
    expect(askTool.risk).toBe('safe');
  });

  it('errors on an empty question', async () => {
    const r = asResult(await askTool.execute({ question: '  ' }, ctxFor([])));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/^ERROR:/);
  });

  it('surfaces the question, formats options, emits an event, and flags the data', async () => {
    const events: Array<{ type: string; payload: unknown }> = [];
    const r = asResult(await askTool.execute({ question: 'Which DB?', options: ['postgres', 'sqlite'] }, ctxFor(events)));
    expect(r.isError).toBeFalsy();
    expect(String(r.content)).toMatch(/Which DB\?/);
    expect(String(r.content)).toMatch(/1\. postgres/);
    expect(String(r.content)).toMatch(/2\. sqlite/);
    expect(String(r.content)).toMatch(/Waiting for your answer/);
    expect((r.data as { askUser?: boolean }).askUser).toBe(true);
    expect(events.some((e) => e.type === 'ask_user')).toBe(true);
  });
});
