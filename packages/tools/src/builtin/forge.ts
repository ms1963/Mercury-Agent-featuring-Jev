/**
 * Code-hosting / CI tools (toolset "forge", Phase 3 §5) for GitHub.
 *
 * Dependency-free: prefers the `gh` CLI when it is installed and authenticated; otherwise falls back
 * to the GitHub REST API via Node's built-in `fetch`, authenticated with a token from the environment
 * (GH_TOKEN or GITHUB_TOKEN). When NEITHER is available the tool returns a clear ERROR (never throws).
 *
 *  - git_push     send the current branch to its server (requires approval; NEVER forced).
 *  - pr_create    open a pull request (requires approval; NEVER auto-merges).
 *  - pr_view      show a pull request's metadata and body.
 *  - pr_comments  list review/issue comments on a PR (optionally unresolved only).
 *  - pr_reply     reply to a specific review comment (requires approval).
 *  - ci_status    CI check / workflow-run status for a ref or PR.
 *  - ci_logs      logs for a workflow run (optionally failed steps only).
 *  - issue_view   show an issue's metadata and body.
 *
 * Mutating actions (pr_create, pr_reply) are classified as requiring approval via needsApproval and are
 * marked sensitive + hostAccess. We NEVER merge pull requests from any tool.
 */
import { defineTool, withoutCredentials, type AnyTool, type ToolContext } from '@mercury/core';
import { tmpdir } from 'node:os';
import { runArgv } from '../terminal/backends.js';
import { containedFolder, prepareMargin, runInPlace } from '../terminal/place.js';
import { pushFromServer } from '../terminal/project-git.js';
import { bool, num, params, resolvePath, str } from '../util.js';
import { limitOutput, ok, errorResult } from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export type ForgeBackend = 'gh' | 'rest' | 'none';

/** Which backend to use given gh availability and a token. Pure, so it is unit-testable. */
export function chooseForgeBackend(hasGh: boolean, token?: string): ForgeBackend {
  if (hasGh) return 'gh';
  if (token && token.trim()) return 'rest';
  return 'none';
}

/** The GitHub token from the environment, if any. */
export function forgeToken(): string | undefined {
  return process.env.GH_TOKEN || process.env.GITHUB_TOKEN || undefined;
}

/** Whether the `gh` CLI is installed (and not disabled via the MERCURY_DISABLE_GH offline seam). */
async function ghAvailable(): Promise<boolean> {
  if (process.env.MERCURY_DISABLE_GH === '1') return false;
  try {
    const r = await runArgv(['gh', '--version'], { cwd: tmpdir(), timeoutMs: 10_000 });
    return r.exitCode === 0;
  } catch {
    return false;
  }
}

/** Parse `owner/repo` from a git remote URL (https or ssh forms). */
export function parseRepoSlug(remoteUrl: string): { owner: string; repo: string } | undefined {
  const url = remoteUrl.trim();
  // git@github.com:owner/repo.git  |  ssh://git@github.com/owner/repo.git  |  https://github.com/owner/repo(.git)
  const m = /github\.com[:/]+([^/:][^/]*)\/([^/]+)\/?$/.exec(url);
  const repo = m?.[2]!.replace(/\.git$/, '');
  return m && repo ? { owner: m[1]!, repo } : undefined;
}

/** Resolve the origin repo slug for a working directory. */
async function repoSlug(ctx: ToolContext, cwd: string): Promise<{ owner: string; repo: string } | undefined> {
  const r = await runInPlace(ctx, ['git', 'remote', 'get-url', 'origin'], { cwd, timeoutMs: 30_000 });
  if (r.exitCode !== 0) return undefined;
  return parseRepoSlug(r.stdout.trim());
}

/** The branch checked out in a repository; 'HEAD' when it is a single commit. */
async function branchOf(ctx: ToolContext, cwd: string): Promise<string> {
  return (await runInPlace(ctx, ['git', 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd, timeoutMs: 30_000 })).stdout.trim();
}

