/**
 * Coding-agent reliability tools (toolset "files", Phase 2). Built entirely on the Phase-1 coding
 * backbone (path policy, read-before-write file-state guard, output limiter, OK/PARTIAL/ERROR result
 * conventions, edit helpers, the patch parser and the TypeScript diagnostics helper):
 *
 *  - multi_edit        several exact-string edits to ONE file, applied atomically (all-or-nothing).
 *  - apply_patch       multi-file create/update/delete/rename via the Codex patch envelope, atomic.
 *  - run_checks        discover + run the project's verification commands with normalised output.
 *  - diagnostics       fast scoped TypeScript diagnostics (drives the project's own tsc).
 *  - checkpoint_list   list this session's filesystem checkpoints.
 *  - checkpoint_restore  non-destructively restore files from a checkpoint (itself checkpointed first).
 *
 * Dependency-free: Node built-ins plus shelling out to the project's own toolchain (git/tsc/eslint/…).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defineTool, type AnyTool, type ChangePreview, type CheckReport, type CheckStatus, type ToolContext } from '@mercury/core';
import { prepareMargin, runInPlace } from '../terminal/place.js';
import { arr, bool, num, params, resolvePath, snapshot, str, strEnum } from '../util.js';
import { walk } from './files.js';
import { undoable } from './shell-undo.js';
import {
  assertAllowed,
  toWorkspaceRelative,
  recordWrite,
  recordRead,
  assertReadBeforeWrite,
  limitOutput,
  ok,
  partial,
  errorResult,
  stripLineNumberPrefixes,
  findMatches,
  diagnoseMiss,
  unifiedDiffSnippet,
  previewChange,
  parsePatch,
  applyHunks,
  PatchParseError,
  PatchApplyError,
  collectTsDiagnostics,
  formatDiagnostics,
  findTsc,
  extractSignatures,
  languageOf,
  renderRepoMap,
  type FileSignatures,
} from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Resolve through the path jail + coding deny-list; returns absolute + workspace-relative paths. */
function confine(ctx: ToolContext, path: string | undefined, write = false): { abs: string; rel: string } {
  const abs = resolvePath(ctx, path);
  assertAllowed(abs, { write });
  return { abs, rel: toWorkspaceRelative(ctx.workdir, abs) };
}

// ---------------------------------------------------------------------------
// multi_edit — atomic multi-edit of a single file
// ---------------------------------------------------------------------------

interface SingleEdit {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}

/** All edits applied to the text of a file in memory, or why one of them is not possible. */
function applyEdits(before: string, edits: SingleEdit[], rel: string): { text: string; diffs: string[]; total: number } | { error: string } {
  let text = before;
  const diffs: string[] = [];
  let total = 0;
  for (const [i, edit] of edits.entries()) {
    const where = `edit #${i + 1}`;
    if (typeof edit?.old_string !== 'string' || typeof edit.new_string !== 'string') return { error: `${where}: old_string and new_string are required strings` };
    // Tolerate accidental "<n>| " line-number prefixes copied from read_file's numbered output.
    let oldText = edit.old_string;
    if (!text.includes(oldText)) {
      const stripped = stripLineNumberPrefixes(oldText);
      if (stripped !== oldText && text.includes(stripped)) oldText = stripped;
    }
    const newText = stripLineNumberPrefixes(edit.new_string);

    const matches = findMatches(text, oldText);
    if (matches.length === 0) return { error: `${where} failed: old_string not found in ${rel}. ${diagnoseMiss(text, oldText)} (no changes written)` };
    if (matches.length > 1 && !edit.replace_all) {
      const lines = matches.map((m) => m.line).join(', ');
      return { error: `${where} failed: old_string matches ${matches.length} times (lines ${lines}) in ${rel}. Add context to make it unique, or set replace_all=true (no changes written)` };
    }
    const first = matches[0]!;
    diffs.push(unifiedDiffSnippet(text, first.index, oldText, newText));
    text = edit.replace_all ? text.split(oldText).join(newText) : text.slice(0, first.index) + newText + text.slice(first.index + oldText.length);
    total += edit.replace_all ? matches.length : 1;
  }
  return { text, diffs, total };
}

