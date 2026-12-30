/**
 * git for the parts of Mercury that are no tool: `@diff` and `@staged` in a message, and the copy of a
 * repository into a new project folder. It runs where the files are, like the git tools (see place.ts).
 */
import { assertSafeUrl, MercuryError, withoutCredentials, type ToolContext } from '@mercury/core';
import { runInPlace } from './place.js';

const COPY_MS = 10 * 60_000;

/** Output of a git command in the folder of the run. */
export async function gitText(ctx: ToolContext, args: string[]): Promise<string> {
  const r = await runInPlace(ctx, ['git', ...args], { cwd: ctx.workdir, timeoutMs: 60_000 });
  if (r.exitCode !== 0) throw new Error(r.stderr.trim() || `git ended with ${r.exitCode}`);
  return r.stdout;
}

/** The address of a repository to copy, checked: https, without user name and password, no internal host. */
export async function repositoryUrl(input: string, allowPrivate = false): Promise<string> {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new MercuryError('Give the web address of the repository, for example https://github.com/owner/name', 'invalid_git_address', 'project-folders', 400);
  }
  if (url.username || url.password) throw new MercuryError('Give the address without user name and password: it would be stored in the folder.', 'invalid_git_address', 'project-folders', 400);
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) throw new MercuryError('Only addresses that start with https:// can be copied.', 'invalid_git_address', 'project-folders', 400);
  return (await assertSafeUrl(url.href, { allowPrivate })).href;
}

/**
 * Copy a repository into the empty folder of `ctx`. An admin's copy from github.com uses the token of the
 * server (GH_TOKEN or GITHUB_TOKEN) when there is one, so private repositories work. git gets it for this
 * one command and this one host; it is not stored in the folder.
 */
export async function copyRepository(ctx: ToolContext, url: string): Promise<void> {
  const token = ctx.principal.role === 'admin' && new URL(url).hostname === 'github.com' ? process.env.GH_TOKEN || process.env.GITHUB_TOKEN : undefined;
  const r = await runInPlace(ctx, ['git', 'clone', '--quiet', '--', url, '.'], { cwd: ctx.workdir, timeoutMs: COPY_MS, secrets: token ? withToken(token) : undefined });
  if (r.exitCode === 0) return;
  const said = withoutCredentials(r.stderr.trim().split('\n').slice(-3).join(' ')).slice(0, 400);
  if (r.timedOut) throw new Error('it took longer than ten minutes');
  if (/could not read Username|Authentication failed|Repository not found|returned error: (401|403|404)/i.test(said)) {
    throw new Error(`there is no public repository at ${url}. A private one can be copied by an admin when the server has a GitHub token (GH_TOKEN)`);
  }
  throw new Error(said || `git ended with ${r.exitCode}`);
}

function withToken(token: string): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: '*',
    GIT_CONFIG_KEY_1: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
  };
}