/** Limits all of them share: the calls to git and GitHub, and an image that may have to be built first. */
const forgeTime = { timeoutFor: (_a: unknown, ctx: ToolContext) => 180_000 + prepareMargin(ctx), maxOutputChars: 32_000 };

interface RestResult {
  status: number;
  ok: boolean;
  json: unknown;
  text: string;
}

/** Call the GitHub REST API with the env token. Returns status + parsed body; never throws on HTTP errors. */
async function ghApi(method: string, path: string, token: string, body?: unknown): Promise<RestResult> {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'mercury-agent',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, ok: res.ok, json, text };
}

interface Repo {
  cwd: string;
  slug?: { owner: string; repo: string };
  /** The repository lies in the workspace of a user, where commands of the agent write. */
  contained: boolean;
}

/**
 * Run a gh subcommand, returning combined output and success. gh calls git in its folder, and git runs what
 * the `.git/config` there names: on a repository in the workspace of a user gh therefore gets the name of
 * the repository and stays out of the folder.
 */
async function gh(args: string[], repo: Repo, timeoutMs = 60_000): Promise<{ ok: boolean; out: string }> {
  const named = repo.contained && args[0] !== 'api' ? ['-R', `${repo.slug!.owner}/${repo.slug!.repo}`] : [];
  const r = await runArgv(['gh', ...args, ...named], { cwd: repo.contained ? tmpdir() : repo.cwd, timeoutMs });
  const out = (`${r.stdout}\n${r.stderr}`).trim();
  return { ok: r.exitCode === 0, out };
}

/** Standard "no backend" error, with actionable guidance. */
function noBackendError(): ReturnType<typeof errorResult> {
  return errorResult(
    'no GitHub backend available: install and authenticate the `gh` CLI (gh auth login), or set a GH_TOKEN / GITHUB_TOKEN environment variable with repo scope',
  );
}

/** Resolve backend + repo slug for a tool call, or return an ERROR result. */
async function prepare(ctx: ToolContext, repoPath?: string): Promise<
  | { kind: 'ok'; cwd: string; contained: boolean; backend: ForgeBackend; token?: string; slug?: { owner: string; repo: string } }
  | { kind: 'err'; result: ReturnType<typeof errorResult> }
> {
  let cwd: string;
  try {
    cwd = resolvePath(ctx, repoPath);
  } catch (e) {
    return { kind: 'err', result: errorResult(errMsg(e)) };
  }
  const token = forgeToken();
  const backend = chooseForgeBackend(await ghAvailable(), token);
  if (backend === 'none') return { kind: 'err', result: noBackendError() };
  const contained = !!containedFolder(ctx, cwd);
  if (contained && ctx.principal.role !== 'admin') {
    return { kind: 'err', result: errorResult('pull requests, issues and CI use the GitHub account of this server, so only an admin can ask for them here') };
  }
  const slug = await repoSlug(ctx, cwd);
  if ((backend === 'rest' || contained) && !slug) {
    return { kind: 'err', result: errorResult('could not determine the GitHub repo: add an `origin` remote pointing at github.com, or run inside a cloned repo') };
  }
  return { kind: 'ok', cwd, contained, backend, token, slug };
}

// ---------------------------------------------------------------------------
// git_push — send the current branch to its server (approval required; never forced)
// ---------------------------------------------------------------------------