export const multiEdit = defineTool<{ path: string; edits: SingleEdit[] }>({
  name: 'multi_edit',
  description:
    'Apply several exact-string edits to ONE file atomically (all-or-nothing). Edits are applied in order, ' +
    'each validated with the edit_file rules (prior read required; old_string must match once, or set ' +
    'replace_all). If any edit fails, NOTHING is written and the failing edit index + reason are returned. ' +
    'Use this instead of multiple edit_file calls to a single file.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params(
    {
      path: str('File path'),
      edits: arr(
        params({ old_string: str('Exact text to replace'), new_string: str('Replacement text'), replace_all: bool('Replace every occurrence') }, ['old_string', 'new_string']),
        'Ordered list of edits to apply to the file',
      ),
    },
    ['path', 'edits'],
  ),
  async preview(a, ctx) {
    const { abs, rel } = confine(ctx, a.path, true);
    if (!existsSync(abs)) throw new Error(`file not found: ${rel}`);
    assertReadBeforeWrite(ctx, abs);
    const text = readFileSync(abs, 'utf8');
    const r = applyEdits(text, Array.isArray(a.edits) ? a.edits : [], rel);
    if ('error' in r) throw new Error(r.error);
    return [previewChange(rel, text, r.text)];
  },
  async execute(a, ctx) {
    let loc;
    try {
      loc = confine(ctx, a.path, true);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    if (!Array.isArray(a.edits) || a.edits.length === 0) return errorResult('edits must be a non-empty array');
    if (!existsSync(loc.abs)) return errorResult(`file not found: ${loc.rel} — create it with write_file first, or check the path`);
    try {
      assertReadBeforeWrite(ctx, loc.abs);
    } catch (e) {
      return errorResult(`${errMsg(e)} (${loc.rel})`);
    }

    const r = applyEdits(readFileSync(loc.abs, 'utf8'), a.edits, loc.rel);
    if ('error' in r) return errorResult(r.error);
    // Every edit validated in memory — write once.
    snapshot(ctx, loc.abs, `multi_edit ${a.path}`);
    writeFileSync(loc.abs, r.text);
    recordWrite(ctx, loc.abs);
    return ok(`applied ${a.edits.length} edit(s), ${r.total} replacement(s) in ${loc.rel}`, r.diffs.join('\n---\n'));
  },
});

// ---------------------------------------------------------------------------
// apply_patch — multi-file atomic patch (Codex envelope)
// ---------------------------------------------------------------------------

interface PlannedWrite {
  status: string; // per-file status line
  write?: { abs: string; content: string };
  delete?: string; // abs path to delete
  snapshot: string[]; // abs paths to snapshot before applying
  preview: () => ChangePreview;
}

