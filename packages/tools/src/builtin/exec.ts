/**
 * Execution tools (toolset "exec"): run Python programs, run shell scripts (BASH / sh / PowerShell)
 * and launch host applications. These run arbitrary code on the host and are therefore the most
 * dangerous tools Mercury ships.
 *
 * SECURITY MODEL
 * --------------
 *   - The whole `exec` toolset is in the registry's DEFAULT_OFF set, so it is DISABLED BY DEFAULT.
 *     Turn it on explicitly with `tools.toolsets.exec = true`, or enable a single exec tool via the
 *     per-tool override (`tools.enabled`), the CLI (`mercury tools enable run_python`) or the Web UI.
 *   - Every exec tool is `risk: 'dangerous'`, `sensitive: true` and `hostAccess: true`:
 *       * `hostAccess` routes non-admin calls through `tools.hostAccess.nonAdmin` (default: admin
 *         approval required; `deny` blocks them outright).
 *       * `needsApproval` ALWAYS returns a reason, so the approval gate fires on every call regardless
 *         of the configured approvals mode (fail-closed for unattended runs).
 *       * `sensitive` means an untrusted-content-derived call is never silently auto-approved.
 *   - Script/working directories are confined to the path jail via `resolvePath`. The command's
 *     environment is scrubbed by `safeEnv` (no provider keys / secrets leak into spawned programs).
 *   - Output is capped with `limitOutput` before being returned to the model.
 */
import { defineTool, errorMessage, type AnyTool } from '@mercury/core';
import { existsSync } from 'node:fs';
import { runArgv } from '../terminal/backends.js';
import { limitOutput } from '../coding/index.js';
import { arr, num, params, resolvePath, str, strEnum } from '../util.js';

/** Hard ceiling on any exec run, regardless of the requested timeout. */
const MAX_TIMEOUT_MS = 600_000;

function timeoutMs(timeout_s: number | undefined, fallbackS = 60): number {
  return Math.min(Math.max((timeout_s ?? fallbackS), 1) * 1000, MAX_TIMEOUT_MS);
}

/** The program ends itself at its own limit and still reports; the general limit for tools comes later. */
const limits = { timeoutFor: (a: { timeout_s?: number }) => timeoutMs(a.timeout_s) + 15_000, maxOutputChars: 32_000 };

/** Format a CommandResult into the model-facing result (exit code + capped stdout/stderr). */
function formatRun(r: { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }): { content: string; isError: boolean; data: unknown } {
  const parts = [`exit_code: ${r.exitCode ?? 'killed'}${r.timedOut ? ' (timed out)' : ''}`];
  if (r.stdout) parts.push(`stdout:\n${r.stdout}`);
  if (r.stderr) parts.push(`stderr:\n${r.stderr}`);
  return { content: limitOutput(parts.join('\n')), isError: r.exitCode !== 0 || r.timedOut, data: { exitCode: r.exitCode, timedOut: r.timedOut } };
}

export const runPython = defineTool<{ code?: string; path?: string; args?: string[]; cwd?: string; timeout_s?: number; stdin?: string }>({
  name: 'run_python',
  description:
    'Run a Python program on the host and return stdout/stderr/exit code. Provide inline `code` OR a `path` to a .py ' +
    'file inside the workspace. Optional args, cwd, stdin and timeout_s. DANGEROUS: runs arbitrary code on the host.',
  toolset: 'exec',
  risk: 'dangerous',
  sensitive: true,
  hostAccess: true,
  ...limits,
  needsApproval: () => 'run_python executes arbitrary Python on the host',
  parameters: params(
    {
      code: str('Inline Python source to run (alternative to path)'),
      path: str('Path to a .py file inside the workspace (alternative to code)'),
      args: arr(str('argument'), 'Command-line arguments passed to the program'),
      cwd: str('Working directory (inside the path jail)'),
      timeout_s: num('Timeout in seconds (default 60, max 600)'),
      stdin: str('Text written to the program stdin'),
    },
    [],
  ),
  async execute(a, ctx) {
    if (!a.code && !a.path) return { content: 'Provide either inline "code" or a "path" to a .py file.', isError: true };
    if (a.code && a.path) return { content: 'Provide only one of "code" or "path", not both.', isError: true };
    const cwd = resolvePath(ctx, a.cwd);
    const extra = (a.args ?? []).map(String);
    let argv: string[];
    if (a.path) {
      const file = resolvePath(ctx, a.path);
      if (!existsSync(file)) return { content: `No such file: ${a.path}`, isError: true };
      argv = ['python3', file, ...extra];
    } else {
      argv = ['python3', '-c', a.code!, ...extra];
    }
    try {
      const r = await runArgv(argv, { cwd, timeoutMs: timeoutMs(a.timeout_s), signal: ctx.signal, stdin: a.stdin });
      return formatRun(r);
    } catch (e) {
      return { content: `Failed to run python: ${errorMessage(e)}`, isError: true };
    }
  },
});