export const gitPush = defineTool<{ path?: string }>({
  name: 'git_push',
  description: 'Push the commits of the current branch to its remote "origin". Requires approval. Never overwrites work of others.',
  toolset: 'forge',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  needsApproval: () => 'push the commits of the current branch to the server',
  parameters: params({ path: str('Repository path (default: workspace)') }),
  ...forgeTime,
  async execute(a, ctx) {
    const cwd = resolvePath(ctx, a.path);
    const branch = await branchOf(ctx, cwd);
    if (!branch || branch === 'HEAD' || !/^[\w][\w./-]*$/.test(branch)) return errorResult('there is no branch to push: make a commit on a branch first');
    if (!containedFolder(ctx, cwd)) {
      const r = await runInPlace(ctx, ['git', 'push', '--set-upstream', 'origin', `HEAD:refs/heads/${branch}`], { cwd, timeoutMs: 120_000 });
      const said = limitOutput(withoutCredentials(`${r.stdout}\n${r.stderr}`.trim()), 2000);
      return r.exitCode === 0 ? ok(`pushed ${branch}`, said) : errorResult(`git push failed: ${said}`);
    }
    if (ctx.principal.role !== 'admin') return errorResult('a push from a project folder uses the GitHub account of this server, so only an admin can do it');
    const token = forgeToken();
    if (!token) return errorResult('this server has no GitHub token (GH_TOKEN)');
    const slug = await repoSlug(ctx, cwd);
    if (!slug) return errorResult('the remote "origin" is no repository on github.com');
    const commit = (await runInPlace(ctx, ['git', 'rev-parse', 'HEAD'], { cwd, timeoutMs: 30_000 })).stdout.trim();
    if (!/^[0-9a-f]{40,64}$/.test(commit)) return errorResult('there is no commit to push');
    try {
      const r = await pushFromServer(ctx, { cwd, slug: `${slug.owner}/${slug.repo}`, branch, commit, token });
      const said = limitOutput(withoutCredentials(`${r.stdout}\n${r.stderr}`.trim()), 2000);
      if (r.exitCode !== 0) return errorResult(`git push failed: ${said}`);
      // So that git status in the folder knows about it.
      await runInPlace(ctx, ['git', 'update-ref', `refs/remotes/origin/${branch}`, commit], { cwd, timeoutMs: 30_000 });
      return ok(`pushed ${branch} to ${slug.owner}/${slug.repo}`, commit);
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});

// ---------------------------------------------------------------------------
// pr_create — open a pull request (approval required; never merges)
// ---------------------------------------------------------------------------

export const prCreate = defineTool<{ title: string; body?: string; base?: string; draft?: boolean; path?: string }>({
  name: 'pr_create',
  description:
    'Open a GitHub pull request from the current branch. Requires approval. Does NOT merge anything.',
  toolset: 'forge',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  needsApproval: (a) => `open pull request "${a.title}"`,
  parameters: params(
    {
      title: str('PR title'),
      body: str('PR description (markdown)'),
      base: str('Base branch to merge into (default: repo default branch)'),
      draft: bool('Open as a draft PR'),
      path: str('Repository path (default: workspace)'),
    },
    ['title'],
  ),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;
    const title = (a.title ?? '').trim();
    if (!title) return errorResult('pr_create requires a non-empty title');

    if (p.backend === 'gh') {
      const args = ['pr', 'create', '--title', title, '--body', a.body ?? ''];
      if (a.base?.trim()) args.push('--base', a.base.trim());
      if (a.draft) args.push('--draft');
      if (p.contained) args.push('--head', await branchOf(ctx, p.cwd));
      const r = await gh(args, p);
      return r.ok ? ok('pull request created', limitOutput(r.out)) : errorResult(`gh pr create failed: ${limitOutput(r.out, 2000)}`);
    }

    // REST: need the current branch as head and a base branch.
    const head = await branchOf(ctx, p.cwd);
    if (!head || head === 'HEAD') return errorResult('cannot open a PR from a detached HEAD — check out a branch first');
    let base = a.base?.trim();
    if (!base) {
      const repoInfo = await ghApi('GET', `/repos/${p.slug!.owner}/${p.slug!.repo}`, p.token!);
      base = (repoInfo.json as { default_branch?: string } | undefined)?.default_branch ?? 'main';
    }
    const res = await ghApi('POST', `/repos/${p.slug!.owner}/${p.slug!.repo}/pulls`, p.token!, {
      title,
      body: a.body ?? '',
      head,
      base,
      draft: !!a.draft,
    });
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    const pr = res.json as { number?: number; html_url?: string };
    return ok(`pull request #${pr.number} created`, pr.html_url ?? '');
  },
});

// ---------------------------------------------------------------------------
// pr_view — show a pull request
// ---------------------------------------------------------------------------

export const prView = defineTool<{ number?: number; path?: string }>({
  name: 'pr_view',
  description:
    'Show a GitHub pull request: title, state, author, branches and body. Pass number, or omit it to view ' +
    'the PR for the current branch. Read-only.',
  toolset: 'forge',
  risk: 'safe',
  parameters: params({ number: num('PR number (default: PR for the current branch)'), path: str('Repository path') }, []),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;

    if (p.backend === 'gh') {
      const args = ['pr', 'view'];
      if (Number.isFinite(a.number)) args.push(String(Math.floor(a.number as number)));
      else if (p.contained) args.push(await branchOf(ctx, p.cwd));
      args.push('--json', 'number,title,state,author,headRefName,baseRefName,isDraft,url,body');
      const r = await gh(args, p);
      if (!r.ok) return errorResult(`gh pr view failed: ${limitOutput(r.out, 2000)}`);
      try {
        const d = JSON.parse(r.out) as Record<string, unknown>;
        return ok(`PR #${d.number} [${d.state}${d.isDraft ? ', draft' : ''}]`, formatPr(d));
      } catch {
        return ok('pull request', limitOutput(r.out));
      }
    }

    if (!Number.isFinite(a.number)) return errorResult('pr_view without the gh CLI requires an explicit PR number');
    const res = await ghApi('GET', `/repos/${p.slug!.owner}/${p.slug!.repo}/pulls/${Math.floor(a.number as number)}`, p.token!);
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    const d = res.json as Record<string, unknown>;
    return ok(`PR #${d.number} [${d.state}${d.draft ? ', draft' : ''}]`, formatPr(normalizeRestPr(d)));
  },
});

