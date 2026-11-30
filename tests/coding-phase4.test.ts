/**
 * Coding-agent Phase 4 domain tools: view_image, notebook_edit/notebook_run, db_query, package_info,
 * plus the http_request localhost default.
 *
 * Pure-unit tests for the image header parsers, SQL read-only/limit helpers, notebook cell ops, the
 * registry URL builders + document parsers, and the loopback detector; end-to-end tests of view_image,
 * notebook_edit (read-before-write), db_query (read-only rejection + CLI availability), http_request
 * against a tiny in-process loopback server, and the permission classification of the new tools.
 * No network is required (registry parsing uses stubbed documents; the only live socket is loopback).
 */
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  clearAll,
  // pure helpers
  parsePngDimensions,
  parseJpegDimensions,
  parseGifDimensions,
  parseBmpDimensions,
  imageMeta,
  isMutatingSql,
  detectDbBackend,
  sqlitePath,
  applyRowLimit,
  registryUrl,
  parseNpm,
  parsePypi,
  parseCargo,
  parseRegistry,
  renderPackageInfo,
  applyNotebookCellOp,
  toSourceLines,
  sourceToString,
  isLoopbackUrl,
  type Notebook,
} from '@mercury/tools';
import { classifyPermission } from '@mercury/core';
import type { AnyTool, ToolContext, ToolResult } from '@mercury/core';
import { makeMercury } from './helpers.js';

function asResult(r: string | ToolResult): ToolResult {
  return typeof r === 'string' ? { content: r } : r;
}
function body(r: string | ToolResult): string {
  return String(asResult(r).content);
}
function isError(r: string | ToolResult): boolean {
  return asResult(r).isError === true;
}
function has(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// ===========================================================================
// Image header parsers (pure)
// ===========================================================================
describe('image header parsers', () => {
  it('parses a PNG IHDR', () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0x20, 0, 0, 0, 0x10]);
    expect(parsePngDimensions(buf)).toEqual({ width: 32, height: 16 });
    expect(imageMeta(buf)).toEqual({ format: 'png', width: 32, height: 16 });
  });
  it('rejects a non-PNG buffer', () => {
    expect(parsePngDimensions(Buffer.from([1, 2, 3, 4]))).toBeUndefined();
  });
  it('parses a JPEG SOF0', () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0, 0, 0, 0, 0]);
    expect(parseJpegDimensions(buf)).toEqual({ width: 32, height: 16 });
    expect(imageMeta(buf).format).toBe('jpeg');
  });
  it('parses a GIF logical screen', () => {
    const buf = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x0a, 0x00, 0x14, 0x00]);
    expect(parseGifDimensions(buf)).toEqual({ width: 10, height: 20 });
    expect(imageMeta(buf).format).toBe('gif');
  });
  it('parses a BMP header', () => {
    const buf = Buffer.alloc(26);
    buf.write('BM', 0, 'ascii');
    buf.writeUInt32LE(40, 18);
    buf.writeInt32LE(-30, 22); // negative height (top-down) → abs
    expect(parseBmpDimensions(buf)).toEqual({ width: 40, height: 30 });
  });
  it('detects webp without dimensions and unknown otherwise', () => {
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
    expect(imageMeta(webp)).toEqual({ format: 'webp' });
    expect(imageMeta(Buffer.from('not an image at all')).format).toBe('unknown');
  });
});

