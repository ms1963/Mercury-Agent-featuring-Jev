/** Which language servers this computer has, and how the others get here (`mercury language-servers`). */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { walk } from '../builtin/walk.js';
import { safeEnv } from '../terminal/backends.js';
import { findProgram, languageServers, searchPath, serverFor, type LanguageServer, type OwnServer } from './languages.js';
import { kitOf } from './pool.js';

export interface ServerState {
  server: LanguageServer;
  /** The program, when it is there. */
  program?: string;
}

const lookFor = (server: LanguageServer, kit: string, path: string): string | undefined => server.commands.map((c) => findProgram(c[0]!, kit, path)).find(Boolean);

export function serverStates(dataDir: string, own: Record<string, OwnServer> = {}): ServerState[] {
  const kit = kitOf(dataDir);
  const path = searchPath(homedir());
  return languageServers(own).map((server) => ({ server, program: lookFor(server, kit, path) }));
}

/** The languages of a project that have no language server here; those with only a few files are left out. */
export function missingServers(dir: string, dataDir: string, own: Record<string, OwnServer> = {}): LanguageServer[] {
  const states = serverStates(dataDir, own);
  if (states.every((s) => s.program)) return [];
  const count = new Map<string, number>();
  let all = 0;
  for (const f of walk(dir)) {
    const s = serverFor(states.map((x) => x.server), f);
    if (!s) continue;
    all++;
    count.set(s.id, (count.get(s.id) ?? 0) + 1);
  }
  return states.filter((s) => !s.program && (count.get(s.server.id) ?? 0) > all / 5).map((s) => s.server);
}

/**
 * Install one: from npm into the folder of Mercury, or with the tool of the language where that one keeps its
 * programs. Resolves to the program; rejects with what to do when Mercury cannot install it.
 */
export async function installServer(server: LanguageServer, dataDir: string): Promise<string> {
  const kit = kitOf(dataDir);
  const path = searchPath(homedir());
  const { npm, command, how } = server.install;
  if (npm) {
    mkdirSync(kit, { recursive: true });
    // `npm install` looks for the next package.json further up when there is none.
    if (!existsSync(join(kit, 'package.json'))) writeFileSync(join(kit, 'package.json'), '{ "private": true }\n');
    const program = findProgram('npm', kit, path);
    if (!program) throw new Error('npm is not here. It comes with Node.js: https://nodejs.org');
    await run(program, ['install', '--prefix', kit, '--no-audit', '--no-fund', '--ignore-scripts', '--save-exact', ...npm], kit, path);
  } else if (command) {
    const program = findProgram(command[0]!, kit, path);
    if (!program) throw new Error(`${command[0]} is not here, and the language server for ${server.name} is installed with it`);
    await run(program, command.slice(1), homedir(), path);
  } else throw new Error(`Mercury does not install the language server for ${server.name} itself: ${how}`);
  const there = lookFor(server, kit, searchPath(homedir()));
  if (!there) throw new Error(`the installation ended, but ${server.commands[0]![0]} is not to be found`);
  return there;
}

function run(program: string, args: string[], cwd: string, path: string): Promise<void> {
  const cmd = /\.cmd$/i.test(program);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd ? 'cmd' : program, cmd ? ['/d', '/c', program, ...args] : args, { cwd, env: safeEnv({ PATH: path }), stdio: ['ignore', 'inherit', 'inherit'] });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${program} ended with ${code}`))));
  });
}