function normalizeRestPr(d: Record<string, unknown>): Record<string, unknown> {
  return {
    number: d.number,
    title: d.title,
    state: d.state,
    author: (d.user as { login?: string } | undefined)?.login,
    headRefName: (d.head as { ref?: string } | undefined)?.ref,
    baseRefName: (d.base as { ref?: string } | undefined)?.ref,
    isDraft: d.draft,
    url: d.html_url,
    body: d.body,
  };
}

function formatPr(d: Record<string, unknown>): string {
  const author = typeof d.author === 'object' && d.author ? (d.author as { login?: string }).login : d.author;
  return [
    `Title:  ${d.title ?? ''}`,
    `Author: ${author ?? '?'}`,
    `Branch: ${d.headRefName ?? '?'} -> ${d.baseRefName ?? '?'}`,
    `URL:    ${d.url ?? ''}`,
    '',
    limitOutput(String(d.body ?? '').trim() || '(no description)', 6000),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// pr_comments — list comments on a PR
// ---------------------------------------------------------------------------

export const prComments = defineTool<{ number: number; unresolved_only?: boolean; path?: string }>({
  name: 'pr_comments',
  description:
    'List review and issue comments on a GitHub pull request.',
  toolset: 'forge',
  risk: 'safe',
  parameters: params({ number: num('PR number'), unresolved_only: bool('Only unresolved review threads'), path: str('Repository path') }, ['number']),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;
    if (!Number.isFinite(a.number)) return errorResult('pr_comments requires a PR number');
    const n = Math.floor(a.number);

    if (p.backend === 'gh' && a.unresolved_only) {
      // Resolution state is only available through the GraphQL review-thread API.
      const q = `query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved comments(first:20){nodes{author{login} body path}}}}}}}`;
      const slug = p.slug ?? (await repoSlug(ctx, p.cwd));
      if (!slug) return errorResult('could not determine the repo for GraphQL comment lookup');
      const r = await gh(['api', 'graphql', '-f', `query=${q}`, '-F', `owner=${slug.owner}`, '-F', `repo=${slug.repo}`, '-F', `n=${n}`], p);
      if (!r.ok) return errorResult(`gh api graphql failed: ${limitOutput(r.out, 2000)}`);
      try {
        const threads = (JSON.parse(r.out) as { data?: { repository?: { pullRequest?: { reviewThreads?: { nodes?: Array<{ isResolved: boolean; comments: { nodes: Array<{ author?: { login?: string }; body: string; path?: string }> } }> } } } } }).data?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
        const unresolved = threads.filter((t) => !t.isResolved);
        if (unresolved.length === 0) return ok('no unresolved review threads');
        const body = unresolved
          .map((t, i) => {
            const c = t.comments.nodes[0];
            return `[thread ${i + 1}] ${c?.path ?? ''}\n  @${c?.author?.login ?? '?'}: ${c?.body?.trim() ?? ''}`;
          })
          .join('\n\n');
        return ok(`${unresolved.length} unresolved thread(s)`, limitOutput(body));
      } catch {
        return ok('review threads', limitOutput(r.out));
      }
    }

    // All comments (issue + review) via REST (works for both backends when a token is present).
    if (!p.token) {
      // gh backend without a token: use gh to fetch issue comments.
      const r = await gh(['pr', 'view', String(n), '--json', 'comments'], p);
      if (!r.ok) return errorResult(`gh pr view comments failed: ${limitOutput(r.out, 2000)}`);
      try {
        const comments = (JSON.parse(r.out) as { comments?: Array<{ author?: { login?: string }; body?: string }> }).comments ?? [];
        if (comments.length === 0) return ok('no comments');
        const body = comments.map((c) => `@${c.author?.login ?? '?'}: ${c.body?.trim() ?? ''}`).join('\n\n');
        return ok(`${comments.length} comment(s)`, limitOutput(body));
      } catch {
        return ok('comments', limitOutput(r.out));
      }
    }
    const slug = p.slug ?? (await repoSlug(ctx, p.cwd));
    if (!slug) return errorResult('could not determine the repo for comment lookup');
    const issueC = await ghApi('GET', `/repos/${slug.owner}/${slug.repo}/issues/${n}/comments`, p.token);
    const reviewC = await ghApi('GET', `/repos/${slug.owner}/${slug.repo}/pulls/${n}/comments`, p.token);
    if (!issueC.ok && !reviewC.ok) return errorResult(`GitHub API ${issueC.status}/${reviewC.status}: ${limitOutput(issueC.text || reviewC.text, 1200)}`);
    const all = [
      ...((issueC.json as Array<{ user?: { login?: string }; body?: string }>) ?? []).map((c) => ({ who: c.user?.login, body: c.body, kind: 'issue' })),
      ...((reviewC.json as Array<{ user?: { login?: string }; body?: string; path?: string; id?: number }>) ?? []).map((c) => ({ who: c.user?.login, body: c.body, kind: `review ${c.path ?? ''} (id ${c.id})` })),
    ];
    if (all.length === 0) return ok('no comments');
    const body = all.map((c) => `[${c.kind}] @${c.who ?? '?'}: ${(c.body ?? '').trim()}`).join('\n\n');
    return ok(`${all.length} comment(s)`, limitOutput(body));
  },
});

// ---------------------------------------------------------------------------
// pr_reply — reply to a review comment (approval required)
// ---------------------------------------------------------------------------

export const prReply = defineTool<{ number: number; comment_id: number; body: string; path?: string }>({
  name: 'pr_reply',
  description:
    'Reply to a specific review comment on a GitHub pull request. Requires approval. Pass the PR number, the ' +
    'review comment_id to reply to, and the reply body.',
  toolset: 'forge',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  needsApproval: (a) => `reply to review comment ${a.comment_id} on PR #${a.number}`,
  parameters: params({ number: num('PR number'), comment_id: num('Review comment id to reply to'), body: str('Reply text'), path: str('Repository path') }, ['number', 'comment_id', 'body']),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;
    if (!Number.isFinite(a.number) || !Number.isFinite(a.comment_id)) return errorResult('pr_reply requires numeric number and comment_id');
    const body = (a.body ?? '').trim();
    if (!body) return errorResult('pr_reply requires a non-empty body');
    const n = Math.floor(a.number);
    const cid = Math.floor(a.comment_id);
    const slug = p.slug ?? (await repoSlug(ctx, p.cwd));
    if (!slug) return errorResult('could not determine the GitHub repo for the reply');

    if (p.backend === 'gh') {
      const r = await gh(['api', '--method', 'POST', `/repos/${slug.owner}/${slug.repo}/pulls/${n}/comments/${cid}/replies`, '-f', `body=${body}`], p);
      return r.ok ? ok('reply posted') : errorResult(`gh reply failed: ${limitOutput(r.out, 2000)}`);
    }
    const res = await ghApi('POST', `/repos/${slug.owner}/${slug.repo}/pulls/${n}/comments/${cid}/replies`, p.token!, { body });
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    return ok('reply posted', (res.json as { html_url?: string })?.html_url ?? '');
  },
});

