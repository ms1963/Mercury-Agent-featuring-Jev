/** Code tools: execute_code sandbox (toolset "code") and git helpers (toolset "git"). */
import { basename } from 'node:path';
import { defineTool, isSecretFile, type AnyTool, type ToolContext } from '@mercury/core';
import { executeCode } from '../sandbox/execute-code.js';
import { limitOutput } from '../coding/index.js';
import { prepareMargin, runInPlace } from '../terminal/place.js';
import { arr, bool, params, resolvePath, str, strEnum } from '../util.js';

export const executeCodeTool = defineTool<{ code: string; language?: 'python' | 'javascript' }>({
  name: 'execute_code',
  description:
    'Run a Python or JavaScript script that can call other tools programmatically: Python `call_tool("web_search", query="x")`, JS `await callTool("read_file", {path: "a.txt"})`. Use it to batch many tool calls or process data. Print results to stdout.',
  toolset: 'code',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  timeoutFor: (_a, ctx) => ctx.services.config.tools.executeCode.timeoutMs + 15_000 + 10 * 60_000, // the script ends at its own limit; its image may have to be fetched
  maxOutputChars: 32_000,
  parameters: params({ code: str('Script source'), language: strEnum(['python', 'javascript'], 'Language (default python)') }, ['code']),
  async execute(a, ctx) {
    const r = await executeCode(ctx, a.language ?? 'python', a.code);
    const out = [`exit_code: ${r.exitCode ?? 'killed'}${r.timedOut ? ' (timed out)' : ''}, tool_calls: ${r.toolCalls}`];
    if (r.stdout) out.push(`stdout:\n${r.stdout}`);
    if (r.stderr) out.push(`stderr:\n${r.stderr}`);
    return { content: limitOutput(out.join('\n')), isError: r.exitCode !== 0 };
  },
});

const GIT_MS = 60_000;
const gitTime = { timeoutFor: (_a: unknown, ctx: ToolContext) => 2 * GIT_MS + prepareMargin(ctx), maxOutputChars: 32_000 };

async function git(ctx: ToolContext, args: string[], cwd: string): Promise<{ content: string; isError: boolean }> {
  const r = await runInPlace(ctx, ['git', ...args], { cwd, timeoutMs: GIT_MS });
  return { content: limitOutput((r.stdout + (r.stderr ? `\n${r.stderr}` : '')).trim() || '(no output)'), isError: r.exitCode !== 0 };
}

export const gitStatus = defineTool<{ path?: string }>({
  name: 'git_status',
  description: 'Show git status (branch and changed files) of a repository.',
  toolset: 'git',
  risk: 'safe',
  parameters: params({ path: str('Repository path') }),
  ...gitTime,
  execute: (a, ctx) => git(ctx, ['status', '--short', '--branch'], resolvePath(ctx, a.path)),
});

export const gitDiff = defineTool<{ path?: string; staged?: boolean; file?: string }>({
  name: 'git_diff',
  description: 'Show the git diff of uncommitted (or staged) changes.',
  toolset: 'git',
  risk: 'safe',
  parameters: params({ path: str('Repository path'), staged: bool('Staged changes only'), file: str('Limit to file') }),
  ...gitTime,
  execute: (a, ctx) => git(ctx, ['diff', ...(a.staged ? ['--staged'] : []), ...(a.file ? ['--', a.file] : [])], resolvePath(ctx, a.path)),
});

/** Files with secrets that this commit would add and nobody named. A file git knows already stays: leaving it out would delete it. */
async function newSecrets(ctx: ToolContext, cwd: string, named: string[]): Promise<string[]> {
  const r = await runInPlace(ctx, ['git', 'diff', '--cached', '--name-only', '--diff-filter=A', '--no-renames', '-z'], { cwd, timeoutMs: GIT_MS });
  if (r.exitCode !== 0) return [];
  const last = new Set(named.map((f) => basename(f)));
  return r.stdout.split('\0').filter((f) => f && isSecretFile(f) && !last.has(basename(f)));
}

export const gitCommit = defineTool<{ path?: string; message: string; files?: string[] }>({
  name: 'git_commit',
  description: 'Stage files (default: all changes) and create a commit. Files with secrets that git does not know yet (.env, keys) are left out unless you name them.',
  toolset: 'git',
  risk: 'moderate',
  sensitive: true,
  parameters: params({ path: str('Repository path'), message: str('Commit message'), files: arr(str('file'), 'Files to stage') }, ['message']),
  ...gitTime,
  async execute(a, ctx) {
    const cwd = resolvePath(ctx, a.path);
    const add = await git(ctx, ['add', ...(a.files?.length ? ['--', ...a.files] : ['-A'])], cwd);
    if (add.isError) return add;
    // "All changes" must not carry a new .env or a key into the history, from where it is hard to remove again.
    const left = await newSecrets(ctx, cwd, a.files ?? []);
    if (left.length) {
      const out = await git(ctx, ['rm', '--cached', '-q', '-f', '--', ...left.map((f) => `:(top,literal)${f}`)], cwd);
      if (out.isError) return out;
    }
    const note = left.length ? `Left out, because the name says that it holds secrets: ${left.join(', ')}. Add it to .gitignore, or name it in "files" if it belongs in the repository.\n` : '';
    // Who the repository or the user's git names as author stays the author; Mercury only fills the gap.
    const known = await runInPlace(ctx, ['git', 'config', 'user.email'], { cwd, timeoutMs: GIT_MS });
    const author = known.exitCode === 0 && known.stdout.trim() ? [] : ['-c', 'user.name=Mercury Agent', '-c', 'user.email=agent@mercury.local'];
    const r = await git(ctx, [...author, 'commit', '-m', a.message], cwd);
    return { ...r, content: note + r.content };
  },
});

export const codeTools: AnyTool[] = [executeCodeTool, gitStatus, gitDiff, gitCommit];
