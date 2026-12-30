/**
 * Where a run works: its working directory, the paths its file tools may touch, and its project folder.
 *
 *   a folder was given (project folder, editor, command line)   that folder and nothing else of the machine
 *   web chat or chat platform without a folder                  the user's own workspace
 *   everything else (command line, scheduler, MCP, ...)         as before: `tools.jail.roots`, or the folder
 *                                                               Mercury was started in
 *
 * A configured `tools.jail.roots` keeps deciding for conversations without a folder: whoever wrote it
 * chose where Mercury works.
 */
import { join } from 'node:path';
import type { MercuryConfig } from '../config/schema.js';
import { PathJail } from '../security/paths.js';
import type { Principal } from '../types/common.js';
import { requireProjectFolder, type RunFolder } from './project-folders.js';
import { ensureUserWorkspace } from './workspace.js';

export interface RunPlace {
  workdir: string;
  folder?: RunFolder;
  /** Paths of this run. Undefined: the ones of the whole instance. */
  jail?: PathJail;
}

/** Front-ends that work on the machine they run on, or start on their own. All others are chats. */
const NOT_A_CHAT = new Set(['cli', 'acp', 'lsp', 'mcp', 'scheduler', 'eval', 'replay', 'proactive', 'briefing']);

export interface RunPlaceOptions {
  principal: Principal;
  platform: string;
  /** A folder that is already known (editor, command line, the folder of the parent run). */
  folder?: RunFolder;
  /** Name of a project folder of this user. */
  projectFolder?: string;
  /** Working directory inside the folder, or a plain one without a folder. */
  workdir?: string;
}

export function runPlace(config: MercuryConfig, o: RunPlaceOptions): RunPlace {
  const { dataDir } = config;
  const folder = o.folder ?? (o.projectFolder ? requireProjectFolder(dataDir, o.principal.username, o.projectFolder) : undefined);
  if (folder?.kind === 'project') {
    // Files the user attached to a message stay readable next to the project.
    const jail = new PathJail([folder.dir, join(ensureUserWorkspace(dataDir, o.principal.username), 'uploads')], false, [dataDir]);
    return { workdir: o.workdir ? jail.check(o.workdir, folder.dir) : folder.dir, folder, jail };
  }
  if (folder) {
    const jail = new PathJail([folder.dir], config.tools.jail.allowOutside, [dataDir]);
    return { workdir: o.workdir ? jail.check(o.workdir, folder.dir) : folder.dir, folder, jail };
  }
  const { roots, allowOutside } = config.tools.jail;
  if (!roots.length && dataDir && !NOT_A_CHAT.has(o.platform)) {
    const ws = ensureUserWorkspace(dataDir, o.principal.username);
    const jail = new PathJail([ws], allowOutside, [dataDir]);
    return { workdir: o.workdir ? jail.check(o.workdir, ws) : ws, jail };
  }
  return { workdir: o.workdir ?? roots[0] ?? process.cwd() };
}