// ---------------------------------------------------------------------------
// ci_status — CI check / workflow run status
// ---------------------------------------------------------------------------

export const ciStatus = defineTool<{ ref?: string; pr?: number; path?: string }>({
  name: 'ci_status',
  description:
    'Show CI status (checks / workflow runs) for a git ref or a pull request. Pass ref (branch/sha, default: ' +
    'current branch) or pr (number). Read-only.',
  toolset: 'forge',
  risk: 'safe',
  parameters: params({ ref: str('Branch or commit sha (default: current branch)'), pr: num('PR number'), path: str('Repository path') }, []),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;

    if (p.backend === 'gh') {
      if (Number.isFinite(a.pr)) {
        const r = await gh(['pr', 'checks', String(Math.floor(a.pr as number))], p);
        // gh pr checks exits non-zero when any check failed, but still prints the table.
        return r.out ? ok('PR checks', limitOutput(r.out)) : errorResult('no checks reported for that PR');
      }
      const args = ['run', 'list', '--limit', '10'];
      if (a.ref?.trim()) args.push('--branch', a.ref.trim());
      const r = await gh(args, p);
      return r.ok ? ok('recent workflow runs', limitOutput(r.out || '(none)')) : errorResult(`gh run list failed: ${limitOutput(r.out, 2000)}`);
    }

    // REST: resolve the ref sha, then list check-runs.
    const slug = p.slug!;
    const ref = a.ref?.trim() || (await branchOf(ctx, p.cwd));
    const res = await ghApi('GET', `/repos/${slug.owner}/${slug.repo}/commits/${encodeURIComponent(ref)}/check-runs`, p.token!);
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    const runs = (res.json as { check_runs?: Array<{ name: string; status: string; conclusion: string | null }> }).check_runs ?? [];
    if (runs.length === 0) return ok(`no checks for ${ref}`);
    const body = runs.map((c) => `[${c.conclusion ?? c.status}] ${c.name}`).join('\n');
    return ok(`${runs.length} check(s) for ${ref}`, body);
  },
});