/** The operations of a patch, checked against the files as they are; nothing is written. */
function planPatch(ctx: ToolContext, patch: string): { planned: PlannedWrite[]; warnings: string[] } | { error: string } {
  let ops;
  try {
    ops = parsePatch(patch);
  } catch (e) {
    if (e instanceof PatchParseError) return { error: `patch parse failed: ${e.message}` };
    return { error: `patch parse failed: ${errMsg(e)}` };
  }

  const planned: PlannedWrite[] = [];
  const warnings: string[] = [];

  try {
    for (const op of ops) {
      if (op.kind === 'add') {
        const loc = confine(ctx, op.path, true);
        if (existsSync(loc.abs)) return { error: `cannot Add File ${loc.rel}: already exists (use Update File)` };
        planned.push({ status: `A ${loc.rel}`, write: { abs: loc.abs, content: op.content }, snapshot: [loc.abs], preview: () => previewChange(loc.rel, undefined, op.content) });
      } else if (op.kind === 'delete') {
        const loc = confine(ctx, op.path, true);
        if (!existsSync(loc.abs)) return { error: `cannot Delete File ${loc.rel}: not found` };
        assertReadBeforeWrite(ctx, loc.abs);
        planned.push({ status: `D ${loc.rel}`, delete: loc.abs, snapshot: [loc.abs], preview: () => previewChange(loc.rel, readFileSync(loc.abs, 'utf8'), undefined) });
      } else if (op.kind === 'update') {
        const loc = confine(ctx, op.path, true);
        if (!existsSync(loc.abs)) return { error: `cannot Update File ${loc.rel}: not found (use Add File to create it)` };
        assertReadBeforeWrite(ctx, loc.abs);
        const before = readFileSync(loc.abs, 'utf8');
        const res = applyHunks(before, op.hunks, loc.rel);
        warnings.push(...res.warnings);
        planned.push({ status: `M ${loc.rel} (+${res.added} -${res.removed})`, write: { abs: loc.abs, content: res.content }, snapshot: [loc.abs], preview: () => previewChange(loc.rel, before, res.content) });
      } else {
        // move
        const from = confine(ctx, op.from, true);
        const to = confine(ctx, op.to, true);
        if (!existsSync(from.abs)) return { error: `cannot Move File ${from.rel}: source not found` };
        if (existsSync(to.abs)) return { error: `cannot Move File to ${to.rel}: destination already exists` };
        assertReadBeforeWrite(ctx, from.abs);
        const before = readFileSync(from.abs, 'utf8');
        let content = before;
        let counts = '';
        if (op.hunks.length) {
          const res = applyHunks(content, op.hunks, to.rel);
          warnings.push(...res.warnings);
          content = res.content;
          counts = ` (+${res.added} -${res.removed})`;
        }
        const moved = content;
        planned.push({ status: `R ${from.rel} -> ${to.rel}${counts}`, write: { abs: to.abs, content }, delete: from.abs, snapshot: [from.abs, to.abs], preview: () => previewChange(`${from.rel} → ${to.rel}`, before, moved) });
      }
    }
  } catch (e) {
    if (e instanceof PatchApplyError) return { error: `patch does not apply: ${e.message} (no files changed)` };
    return { error: `${errMsg(e)} (no files changed)` };
  }
  return { planned, warnings };
}

export const applyPatch = defineTool<{ patch: string }>({
  name: 'apply_patch',
  description:
    'Apply a multi-file patch in the Codex envelope format atomically (all-or-nothing). Supports Update/Add/' +
    'Delete/Move File operations. The whole patch is parsed and every hunk validated against the current files ' +
    'BEFORE anything is written; if any hunk does not match, no file is changed and an expected-vs-actual ' +
    'diagnostic is returned. Format: "*** Begin Patch" / "*** Update File: p" with @@ hunks of " "/"-"/"+" ' +
    'lines / "*** Add File: p" with "+" lines / "*** Delete File: p" / "*** Move File: a -> b" / "*** End Patch".',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ patch: str('The patch text (Codex envelope)') }, ['patch']),
  async preview(a, ctx) {
    const plan = planPatch(ctx, a.patch);
    if ('error' in plan) throw new Error(plan.error);
    return plan.planned.map((p) => p.preview());
  },
  async execute(a, ctx) {
    const plan = planPatch(ctx, a.patch);
    if ('error' in plan) return errorResult(plan.error);
    const { planned, warnings } = plan;

    // All ops validated — snapshot every affected path, then apply.
    for (const p of planned) for (const s of p.snapshot) snapshot(ctx, s, `apply_patch ${toWorkspaceRelative(ctx.workdir, s)}`);
    for (const p of planned) {
      if (p.write) {
        mkdirSync(dirname(p.write.abs), { recursive: true });
        writeFileSync(p.write.abs, p.write.content);
        recordWrite(ctx, p.write.abs);
      }
      if (p.delete) {
        try {
          unlinkSync(p.delete);
        } catch {
          /* already gone (e.g. moved) */
        }
      }
    }

    const summary = planned.map((p) => p.status).join('\n');
    const detail = `${planned.length} file(s) changed`;
    return warnings.length ? partial(`${detail}; ${warnings.length} warning(s)`, `${summary}\n\nWarnings:\n${warnings.join('\n')}`) : ok(detail, summary);
  },
});

