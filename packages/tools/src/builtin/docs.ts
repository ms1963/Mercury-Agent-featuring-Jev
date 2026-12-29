/**
 * Documentation lookup (toolset "docs", Phase 3 §7).
 *
 * Dependency-free, best-effort: given a library name (and optional version + topic), resolve the version
 * pinned in the project lockfile when `version` is omitted, then fetch package metadata from the public
 * npm registry via Node's built-in `fetch` (homepage, repository, docs links, description, available
 * versions). It does NOT scrape arbitrary doc sites — it points the caller at the authoritative docs and
 * surfaces the README excerpt the registry provides. If the network is unavailable it returns a clear
 * ERROR (never throws).
 */
import { defineTool, type AnyTool, type ToolContext } from '@mercury/core';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { params, resolvePath, str } from '../util.js';
import { limitOutput, ok, errorResult } from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Strip a semver range prefix (^, ~, >=, etc.) to a bare version, or undefined if not a concrete pin. */
export function cleanVersion(spec: string | undefined): string | undefined {
  if (!spec) return undefined;
  const m = /(\d{1,10}\.\d{1,10}\.\d{1,10}(?:-[\w.]+)?)/.exec(spec.trim());
  return m ? m[1] : undefined;
}

/**
 * Resolve the installed/pinned version of `library` for a project directory, preferring the exact
 * version in package-lock.json, then node_modules, then the range in package.json. Pure-ish (reads
 * files only), returns undefined when nothing is found.
 */
export function resolveLockedVersion(cwd: string, library: string): string | undefined {
  // 1) package-lock.json — exact resolved versions.
  const lockPath = join(cwd, 'package-lock.json');
  if (existsSync(lockPath)) {
    try {
      const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
        packages?: Record<string, { version?: string }>;
        dependencies?: Record<string, { version?: string }>;
      };
      const pkgKey = `node_modules/${library}`;
      const v = lock.packages?.[pkgKey]?.version ?? lock.dependencies?.[library]?.version;
      if (v) return v;
    } catch {
      /* ignore malformed lockfile */
    }
  }
  // 2) installed node_modules/<lib>/package.json
  const nmPkg = join(cwd, 'node_modules', library, 'package.json');
  if (existsSync(nmPkg)) {
    try {
      const v = (JSON.parse(readFileSync(nmPkg, 'utf8')) as { version?: string }).version;
      if (v) return v;
    } catch {
      /* ignore */
    }
  }
  // 3) range in package.json
  const projPkg = join(cwd, 'package.json');
  if (existsSync(projPkg)) {
    try {
      const pkg = JSON.parse(readFileSync(projPkg, 'utf8')) as Record<string, Record<string, string> | undefined>;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const spec = pkg[field]?.[library];
        const v = cleanVersion(spec);
        if (v) return v;
      }
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

interface RegistryDoc {
  name: string;
  description?: string;
  homepage?: string;
  repoUrl?: string;
  version: string;
  latest?: string;
  readme?: string;
  versionCount: number;
}

/** Fetch and normalise npm registry metadata for a package (optionally a specific version). */
async function fetchNpmDoc(library: string, version?: string): Promise<RegistryDoc> {
  const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(library)}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'mercury-agent' },
  });
  if (res.status === 404) throw new Error(`package "${library}" not found on the npm registry`);
  if (!res.ok) throw new Error(`npm registry returned HTTP ${res.status}`);
  const data = (await res.json()) as {
    name?: string;
    'dist-tags'?: Record<string, string>;
    versions?: Record<string, { description?: string; homepage?: string; repository?: { url?: string } | string }>;
    description?: string;
    homepage?: string;
    repository?: { url?: string } | string;
    readme?: string;
  };
  const latest = data['dist-tags']?.latest;
  const versions = data.versions ?? {};
  const resolved = version && versions[version] ? version : latest ?? Object.keys(versions).pop() ?? 'unknown';
  const vmeta = versions[resolved] ?? {};
  const repo = vmeta.repository ?? data.repository;
  const repoUrl = typeof repo === 'string' ? repo : repo?.url;
  return {
    name: data.name ?? library,
    description: vmeta.description ?? data.description,
    homepage: vmeta.homepage ?? data.homepage,
    repoUrl: repoUrl ? repoUrl.replace(/^git\+/, '').replace(/\.git$/, '') : undefined,
    version: resolved,
    latest,
    readme: data.readme,
    versionCount: Object.keys(versions).length,
  };
}