// ---------------------------------------------------------------------------
// ci_logs — logs for a workflow run
// ---------------------------------------------------------------------------

export const ciLogs = defineTool<{ run_id: number; failed_only?: boolean; path?: string }>({
  name: 'ci_logs',
  description:
    'Show the logs of a GitHub Actions run (run_id from ci_status). Without the gh CLI only a summary of the failed jobs is available.',
  toolset: 'forge',
  risk: 'safe',
  parameters: params({ run_id: num('Workflow run id'), failed_only: bool('Only failed steps'), path: str('Repository path') }, ['run_id']),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;
    if (!Number.isFinite(a.run_id)) return errorResult('ci_logs requires a numeric run_id');
    const id = Math.floor(a.run_id);

    if (p.backend === 'gh') {
      const args = ['run', 'view', String(id), a.failed_only ? '--log-failed' : '--log'];
      const r = await gh(args, p, 120_000);
      if (!r.ok && !r.out) return errorResult(`gh run view failed for run ${id}: install gh and ensure the run exists`);
      return ok(`logs for run ${id}${a.failed_only ? ' (failed steps)' : ''}`, limitOutput(r.out));
    }

    // REST fallback: raw logs are a zip (needs no extra dep to download but is binary) — instead
    // summarise the jobs so the caller still gets actionable info without a zip library.
    const slug = p.slug!;
    const res = await ghApi('GET', `/repos/${slug.owner}/${slug.repo}/actions/runs/${id}/jobs`, p.token!);
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    let jobs = (res.json as { jobs?: Array<{ name: string; status: string; conclusion: string | null; html_url?: string; steps?: Array<{ name: string; conclusion: string | null }> }> }).jobs ?? [];
    if (a.failed_only) jobs = jobs.filter((j) => j.conclusion && j.conclusion !== 'success');
    if (jobs.length === 0) return ok(a.failed_only ? 'no failed jobs' : 'no jobs for that run');
    const body = jobs
      .map((j) => {
        const steps = (j.steps ?? []).filter((s) => !a.failed_only || (s.conclusion && s.conclusion !== 'success')).map((s) => `    - [${s.conclusion ?? '?'}] ${s.name}`);
        return [`[${j.conclusion ?? j.status}] ${j.name}  ${j.html_url ?? ''}`, ...steps].join('\n');
      })
      .join('\n\n');
    return ok(`${jobs.length} job(s) — full step logs require the gh CLI`, limitOutput(body));
  },
});

