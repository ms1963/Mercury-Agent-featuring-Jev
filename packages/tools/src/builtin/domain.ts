/**
 * Domain tools (Phase 4 §9). Dependency-free specialist tools a self-contained coding agent needs:
 *
 *  - view_image    read a local image (path-jailed); attach it so a vision-capable model can see it,
 *                  and always return structured metadata (format + pixel dimensions + byte size) parsed
 *                  from the file header with Node built-ins. READ-ONLY (plan-mode allow). Never throws.
 *  - db_query      run SQL against SQLite (via the `sqlite3` CLI) or PostgreSQL (via the `psql` CLI),
 *                  chosen from the connection string. read_only (default true) rejects obvious mutating
 *                  statements; `limit` wraps a bare SELECT. Clear ERROR if the CLI is absent. No driver
 *                  is bundled. Shells out → hostAccess; writes require approval. OUT of plan mode.
 *  - package_info  fetch package metadata from a public registry (npm / PyPI / crates.io) via built-in
 *                  `fetch`: latest/requested version, description, deprecation, license, homepage/repo and
 *                  a short recent-version list. Clear ERROR offline/unknown. READ-ONLY (plan-mode allow).
 *
 * Dependency-free: Node built-ins (fs + fetch) plus shelling out to already-installed DB CLIs.
 */
import { existsSync, readFileSync } from 'node:fs';
import { defineTool, type AnyTool, type ToolContext } from '@mercury/core';
import { runArgv, type CommandResult } from '../terminal/backends.js';
import { num, params, resolvePath, str, strEnum } from '../util.js';
import { assertAllowed, toWorkspaceRelative, limitOutput, ok, errorResult, ownErrorResult } from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A runArgv result whose child never started because the binary is missing (spawn ENOENT). */
function binaryMissing(r: CommandResult): boolean {
  // On a missing binary, spawn emits an 'error' event (appended to stderr as "...ENOENT") and then
  // 'close' — the close code may be null or non-null across Node versions, so key off the stderr.
  return /spawn\b.*ENOENT|ENOENT|command not found|: not found/i.test(r.stderr);
}

// ===========================================================================
// view_image — image header parsing (pure) + the tool
// ===========================================================================

export interface ImageMeta {
  format: string;
  width?: number;
  height?: number;
}

