/**
 * Advanced git tools (toolset "git", Phase 3 §4.4-§4.5). Dependency-free — shells out to the system
 * `git` binary via runInPlace (where the files of the run are) and formats structured, token-cheap output with the §0.7 OK/ERROR
 * conventions and the output limiter.
 *
 *  - git_branch   create | switch | list | delete a branch (refuses deleting the current branch).
 *  - git_worktree add | remove | list linked worktrees.
 *  - git_log      recent commits, one structured line each (hash, date, author, subject); paths/grep.
 *  - git_blame    per-line commit/author attribution for a line range of a file.
 *
 * git_log lives here (enhanced form) rather than in code.ts so all structural git tools share one
 * module and the §0.7 result conventions.
 */
import { defineTool, type AnyTool, type ToolContext } from '@mercury/core';
import type { CommandResult } from '../terminal/backends.js';
import { prepareMargin, runInPlace } from '../terminal/place.js';
import { arr, num, params, resolvePath, str, strEnum } from '../util.js';
import { limitOutput, ok, errorResult } from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Run a git subcommand in `cwd`, returning the raw command result. */
function gitRaw(ctx: ToolContext, args: string[], cwd: string, timeoutMs = 60_000): Promise<CommandResult> {
  return runInPlace(ctx, ['git', ...args], { cwd, timeoutMs });
}

/** Limits all git tools share: two git calls, and an image that may have to be built first. */
const gitTime = { timeoutFor: (_a: unknown, ctx: ToolContext) => 130_000 + prepareMargin(ctx), maxOutputChars: 32_000 };

/** Combined stdout+stderr of a git result, trimmed, for error reporting. */
function gitErr(r: CommandResult): string {
  return (`${r.stdout}\n${r.stderr}`).trim() || `git exited ${r.exitCode}`;
}

/** A name that git would take as an option: `-D` as the name of a new branch deletes one. */
const optionName = (...names: Array<string | undefined>): ReturnType<typeof errorResult> | undefined => {
  const bad = names.map((n) => n?.trim()).find((n) => n?.startsWith('-'));
  return bad ? errorResult(`"${bad}" is no name of a branch or commit: names do not start with "-"`) : undefined;
};

