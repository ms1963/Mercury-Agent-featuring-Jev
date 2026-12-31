/**
 * The language servers that run at the moment: started when one is needed, used by all runs in the same
 * folder, stopped when nobody asks any more. They run where the checks of the project run (`place.ts`):
 * for a project folder in its container, for a folder of the user's own machine on that machine.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ToolContext } from '@mercury/core';
import { CONTAINER_WORKSPACE, safeEnv } from '../terminal/backends.js';
import { containedFolder, containerFor } from '../terminal/place.js';
import { containerName, imageMargin, projectImage, removeContainer } from '../terminal/project-container.js';
import { findProgram, IMAGE_KIT, languageServers, rootFor, searchPath, serverFor, type LanguageServer } from './languages.js';
import { RunningServer } from './server.js';

/** Why there is no server. */
export interface NoServer {
  none: string;
  /** It can be installed, and with that it would work. */
  missing?: LanguageServer;
}

/** A server that did not start is tried again after this time. */
const AGAIN_MS = 60_000;

/** Tries the commands one after the other; 127 says that none is there. */
const IN_CONTAINER =
  'export PATH="$MERCURY_LS/node_modules/.bin:$PATH:$HOME/go/bin:/usr/local/go/bin:/usr/local/cargo/bin"; set -f; IFS=$(printf "\\037"); for c in "$@"; do if command -v "${c%%$IFS*}" >/dev/null 2>&1; then exec $c; fi; done; exit 127';

export class LanguageServers {
  private running = new Map<string, RunningServer>();
  private starting = new Map<string, Promise<RunningServer | NoServer>>();
  private failed = new Map<string, { at: number; why: NoServer }>();
  private timer?: NodeJS.Timeout;

  /**
   * The server for a file. `unasked`: nobody waits for it (errors after a change), so nothing is built,
   * downloaded or pushed aside for it.
   */
  async get(ctx: ToolContext, file: string, o: { unasked?: boolean } = {}): Promise<RunningServer | NoServer> {
    const settings = ctx.services.config.tools.codeMode.languageServers;
    if (!settings.enabled) return { none: 'language servers are switched off (tools.codeMode.languageServers.enabled)' };
    const server = serverFor(languageServers(settings.servers), file);
    if (!server) return { none: 'there is no language server for this kind of file' };
    const folder = ctx.folder ?? containedFolder(ctx, ctx.workdir);
    const top = folder?.dir ?? ctx.workdir;
    const root = rootFor(server, file, top);
    const key = JSON.stringify([top, root, server.id]);

    const there = this.running.get(key);
    if (there && !there.ended) return there;
    if (there) {
      this.running.delete(key);
      this.failed.set(key, { at: Date.now(), why: this.why(there, server) });
    }
    if (server.runsProject && ctx.code && ctx.code.mode !== 'auto' && !settings.trust && !containedFolder(ctx, root))
      return { none: `the language server for ${server.name} runs programs of the project (build scripts) on this computer. It is started in auto mode, or everywhere with the setting tools.codeMode.languageServers.trust` };
    const failed = this.failed.get(key);
    if (failed && (o.unasked || Date.now() - failed.at < 2_000) && Date.now() - failed.at < AGAIN_MS) return failed.why;

    let start = this.starting.get(key);
    if (!start) {
      if (!this.makeRoom(settings.maxRunning, o.unasked)) return { none: 'as many language servers as allowed are running (tools.codeMode.languageServers.maxRunning)' };
      start = this.start(ctx, server, root, top, o.unasked).then((r) => {
        if ('none' in r) this.failed.set(key, { at: Date.now(), why: r });
        else {
          this.failed.delete(key);
          this.running.set(key, r);
          this.watch(settings.idleMinutes);
        }
        return r;
      });
      this.starting.set(key, start);
      void start.finally(() => this.starting.delete(key)).catch(() => undefined);
    }
    return start;
  }

