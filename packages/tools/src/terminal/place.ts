/**
 * Where a program runs that works on the files of a run: git, the checks of a project, archives.
 *
 * Folders in the workspace of a user are written by commands in a container. A program started there on the
 * server would take orders from them: git runs hooks and programs named in `.git/config`, a check runs what
 * `package.json` says. So these programs run in the container as well. On a folder of the user's own machine
 * they run on the machine, with the tools and versions installed there, as when the user starts them.
 */
import { join, isAbsolute, relative } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { userWorkspaceDir, type RunFolder, type ToolContext } from '@mercury/core';
import { IsolationUnavailableError, isolationRefusal, probeDocker } from '../sandbox/docker.js';
import { createTerminalBackend, runArgv, type CommandResult, type TerminalBackend } from './backends.js';
import { folderContainer, imageMargin, projectImage, type FolderContainer } from './project-container.js';

/** Backend of this instance. It lives in `services.extra` so the runtime can swap it. */
export function terminalOf(ctx: ToolContext): TerminalBackend {
  const extra = ctx.services.extra;
  if (!extra.terminal) extra.terminal = createTerminalBackend(ctx.services.config);
  return extra.terminal as TerminalBackend;
}

/** The folder a container has to see for work in `cwd`, when `cwd` lies in the workspace of a user. */
export function containedFolder(ctx: ToolContext, cwd: string): RunFolder | undefined {
  if (ctx.folder) return ctx.folder.kind === 'project' ? ctx.folder : undefined;
  const { dataDir } = ctx.services.config;
  const all = dataDir ? join(dataDir, 'workspace') : '';
  if (!all || !existsSync(all) || !inside(realpathSync(all), cwd)) return undefined;
  const own = userWorkspaceDir(dataDir, ctx.principal.username);
  const dir = existsSync(own) ? realpathSync(own) : '';
  return { kind: 'project', dir: dir && inside(dir, cwd) ? dir : cwd };
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export interface PlaceOptions {
  cwd: string;
  timeoutMs: number;
  stdin?: string;
  maxOutput?: number;
  /** Values handed over by name only, so that they appear in no command line. */
  secrets?: Record<string, string>;
  /** Runs code of the project (a check): without a container it is refused, not run on the server. */
  runsCode?: boolean;
}

/** Run a program where the files of the run are. Ends with the run: a stop reaches the program. */
export async function runInPlace(ctx: ToolContext, argv: string[], o: PlaceOptions): Promise<CommandResult> {
  const container = await containerFor(ctx, o.cwd, o.runsCode);
  if (container) return container.exec(argv, { cwd: o.cwd, timeoutMs: o.timeoutMs, stdin: o.stdin, maxOutput: o.maxOutput, signal: ctx.signal, secrets: o.secrets });
  return runArgv(argv, { cwd: o.cwd, timeoutMs: o.timeoutMs, stdin: o.stdin, maxOutput: o.maxOutput, signal: ctx.signal, env: o.secrets });
}

export async function containerFor(ctx: ToolContext, cwd: string, runsCode = false): Promise<FolderContainer | undefined> {
  const folder = containedFolder(ctx, cwd);
  if (!folder) return undefined;
  const backend = terminalOf(ctx).name;
  if (backend !== 'auto' && backend !== 'docker') return undefined; // whoever runs Mercury chose another place
  if (backend === 'auto') {
    const p = await probeDocker();
    if (!p.reachable && !runsCode) return undefined;
    if (!p.reachable) throw new IsolationUnavailableError(isolationRefusal('shell', p.error));
  }
  return folderContainer(ctx, folder);
}

/** Time a call needs on top of its own limit when the image is not there yet. */
export function prepareMargin(ctx: ToolContext, cwd = ctx.workdir): number {
  const backend = terminalOf(ctx).name;
  if (backend !== 'auto' && backend !== 'docker') return 0;
  const { config } = ctx.services;
  return imageMargin(ctx.folder || containedFolder(ctx, cwd) ? projectImage(config) : config.tools.terminal.dockerImage);
}