export const runShellScript = defineTool<{ script?: string; path?: string; interpreter?: string; args?: string[]; cwd?: string; timeout_s?: number; stdin?: string }>({
  name: 'run_shell_script',
  description:
    'Run a shell script on the host with a chosen interpreter (bash, sh, pwsh/powershell) and return ' +
    'stdout/stderr/exit code. Provide inline `script` OR a `path` to a script file inside the workspace. ' +
    'DANGEROUS: runs arbitrary shell commands on the host.',
  toolset: 'exec',
  risk: 'dangerous',
  sensitive: true,
  hostAccess: true,
  ...limits,
  needsApproval: (a) => `run_shell_script executes an arbitrary ${a.interpreter ?? 'bash'} script on the host`,
  parameters: params(
    {
      script: str('Inline script source to run (alternative to path)'),
      path: str('Path to a script file inside the workspace (alternative to script)'),
      interpreter: strEnum(['bash', 'sh', 'pwsh', 'powershell'], 'Interpreter (default bash)'),
      args: arr(str('argument'), 'Arguments passed to the script'),
      cwd: str('Working directory (inside the path jail)'),
      timeout_s: num('Timeout in seconds (default 60, max 600)'),
      stdin: str('Text written to the script stdin'),
    },
    [],
  ),
  async execute(a, ctx) {
    if (!a.script && !a.path) return { content: 'Provide either inline "script" or a "path" to a script file.', isError: true };
    if (a.script && a.path) return { content: 'Provide only one of "script" or "path", not both.', isError: true };
    const interp = a.interpreter ?? 'bash';
    const cwd = resolvePath(ctx, a.cwd);
    const extra = (a.args ?? []).map(String);
    // PowerShell takes -File/-Command; POSIX shells take a file path or -c.
    const isPwsh = interp === 'pwsh' || interp === 'powershell';
    let argv: string[];
    if (a.path) {
      const file = resolvePath(ctx, a.path);
      if (!existsSync(file)) return { content: `No such file: ${a.path}`, isError: true };
      argv = isPwsh ? [interp, '-NoProfile', '-File', file, ...extra] : [interp, file, ...extra];
    } else {
      argv = isPwsh ? [interp, '-NoProfile', '-Command', a.script!] : [interp, '-c', a.script!, ...(extra.length ? [interp, ...extra] : [])];
    }
    try {
      const r = await runArgv(argv, { cwd, timeoutMs: timeoutMs(a.timeout_s), signal: ctx.signal, stdin: a.stdin });
      return formatRun(r);
    } catch (e) {
      return { content: `Failed to run script (${interp} not installed?): ${errorMessage(e)}`, isError: true };
    }
  },
});

export const runApplication = defineTool<{ app: string; args?: string[]; cwd?: string; timeout_s?: number; stdin?: string }>({
  name: 'run_application',
  description:
    'Launch a host application / executable with arguments and return stdout/stderr/exit code. `app` is the ' +
    'executable name (resolved on PATH) or a path inside the workspace. DANGEROUS: runs arbitrary programs on the host.',
  toolset: 'exec',
  risk: 'dangerous',
  sensitive: true,
  hostAccess: true,
  ...limits,
  needsApproval: (a) => `run_application launches "${a.app}" on the host`,
  parameters: params(
    {
      app: str('Executable name (on PATH) or path inside the workspace'),
      args: arr(str('argument'), 'Command-line arguments'),
      cwd: str('Working directory (inside the path jail)'),
      timeout_s: num('Timeout in seconds (default 60, max 600)'),
      stdin: str('Text written to the program stdin'),
    },
    ['app'],
  ),
  async execute(a, ctx) {
    const app = a.app.trim();
    if (!app) return { content: 'No application given.', isError: true };
    const cwd = resolvePath(ctx, a.cwd);
    // A path-like app (contains a separator) is resolved inside the jail; a bare name is looked up on PATH.
    const exe = /[\\/]/.test(app) ? resolvePath(ctx, app) : app;
    if (/[\\/]/.test(app) && !existsSync(exe)) return { content: `No such executable: ${app}`, isError: true };
    const argv = [exe, ...(a.args ?? []).map(String)];
    try {
      const r = await runArgv(argv, { cwd, timeoutMs: timeoutMs(a.timeout_s), signal: ctx.signal, stdin: a.stdin });
      return formatRun(r);
    } catch (e) {
      return { content: `Failed to launch "${app}": ${errorMessage(e)}`, isError: true };
    }
  },
});

export const execTools: AnyTool[] = [runPython, runShellScript, runApplication];