// ---------------------------------------------------------------------------
// issue_view — show an issue
// ---------------------------------------------------------------------------

export const issueView = defineTool<{ number: number; path?: string }>({
  name: 'issue_view',
  description: 'Show a GitHub issue: title, state, author, labels and body. Read-only.',
  toolset: 'forge',
  risk: 'safe',
  parameters: params({ number: num('Issue number'), path: str('Repository path') }, ['number']),
  ...forgeTime,
  async execute(a, ctx) {
    const p = await prepare(ctx, a.path);
    if (p.kind === 'err') return p.result;
    if (!Number.isFinite(a.number)) return errorResult('issue_view requires an issue number');
    const n = Math.floor(a.number);

    if (p.backend === 'gh') {
      const r = await gh(['issue', 'view', String(n), '--json', 'number,title,state,author,labels,url,body'], p);
      if (!r.ok) return errorResult(`gh issue view failed: ${limitOutput(r.out, 2000)}`);
      try {
        const d = JSON.parse(r.out) as Record<string, unknown>;
        return ok(`issue #${d.number} [${d.state}]`, formatIssue(d));
      } catch {
        return ok('issue', limitOutput(r.out));
      }
    }
    const res = await ghApi('GET', `/repos/${p.slug!.owner}/${p.slug!.repo}/issues/${n}`, p.token!);
    if (!res.ok) return errorResult(`GitHub API ${res.status}: ${limitOutput(res.text, 1500)}`);
    const d = res.json as Record<string, unknown>;
    return ok(`issue #${d.number} [${d.state}]`, formatIssue({
      number: d.number,
      title: d.title,
      state: d.state,
      author: (d.user as { login?: string } | undefined)?.login,
      labels: ((d.labels as Array<{ name?: string }>) ?? []).map((l) => l.name),
      url: d.html_url,
      body: d.body,
    }));
  },
});

function formatIssue(d: Record<string, unknown>): string {
  const author = typeof d.author === 'object' && d.author ? (d.author as { login?: string }).login : d.author;
  const labels = Array.isArray(d.labels) ? d.labels.map((l) => (typeof l === 'object' && l ? (l as { name?: string }).name : l)).filter(Boolean) : [];
  return [
    `Title:  ${d.title ?? ''}`,
    `Author: ${author ?? '?'}`,
    `Labels: ${labels.length ? labels.join(', ') : '(none)'}`,
    `URL:    ${d.url ?? ''}`,
    '',
    limitOutput(String(d.body ?? '').trim() || '(no description)', 6000),
  ].join('\n');
}

export const forgeTools: AnyTool[] = [gitPush, prCreate, prView, prComments, prReply, ciStatus, ciLogs, issueView];