// ---------------------------------------------------------------------------
// run_checks — discover + run project verification, normalised output
// ---------------------------------------------------------------------------

type CheckKind = 'typecheck' | 'lint' | 'test' | 'build' | 'format';
interface DiscoveredCheck {
  kind: CheckKind;
  command: string;
  source: string;
}

/** Read a JSON file, returning undefined on any error. */
function readJson(path: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function hasPythonTests(workdir: string): boolean {
  return ['.', 'tests', 'test'].some((d) => {
    try {
      return readdirSync(join(workdir, d)).some((f) => /^(test_.*|.*_test)\.py$/.test(f));
    } catch {
      return false;
    }
  });
}

/** Discover the project's verification commands: `.mercury/checks.json` first, else auto-detect. */
export function discoverChecks(workdir: string): DiscoveredCheck[] {
  const checks: DiscoveredCheck[] = [];
  const seen = new Set<CheckKind>();
  const add = (kind: CheckKind, command: string, source: string): void => {
    if (seen.has(kind)) return;
    seen.add(kind);
    checks.push({ kind, command, source });
  };

  // (1) Explicit configuration — .mercury/checks.json: { "typecheck": "tsc --noEmit", "test": "..." }
  const cfg = readJson(join(workdir, '.mercury', 'checks.json'));
  if (cfg) {
    for (const kind of ['typecheck', 'lint', 'test', 'build', 'format'] as CheckKind[]) {
      const cmd = cfg[kind];
      if (typeof cmd === 'string' && cmd.trim()) add(kind, cmd.trim(), '.mercury/checks.json');
    }
  }

  // (2) Auto-detect from package.json scripts, then tsconfig/pyproject/Cargo/go.mod.
  const pkg = readJson(join(workdir, 'package.json'));
  const scripts = (pkg?.scripts ?? {}) as Record<string, string>;
  const scriptKinds: Array<[CheckKind, string[]]> = [
    ['typecheck', ['typecheck', 'type-check', 'tsc']],
    ['lint', ['lint', 'eslint']],
    ['test', ['test']],
    ['build', ['build']],
    ['format', ['format', 'fmt', 'prettier']],
  ];
  for (const [kind, names] of scriptKinds) {
    // What `npm init` writes as a test is no test.
    const name = names.find((n) => typeof scripts[n] === 'string' && !/no test specified/.test(scripts[n]));
    if (name) add(kind, `npm run ${name}`, 'package.json');
  }
  if (!seen.has('typecheck') && existsSync(join(workdir, 'tsconfig.json')) && findTsc(workdir)) {
    add('typecheck', 'npx tsc --noEmit', 'tsconfig.json');
  }
  const has = (...names: string[]): boolean => names.some((n) => existsSync(join(workdir, n)));
  if (has('pyproject.toml', 'setup.cfg')) {
    const text = ['pyproject.toml', 'setup.cfg'].map((n) => readText(join(workdir, n))).join('\n');
    add('test', 'pytest -q', 'pyproject');
    // A tool the project does not use would report hundreds of things nobody asked about.
    if (/\bruff\b/.test(text) || has('ruff.toml', '.ruff.toml')) add('lint', 'ruff check .', 'pyproject');
    if (/\bmypy\b/.test(text) || has('mypy.ini', '.mypy.ini')) add('typecheck', 'mypy .', 'pyproject');
  } else if (has('pytest.ini', 'tox.ini', 'conftest.py', 'tests/conftest.py') || hasPythonTests(workdir)) add('test', 'pytest -q', 'tests');
  if (existsSync(join(workdir, 'Cargo.toml'))) {
    add('typecheck', 'cargo check', 'Cargo.toml');
    add('lint', 'cargo clippy', 'Cargo.toml');
    add('test', 'cargo test', 'Cargo.toml');
    add('build', 'cargo build', 'Cargo.toml');
  }
  if (existsSync(join(workdir, 'go.mod'))) {
    add('build', 'go build ./...', 'go.mod');
    add('lint', 'go vet ./...', 'go.mod');
    add('test', 'go test ./...', 'go.mod');
  }
  if (has('pom.xml')) add('test', `${has('mvnw') ? './mvnw' : 'mvn'} -q test`, 'pom.xml');
  if (has('build.gradle', 'build.gradle.kts')) add('test', `${has('gradlew') ? './gradlew' : 'gradle'} test`, 'build.gradle');
  const make = readText(join(workdir, 'Makefile'));
  for (const [kind, target] of [['test', 'test'], ['test', 'check'], ['lint', 'lint']] as Array<[CheckKind, string]>) if (new RegExp(`^${target}\\s*:(?!=)`, 'm').test(make)) add(kind, `make ${target}`, 'Makefile');
  return checks;
}

/** The name of a kind of check in the record of a run. */
const REPORTED: Record<CheckKind, CheckReport['kind']> = { typecheck: 'types', lint: 'lint', test: 'test', build: 'build', format: 'format' };

/** A filter is one or more arguments for the test program, and never a second command. */
const asArgument = (filter: string): string => (/[;&|<>$`\\\n()]/.test(filter) ? `'${filter.replace(/'/g, `'\\''`)}'` : filter);

/** Time for one check. A large test suite needs minutes. */
const CHECK_MS = 600_000;

export const runChecks = defineTool<{ kinds?: string[]; paths?: string[]; test_filter?: string }>({
  name: 'run_checks',
  description:
    'Run the project\'s verification commands (typecheck / lint / test / build / format) and return normalised ' +
    'PASS/FAIL results. Commands come from .mercury/checks.json if present, else auto-detected from package.json ' +
    'scripts, tsconfig.json, pyproject.toml, Cargo.toml, go.mod, pom.xml, build.gradle or Makefile. Pass kinds to run a subset; test_filter to ' +
    'narrow tests. Degrades gracefully when a kind is not configured.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  parameters: params(
    {
      kinds: arr(strEnum(['typecheck', 'lint', 'test', 'build', 'format'], 'Check kind'), 'Which checks to run (default: all detected)'),
      paths: arr(str('path'), 'Limit scope to these paths where the tool supports it'),
      test_filter: str('Filter passed to the test runner (e.g. a test name or file)'),
    },
    [],
  ),
  timeoutFor: (a, ctx) => (a.kinds?.length || 5) * CHECK_MS + 30_000 + prepareMargin(ctx),
  maxOutputChars: 32_000,
  async execute(a, ctx) {
    const workdir = resolvePath(ctx, '.');
    const all = discoverChecks(workdir);
    if (all.length === 0) return ok('no checks detected', 'Add a .mercury/checks.json or project config (package.json scripts, tsconfig.json, pyproject.toml, Cargo.toml, go.mod).');

    const want = a.kinds?.length ? new Set(a.kinds) : undefined;
    // Formatting rewrites files. In code mode that is a change like any other, and only made when asked for.
    const selected = want ? all.filter((c) => want.has(c.kind)) : ctx.code ? all.filter((c) => c.kind !== 'format') : all;

    // Report kinds the user asked for but that are not configured.
    const notConfigured = want ? [...want].filter((k) => !all.some((c) => c.kind === k)) : [];

    const results: string[] = [];
    const reports: CheckReport[] = [];
    const run = async (check: DiscoveredCheck): Promise<void> => {
      let command = check.command;
      if (check.kind === 'test' && a.test_filter) command += ` ${/^(npm|yarn|pnpm) /.test(command) ? '-- ' : ''}${asArgument(a.test_filter)}`;
      const r = await runInPlace(ctx, ['bash', ctx.folder?.kind === 'project' ? '-c' : '-lc', command], { cwd: workdir, timeoutMs: CHECK_MS, runsCode: true });
      const passed = r.exitCode === 0 && !r.timedOut;
      const missing = !r.timedOut && (r.exitCode === 127 || /No module named (pytest|mypy|ruff)\b/.test(r.stderr));
      const status: CheckStatus | 'missing' = passed ? 'passed' : missing ? 'missing' : 'failed';
      reports.push({ kind: REPORTED[check.kind], command, status });
      const head = `[${r.timedOut ? 'TIMEOUT' : passed ? 'PASS' : missing ? 'NOT INSTALLED' : 'FAIL'}] ${check.kind} (${check.source}: ${command})${r.exitCode !== null ? ` exit=${r.exitCode}` : ''}`;
      const body = passed ? '' : limitOutput(`${r.stdout}\n${r.stderr}`.trim(), 8_000);
      results.push(body ? `${head}\n${body}` : head);
    };
    let fileChanges;
    for (const check of selected) {
      if (check.kind === 'format') ({ fileChanges } = await undoable(ctx, 'run_checks format', () => run(check)));
      else await run(check);
      if (ctx.signal?.aborted) break;
    }
    for (const k of notConfigured) results.push(`[SKIP] ${k}: no ${k} check configured`);

    const count = (s: CheckReport['status']): number => reports.filter((r) => r.status === s).length;
    const detail = `ran ${selected.length} check(s)${notConfigured.length ? `, ${notConfigured.length} not configured` : ''}`;
    const body = results.join('\n\n');
    const out = count('failed') ? partial('some checks failed', body) : count('missing') ? partial(`${count('missing')} check(s) could not run here: a program is missing`, body) : ok(detail, body);
    return { ...out, data: { checks: reports }, ...(fileChanges ? { fileChanges } : {}) };
  },
});

