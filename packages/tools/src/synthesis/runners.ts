/**
 * Out-of-process compile + test runners for self-extending tools.
 *
 * The core synthesis flow ({@link validateDraft}) is pure and takes INJECTED compile/test runners so
 * it is unit-testable with stubs. These are the REAL runners used by the live runtime: each writes the
 * draft's implementation (and, for the test stage, the GENERATED unit test) into a throwaway temp
 * directory and runs it in a CHILD PROCESS — never `eval`/`require` in the main runtime — with:
 *   - a scrubbed environment (no API keys or ambient secrets leak into generated code — reuses safeEnv),
 *   - a wall-clock timeout with a process-group kill (grandchildren die too),
 *   - captured + capped stdout/stderr.
 *
 * The implementation/test contract (see buildAuthoringPrompt): the implementation defines `run(args)`
 * plus a stdin/stdout main guard, and the test imports `run` from it and asserts, exiting non-zero on
 * failure. So the test exercises the implementation directly, out-of-process, before it is ever
 * registered. This host-level compile/test is the PRE-registration gate; the APPROVED tool then runs
 * through the stronger polyglot sandbox (docker/scrubbed-env, network-off-unless-declared) at use time.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import type { RunnerOutput, SynthCompileRunner, SynthesizedToolDraft, SynthProtocolRunner, SynthTestRunner } from '@mercury/core';
import { safeEnv } from '../terminal/backends.js';

/** Options for the synthesis runners (mostly for tests). */
export interface SynthRunnerOptions {
  /** Wall-clock limit per child process (ms). Default 15000. */
  timeoutMs?: number;
  /** Max characters of combined stdout/stderr kept. Default 20000. */
  maxOutputChars?: number;
  /** Override the python interpreter (default 'python3'). */
  pythonBin?: string;
  /** Override the node binary (default the current process's node). */
  nodeBin?: string;
}

const DEFAULT_TIMEOUT = 15_000;
const DEFAULT_MAX_OUTPUT = 20_000;