/** Parse PNG width/height from the IHDR chunk (big-endian). */
export function parsePngDimensions(buf: Buffer): { width: number; height: number } | undefined {
  if (buf.length < 24) return undefined;
  // Signature: 89 50 4E 47 0D 0A 1A 0A
  if (buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return undefined;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** Parse GIF (87a/89a) logical-screen width/height (little-endian). */
export function parseGifDimensions(buf: Buffer): { width: number; height: number } | undefined {
  if (buf.length < 10) return undefined;
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return undefined;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

/** Parse JPEG width/height by scanning for the SOF (start-of-frame) marker. */
export function parseJpegDimensions(buf: Buffer): { width: number; height: number } | undefined {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return undefined;
  let off = 2;
  while (off + 9 < buf.length) {
    if (buf[off] !== 0xff) {
      off++;
      continue;
    }
    let marker = buf[off + 1]!;
    // Skip fill bytes (0xFF padding).
    while (marker === 0xff && off + 1 < buf.length) {
      off++;
      marker = buf[off + 1]!;
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (off + 3 >= buf.length) break;
    const segLen = buf.readUInt16BE(off + 2);
    if (isSof) {
      if (off + 7 >= buf.length) break;
      return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
    }
    off += 2 + segLen;
  }
  return undefined;
}

/** Parse BMP width/height (little-endian DIB header). */
export function parseBmpDimensions(buf: Buffer): { width: number; height: number } | undefined {
  if (buf.length < 26 || buf.toString('ascii', 0, 2) !== 'BM') return undefined;
  return { width: buf.readUInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
}

/** Detect image format from magic bytes and extract dimensions where cheaply possible. */
export function imageMeta(buf: Buffer): ImageMeta {
  const png = parsePngDimensions(buf);
  if (png) return { format: 'png', ...png };
  const gif = parseGifDimensions(buf);
  if (gif) return { format: 'gif', ...gif };
  const jpg = parseJpegDimensions(buf);
  if (jpg) return { format: 'jpeg', ...jpg };
  const bmp = parseBmpDimensions(buf);
  if (bmp) return { format: 'bmp', ...bmp };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { format: 'webp' };
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === '%PDF') return { format: 'pdf' };
  if (buf.length >= 4 && (buf.toString('ascii', 4, 12).includes('ftyp') || buf.toString('ascii', 4, 8) === 'ftyp')) return { format: 'heic/avif?' };
  return { format: 'unknown' };
}

const MIME_BY_FORMAT: Record<string, string> = {
  png: 'image/png',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  bmp: 'image/bmp',
  webp: 'image/webp',
};

export const viewImage = defineTool<{ path: string }>({
  name: 'view_image',
  description:
    'Read a local image file (inside the workspace) and make it available to the model. If the active model ' +
    'is vision-capable, the image is attached so it can be seen directly; in all cases a metadata summary is ' +
    'returned — detected format, pixel dimensions (parsed from the file header) and byte size. Use this to ' +
    'inspect screenshots, diagrams or design mockups referenced during a task. Read-only; never throws.',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ path: str('Image file path (inside the workspace)') }, ['path']),
  async execute(a, ctx: ToolContext) {
    let abs: string;
    let rel: string;
    try {
      abs = resolvePath(ctx, a.path);
      assertAllowed(abs, { write: false });
      rel = toWorkspaceRelative(ctx.workdir, abs);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    if (!existsSync(abs)) return errorResult(`image not found: ${rel} — check the path`);
    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch (e) {
      return errorResult(`could not read ${rel}: ${errMsg(e)}`);
    }
    const meta = imageMeta(buf);
    const dims = meta.width && meta.height ? `${meta.width}x${meta.height}px` : 'unknown dimensions';
    const sizeKb = (buf.length / 1024).toFixed(1);
    const lines = [`Path:   ${rel}`, `Format: ${meta.format}`, `Size:   ${dims}, ${sizeKb} KB`];

    // Route to a vision model when the runtime exposes an attachment store: attach the image so a
    // vision-capable model sees it. If no store is available, fall back to metadata only.
    const store = ctx.services?.attachments;
    if (store && MIME_BY_FORMAT[meta.format]) {
      try {
        const name = rel.split('/').pop() || 'image';
        const att = await store.save(ctx.principal.userId, name, buf, MIME_BY_FORMAT[meta.format]);
        lines.push('', 'Attached for vision-capable models; a model without vision sees only the metadata above.');
        return { ...ok(`viewing ${rel}`, lines.join('\n')), attachments: [att] };
      } catch (e) {
        lines.push('', `(could not attach image for vision: ${errMsg(e)} — metadata only)`);
        return ok(`metadata for ${rel}`, lines.join('\n'));
      }
    }
    lines.push('', 'No attachment store / vision model attached — metadata only.');
    return ok(`metadata for ${rel}`, lines.join('\n'));
  },
});

// ===========================================================================
// db_query — SQL via sqlite3 / psql CLIs (pure helpers + the tool)
// ===========================================================================

export type DbBackend = 'sqlite' | 'postgres';

/** Choose the DB backend from the connection string form. */
export function detectDbBackend(connection: string): DbBackend {
  return /^postgres(ql)?:\/\//i.test(connection.trim()) ? 'postgres' : 'sqlite';
}

/** Strip a `sqlite:`/`file:` scheme prefix to the bare SQLite file path, preserving the path itself. */
export function sqlitePath(connection: string): string {
  const c = connection.trim();
  // Drop a scheme prefix and an optional `//` authority separator, keeping the remaining path intact
  // (so `sqlite:///tmp/x.db` → `/tmp/x.db`, `sqlite:rel.db` → `rel.db`, `/tmp/x.db` → unchanged).
  const m = /^(?:sqlite3?|file):(?:\/\/)?(.*)$/i.exec(c);
  return m ? m[1]! : c;
}

/** True if the SQL contains an obvious data/schema-mutating statement (conservative). */
export function isMutatingSql(sql: string): boolean {
  const stripped = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  return /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|MERGE|GRANT|REVOKE|VACUUM|ATTACH|DETACH|REINDEX|UPSERT|INTO\s+OUTFILE)\b/i.test(stripped);
}

/** Wrap a single bare SELECT in a row-limiting subquery; leave anything else unchanged. */
export function applyRowLimit(sql: string, limit?: number): string {
  if (!limit || limit <= 0) return sql;
  const trimmed = sql.trim().replace(/;\s*$/, '');
  if (trimmed.includes(';')) return sql; // multiple statements — don't rewrite
  if (!/^(select|with)\b/i.test(trimmed)) return sql;
  if (/\blimit\s+\d+/i.test(trimmed)) return sql; // already limited
  return `SELECT * FROM (${trimmed}) AS _mercury_q LIMIT ${Math.floor(limit)}`;
}

export const dbQuery = defineTool<{ connection: string; sql: string; read_only?: boolean; limit?: number }>({
  name: 'db_query',
  description:
    'Run a SQL query against a SQLite database (connection = file path or sqlite:… — uses the sqlite3 CLI) or ' +
    'PostgreSQL (connection = postgres://… or postgresql://… — uses the psql CLI). read_only defaults to true ' +
    'and REJECTS obvious mutating statements (INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/…); set ' +
    'read_only=false (requires approval) to allow writes. "limit" caps rows for a bare SELECT. Returns an ' +
    'ERROR (never throws) when the required CLI is not installed. No database driver is bundled.',
  toolset: 'database',
  risk: 'moderate',
  sensitive: true,
  hostAccess: true,
  untrustedOutput: true,
  needsApproval: (a) => (a.read_only === false ? `db_query write (read_only=false) on ${String(a.connection).slice(0, 60)}` : undefined),
  parameters: params(
    {
      connection: str('SQLite file path / sqlite:… , or postgres://… / postgresql://… connection string'),
      sql: str('SQL statement to execute'),
      read_only: { type: 'boolean', description: 'Reject mutating statements (default true)' },
      limit: num('Max rows to return for a bare SELECT'),
    },
    ['connection', 'sql'],
  ),
  async execute(a, ctx: ToolContext) {
    const connection = (a.connection ?? '').trim();
    const sql = (a.sql ?? '').trim();
    if (!connection) return ownErrorResult('db_query requires a connection (SQLite file path or postgres:// URL)');
    if (!sql) return ownErrorResult('db_query requires a non-empty sql statement');
    const readOnly = a.read_only !== false; // default true
    if (readOnly && isMutatingSql(sql)) {
      return ownErrorResult('read_only query rejected a mutating statement (INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/…) — set read_only=false to allow writes');
    }
    const backend = detectDbBackend(connection);
    const finalSql = readOnly ? applyRowLimit(sql, a.limit) : sql;
    const timeoutMs = 30_000;

    let argv: string[];
    let cli: string;
    if (backend === 'sqlite') {
      cli = 'sqlite3';
      const file = sqlitePath(connection);
      argv = ['sqlite3', '-header', '-column', '-batch', file, finalSql];
    } else {
      cli = 'psql';
      argv = ['psql', connection, '-v', 'ON_ERROR_STOP=1', '-P', 'pager=off', '-c', finalSql];
    }

    let r: CommandResult;
    try {
      r = await runArgv(argv, { cwd: ctx.workdir, timeoutMs });
    } catch (e) {
      return errorResult(`db_query failed to run ${cli}: ${errMsg(e)}`);
    }
    if (binaryMissing(r)) {
      return ownErrorResult(`the "${cli}" CLI is not installed/on PATH — install it to query ${backend} databases (Mercury bundles no DB driver)`);
    }
    if (r.timedOut) return ownErrorResult(`db_query timed out after ${timeoutMs / 1000}s`);
    if (r.exitCode !== 0) {
      const detail = (r.stderr || r.stdout).trim() || `${cli} exited ${r.exitCode}`;
      return errorResult(`db_query (${backend}) failed: ${limitOutput(detail, 2000)}`);
    }
    const body = limitOutput(r.stdout.trim() || '(no rows)');
    return ok(`${backend} query ok${readOnly ? ' (read-only)' : ' (write)'}`, body);
  },
});

// ===========================================================================
// package_info — public registry metadata (pure helpers + the tool)
// ===========================================================================

export type Ecosystem = 'npm' | 'pypi' | 'cargo';

export interface PackageInfo {
  ecosystem: Ecosystem;
  name: string;
  version: string;
  latest?: string;
  description?: string;
  deprecated?: string | boolean;
  license?: string;
  homepage?: string;
  repository?: string;
  recentVersions: string[];
}

/** Build the registry JSON URL for a package in a given ecosystem. */
export function registryUrl(ecosystem: Ecosystem, name: string): string {
  const enc = encodeURIComponent(name);
  switch (ecosystem) {
    case 'npm':
      // Scoped names (@scope/name) must keep the slash un-encoded for the npm registry.
      return `https://registry.npmjs.org/${name.startsWith('@') ? name.replace(/\//g, '%2f') : enc}`;
    case 'pypi':
      return `https://pypi.org/pypi/${enc}/json`;
    case 'cargo':
      return `https://crates.io/api/v1/crates/${enc}`;
  }
}

function normRepo(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return url.replace(/^git\+/, '').replace(/\.git$/, '');
}

/** Parse an npm registry document into normalised PackageInfo. */
export function parseNpm(data: unknown, requested?: string): PackageInfo {
  const d = data as {
    name?: string;
    'dist-tags'?: Record<string, string>;
    versions?: Record<string, { description?: string; license?: string | { type?: string }; homepage?: string; repository?: { url?: string } | string; deprecated?: string }>;
    description?: string;
    license?: string | { type?: string };
    homepage?: string;
    repository?: { url?: string } | string;
    time?: Record<string, string>;
  };
  const versions = d.versions ?? {};
  const latest = d['dist-tags']?.latest;
  const resolved = requested && versions[requested] ? requested : latest ?? Object.keys(versions).pop() ?? 'unknown';
  const vmeta = versions[resolved] ?? {};
  const lic = vmeta.license ?? d.license;
  const repo = vmeta.repository ?? d.repository;
  const recent = Object.keys(versions).slice(-10).reverse();
  return {
    ecosystem: 'npm',
    name: d.name ?? 'unknown',
    version: resolved,
    latest,
    description: vmeta.description ?? d.description,
    deprecated: vmeta.deprecated,
    license: typeof lic === 'string' ? lic : lic?.type,
    homepage: vmeta.homepage ?? d.homepage,
    repository: normRepo(typeof repo === 'string' ? repo : repo?.url),
    recentVersions: recent,
  };
}

/** Parse a PyPI JSON document into normalised PackageInfo. */
export function parsePypi(data: unknown, requested?: string): PackageInfo {
  const d = data as {
    info?: {
      name?: string;
      version?: string;
      summary?: string;
      license?: string;
      home_page?: string;
      project_urls?: Record<string, string>;
      yanked?: boolean;
    };
    releases?: Record<string, unknown[]>;
  };
  const info = d.info ?? {};
  const releases = d.releases ?? {};
  const latest = info.version;
  const resolved = requested && releases[requested] ? requested : latest ?? 'unknown';
  const urls = info.project_urls ?? {};
  const repo = urls.Repository ?? urls.Source ?? urls['Source Code'] ?? urls.Homepage;
  // Sort release keys loosely (string compare is good enough for a recent-list hint).
  const recent = Object.keys(releases).sort().slice(-10).reverse();
  return {
    ecosystem: 'pypi',
    name: info.name ?? 'unknown',
    version: resolved,
    latest,
    description: info.summary,
    deprecated: info.yanked,
    license: info.license || undefined,
    homepage: info.home_page || urls.Homepage,
    repository: normRepo(repo),
    recentVersions: recent,
  };
}

/** Parse a crates.io document into normalised PackageInfo. */
export function parseCargo(data: unknown, requested?: string): PackageInfo {
  const d = data as {
    crate?: { name?: string; description?: string; homepage?: string; repository?: string; max_stable_version?: string; newest_version?: string };
    versions?: Array<{ num?: string; license?: string; yanked?: boolean }>;
  };
  const crate = d.crate ?? {};
  const versions = d.versions ?? [];
  const latest = crate.max_stable_version ?? crate.newest_version;
  const match = requested ? versions.find((v) => v.num === requested) : undefined;
  const resolved = match?.num ?? latest ?? versions[0]?.num ?? 'unknown';
  const vmeta = match ?? versions.find((v) => v.num === resolved) ?? versions[0] ?? {};
  return {
    ecosystem: 'cargo',
    name: crate.name ?? 'unknown',
    version: resolved,
    latest,
    description: crate.description,
    deprecated: vmeta.yanked,
    license: vmeta.license,
    homepage: crate.homepage,
    repository: normRepo(crate.repository),
    recentVersions: versions.map((v) => v.num).filter((n): n is string => !!n).slice(0, 10),
  };
}

/** Parse a registry document for the given ecosystem. */
export function parseRegistry(ecosystem: Ecosystem, data: unknown, requested?: string): PackageInfo {
  if (ecosystem === 'npm') return parseNpm(data, requested);
  if (ecosystem === 'pypi') return parsePypi(data, requested);
  return parseCargo(data, requested);
}

/** Render a PackageInfo for the model. */
export function renderPackageInfo(p: PackageInfo): string {
  const dep = p.deprecated ? (typeof p.deprecated === 'string' ? `DEPRECATED: ${p.deprecated}` : 'DEPRECATED/yanked: yes') : '';
  return [
    `Ecosystem: ${p.ecosystem}`,
    `Package:   ${p.name}`,
    `Version:   ${p.version}${p.latest ? `  (latest: ${p.latest})` : ''}`,
    p.description ? `Summary:   ${p.description}` : '',
    p.license ? `License:   ${p.license}` : '',
    p.homepage ? `Homepage:  ${p.homepage}` : '',
    p.repository ? `Repo:      ${p.repository}` : '',
    dep,
    p.recentVersions.length ? `Recent:    ${p.recentVersions.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const packageInfo = defineTool<{ ecosystem: Ecosystem; name: string; version?: string }>({
  name: 'package_info',
  description:
    'Look up a package on a public registry: ecosystem=npm (registry.npmjs.org), pypi (pypi.org JSON API) or ' +
    'cargo (crates.io). Returns the latest or requested version, description, deprecation/yank flag, license, ' +
    'homepage/repository links and a short recent-version list. Dependency-free (built-in fetch); returns a ' +
    'clear ERROR when offline or when the package is unknown. Never throws.',
  toolset: 'docs',
  risk: 'safe',
  hostAccess: true,
  untrustedOutput: true,
  parameters: params(
    {
      ecosystem: strEnum(['npm', 'pypi', 'cargo'], 'Package registry'),
      name: str('Package/crate name'),
      version: str('Specific version (default: latest)'),
    },
    ['ecosystem', 'name'],
  ),
  async execute(a, _ctx) {
    const ecosystem = a.ecosystem;
    const name = (a.name ?? '').trim();
    if (!['npm', 'pypi', 'cargo'].includes(ecosystem)) return ownErrorResult('ecosystem must be one of: npm, pypi, cargo');
    if (!name) return ownErrorResult('package_info requires a package name');
    const requested = a.version?.trim() || undefined;
    let res: Response;
    try {
      res = await fetch(registryUrl(ecosystem, name), { headers: { Accept: 'application/json', 'User-Agent': 'mercury-agent' } });
    } catch (e) {
      const msg = errMsg(e);
      if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|network|getaddrinfo|timed? ?out/i.test(msg)) {
        return errorResult(`could not reach the ${ecosystem} registry (offline?): ${msg}`);
      }
      return errorResult(`package_info failed: ${msg}`);
    }
    if (res.status === 404) return ownErrorResult(`package "${name}" not found on the ${ecosystem} registry`);
    if (!res.ok) return ownErrorResult(`${ecosystem} registry returned HTTP ${res.status}`);
    let data: unknown;
    try {
      data = await res.json();
    } catch (e) {
      return errorResult(`could not parse ${ecosystem} registry response: ${errMsg(e)}`);
    }
    let info: PackageInfo;
    try {
      info = parseRegistry(ecosystem, data, requested);
    } catch (e) {
      return errorResult(`could not read ${ecosystem} metadata for ${name}: ${errMsg(e)}`);
    }
    return ok(`package ${info.name}@${info.version}`, limitOutput(renderPackageInfo(info)));
  },
});

export const domainTools: AnyTool[] = [viewImage, dbQuery, packageInfo];