// ---------------------------------------------------------------------------
// diagnostics — scoped TypeScript diagnostics
// ---------------------------------------------------------------------------

/** A type check of a large project. */
const TYPES_MS = 300_000;

export const diagnostics = defineTool<{ paths?: string[]; severity?: 'error' | 'warning' | 'info' }>({
  name: 'diagnostics',
  description:
    'Report TypeScript diagnostics (type errors) for the given files, by running the project\'s own tsc --noEmit ' +
    'and filtering to those paths. Output is "file:line:col severity code message". Pass severity to filter. ' +
    'Use after an edit to catch type errors fast. Non-TypeScript projects return a graceful note.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  parameters: params(
    { paths: arr(str('path'), 'Files to scope diagnostics to (default: whole project)'), severity: strEnum(['error', 'warning', 'info'], 'Only show this severity') },
    [],
  ),
  timeoutFor: (_a, ctx) => TYPES_MS + 15_000 + prepareMargin(ctx),
  maxOutputChars: 32_000,
  async execute(a, ctx) {
    const workdir = resolvePath(ctx, '.');
    let absPaths: string[] | undefined;
    if (a.paths?.length) {
      absPaths = [];
      for (const p of a.paths) {
        try {
          absPaths.push(confine(ctx, p).abs);
        } catch (e) {
          return errorResult(errMsg(e));
        }
      }
    }
    const res = await collectTsDiagnostics({ workdir, paths: absPaths, severity: a.severity, timeoutMs: TYPES_MS, run: (argv, o) => runInPlace(ctx, argv, { ...o, runsCode: true }) });
    if (!res.ran) return ok(res.note ?? 'diagnostics not available');
    const errors = res.diagnostics.filter((d) => d.severity === 'error').length;
    const data: { checks: CheckReport[] } = { checks: [{ kind: 'types', command: 'tsc --noEmit', status: errors ? 'failed' : 'passed' }] };
    if (res.diagnostics.length === 0) return { ...ok(`no ${a.severity ?? ''} diagnostics${absPaths ? ' for the given paths' : ''}`.replace(/\s+/g, ' ').trim()), data };
    return { ...partial(`${res.diagnostics.length} diagnostic(s), ${errors} error(s)`, limitOutput(formatDiagnostics(res.diagnostics, workdir))), data };
  },
});

