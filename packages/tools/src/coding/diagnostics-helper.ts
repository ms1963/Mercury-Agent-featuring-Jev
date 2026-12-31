/**
 * TypeScript diagnostics helper (dependency-free — drives the PROJECT'S OWN `tsc`, never a bundled
 * language server). Shared, opt-in infrastructure: the `diagnostics` tool uses it, and other file
 * tools MAY call {@link collectTsDiagnostics} after an edit to surface fresh type errors. It is
 * deliberately NOT run automatically on every edit (a `tsc --noEmit` is seconds, not milliseconds),
 * so edit_file/multi_edit stay cheap; callers opt in when they want a type check.
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { runArgv, type CommandResult } from '../terminal/backends.js';

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  file: string;
  line: number;
  col: number;
  severity: DiagnosticSeverity;
  code: string;
  message: string;
}

/** Parse `tsc --noEmit --pretty false` output into structured diagnostics (pure; unit-tested). */
export function parseTscOutput(text: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const re = /^(.+?)\((\d+),(\d+)\):\s+(error|warning|info)\s+(TS\d+):\s(.*)$/;
  for (const line of text.split('\n')) {
    const m = re.exec(line.trimEnd());
    if (!m) continue;
    out.push({
      file: m[1]!.replace(/\\/g, '/'),
      line: Number(m[2]),
      col: Number(m[3]),
      severity: m[4] as DiagnosticSeverity,
      code: m[5]!,
      message: m[6]!.trimStart(),
    });
  }
  return out;
}

/** Walk up from `dir` looking for the project's `tsc` binary; returns its path or undefined. */
export function findTsc(dir: string): string | undefined {
  let cur = dir;
  for (;;) {
    const bin = join(cur, 'node_modules', '.bin', 'tsc');
    if (existsSync(bin)) return bin;
    const parent = dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
}

/** Walk up from `dir` looking for the nearest `tsconfig.json`; returns its directory or undefined. */
export function findTsconfigDir(dir: string): string | undefined {
  let cur = dir;
  for (;;) {
    if (existsSync(join(cur, 'tsconfig.json'))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return undefined;
    cur = parent;
  }
}

export interface DiagnosticsResult {
  ran: boolean;
  /** Human note when diagnostics could not run (e.g. no TypeScript / no tsconfig). */
  note?: string;
  diagnostics: Diagnostic[];
  /** Absolute cwd the type check ran in. */
  cwd?: string;
}

export interface CollectOptions {
  /** Workspace root (used to resolve tsc/tsconfig and to relativise filter paths). */
  workdir: string;
  /** Absolute paths to scope the diagnostics to (results are filtered to these). Empty = whole project. */
  paths?: string[];
  severity?: DiagnosticSeverity;
  timeoutMs?: number;
  /** Injectable command runner (defaults to the terminal backend's runArgv) — lets tests stub tsc. */
  run?: (argv: string[], opts: { cwd: string; timeoutMs: number }) => Promise<CommandResult>;
}

/**
 * Run the project's `tsc --noEmit` and return diagnostics, scoped/filtered to `paths` and `severity`.
 * Degrades gracefully: when no TypeScript is installed (or no tsconfig is found) returns `ran:false`
 * with a note rather than throwing, so a non-TS project is handled cleanly.
 */
export async function collectTsDiagnostics(opts: CollectOptions): Promise<DiagnosticsResult> {
  const run = opts.run ?? ((argv, o) => runArgv(argv, o));
  const scope = opts.paths && opts.paths.length ? opts.paths : undefined;
  const anchor = scope ? dirname(scope[0]!) : opts.workdir;

  const tsc = findTsc(anchor) ?? findTsc(opts.workdir);
  if (!tsc) return { ran: false, note: 'no TypeScript found (node_modules/.bin/tsc); diagnostics are TypeScript-only', diagnostics: [] };
  const tsconfigDir = findTsconfigDir(anchor) ?? findTsconfigDir(opts.workdir);
  if (!tsconfigDir) return { ran: false, note: 'no tsconfig.json found; cannot run a scoped type check', diagnostics: [] };

  const r = await run([tsc, '--noEmit', '--pretty', 'false'], { cwd: tsconfigDir, timeoutMs: opts.timeoutMs ?? 120_000 });
  let diagnostics = parseTscOutput(`${r.stdout}\n${r.stderr}`);
  // A compiler that did not get to check anything must not look like a project without errors.
  if (r.timedOut || (r.exitCode !== 0 && !diagnostics.length)) {
    const said = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-5).join(' | ').slice(-500);
    return { ran: false, note: r.timedOut ? 'tsc took too long' : `tsc ended with ${r.exitCode ?? 'an error'}${said ? `: ${said}` : ''}`, diagnostics: [] };
  }

  // Resolve diagnostic file paths (relative to the tsconfig dir) to absolute for filtering.
  const abs = (f: string): string => (isAbsolute(f) ? f : join(tsconfigDir, f));
  if (scope) {
    const want = new Set(scope.map((p) => abs(relative(tsconfigDir, p) || p)).map((p) => p.replace(/\\/g, '/')));
    // Compare on absolute paths so a path given relative to the workspace still matches.
    const wantAbs = new Set(scope.map((p) => p.replace(/\\/g, '/')));
    diagnostics = diagnostics.filter((d) => {
      const da = abs(d.file).replace(/\\/g, '/');
      return wantAbs.has(da) || want.has(da);
    });
  }
  if (opts.severity) diagnostics = diagnostics.filter((d) => d.severity === opts.severity);

  return { ran: true, diagnostics, cwd: tsconfigDir };
}

/** Format diagnostics as `file:line:col severity code message`, one per line (workspace-relative). */
export function formatDiagnostics(diagnostics: Diagnostic[], workdir: string): string {
  return diagnostics
    .map((d) => {
      const f = isAbsolute(d.file) ? relative(workdir, d.file).replace(/\\/g, '/') || d.file : d.file;
      return `${f}:${d.line}:${d.col} ${d.severity} ${d.code} ${d.message}`;
    })
    .join('\n');
}