  private async start(ctx: ToolContext, server: LanguageServer, root: string, top: string, unasked?: boolean): Promise<RunningServer | NoServer> {
    const { config } = ctx.services;
    const contained = !!containedFolder(ctx, root);
    if (contained && unasked && imageMargin(projectImage(config))) return { none: 'the image for project folders is not there yet' };
    let container;
    try {
      container = await containerFor(ctx, root, true);
    } catch (e) {
      return { none: e instanceof Error ? e.message : String(e) };
    }
    let running: RunningServer;
    if (container) {
      const name = containerName();
      const argv = container.program(['sh', '-c', IN_CONTAINER, 'sh', ...server.commands.map((c) => c.join('\u001f'))], { cwd: root, secrets: ['MERCURY_LS'] }, name);
      const child = spawn(argv[0]!, argv.slice(1), { env: safeEnv({ MERCURY_LS: IMAGE_KIT }), stdio: ['pipe', 'pipe', 'pipe'] });
      const stop = () => {
        child.kill('SIGKILL');
        removeContainer(name);
      };
      running = new RunningServer(child, { server, root, kit: IMAGE_KIT, inContainer: true, stop, ...(process.platform === 'win32' ? { seenAs: { here: top, there: CONTAINER_WORKSPACE } } : {}) });
    } else {
      const kit = kitOf(config.dataDir);
      const path = searchPath(homedir());
      const found = server.commands.map((c) => ({ c, program: findProgram(c[0]!, kit, path) })).find((x) => x.program);
      if (!found) return { none: `no language server for ${server.name} is installed on this computer. The user can install one: ${server.install.how}`, missing: server };
      const child = startHere(found.program!, found.c.slice(1), root, path);
      running = new RunningServer(child, { server, root, kit, inContainer: false, stop: () => endGroup(child) });
    }
    try {
      await running.ready();
      return running;
    } catch {
      const why = this.why(running, server);
      running.kill();
      return why;
    }
  }

  private why(s: RunningServer, server: LanguageServer): NoServer {
    if (s.ended === 'it ended with 127') return { none: `there is no language server for ${server.name} in the container of this project (${server.commands.map((c) => c[0]).join(', ')})` };
    const said = s.client.errors.trim().split('\n').slice(-3).join(' | ').slice(-400).replace(/\.$/, '');
    return { none: `the language server for ${server.name} does not work here: ${s.ended ?? 'it did not start in time'}${said ? `. It said: ${said}` : ''}` };
  }

  /** Is there room for one more? A server nobody is asking at the moment makes way for one that is needed. */
  private makeRoom(max: number, unasked?: boolean): boolean {
    if (this.running.size + this.starting.size < max) return true;
    const idle = [...this.running].filter(([, s]) => !s.busy && Date.now() - s.used > (unasked ? 60_000 : 0)).sort((a, b) => a[1].used - b[1].used)[0];
    if (!idle) return !unasked;
    this.running.delete(idle[0]);
    idle[1].stop();
    return true;
  }

  private watch(idleMinutes: number): void {
    this.timer ??= setInterval(() => {
      for (const [k, s] of this.running) {
        if (!s.ended && (s.busy || Date.now() - s.used < idleMinutes * 60_000)) continue;
        this.running.delete(k);
        if (!s.ended) s.stop();
      }
      if (!this.running.size) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    }, 30_000).unref();
  }

  list(): Array<{ id: string; name: string; root: string }> {
    return [...this.running.values()].filter((s) => !s.ended).map((s) => ({ id: s.server.id, name: s.server.name, root: s.root }));
  }

  /** The folder goes away, or all of them do. */
  stop(folder?: string): void {
    for (const [k, s] of this.running) {
      if (folder && (JSON.parse(k) as string[])[0] !== folder) continue;
      this.running.delete(k);
      if (!s.ended) s.kill();
    }
  }
}

/** Where `mercury language-servers install` puts what comes from npm. */
export const kitOf = (dataDir: string): string => join(dataDir, 'language-servers');

export function languageServersOf(ctx: ToolContext): LanguageServers {
  const { extra } = ctx.services;
  return (extra.languageServers ??= new LanguageServers()) as LanguageServers;
}

/** On Windows npm leaves a `.cmd` file, which only the command line interpreter can start. */
function startHere(program: string, args: string[], cwd: string, path: string): ChildProcessWithoutNullStreams {
  const cmd = /\.cmd$/i.test(program);
  return spawn(cmd ? 'cmd' : program, cmd ? ['/d', '/c', program, ...args] : args, { cwd, env: safeEnv({ PATH: path }), stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
}

/** A server starts others; all of them end. */
function endGroup(child: ChildProcessWithoutNullStreams): void {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}