// ---------------------------------------------------------------------------
// checkpoint_list / checkpoint_restore
// ---------------------------------------------------------------------------

export const checkpointList = defineTool<Record<string, never>>({
  name: 'checkpoint_list',
  description: 'List the filesystem checkpoints for this session (id, time, and the files each one can restore), newest first. Use with checkpoint_restore to undo edits.',
  toolset: 'files',
  risk: 'safe',
  parameters: params({}),
  async execute(_a, ctx) {
    const cps = ctx.services.checkpoints.list(ctx.sessionId);
    if (cps.length === 0) return ok('no checkpoints for this session');
    const body = cps
      .map((c) => {
        const files = c.entries.map((e) => toWorkspaceRelative(ctx.workdir, e.path)).join(', ');
        return `${c.id}  ${c.createdAt}  ${c.label}\n  files: ${files}`;
      })
      .join('\n');
    return ok(`${cps.length} checkpoint(s)`, body);
  },
});

export const checkpointRestore = defineTool<{ checkpoint_id: string; paths?: string[] }>({
  name: 'checkpoint_restore',
  description:
    'Restore files to their state captured by a checkpoint (from checkpoint_list). Works for uncommitted and ' +
    'non-git files. The current state is itself checkpointed first, so a restore is undoable. Pass paths to ' +
    'restore only a subset. Confined to the workspace by the path policy.',
  toolset: 'files',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ checkpoint_id: str('Checkpoint id (from checkpoint_list)'), paths: arr(str('path'), 'Restore only these files (default: all in the checkpoint)') }, ['checkpoint_id']),
  async execute(a, ctx) {
    const cp = ctx.services.checkpoints.get(a.checkpoint_id);
    if (!cp) return errorResult(`checkpoint not found: ${a.checkpoint_id}. Use checkpoint_list to see available ids.`);

    // Resolve the target paths (checkpoint stores absolute paths) honouring the path policy.
    let wantAbs: string[] | undefined;
    if (a.paths?.length) {
      wantAbs = [];
      for (const p of a.paths) {
        try {
          wantAbs.push(confine(ctx, p, true).abs);
        } catch (e) {
          return errorResult(errMsg(e));
        }
      }
    }
    // Enforce the deny-list on every path the checkpoint would touch (defence in depth).
    const targets = wantAbs ?? cp.entries.map((e) => e.path);
    for (const p of targets) {
      try {
        assertAllowed(p, { write: true });
      } catch (e) {
        return errorResult(errMsg(e));
      }
    }

    // Make the restore undoable: snapshot the CURRENT state of the affected files into a fresh checkpoint
    // before overwriting them. (snapshot is idempotent per path within the current run's checkpoint.)
    for (const p of targets) snapshot(ctx, p, `before checkpoint_restore ${a.checkpoint_id}`);

    const r = ctx.services.checkpoints.restore(a.checkpoint_id, wantAbs);
    // Reading of the restored files is now stale; record the new on-disk content so a later edit passes
    // the read-before-write guard without a surprise "modified externally".
    for (const p of r.restored) {
      try {
        recordRead(ctx, p);
      } catch {
        /* file may have been deleted by the restore */
      }
    }
    const rel = r.restored.map((p) => toWorkspaceRelative(ctx.workdir, p)).join(', ');
    const miss = r.missing.length ? ` (not in checkpoint: ${r.missing.map((p) => toWorkspaceRelative(ctx.workdir, p)).join(', ')})` : '';
    return ok(`restored ${r.restored.length} file(s) from ${a.checkpoint_id}${miss}`, rel);
  },
});

