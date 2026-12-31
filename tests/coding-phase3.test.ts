/**
 * Coding-agent Phase 3 tools: advanced git (git_branch/git_worktree/git_log/git_blame), repo_map,
 * code-hosting/CI forge tools (pr_*, ci_*, issue_view), docs_lookup, and delegate_task role presets.
 *
 * Pure-unit tests for the signature extractor, blame parser, forge backend selection + slug parsing,
 * docs version resolution, and role-preset expansion; plus end-to-end tests of the git tools and
 * repo_map against a real temp git repo + jail, and the forge graceful-degradation / permission paths.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  // pure helpers
  extractSignatures,
  languageOf,
  renderRepoMap,
  parseBlamePorcelain,
  parseRepoSlug,
  chooseForgeBackend,
  cleanVersion,
  resolveLockedVersion,
  readmeExcerpt,
  expandTask,
  ROLE_PRESETS,
  type FileSignatures,
} from '@mercury/tools';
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
// languageOf / extractSignatures (pure)
// ===========================================================================
describe('languageOf', () => {
  it('maps extensions to language labels', () => {
    expect(languageOf('a/b.ts')).toBe('ts');
    expect(languageOf('a/b.tsx')).toBe('ts');
    expect(languageOf('a/b.mjs')).toBe('js');
    expect(languageOf('a/b.py')).toBe('py');
    expect(languageOf('a/b.go')).toBe('other');
    expect(languageOf('README.md')).toBe('other');
  });
});

describe('extractSignatures (TypeScript/JavaScript)', () => {
  it('extracts classes, functions, exports and methods', () => {
    const src = [
      'import x from "y";',
      'export function foo(a: number): string { return ""; }',
      'export const bar = (z: number) => z + 1;',
      'export interface Opts { a: number; }',
      'export type Id = string;',
      'export class Widget {',
      '  constructor(private n: number) {}',
      '  render(scale: number): void {}',
      '  async load(): Promise<void> {}',
      '}',
      'function helper() {}',
    ].join('\n');
    const sigs = extractSignatures('m.ts', src);
    const joined = sigs.join('\n');
    expect(joined).toContain('export function foo');
    expect(joined).toContain('export const bar');
    expect(joined).toContain('export interface Opts');
    expect(joined).toContain('export type Id');
    expect(joined).toContain('export class Widget');
    expect(joined).toContain('render');
    expect(joined).toContain('load');
    expect(joined).toContain('function helper');
    // control-flow lines inside methods must not leak as signatures
    expect(joined).not.toContain('constructor');
  });

  it('returns [] for unsupported languages', () => {
    expect(extractSignatures('main.lua', 'func main() {}')).toEqual([]);
  });
});

describe('extractSignatures (Python)', () => {
  it('extracts classes, defs, methods and module constants', () => {
    const src = [
      'import os',
      'MAX_SIZE = 10',
      'def top_level(a, b):',
      '    return a + b',
      'class Thing:',
      '    def method(self, x):',
      '        return x',
      '    async def go(self):',
      '        pass',
    ].join('\n');
    const sigs = extractSignatures('m.py', src);
    const joined = sigs.join('\n');
    expect(joined).toContain('MAX_SIZE');
    expect(joined).toContain('def top_level');
    expect(joined).toContain('class Thing');
    expect(joined).toContain('def method');
    expect(joined).toContain('async def go');
  });
});

describe('renderRepoMap (budget)', () => {
  const files: FileSignatures[] = [
    { path: 'a.ts', lang: 'ts', signatures: ['export function a()'] },
    { path: 'b.ts', lang: 'ts', signatures: ['export function b()'] },
    { path: 'c.ts', lang: 'ts', signatures: ['export function c()'] },
  ];
  it('renders every file within a generous budget', () => {
    const out = renderRepoMap(files, 10_000);
    expect(out).toContain('a.ts');
    expect(out).toContain('c.ts');
    expect(out).not.toContain('omitted');
  });
  it('summarises the remainder when the budget is tight', () => {
    const out = renderRepoMap(files, 20);
    expect(out).toContain('a.ts');
    expect(out).toContain('more file(s)');
  });
  it('labels files with no extracted signatures', () => {
    const out = renderRepoMap([{ path: 'x.go', lang: 'other', signatures: [] }], 1000);
    expect(out).toContain('no signatures extracted');
  });
});

// ===========================================================================
// parseBlamePorcelain (pure)
// ===========================================================================
describe('parseBlamePorcelain', () => {
  it('parses line-porcelain output into per-line records', () => {
    const out = [
      'a1b2c3d4e5f6 1 1 1',
      'author Jane Dev',
      'author-mail <jane@example.com>',
      'author-time 1700000000',
      'author-tz +0000',
      'summary first',
      'filename f.ts',
      '\tconst x = 1;',
    ].join('\n');
    const parsed = parseBlamePorcelain(out);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ line: 1, author: 'Jane Dev', content: 'const x = 1;' });
    expect(parsed[0]!.hash).toBe('a1b2c3d4');
    expect(parsed[0]!.date).toBe('2023-11-14');
  });
  it('returns [] for empty input', () => {
    expect(parseBlamePorcelain('')).toEqual([]);
  });
});

// ===========================================================================
// forge: parseRepoSlug + chooseForgeBackend (pure)
// ===========================================================================
describe('parseRepoSlug', () => {
  it('parses https, ssh and scp-style remotes', () => {
    expect(parseRepoSlug('https://github.com/ms1963/Mercury-Agent-featuring-Jev.git')).toEqual({ owner: 'ms1963', repo: 'Mercury-Agent-featuring-Jev' });
    expect(parseRepoSlug('git@github.com:owner/repo.git')).toEqual({ owner: 'owner', repo: 'repo' });
    expect(parseRepoSlug('ssh://git@github.com/owner/repo')).toEqual({ owner: 'owner', repo: 'repo' });
    expect(parseRepoSlug('https://github.com/owner/repo')).toEqual({ owner: 'owner', repo: 'repo' });
  });
  it('returns undefined for non-github / malformed urls', () => {
    expect(parseRepoSlug('https://gitlab.com/owner/repo.git')).toBeUndefined();
    expect(parseRepoSlug('not a url')).toBeUndefined();
  });
});

describe('chooseForgeBackend', () => {
  it('prefers gh, then rest with a token, else none', () => {
    expect(chooseForgeBackend(true, undefined)).toBe('gh');
    expect(chooseForgeBackend(true, 'tok')).toBe('gh');
    expect(chooseForgeBackend(false, 'tok')).toBe('rest');
    expect(chooseForgeBackend(false, '')).toBe('none');
    expect(chooseForgeBackend(false, undefined)).toBe('none');
  });
});

// ===========================================================================
// docs: version resolution (pure-ish)
// ===========================================================================
describe('cleanVersion', () => {
  it('strips range prefixes to a concrete version', () => {
    expect(cleanVersion('^1.2.3')).toBe('1.2.3');
    expect(cleanVersion('~2.0.0')).toBe('2.0.0');
    expect(cleanVersion('>=3.4.5')).toBe('3.4.5');
    expect(cleanVersion('4.5.6-beta.1')).toBe('4.5.6-beta.1');
    expect(cleanVersion('*')).toBeUndefined();
    expect(cleanVersion(undefined)).toBeUndefined();
  });
});

describe('resolveLockedVersion', () => {
  it('prefers package-lock.json exact versions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-lock-'));
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/left-pad': { version: '1.3.0' } } }));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'left-pad': '^1.0.0' } }));
    expect(resolveLockedVersion(dir, 'left-pad')).toBe('1.3.0');
  });
  it('falls back to the package.json range when no lockfile entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-pkg-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { vitest: '^2.1.0' } }));
    expect(resolveLockedVersion(dir, 'vitest')).toBe('2.1.0');
  });
  it('returns undefined when nothing is found', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-none-'));
    expect(resolveLockedVersion(dir, 'nope')).toBeUndefined();
  });
});

describe('readmeExcerpt', () => {
  const readme = ['# Title', 'intro text', '', '## Install', 'npm i foo', '', '## Usage', 'call foo()'].join('\n');
  it('returns the section matching the topic heading', () => {
    const ex = readmeExcerpt(readme, 'install', 1000);
    expect(ex).toContain('## Install');
    expect(ex).toContain('npm i foo');
    expect(ex).not.toContain('## Usage');
  });
  it('falls back to a leading excerpt without a topic', () => {
    expect(readmeExcerpt(readme, undefined, 1000)).toContain('# Title');
  });
  it('returns empty for no readme', () => {
    expect(readmeExcerpt(undefined, 'x', 100)).toBe('');
  });
});

// ===========================================================================
// delegate_task role presets (pure)
// ===========================================================================
describe('expandTask (role presets)', () => {
  it('expands a known preset into role prompt + default toolsets', () => {
    const t = expandTask({ goal: 'look around', role: 'explore' });
    expect(t.toolsets).toEqual(ROLE_PRESETS.explore!.toolsets);
    expect(t.role).toBe(ROLE_PRESETS.explore!.prompt);
    expect(t.name).toBe('explore');
  });
  it('lets an explicit toolset/tools restriction win over the preset default', () => {
    expect(expandTask({ goal: 'g', role: 'implement', toolsets: ['files'] }).toolsets).toEqual(['files']);
    expect(expandTask({ goal: 'g', role: 'implement', tools: ['git'] }).toolsets).toEqual(['git']);
  });
  it('passes a non-preset role through as free-text guidance', () => {
    const t = expandTask({ goal: 'g', role: 'be terse' });
    expect(t.role).toBe('be terse');
    expect(t.name).toBeUndefined();
  });
  it('maps budget to maxIterations and carries workdir', () => {
    const t = expandTask({ goal: 'g', budget: 7, workdir: 'sub' });
    expect(t.maxIterations).toBe(7);
    expect(t.workdir).toBe('sub');
    expect(expandTask({ goal: 'g', budget: 0 }).maxIterations).toBeUndefined();
  });
});

// ===========================================================================
// Permission classification of forge tools (metadata)
// ===========================================================================
describe('forge tool permission metadata', () => {
  const find = (n: string) => BUILTIN_TOOLS.find((t) => t.name === n) as AnyTool;
  it('pr_create / pr_reply require approval and are sensitive', () => {
    for (const name of ['pr_create', 'pr_reply']) {
      const t = find(name);
      expect(typeof t.needsApproval).toBe('function');
      const reason = (t.needsApproval as (a: Record<string, unknown>, c?: unknown) => unknown)({ title: 'x', number: 1, comment_id: 2 });
      expect(typeof reason).toBe('string');
      expect((reason as string).length).toBeGreaterThan(0);
      expect(t.sensitive).toBe(true);
    }
  });
  it('read-only forge tools are risk:safe and need no approval', () => {
    for (const name of ['pr_view', 'pr_comments', 'ci_status', 'ci_logs', 'issue_view']) {
      const t = find(name);
      expect(t.risk).toBe('safe');
      expect(t.needsApproval).toBeUndefined();
    }
  });
});

// ===========================================================================
// End-to-end: git tools + repo_map against a real temp git repo
// ===========================================================================
const gitBranchTool = BUILTIN_TOOLS.find((t) => t.name === 'git_branch') as AnyTool;
const gitLogTool = BUILTIN_TOOLS.find((t) => t.name === 'git_log') as AnyTool;
const gitBlameTool = BUILTIN_TOOLS.find((t) => t.name === 'git_blame') as AnyTool;
const repoMapTool = BUILTIN_TOOLS.find((t) => t.name === 'repo_map') as AnyTool;

describe('git tools + repo_map (end-to-end)', () => {
  let env: Awaited<ReturnType<typeof makeMercury>>;
  let workdir: string;

  function ctxFor(): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir,
      depth: 0,
      sessionId: 's1',
      services: env.m.services,
      emit() {},
      async requestApproval() {
        return true;
      },
    } as unknown as ToolContext;
  }

  function git(args: string[]): void {
    execFileSync('git', args, { cwd: workdir });
  }

  beforeAll(async () => {
    env = await makeMercury();
    workdir = join(env.dir, 'workspace');
    mkdirSync(workdir, { recursive: true });
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'test@example.com']);
    git(['config', 'user.name', 'Test User']);
    writeFileSync(join(workdir, 'a.ts'), 'export function alpha(): number {\n  return 1;\n}\n');
    writeFileSync(join(workdir, 'b.py'), 'def beta():\n    return 2\n');
    git(['add', 'a.ts', 'b.py']);
    git(['commit', '-q', '-m', 'feat: initial commit']);
    writeFileSync(join(workdir, 'a.ts'), 'export function alpha(): number {\n  return 42;\n}\n');
    git(['add', 'a.ts']);
    git(['commit', '-q', '-m', 'fix: change return value']);
  });
  afterAll(async () => {
    await env.close();
  });

  it('git_branch lists, creates, switches and refuses deleting the current branch', async () => {
    const list = asResult(await gitBranchTool.execute({ action: 'list' }, ctxFor()));
    expect(isError(list)).toBe(false);
    expect(body(list)).toContain('main');

    const create = asResult(await gitBranchTool.execute({ action: 'create', name: 'feature-x' }, ctxFor()));
    expect(isError(create)).toBe(false);
    expect(body(create)).toContain('feature-x');

    const sw = asResult(await gitBranchTool.execute({ action: 'switch', name: 'feature-x' }, ctxFor()));
    expect(isError(sw)).toBe(false);

    const refuse = asResult(await gitBranchTool.execute({ action: 'delete', name: 'feature-x' }, ctxFor()));
    expect(isError(refuse)).toBe(true);
    expect(body(refuse)).toContain('current branch');

    // switch back to main and delete the now-merged feature branch
    await gitBranchTool.execute({ action: 'switch', name: 'main' }, ctxFor());
    const del = asResult(await gitBranchTool.execute({ action: 'delete', name: 'feature-x' }, ctxFor()));
    expect(isError(del)).toBe(false);
  });

  it('git_log returns structured commit lines and honours grep', async () => {
    const all = asResult(await gitLogTool.execute({}, ctxFor()));
    expect(isError(all)).toBe(false);
    expect(body(all)).toContain('feat: initial commit');
    expect(body(all)).toContain('fix: change return value');

    const grep = asResult(await gitLogTool.execute({ grep: 'initial' }, ctxFor()));
    expect(body(grep)).toContain('initial commit');
    expect(body(grep)).not.toContain('change return value');
  });

  it('git_blame attributes lines to commits', async () => {
    const r = asResult(await gitBlameTool.execute({ path: 'a.ts', start_line: 1, end_line: 3 }, ctxFor()));
    expect(isError(r)).toBe(false);
    expect(body(r)).toContain('Test User');
    expect(body(r)).toContain('L1');
  });

  it('git_blame rejects an invalid range', async () => {
    const r = asResult(await gitBlameTool.execute({ path: 'a.ts', start_line: 5, end_line: 2 }, ctxFor()));
    expect(isError(r)).toBe(true);
  });

  it('repo_map produces a structural map with signatures', async () => {
    const r = asResult(await repoMapTool.execute({}, ctxFor()));
    expect(isError(r)).toBe(false);
    expect(body(r)).toContain('a.ts');
    expect(body(r)).toContain('alpha');
    expect(body(r)).toContain('b.py');
    expect(body(r)).toContain('beta');
  });

  it('repo_map ranks focus files first', async () => {
    const r = asResult(await repoMapTool.execute({ focus: 'b.py' }, ctxFor()));
    const text = body(r);
    expect(text.indexOf('b.py')).toBeLessThan(text.indexOf('a.ts'));
  });
});

// ===========================================================================
// Forge graceful degradation (no gh, no token → clear ERROR, never throws)
// ===========================================================================
describe('forge graceful degradation', () => {
  let env: Awaited<ReturnType<typeof makeMercury>>;
  let workdir: string;
  const prev = { gh: process.env.MERCURY_DISABLE_GH, t1: process.env.GH_TOKEN, t2: process.env.GITHUB_TOKEN };

  function ctxFor(): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir,
      depth: 0,
      sessionId: 's1',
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
    process.env.MERCURY_DISABLE_GH = '1';
    delete process.env.GH_TOKEN;
    delete process.env.GITHUB_TOKEN;
  });
  afterAll(async () => {
    if (prev.gh === undefined) delete process.env.MERCURY_DISABLE_GH;
    else process.env.MERCURY_DISABLE_GH = prev.gh;
    if (prev.t1 !== undefined) process.env.GH_TOKEN = prev.t1;
    if (prev.t2 !== undefined) process.env.GITHUB_TOKEN = prev.t2;
    await env.close();
  });

  it('pr_view returns an ERROR (not a throw) with no backend', async () => {
    const t = BUILTIN_TOOLS.find((x) => x.name === 'pr_view') as AnyTool;
    const r = asResult(await t.execute({ number: 1 }, ctxFor()));
    expect(isError(r)).toBe(true);
    expect(body(r).toLowerCase()).toContain('no github backend');
  });

  it('issue_view returns an ERROR with no backend', async () => {
    const t = BUILTIN_TOOLS.find((x) => x.name === 'issue_view') as AnyTool;
    const r = asResult(await t.execute({ number: 1 }, ctxFor()));
    expect(isError(r)).toBe(true);
  });
});