// ===========================================================================
// db_query SQL helpers (pure)
// ===========================================================================
describe('db_query SQL helpers', () => {
  it('detects the backend from the connection string', () => {
    expect(detectDbBackend('postgres://u@h/db')).toBe('postgres');
    expect(detectDbBackend('postgresql://u@h/db')).toBe('postgres');
    expect(detectDbBackend('/tmp/app.db')).toBe('sqlite');
    expect(detectDbBackend('sqlite:/tmp/app.db')).toBe('sqlite');
  });
  it('strips a sqlite scheme while preserving the path', () => {
    expect(sqlitePath('sqlite:///tmp/x.db')).toBe('/tmp/x.db');
    expect(sqlitePath('sqlite:rel.db')).toBe('rel.db');
    expect(sqlitePath('/tmp/x.db')).toBe('/tmp/x.db');
    expect(sqlitePath('file:///data/app.sqlite')).toBe('/data/app.sqlite');
  });
  it('flags mutating statements only', () => {
    expect(isMutatingSql('SELECT * FROM t')).toBe(false);
    expect(isMutatingSql('WITH x AS (SELECT 1) SELECT * FROM x')).toBe(false);
    expect(isMutatingSql('select 1 -- drop table t')).toBe(false);
    expect(isMutatingSql('DROP TABLE t')).toBe(true);
    expect(isMutatingSql('insert into t values(1)')).toBe(true);
    expect(isMutatingSql('UPDATE t SET a=1')).toBe(true);
    expect(isMutatingSql('TRUNCATE t')).toBe(true);
  });
  it('wraps a bare SELECT with a row limit, leaving others unchanged', () => {
    expect(applyRowLimit('SELECT * FROM t', 5)).toBe('SELECT * FROM (SELECT * FROM t) AS _mercury_q LIMIT 5');
    expect(applyRowLimit('SELECT * FROM t LIMIT 3', 5)).toBe('SELECT * FROM t LIMIT 3');
    expect(applyRowLimit('SELECT a; SELECT b', 5)).toBe('SELECT a; SELECT b');
    expect(applyRowLimit('UPDATE t SET a=1', 5)).toBe('UPDATE t SET a=1');
    expect(applyRowLimit('SELECT 1')).toBe('SELECT 1');
  });
});