// ---------------------------------------------------------------------------
// repo_map — compact structural overview of the workspace
// ---------------------------------------------------------------------------

/** Source extensions that get a filename-only entry when there is no dedicated signature extractor. */
const OTHER_SOURCE_EXT = /\.(go|rs|java|kt|kts|c|h|cc|cpp|hpp|cs|rb|php|swift|scala|sh|lua|dart|ex|exs|clj|m|mm)$/i;
/** Files larger than this are skipped to keep the map cheap and avoid minified/vendored blobs. */
const REPO_MAP_MAX_FILE_BYTES = 512 * 1024;

export const repoMap = defineTool<{ paths?: string[]; focus?: string; max_tokens?: number }>({
  name: 'repo_map',
  description:
    'Produce a compact structural map of the workspace: for each source file, its top-level definitions ' +
    '(classes, functions, exported consts, interfaces/types, and class methods). TypeScript/JavaScript and ' +
    'Python get real signatures; other source files are listed by name. Respects the usual ignores ' +
    '(node_modules, .git, dist, ...). Pass paths to scope it, focus to rank matching files first, and ' +
    'max_tokens (default 2000) to bound the output. Use it to orient before editing an unfamiliar codebase.',
  toolset: 'files',
  risk: 'safe',
  parameters: params(
    {
      paths: arr(str('path'), 'Limit the map to these files/directories (default: whole workspace)'),
      focus: str('Rank files whose path contains this substring first'),
      max_tokens: num('Approximate output budget in tokens (default 2000)'),
    },
    [],
  ),
  async execute(a, ctx) {
    const workdir = resolvePath(ctx, '.');

    // Resolve the roots to scan (confined by the path jail + deny-list).
    const roots: string[] = [];
    if (a.paths?.length) {
      for (const p of a.paths) {
        try {
          roots.push(confine(ctx, p).abs);
        } catch (e) {
          return errorResult(errMsg(e));
        }
      }
    } else {
      roots.push(workdir);
    }

    // Gather candidate source files from each root (walk directories, keep individual files).
    const seen = new Set<string>();
    const candidates: string[] = [];
    const pushFile = (abs: string): void => {
      if (seen.has(abs)) return;
      const lang = languageOf(abs);
      if (lang === 'other' && !OTHER_SOURCE_EXT.test(abs)) return;
      seen.add(abs);
      candidates.push(abs);
    };
    for (const root of roots) {
      let st;
      try {
        st = statSync(root);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        for (const f of walk(root)) pushFile(f);
      } else {
        pushFile(root);
      }
    }
    if (candidates.length === 0) return ok('no source files found', 'Nothing to map under the given paths (all ignored or non-source).');

    // Build per-file signatures, skipping unreadable/oversize files.
    const files: FileSignatures[] = [];
    for (const abs of candidates) {
      try {
        if (statSync(abs).size > REPO_MAP_MAX_FILE_BYTES) continue;
      } catch {
        continue;
      }
      let content: string;
      try {
        content = readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      files.push({ path: toWorkspaceRelative(workdir, abs), lang: languageOf(abs), signatures: extractSignatures(abs, content) });
    }

    // Rank: focus-matching files first, then alphabetical by path.
    const focus = a.focus?.trim().toLowerCase();
    files.sort((x, y) => {
      if (focus) {
        const fx = x.path.toLowerCase().includes(focus) ? 0 : 1;
        const fy = y.path.toLowerCase().includes(focus) ? 0 : 1;
        if (fx !== fy) return fx - fy;
      }
      return x.path.localeCompare(y.path);
    });

    const maxTokens = Number.isFinite(a.max_tokens) && (a.max_tokens as number) > 0 ? Math.floor(a.max_tokens as number) : 2000;
    const maxChars = maxTokens * 4; // rough token→char approximation
    const totalDefs = files.reduce((n, f) => n + f.signatures.length, 0);
    const body = renderRepoMap(files, maxChars);
    return ok(`${files.length} file(s), ~${totalDefs} definition(s)`, body);
  },
});

export const codingTools: AnyTool[] = [multiEdit, applyPatch, runChecks, diagnostics, checkpointList, checkpointRestore, repoMap];