/** Run argv in `cwd` with a scrubbed env, timeout and process-group kill; capture capped output. */
function runChild(
  argv: string[],
  cwd: string,
  timeoutMs: number,
  maxOutputChars: number,
  stdin?: string,
): Promise<RunnerOutput & { stdout: string }> {
  return new Promise((resolve) => {
    const group = process.platform !== 'win32';
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      // No secrets: generated code and its test see only a minimal PATH/HOME/LANG.
      // MERCURY_WORKDIR is set as in a real call, so a tool that works on files can be tested.
      env: { ...safeEnv(), HOME: cwd, LANG: 'C.UTF-8', MERCURY_WORKDIR: cwd, PYTHONDONTWRITEBYTECODE: '1' },
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      detached: group,
    });
    if (stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => undefined);
      child.stdin.end(stdin);
    }
    let out = '';
    let stdout = '';
    let timedOut = false;
    const append = (d: Buffer) => {
      out = (out + d.toString()).slice(-maxOutputChars);
    };
    child.stdout?.on('data', (d: Buffer) => {
      append(d);
      if (stdout.length < 200_000) stdout += d.toString();
    });
    child.stderr?.on('data', append);
    const killTree = () => {
      try {
        if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout: '', output: `failed to spawn ${argv[0]}: ${err instanceof Error ? err.message : String(err)}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) resolve({ ok: false, stdout, output: `${out}\n[timed out after ${timeoutMs}ms]`.trim() });
      else resolve({ ok: code === 0, stdout, output: out.trim() || `(exit ${code})` });
    });
  });
}

/** The implementation filename for a runtime (matches the polyglot persistence layout). */
function implFile(draft: SynthesizedToolDraft): string {
  return draft.runtime === 'python' ? 'main.py' : 'main.mjs';
}

function testFile(draft: SynthesizedToolDraft): string {
  return draft.runtime === 'python' ? 'test.py' : 'test.mjs';
}

/**
 * Build a real {@link SynthCompileRunner}: syntax-checks the implementation out-of-process
 * (`python3 -m py_compile` / `node --check`). No code is executed at this stage.
 */
export function makeCompileRunner(opts: SynthRunnerOptions = {}): SynthCompileRunner {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const maxOutputChars = opts.maxOutputChars ?? DEFAULT_MAX_OUTPUT;
  const python = opts.pythonBin ?? 'python3';
  const node = opts.nodeBin ?? process.execPath;
  return async (draft: SynthesizedToolDraft): Promise<RunnerOutput> => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-synth-compile-'));
    try {
      const file = implFile(draft);
      writeFileSync(join(dir, file), draft.code);
      const argv = draft.runtime === 'python' ? [python, '-m', 'py_compile', file] : [node, '--check', file];
      return await runChild(argv, dir, timeoutMs, maxOutputChars);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/**
 * Build a real {@link SynthTestRunner}: writes the implementation AND its generated unit test into a
 * temp dir and runs the test out-of-process. The test imports `run` from the implementation, so a
 * passing test (exit 0) proves the implementation actually works before it is ever registered.
 */
export function makeTestRunner(opts: SynthRunnerOptions = {}): SynthTestRunner {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const maxOutputChars = opts.maxOutputChars ?? DEFAULT_MAX_OUTPUT;
  const python = opts.pythonBin ?? 'python3';
  const node = opts.nodeBin ?? process.execPath;
  return async (draft: SynthesizedToolDraft): Promise<RunnerOutput> => {
    const dir = mkdtempSync(join(tmpdir(), 'mercury-synth-test-'));
    try {
      writeFileSync(join(dir, implFile(draft)), draft.code);
      writeFileSync(join(dir, testFile(draft)), draft.test);
      const argv = draft.runtime === 'python' ? [python, testFile(draft)] : [node, testFile(draft)];
      return await runChild(argv, dir, timeoutMs, maxOutputChars);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

/**
 * Build a real {@link SynthProtocolRunner}: starts the finished program the way Mercury will start it
 * later (arguments as JSON on stdin, MERCURY_WORKDIR set) with the draft's example arguments, and checks
 * that it answers with one JSON object {"content": ..., "isError": false}. A unit test only calls run(),
 * so a missing or broken main guard would otherwise be noticed in the first real use.
 */
export function makeProtocolRunner(opts: SynthRunnerOptions = {}): SynthProtocolRunner {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const maxOutputChars = opts.maxOutputChars ?? DEFAULT_MAX_OUTPUT;
  const python = opts.pythonBin ?? 'python3';
  const node = opts.nodeBin ?? process.execPath;
  return async (draft: SynthesizedToolDraft): Promise<RunnerOutput> => {
    const required = Array.isArray(draft.parameters.required) ? (draft.parameters.required as unknown[]) : [];
    if (!draft.example && required.length) return { ok: false, output: 'the field "example" is missing: give the arguments of one harmless real call' };
    const tool = mkdtempSync(join(tmpdir(), 'mercury-synth-tool-'));
    const work = mkdtempSync(join(tmpdir(), 'mercury-synth-work-'));
    try {
      writeFileSync(join(tool, implFile(draft)), draft.code);
      for (const [rel, text] of Object.entries(draft.exampleFiles ?? {}).slice(0, 20)) {
        const target = resolve(work, rel);
        if (!target.startsWith(work + sep)) return { ok: false, output: `exampleFiles: "${rel}" is outside the working folder` };
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
      // Absolute program path; the working folder differs from the tool folder as in a real call.
      const file = join(tool, implFile(draft));
      const r = await runChild(draft.runtime === 'python' ? [python, file] : [node, file], work, timeoutMs, maxOutputChars, JSON.stringify(draft.example ?? {}));
      if (!r.ok) return { ok: false, output: r.output };
      const text = r.stdout.trim();
      let answer: { content?: unknown; isError?: unknown } | undefined;
      try {
        answer = JSON.parse(text) as { content?: unknown; isError?: unknown };
      } catch {
        return { ok: false, output: `STDOUT is not one JSON object {"content": "...", "isError": false}. It was: ${text.slice(0, 1500) || '(empty)'}` };
      }
      if (!answer || typeof answer !== 'object' || !('content' in answer)) return { ok: false, output: `the answer has no "content" field: ${text.slice(0, 1500)}` };
      if (answer.isError === true) return { ok: false, output: `the example call ended with an error: ${JSON.stringify(answer.content).slice(0, 1500)}` };
      const content = typeof answer.content === 'string' ? answer.content : JSON.stringify(answer.content ?? '');
      if (!content.trim() || content === '""') return { ok: false, output: 'the example call returned an empty "content"' };
      return { ok: true, output: content.slice(0, 2000) };
    } finally {
      rmSync(tool, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  };
}

const PROGRAMS = [
  'python3', 'node', 'gcc', 'g++', 'clang', 'rustc', 'cargo', 'go', 'java', 'javac', 'tsc', 'ruby', 'perl', 'php', 'swift', 'bash', 'git', 'curl', 'jq',
  'ffmpeg', 'convert', 'pandoc', 'pdftotext', 'tesseract', 'dot', 'pdflatex', 'sqlite3', 'psql', 'docker',
];
const PY_MODULES = ['requests', 'bs4', 'lxml', 'numpy', 'pandas', 'matplotlib', 'PIL', 'yaml', 'openpyxl', 'docx', 'pypdf', 'fitz', 'reportlab', 'scipy', 'sympy'];

/**
 * Programs and Python modules present on this computer, as one line for the author of a tool. Without
 * it the author guesses, and a tool that needs a compiler or module that is not there fails in use.
 */
export async function describeToolEnvironment(opts: SynthRunnerOptions = {}): Promise<string> {
  const dirs = (safeEnv().PATH ?? '').split(delimiter).filter(Boolean);
  const programs = PROGRAMS.filter((p) => dirs.some((d) => existsSync(join(d, p))));
  const dir = mkdtempSync(join(tmpdir(), 'mercury-synth-env-'));
  try {
    const probe = `import importlib.util as u, sys\nprint(sys.version.split()[0]); print(",".join(m for m in ${JSON.stringify(PY_MODULES)} if u.find_spec(m)))`;
    const r = await runChild([opts.pythonBin ?? 'python3', '-c', probe], dir, 10_000, 4000);
    const [version, modules] = r.ok ? r.stdout.trim().split('\n') : [undefined, undefined];
    return [
      `programs ${programs.join(', ') || 'none of the usual ones'}`,
      `node ${process.versions.node} with its standard modules only`,
      ...(version ? [`python ${version} with ${modules ? `the modules ${modules}` : 'its standard library only'}`] : []),
    ].join('; ');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Convenience: both real runners sharing one set of options, for wiring a ValidatorDeps. */
export function makeSynthRunners(opts: SynthRunnerOptions = {}): { compile: SynthCompileRunner; test: SynthTestRunner } {
  return { compile: makeCompileRunner(opts), test: makeTestRunner(opts) };
}