/** Extract the section of a README whose heading contains `topic`, else a leading excerpt. */
export function readmeExcerpt(readme: string | undefined, topic: string | undefined, maxChars: number): string {
  if (!readme) return '';
  if (topic?.trim()) {
    const lines = readme.split('\n');
    const needle = topic.trim().toLowerCase();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      if (/^#{1,6}\s/.test(l) && l.toLowerCase().includes(needle)) {
        const section: string[] = [lines[i]!];
        for (let j = i + 1; j < lines.length && !/^#{1,6}\s/.test(lines[j]!); j++) section.push(lines[j]!);
        return section.join('\n').trim().slice(0, maxChars);
      }
    }
  }
  return readme.trim().slice(0, maxChars);
}

export const docsLookup = defineTool<{ library: string; version?: string; topic?: string; path?: string }>({
  name: 'docs_lookup',
  description:
    'Look up documentation for a library. Resolves the version pinned in the project lockfile when "version" ' +
    'is omitted, then fetches package metadata from the public npm registry (description, homepage, ' +
    'repository/docs links, available versions) and a README excerpt for the given "topic". Best-effort and ' +
    'dependency-free; returns an ERROR when offline. Currently covers npm/JavaScript packages.',
  toolset: 'docs',
  risk: 'safe',
  hostAccess: true,
  parameters: params(
    {
      library: str('Package/library name (npm)'),
      version: str('Specific version (default: version pinned in the project, else latest)'),
      topic: str('Topic/section to focus the README excerpt on'),
      path: str('Project path for lockfile resolution (default: workspace)'),
    },
    ['library'],
  ),
  async execute(a, ctx: ToolContext) {
    const library = (a.library ?? '').trim();
    if (!library) return errorResult('docs_lookup requires a library name');
    let cwd: string;
    try {
      cwd = resolvePath(ctx, a.path);
    } catch (e) {
      return errorResult(errMsg(e));
    }

    const requested = cleanVersion(a.version) ?? a.version?.trim();
    const resolvedLocal = requested ?? resolveLockedVersion(cwd, library);

    let doc: RegistryDoc;
    try {
      doc = await fetchNpmDoc(library, resolvedLocal);
    } catch (e) {
      const msg = errMsg(e);
      if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|network|getaddrinfo/i.test(msg)) {
        return errorResult(`could not reach the npm registry (offline?): ${msg}`);
      }
      return errorResult(`docs lookup failed: ${msg}`);
    }

    const excerpt = readmeExcerpt(doc.readme, a.topic, 4000);
    const lines = [
      `Package: ${doc.name}`,
      `Version: ${doc.version}${!requested && resolvedLocal ? ' (resolved from project)' : ''}${doc.latest ? `  (latest: ${doc.latest})` : ''}`,
      doc.description ? `Summary: ${doc.description}` : '',
      doc.homepage ? `Docs:    ${doc.homepage}` : '',
      doc.repoUrl ? `Repo:    ${doc.repoUrl}` : '',
      `Known versions: ${doc.versionCount}`,
      a.topic?.trim() ? `\n--- README (topic: ${a.topic.trim()}) ---\n${excerpt || '(no matching section; see Docs link above)'}` : excerpt ? `\n--- README ---\n${excerpt}` : '',
    ].filter(Boolean);
    return ok(`docs for ${doc.name}@${doc.version}`, limitOutput(lines.join('\n')));
  },
});

export const docsTools: AnyTool[] = [docsLookup];