// ===========================================================================
// notebook cell ops (pure)
// ===========================================================================
function fixtureNotebook(): Notebook {
  return {
    cells: [
      { cell_type: 'markdown', source: ['# Title\n'], metadata: { tag: 'intro' } },
      { cell_type: 'code', source: ['print(1)\n'], metadata: {}, outputs: [{ output_type: 'stream', text: ['1\n'] }], execution_count: 1 },
    ],
    metadata: { kernelspec: { name: 'python3' } },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

describe('toSourceLines / sourceToString', () => {
  it('round-trips multi-line source', () => {
    expect(toSourceLines('a\nb')).toEqual(['a\n', 'b']);
    expect(toSourceLines('a\n')).toEqual(['a\n']);
    expect(toSourceLines('')).toEqual([]);
    expect(sourceToString(['a\n', 'b'])).toBe('a\nb');
    expect(sourceToString('x')).toBe('x');
  });
});

describe('applyNotebookCellOp', () => {
  it('replaces a cell source and clears code outputs, preserving metadata', () => {
    const nb = fixtureNotebook();
    const { summary } = applyNotebookCellOp(nb, { cell_index: 1, action: 'replace', source: 'print(2)\n' });
    expect(summary).toContain('replaced cell 1');
    expect(sourceToString(nb.cells[1]!.source)).toBe('print(2)\n');
    expect(nb.cells[1]!.outputs).toEqual([]);
    expect(nb.cells[1]!.execution_count).toBeNull();
    expect(nb.cells[0]!.metadata).toEqual({ tag: 'intro' }); // untouched
  });
  it('inserts a new code cell and shifts the rest', () => {
    const nb = fixtureNotebook();
    applyNotebookCellOp(nb, { cell_index: 0, action: 'insert', source: 'x=1', cell_type: 'code' });
    expect(nb.cells).toHaveLength(3);
    expect(nb.cells[0]!.cell_type).toBe('code');
    expect(nb.cells[0]!.outputs).toEqual([]);
    expect(nb.cells[1]!.cell_type).toBe('markdown');
  });
  it('deletes a cell', () => {
    const nb = fixtureNotebook();
    applyNotebookCellOp(nb, { cell_index: 0, action: 'delete' });
    expect(nb.cells).toHaveLength(1);
    expect(nb.cells[0]!.cell_type).toBe('code');
  });
  it('changing a code cell to markdown drops code-only fields', () => {
    const nb = fixtureNotebook();
    applyNotebookCellOp(nb, { cell_index: 1, action: 'replace', cell_type: 'markdown' });
    expect(nb.cells[1]!.cell_type).toBe('markdown');
    expect(nb.cells[1]!.outputs).toBeUndefined();
    expect(nb.cells[1]!.execution_count).toBeUndefined();
  });
  it('throws on an out-of-range index and on an empty replace', () => {
    expect(() => applyNotebookCellOp(fixtureNotebook(), { cell_index: 9, action: 'delete' })).toThrow(/out of range/);
    expect(() => applyNotebookCellOp(fixtureNotebook(), { cell_index: 0, action: 'replace' })).toThrow(/requires/);
    expect(() => applyNotebookCellOp(fixtureNotebook(), { cell_index: 9, action: 'insert' })).toThrow(/past the end/);
  });
});

// ===========================================================================
// package_info registry helpers (pure, stubbed documents)
// ===========================================================================
describe('registryUrl', () => {
  it('builds per-ecosystem URLs', () => {
    expect(registryUrl('npm', 'left-pad')).toBe('https://registry.npmjs.org/left-pad');
    expect(registryUrl('npm', '@scope/pkg')).toBe('https://registry.npmjs.org/@scope%2fpkg');
    expect(registryUrl('pypi', 'requests')).toBe('https://pypi.org/pypi/requests/json');
    expect(registryUrl('cargo', 'serde')).toBe('https://crates.io/api/v1/crates/serde');
  });
});

describe('registry document parsers', () => {
  it('parses an npm document', () => {
    const p = parseNpm({
      name: 'demo',
      'dist-tags': { latest: '1.3.0' },
      versions: { '1.0.0': {}, '1.3.0': { description: 'pad', license: 'MIT', homepage: 'https://h', repository: { url: 'git+https://github.com/x/y.git' } } },
      description: 'top-level',
    });
    expect(p).toMatchObject({ ecosystem: 'npm', name: 'demo', version: '1.3.0', latest: '1.3.0', license: 'MIT', repository: 'https://github.com/x/y' });
    expect(p.recentVersions).toContain('1.3.0');
  });
  it('parses a pypi document and yank flag', () => {
    const p = parsePypi({
      info: { name: 'requests', version: '2.31.0', summary: 'HTTP', license: 'Apache-2.0', project_urls: { Repository: 'https://github.com/psf/requests' }, yanked: false },
      releases: { '2.30.0': [], '2.31.0': [] },
    });
    expect(p).toMatchObject({ ecosystem: 'pypi', name: 'requests', version: '2.31.0', license: 'Apache-2.0', repository: 'https://github.com/psf/requests' });
  });
  it('parses a cargo document', () => {
    const p = parseCargo({
      crate: { name: 'serde', description: 'ser/de', max_stable_version: '1.0.1', repository: 'https://github.com/serde-rs/serde' },
      versions: [{ num: '1.0.1', license: 'MIT OR Apache-2.0', yanked: false }, { num: '1.0.0' }],
    });
    expect(p).toMatchObject({ ecosystem: 'cargo', name: 'serde', version: '1.0.1', license: 'MIT OR Apache-2.0' });
    expect(p.recentVersions).toEqual(['1.0.1', '1.0.0']);
  });
  it('dispatches via parseRegistry and renders', () => {
    const p = parseRegistry('npm', { name: 'd', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { deprecated: 'use e' } } });
    const text = renderPackageInfo(p);
    expect(text).toContain('Ecosystem: npm');
    expect(text).toContain('DEPRECATED: use e');
  });
});

// ===========================================================================
// isLoopbackUrl (pure)
// ===========================================================================
describe('isLoopbackUrl', () => {
  it('matches only literal loopback hosts', () => {
    expect(isLoopbackUrl('http://localhost:3000/health')).toBe(true);
    expect(isLoopbackUrl('http://127.0.0.1:8080')).toBe(true);
    expect(isLoopbackUrl('http://127.5.5.5')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:9000')).toBe(true);
    expect(isLoopbackUrl('http://app.localhost/')).toBe(true);
    expect(isLoopbackUrl('https://example.com')).toBe(false);
    expect(isLoopbackUrl('http://192.168.1.10')).toBe(false);
    expect(isLoopbackUrl('not a url')).toBe(false);
  });
});

// ===========================================================================
// Tool registration + permission classification
// ===========================================================================
const viewImageTool = BUILTIN_TOOLS.find((t) => t.name === 'view_image') as AnyTool;
const notebookEditTool = BUILTIN_TOOLS.find((t) => t.name === 'notebook_edit') as AnyTool;
const notebookRunTool = BUILTIN_TOOLS.find((t) => t.name === 'notebook_run') as AnyTool;
const dbQueryTool = BUILTIN_TOOLS.find((t) => t.name === 'db_query') as AnyTool;
const packageInfoTool = BUILTIN_TOOLS.find((t) => t.name === 'package_info') as AnyTool;
const httpRequestTool = BUILTIN_TOOLS.find((t) => t.name === 'http_request') as AnyTool;
const readTool = BUILTIN_TOOLS.find((t) => t.name === 'read_file') as AnyTool;

describe('Phase-4 tools are registered', () => {
  it('exposes the five new tools', () => {
    for (const t of [viewImageTool, notebookEditTool, notebookRunTool, dbQueryTool, packageInfoTool]) expect(t).toBeTruthy();
  });
});

describe('permission classification', () => {
  const info = (t: AnyTool) => ({ name: t.name, toolset: t.toolset, risk: t.risk, hostAccess: t.hostAccess, sensitive: t.sensitive });
  it('view_image and package_info are allowed in plan mode', () => {
    expect(classifyPermission('plan', info(viewImageTool)).decision).toBe('allow');
    expect(classifyPermission('plan', info(packageInfoTool)).decision).toBe('allow');
  });
  it('db_query / notebook tools are NOT allowed in plan mode', () => {
    expect(classifyPermission('plan', info(dbQueryTool)).decision).toBe('deny');
    expect(classifyPermission('plan', info(notebookEditTool)).decision).toBe('deny');
    expect(classifyPermission('plan', info(notebookRunTool)).decision).toBe('deny');
  });
  it('mutating/exec tools declare approval needs', () => {
    expect(dbQueryTool.needsApproval?.({ connection: 'x', sql: 'DELETE FROM t', read_only: false } as never, {} as never)).toBeTruthy();
    expect(dbQueryTool.needsApproval?.({ connection: 'x', sql: 'SELECT 1' } as never, {} as never)).toBeUndefined();
    expect(notebookRunTool.needsApproval?.({ path: 'n.ipynb' } as never, {} as never)).toBeTruthy();
  });
});

// ===========================================================================
// End-to-end against a real jail
// ===========================================================================
describe('Phase-4 tools (end-to-end)', () => {
  let env: Awaited<ReturnType<typeof makeMercury>>;
  let workdir: string;
  let seq = 0;

  function ctxFor(): ToolContext {
    return {
      principal: { userId: 'u1', role: 'user' },
      platform: 'test',
      workdir,
      depth: 0,
      sessionId: `s${seq}`,
      runId: `r${seq}`,
      services: env.m.services,
      emit() {},
      async requestApproval() {
        return true;
      },
    } as unknown as ToolContext;
  }

  beforeAll(async () => {
    env = await makeMercury();
    workdir = join(env.dir, 'workspace');
    mkdirSync(workdir, { recursive: true });
  });
  afterAll(async () => {
    await env.close();
  });
  beforeEach(() => {
    clearAll();
    seq++;
  });

  it('view_image returns format + dimensions for a PNG', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0x04, 0, 0, 0, 0x03]);
    writeFileSync(join(workdir, 'pic.png'), png);
    const r = asResult(await viewImageTool.execute({ path: 'pic.png' }, ctxFor()));
    expect(isError(r)).toBe(false);
    expect(body(r)).toContain('Format: png');
    expect(body(r)).toContain('4x3px');
  });
  it('view_image errors cleanly on a missing file', async () => {
    const r = asResult(await viewImageTool.execute({ path: 'nope.png' }, ctxFor()));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/not found/);
  });

  it('notebook_edit enforces read-before-write then edits a cell', async () => {
    const p = join(workdir, 'nb.ipynb');
    writeFileSync(p, JSON.stringify(fixtureNotebook(), null, 1) + '\n');
    const ctx = ctxFor();
    // No prior read → guard rejects.
    const blocked = asResult(await notebookEditTool.execute({ path: 'nb.ipynb', cell_index: 1, action: 'replace', source: 'print(99)\n' }, ctx));
    expect(isError(blocked)).toBe(true);
    expect(body(blocked)).toMatch(/read it first|not read/);
    // Read, then edit.
    await readTool.execute({ path: 'nb.ipynb' }, ctx);
    const ok = asResult(await notebookEditTool.execute({ path: 'nb.ipynb', cell_index: 1, action: 'replace', source: 'print(99)\n' }, ctx));
    expect(isError(ok)).toBe(false);
    const nb = JSON.parse(readFileSync(p, 'utf8')) as Notebook;
    expect(sourceToString(nb.cells[1]!.source)).toBe('print(99)\n');
    expect(nb.nbformat).toBe(4);
  });
  it('notebook_edit rejects a non-ipynb path', async () => {
    const p = join(workdir, 'notnb.txt');
    writeFileSync(p, 'hi');
    const ctx = ctxFor();
    await readTool.execute({ path: 'notnb.txt' }, ctx);
    const r = asResult(await notebookEditTool.execute({ path: 'notnb.txt', cell_index: 0, action: 'delete' }, ctx));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/\.ipynb/);
  });

  it('db_query rejects a mutating statement when read-only', async () => {
    const r = asResult(await dbQueryTool.execute({ connection: join(workdir, 'app.db'), sql: 'DROP TABLE users' }, ctxFor()));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/read_only|mutating/i);
  });
  it('db_query reports a missing sqlite3 CLI, or runs a real query when present', async () => {
    const r = asResult(await dbQueryTool.execute({ connection: join(workdir, 'app.db'), sql: 'SELECT 1 AS n', limit: 10 }, ctxFor()));
    if (has('sqlite3')) {
      expect(isError(r)).toBe(false);
      expect(body(r)).toMatch(/\bn\b|1/);
    } else {
      expect(isError(r)).toBe(true);
      expect(body(r)).toMatch(/sqlite3.*not installed/i);
    }
  });

  it('notebook_run reports a missing jupyter CLI (when jupyter is absent)', async () => {
    const p = join(workdir, 'run.ipynb');
    writeFileSync(p, JSON.stringify(fixtureNotebook(), null, 1) + '\n');
    if (has('jupyter')) return; // skip the live-execution path in environments that have jupyter
    const r = asResult(await notebookRunTool.execute({ path: 'run.ipynb' }, ctxFor()));
    expect(isError(r)).toBe(true);
    expect(body(r)).toMatch(/jupyter.*not installed/i);
  });

  it('http_request reaches a loopback dev server by default', async () => {
    const server: Server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('pong');
    });
    const port: number = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    try {
      const r = asResult(await httpRequestTool.execute({ url: `http://127.0.0.1:${port}/ping` }, ctxFor()));
      expect(isError(r)).toBe(false);
      expect(body(r)).toContain('pong');
      expect(body(r)).toContain('HTTP 200');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