/** Current branch name (or undefined on a detached HEAD / non-repo). */
async function currentBranch(ctx: ToolContext, cwd: string): Promise<string | undefined> {
  const r = await gitRaw(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
  if (r.exitCode !== 0) return undefined;
  const name = r.stdout.trim();
  return name && name !== 'HEAD' ? name : undefined;
}

// ---------------------------------------------------------------------------
// git_branch — create | switch | list | delete
// ---------------------------------------------------------------------------

export const gitBranch = defineTool<{ action: 'create' | 'switch' | 'list' | 'delete'; name?: string; from?: string; path?: string }>({
  name: 'git_branch',
  description:
    'Manage git branches: list (current marked with "*"), create (does not switch to it), switch, delete (safe delete; refuses the current branch).',
  toolset: 'git',
  risk: 'moderate',
  sensitive: true,
  parameters: params(
    {
      action: strEnum(['create', 'switch', 'list', 'delete'], 'What to do'),
      name: str('Branch name (required for create/switch/delete)'),
      from: str('Base ref the new branch starts from (create only; default: current HEAD)'),
      path: str('Repository path (default: workspace)'),
    },
    ['action'],
  ),
  ...gitTime,
  async execute(a, ctx) {
    let cwd: string;
    try {
      cwd = resolvePath(ctx, a.path);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    const name = (a.name ?? '').trim();

    if (a.action === 'list') {
      const r = await gitRaw(ctx, ['branch', '--list'], cwd);
      if (r.exitCode !== 0) return errorResult(`git branch failed: ${gitErr(r)}`);
      const branches = r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
      const cur = branches.find((b) => b.startsWith('* '))?.slice(2) ?? '(detached)';
      const body = branches.map((b) => (b.startsWith('* ') ? `* ${b.slice(2)}` : `  ${b.replace(/^\+?\s*/, '')}`)).join('\n');
      return ok(`${branches.length} branch(es), current: ${cur}`, body);
    }

    if (!name) return errorResult(`action "${a.action}" requires a branch name`);
    const bad = optionName(name, a.from);
    if (bad) return bad;

    if (a.action === 'create') {
      const args = a.from?.trim() ? ['branch', name, a.from.trim()] : ['branch', name];
      const r = await gitRaw(ctx, args, cwd);
      if (r.exitCode !== 0) return errorResult(`could not create branch "${name}": ${gitErr(r)}`);
      return ok(`created branch "${name}"${a.from?.trim() ? ` from ${a.from.trim()}` : ''} (not switched — use action=switch to check it out)`);
    }

    if (a.action === 'switch') {
      const r = await gitRaw(ctx, ['switch', name], cwd);
      if (r.exitCode !== 0) return errorResult(`could not switch to "${name}": ${gitErr(r)}`);
      return ok(`switched to branch "${name}"`);
    }

    // delete
    const cur = await currentBranch(ctx, cwd);
    if (cur && cur === name) return errorResult(`refusing to delete the current branch "${name}" — switch to another branch first`);
    const r = await gitRaw(ctx, ['branch', '-d', name], cwd);
    if (r.exitCode !== 0) {
      return errorResult(`could not delete branch "${name}": ${gitErr(r)} (if it has unmerged changes, confirm then delete it manually with git branch -D)`);
    }
    return ok(`deleted branch "${name}"`);
  },
});

// ---------------------------------------------------------------------------
// git_worktree — add | remove | list
// ---------------------------------------------------------------------------

export const gitWorktree = defineTool<{ action: 'add' | 'remove' | 'list'; path?: string; branch?: string; repo?: string }>({
  name: 'git_worktree',
  description:
    'Manage git worktrees (checkouts of the same repo in separate directories). action=list shows existing ' +
    'worktrees; add creates a worktree at "path" (optionally checking out/creating "branch"); remove deletes ' +
    'the worktree at "path". Paths are confined to the workspace. Returns OK/ERROR.',
  toolset: 'git',
  risk: 'moderate',
  sensitive: true,
  parameters: params(
    {
      action: strEnum(['add', 'remove', 'list'], 'What to do'),
      path: str('Worktree directory (required for add/remove)'),
      branch: str('Branch to check out or create in the new worktree (add only)'),
      repo: str('Repository path (default: workspace)'),
    },
    ['action'],
  ),
  ...gitTime,
  async execute(a, ctx) {
    let cwd: string;
    try {
      cwd = resolvePath(ctx, a.repo);
    } catch (e) {
      return errorResult(errMsg(e));
    }

    if (a.action === 'list') {
      const r = await gitRaw(ctx, ['worktree', 'list'], cwd);
      if (r.exitCode !== 0) return errorResult(`git worktree list failed: ${gitErr(r)}`);
      const body = limitOutput(r.stdout.trim() || '(only the main worktree)');
      return ok('worktrees', body);
    }

    const rawPath = (a.path ?? '').trim();
    if (!rawPath) return errorResult(`action "${a.action}" requires a path`);
    let wtPath: string;
    try {
      wtPath = resolvePath(ctx, rawPath);
    } catch (e) {
      return errorResult(errMsg(e));
    }

    if (a.action === 'add') {
      const branch = (a.branch ?? '').trim();
      const bad = optionName(branch);
      if (bad) return bad;
      // Use -b to create the branch if it does not exist; fall back to a plain checkout otherwise.
      const args = branch ? ['worktree', 'add', '-b', branch, wtPath] : ['worktree', 'add', wtPath];
      let r = await gitRaw(ctx, args, cwd);
      if (r.exitCode !== 0 && branch) {
        // Branch may already exist — retry checking it out into the worktree without -b.
        r = await gitRaw(ctx, ['worktree', 'add', wtPath, branch], cwd);
      }
      if (r.exitCode !== 0) return errorResult(`could not add worktree at "${rawPath}": ${gitErr(r)}`);
      return ok(`added worktree at "${rawPath}"${branch ? ` (branch ${branch})` : ''}`, limitOutput(r.stdout.trim()));
    }

    // remove
    const r = await gitRaw(ctx, ['worktree', 'remove', wtPath], cwd);
    if (r.exitCode !== 0) return errorResult(`could not remove worktree "${rawPath}": ${gitErr(r)} (add --force semantics are not allowed; commit or discard changes first)`);
    return ok(`removed worktree at "${rawPath}"`);
  },
});

// ---------------------------------------------------------------------------
// git_log — structured recent commits
// ---------------------------------------------------------------------------

const LOG_SEP = '\u001f'; // unit separator between fields

export const gitLog = defineTool<{ paths?: string[]; limit?: number; grep?: string; repo?: string }>({
  name: 'git_log',
  description:
    'Show recent commits, one line each: "<hash>  <date>  <author>  <subject>".',
  toolset: 'git',
  risk: 'safe',
  parameters: params(
    {
      paths: arr(str('path'), 'Limit history to these files/directories'),
      limit: num('Max commits (default 20)'),
      grep: str('Only commits whose message matches this substring'),
      repo: str('Repository path (default: workspace)'),
    },
    [],
  ),
  ...gitTime,
  async execute(a, ctx) {
    let cwd: string;
    try {
      cwd = resolvePath(ctx, a.repo);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    const limit = Number.isFinite(a.limit) && (a.limit as number) > 0 ? Math.floor(a.limit as number) : 20;
    const args = ['log', `--pretty=format:%h${LOG_SEP}%ad${LOG_SEP}%an${LOG_SEP}%s`, '--date=short', `-n${limit}`];
    if (a.grep?.trim()) args.push(`--grep=${a.grep.trim()}`, '--regexp-ignore-case');
    if (a.paths?.length) args.push('--', ...a.paths);
    const r = await gitRaw(ctx, args, cwd);
    if (r.exitCode !== 0) return errorResult(`git log failed: ${gitErr(r)}`);
    const rows = r.stdout.split('\n').filter((l) => l.includes(LOG_SEP));
    if (rows.length === 0) return ok(a.grep?.trim() ? `no commits matching "${a.grep.trim()}"` : 'no commits');
    const lines = rows.map((row) => {
      const [hash, date, author, subject] = row.split(LOG_SEP);
      return `${hash}  ${date}  ${author}  ${subject}`;
    });
    return ok(`${lines.length} commit(s)`, limitOutput(lines.join('\n')));
  },
});

// ---------------------------------------------------------------------------
// git_blame — per-line attribution for a range
// ---------------------------------------------------------------------------

interface BlameLine {
  line: number;
  hash: string;
  author: string;
  date: string;
  content: string;
}

/** Parse `git blame --line-porcelain` output into per-line attribution records. */
export function parseBlamePorcelain(out: string): BlameLine[] {
  const lines = out.split('\n');
  const result: BlameLine[] = [];
  let cur: Partial<BlameLine> = {};
  for (const l of lines) {
    const header = /^([0-9a-f]{7,40})\s+\d+\s+(\d+)(?:\s+\d+)?$/.exec(l);
    if (header) {
      cur = { hash: header[1]!.slice(0, 8), line: Number(header[2]) };
      continue;
    }
    if (l.startsWith('author ')) {
      cur.author = l.slice('author '.length).trim();
    } else if (l.startsWith('author-time ')) {
      const t = Number(l.slice('author-time '.length).trim());
      if (Number.isFinite(t)) cur.date = new Date(t * 1000).toISOString().slice(0, 10);
    } else if (l.startsWith('\t')) {
      cur.content = l.slice(1);
      if (cur.hash && typeof cur.line === 'number') result.push(cur as BlameLine);
      cur = {};
    }
  }
  return result;
}

export const gitBlame = defineTool<{ path: string; start_line: number; end_line: number; repo?: string }>({
  name: 'git_blame',
  description:
    'Show who last changed each line of a range, and when: "L<n>  <hash>  <date>  <author>  <code>".',
  toolset: 'git',
  risk: 'safe',
  parameters: params(
    {
      path: str('File to blame'),
      start_line: num('First line (1-based, inclusive)'),
      end_line: num('Last line (1-based, inclusive)'),
      repo: str('Repository path (default: workspace)'),
    },
    ['path', 'start_line', 'end_line'],
  ),
  ...gitTime,
  async execute(a, ctx) {
    let abs: string;
    let cwd: string;
    try {
      cwd = resolvePath(ctx, a.repo);
      abs = resolvePath(ctx, a.path);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    const start = Math.floor(a.start_line);
    const end = Math.floor(a.end_line);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) {
      return errorResult('start_line and end_line must be positive integers with end_line >= start_line');
    }
    const r = await gitRaw(ctx, ['blame', '-L', `${start},${end}`, '--line-porcelain', '--', abs], cwd);
    if (r.exitCode !== 0) {
      return errorResult(`git blame failed: ${gitErr(r)} (is the file tracked by git and the range within its length?)`);
    }
    const parsed = parseBlamePorcelain(r.stdout);
    if (parsed.length === 0) return ok('no blame information for that range');
    const body = parsed.map((b) => `L${b.line}  ${b.hash}  ${b.date}  ${b.author}  ${b.content}`).join('\n');
    return ok(`blame for lines ${start}-${end}`, limitOutput(body));
  },
});

export const gitTools: AnyTool[] = [gitBranch, gitWorktree, gitLog, gitBlame];
