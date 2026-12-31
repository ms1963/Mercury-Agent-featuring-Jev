/**
 * Project context files (Hermes/Claude/Cursor conventions). Discovered from the
 * working directory upwards (stopping at the home directory, a .git root, or the project folder of the run):
 *   AGENTS.md, CLAUDE.md, .mercury.md, .cursorrules  → project instructions
 *   SOUL.md                                          → persona override
 * Content is size-capped and heuristically scanned for injection; suspicious files
 * are included but wrapped as untrusted.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { scanForInjection, spotlight } from '../security/injection.js';
import { readSafely } from '../security/safe-file.js';
import { PathJail } from '../security/paths.js';

export const CONTEXT_FILE_NAMES = ['AGENTS.md', 'CLAUDE.md', '.mercury.md', '.cursorrules', 'SOUL.md'];
const MAX_CHARS = 8000;

export interface ContextFile {
  name: string;
  path: string;
  content: string;
  suspicious: boolean;
}

/**
 * `within`: a folder whose content was written by commands in a container. Nothing above it is read, and no
 * link that leads out of it: a file that is really `/etc/passwd` would end up in the prompt.
 */
export function discoverContextFiles(workdir: string, maxLevels = 6, userHome?: string, within?: string): ContextFile[] {
  const jail = within ? new PathJail([within]) : undefined;
  const found: ContextFile[] = [];
  const seen = new Set<string>();
  let dir = workdir;
  for (let level = 0; level < maxLevels; level++) {
    for (const name of CONTEXT_FILE_NAMES) {
      const path = join(dir, name);
      if (seen.has(name) || !existsSync(path) || !statSync(path).isFile()) continue;
      const real = realpathSync(path);
      if (jail && !jail.contains(real)) continue;
      seen.add(name); // nearest file wins
      const content = readSafely(real).toString('utf8').slice(0, MAX_CHARS);
      found.push({ name, path, content, suspicious: scanForInjection(content).suspicious });
    }
    if (existsSync(join(dir, '.git')) || dir === homedir() || (jail && !jail.contains(dirname(dir)))) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // User-global instructions: ~/.mercury/AGENTS.md (the Mercury home). Loaded in addition to any
  // project AGENTS.md (it is NOT deduped against it — both apply, user first in the rendered output).
  if (userHome) {
    const userAgents = readUserAgents(userHome, found);
    if (userAgents) found.unshift(userAgents);
  }
  return found;
}

/** Load `<userHome>/AGENTS.md` as a lowest-precedence, always-included context file (or undefined). */
function readUserAgents(userHome: string, already: ContextFile[]): ContextFile | undefined {
  const path = join(userHome, 'AGENTS.md');
  if (!existsSync(path) || !statSync(path).isFile()) return undefined;
  if (already.some((f) => f.path === path)) return undefined; // already found via the walk
  const content = readFileSync(path, 'utf8').slice(0, MAX_CHARS);
  return { name: 'AGENTS.md (user)', path, content, suspicious: scanForInjection(content).suspicious };
}

/** Render context files for the system prompt. */
export function renderContextFiles(files: ContextFile[]): { instructions: string; soul?: string } {
  const soul = files.find((f) => f.name === 'SOUL.md');
  const instructions = files
    .filter((f) => f.name !== 'SOUL.md')
    .map((f) => `### ${f.name}\n${f.suspicious ? spotlight(f.content, `context-file:${f.name}`) : f.content}`)
    .join('\n\n');
  return { instructions, soul: soul && !soul.suspicious ? soul.content : undefined };
}
