/**
 * Terminal & process tools (toolsets "terminal" and "process"). Commands are risk-
 * assessed; moderate/dangerous commands require approval (per approvals.mode).
 */
import { assessCommand, defineTool, isReadOnly, ensureUserWorkspace, type AnyTool, type ToolContext } from '@mercury/core';
import type { TerminalBackend } from '../terminal/backends.js';
import { prepareMargin, terminalOf } from '../terminal/place.js';
import { folderContainer } from '../terminal/project-container.js';
import { ProcessManager, type ManagedProcess } from '../terminal/processes.js';
import { num, params, resolvePath, str, strEnum } from '../util.js';
import { limitOutput } from '../coding/index.js';
import { undoable } from './shell-undo.js';

export { terminalOf } from '../terminal/place.js';

/**
 * v5.14.0: the backend that actually runs commands (`auto` probes for Docker and refuses without it;
 * docker pulls a missing image once) plus the per-user workspace a container mounts. Host backends
 * get no workspace and keep using the jail-confined cwd. A run with a folder gets the container of that
 * folder (v6.5.0), and shares localhost with a server it started there in the background.
 */
export async function shellFor(ctx: ToolContext): Promise<{ backend: TerminalBackend; workspace?: string }> {
  const t = terminalOf(ctx);
  const backend = t.resolve ? await t.resolve() : t;
  if (backend.name !== 'docker') return { backend };
  if (ctx.folder) return { backend: await folderContainer(ctx, ctx.folder, serverOf(ctx)?.container) };
  return { backend, workspace: ensureUserWorkspace(ctx.services.config.dataDir, ctx.principal.username) };
}

/** The latest background process of this user in the same folder that still runs. */
function serverOf(ctx: ToolContext): ManagedProcess | undefined {
  return processesOf(ctx).list(ctx.principal.userId).findLast((p) => p.running && p.container && p.folder === ctx.folder?.dir);
}

/** The time limit of a command in milliseconds: what the model asked for, at most ten minutes. */
function commandMs(ctx: ToolContext, timeout_s: number | undefined): number {
  return Math.min((timeout_s && timeout_s > 0 ? timeout_s * 1000 : ctx.services.config.tools.terminal.timeoutMs), 600_000);
}

export function processesOf(ctx: ToolContext): ProcessManager {
  const extra = ctx.services.extra;
  if (!extra.processes) extra.processes = new ProcessManager();
  return extra.processes as ProcessManager;
}

const commandApproval = (a: { command: string }) => {
  const risk = assessCommand(a.command);
  return risk.level === 'safe' ? undefined : `${risk.level} command: ${risk.reasons.join(', ')}`;
};

export const terminal = defineTool<{ command: string; cwd?: string; timeout_s?: number }>({
  name: 'terminal',
  description: 'Run a shell command and return stdout/stderr/exit code. Use process_start for long-running servers.',
  toolset: 'terminal',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  needsApproval: commandApproval,
  parameters: params({ command: str('Shell command'), cwd: str('Working directory'), timeout_s: num('Timeout in seconds (default 60, at most 600; builds and tests need more than the default)') }, ['command']),
  // The command ends itself at its limit and still reports its output; the general limit comes later.
  timeoutFor: (a, ctx) => commandMs(ctx, a.timeout_s) + 15_000 + prepareMargin(ctx),
  maxOutputChars: 32_000,
  async execute(a, ctx) {
    const cwd = resolvePath(ctx, a.cwd);
    const timeoutMs = commandMs(ctx, a.timeout_s);
    const { backend, workspace } = await shellFor(ctx);
    const run = () => backend.run(a.command, { cwd, timeoutMs, signal: ctx.signal, workspace });
    const { result: r, fileChanges } = isReadOnly(a.command) ? { result: await run(), fileChanges: undefined } : await undoable(ctx, `terminal ${a.command.slice(0, 80)}`, run);
    const parts = [`exit_code: ${r.exitCode ?? 'killed'}${r.timedOut ? ` (timed out after ${timeoutMs / 1000} s; timeout_s gives more, up to 600; a server belongs into process_start)` : ''}`];
    if (r.stdout) parts.push(`stdout:\n${r.stdout}`);
    if (r.stderr) parts.push(`stderr:\n${r.stderr}`);
    // ANSI-strip + \r-collapse + head/tail cap so colourised / progress-bar output stays readable.
    return { content: limitOutput(parts.join('\n')), isError: r.exitCode !== 0, data: { exitCode: r.exitCode }, ...(fileChanges ? { fileChanges } : {}) };
  },
});

export const processStart = defineTool<{ command: string; cwd?: string }>({
  name: 'process_start',
  description: 'Start a long-running background command (e.g. a dev server). Returns a process id.',
  toolset: 'process',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  needsApproval: commandApproval,
  parameters: params({ command: str('Shell command'), cwd: str('Working directory') }, ['command']),
  timeoutFor: (_a, ctx) => 60_000 + prepareMargin(ctx),
  async execute(a, ctx) {
    const cwd = resolvePath(ctx, a.cwd);
    const { backend, workspace } = await shellFor(ctx);
    const p = processesOf(ctx).start(ctx.principal.userId, backend.argv(a.command, { cwd, workspace }), cwd, a.command, ctx.folder?.dir);
    return `Started process ${p.id}. Use process_output to read its output.`;
  },
});

export const processList = defineTool<Record<string, never>>({
  name: 'process_list',
  description: 'List background processes started by you.',
  toolset: 'process',
  risk: 'safe',
  parameters: params({}),
  async execute(_a, ctx) {
    const list = processesOf(ctx).list(ctx.principal.userId);
    return list.map((p) => `${p.id}  ${p.running ? 'running' : `exited(${p.exitCode})`}  ${p.command}`).join('\n') || 'No processes.';
  },
});

export const processOutput = defineTool<{ id: string; tail?: number }>({
  name: 'process_output',
  description: 'Read the latest output of a background process.',
  toolset: 'process',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ id: str('Process id'), tail: num('Characters from the end (default 4000)') }, ['id']),
  async execute(a, ctx) {
    const p = processesOf(ctx).get(a.id, ctx.principal.userId);
    if (!p) return { content: `No process ${a.id}`, isError: true, untrusted: false };
    return `[${p.running ? 'running' : `exited ${p.exitCode}`}]\n${p.output.slice(-(a.tail ?? 4000))}`;
  },
});

export const processKill = defineTool<{ id: string; signal?: string }>({
  name: 'process_kill',
  description: 'Stop a background process.',
  toolset: 'process',
  risk: 'moderate',
  parameters: params({ id: str('Process id'), signal: strEnum(['TERM'], 'Signal') }, ['id']),
  async execute(a, ctx) {
    return processesOf(ctx).kill(a.id, ctx.principal.userId) ? `Stopping ${a.id}` : { content: `No process ${a.id}`, isError: true };
  },
});

export const terminalTools: AnyTool[] = [terminal, processStart, processList, processOutput, processKill];
