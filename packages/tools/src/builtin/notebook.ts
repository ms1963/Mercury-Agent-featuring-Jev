/**
 * Jupyter notebook tools (toolset "notebook", Phase 4 §9). Dependency-free:
 *
 *  - notebook_edit   replace | insert | delete a cell in a .ipynb file. The notebook JSON is parsed with
 *                    node:fs, the cell op is applied while PRESERVING unrelated cells, their metadata, and
 *                    the top-level nbformat/metadata, then written back. Enforces the read-before-write
 *                    guard + path policy + a checkpoint (like multi_edit). MUTATING → out of plan mode.
 *  - notebook_run    execute a notebook (or one cell) via `jupyter nbconvert --execute --to notebook` if
 *                    jupyter is on PATH; returns the resulting cell outputs (truncated). Clear ERROR if
 *                    jupyter is unavailable. Executes code → requires approval; out of plan mode.
 *
 * Dependency-free: Node built-ins + shelling out to the project's own `jupyter` (no jupyter libs bundled).
 */
import { existsSync } from 'node:fs';
import { defineTool, readSafely, writeSafely, type AnyTool, type ToolContext } from '@mercury/core';
import type { CommandResult } from '../terminal/backends.js';
import { prepareMargin, runInPlace } from '../terminal/place.js';
import { num, params, resolvePath, snapshot, str, strEnum } from '../util.js';
import { assertAllowed, toWorkspaceRelative, assertReadBeforeWrite, recordWrite, limitOutput, ok, errorResult, ownErrorResult } from '../coding/index.js';

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function binaryMissing(r: CommandResult): boolean {
  // On a missing binary, spawn emits an 'error' event (appended to stderr as "...ENOENT") and then
  // 'close' — the close code may be null or non-null across Node versions, so key off the stderr.
  return /spawn\b.*ENOENT|ENOENT|command not found|: not found/i.test(r.stderr);
}

export type NotebookAction = 'replace' | 'insert' | 'delete';
export type CellType = 'code' | 'markdown' | 'raw';

export interface NotebookCell {
  cell_type: string;
  source: string | string[];
  metadata?: Record<string, unknown>;
  outputs?: unknown[];
  execution_count?: number | null;
  [k: string]: unknown;
}

export interface Notebook {
  cells: NotebookCell[];
  metadata?: Record<string, unknown>;
  nbformat?: number;
  nbformat_minor?: number;
  [k: string]: unknown;
}

/** Split a source string into the nbformat line-list convention (each line keeps its trailing \n). */
export function toSourceLines(src: string): string[] {
  if (src === '') return [];
  const parts = src.split('\n');
  return parts.map((line, i) => (i < parts.length - 1 ? `${line}\n` : line)).filter((_, i, arr) => !(i === arr.length - 1 && arr[i] === ''));
}

/** Join an nbformat source (string or list) back to a single string. */
export function sourceToString(source: string | string[] | undefined): string {
  if (source == null) return '';
  return Array.isArray(source) ? source.join('') : source;
}

/** Build a fresh cell of the given type, preserving nbformat rules (code cells carry outputs). */
function newCell(cellType: CellType, source: string): NotebookCell {
  const cell: NotebookCell = { cell_type: cellType, metadata: {}, source: toSourceLines(source) };
  if (cellType === 'code') {
    cell.outputs = [];
    cell.execution_count = null;
  }
  return cell;
}

/**
 * Apply a single cell operation to a parsed notebook, returning the MODIFIED notebook and a summary.
 * Pure (does not touch disk). Throws Error on an out-of-range index or invalid arguments.
 */
export function applyNotebookCellOp(
  nb: Notebook,
  op: { cell_index: number; action: NotebookAction; source?: string; cell_type?: CellType },
): { nb: Notebook; summary: string } {
  if (!nb || !Array.isArray(nb.cells)) throw new Error('not a valid notebook (missing "cells" array)');
  const cells = nb.cells;
  const idx = op.cell_index;
  if (!Number.isInteger(idx) || idx < 0) throw new Error(`cell_index must be a non-negative integer (got ${idx})`);

  if (op.action === 'insert') {
    if (idx > cells.length) throw new Error(`cell_index ${idx} is past the end (notebook has ${cells.length} cells); insert allows 0..${cells.length}`);
    const type = op.cell_type ?? 'code';
    cells.splice(idx, 0, newCell(type, op.source ?? ''));
    return { nb, summary: `inserted ${type} cell at index ${idx} (now ${cells.length} cells)` };
  }

  if (idx >= cells.length) throw new Error(`cell_index ${idx} out of range (notebook has ${cells.length} cells)`);

  if (op.action === 'delete') {
    const removed = cells.splice(idx, 1)[0]!;
    return { nb, summary: `deleted ${removed.cell_type} cell at index ${idx} (now ${cells.length} cells)` };
  }

  if (op.action === 'replace') {
    const cell = cells[idx]!;
    const changes: string[] = [];
    if (op.cell_type && op.cell_type !== cell.cell_type) {
      cell.cell_type = op.cell_type;
      if (op.cell_type === 'code') {
        if (!Array.isArray(cell.outputs)) cell.outputs = [];
        if (cell.execution_count === undefined) cell.execution_count = null;
      } else {
        // markdown/raw cells must NOT carry code-only fields.
        delete cell.outputs;
        delete cell.execution_count;
      }
      changes.push(`type→${op.cell_type}`);
    }
    if (op.source !== undefined) {
      cell.source = toSourceLines(op.source);
      // Editing a code cell invalidates its previous run.
      if (cell.cell_type === 'code') {
        cell.outputs = [];
        cell.execution_count = null;
      }
      changes.push('source');
    }
    if (!changes.length) throw new Error('replace requires "source" and/or "cell_type"');
    return { nb, summary: `replaced cell ${idx} (${changes.join(', ')})` };
  }

  throw new Error(`unknown action "${op.action}" (use replace | insert | delete)`);
}

export const notebookEdit = defineTool<{ path: string; cell_index: number; action: NotebookAction; source?: string; cell_type?: CellType }>({
  name: 'notebook_edit',
  description:
    'Edit a Jupyter notebook (.ipynb) cell. action=replace changes a cell\'s source and/or cell_type; ' +
    'insert adds a new cell at cell_index (shifting the rest); delete removes the cell at cell_index. The ' +
    'notebook JSON is parsed and only the targeted cell changes — all other cells, their metadata and the ' +
    'notebook nbformat/metadata are preserved. Requires the file to have been read first (read-before-write ' +
    'guard); the previous content is checkpointed. Returns OK/ERROR; never throws.',
  toolset: 'notebook',
  risk: 'moderate',
  sensitive: true,
  parameters: params(
    {
      path: str('Notebook (.ipynb) path'),
      cell_index: num('Zero-based cell index (for insert, the position to insert at)'),
      action: strEnum(['replace', 'insert', 'delete'], 'Cell operation'),
      source: str('New cell source (replace/insert)'),
      cell_type: strEnum(['code', 'markdown', 'raw'], 'Cell type (replace/insert; default code on insert)'),
    },
    ['path', 'cell_index', 'action'],
  ),
  async execute(a, ctx: ToolContext) {
    let abs: string;
    let rel: string;
    try {
      abs = resolvePath(ctx, a.path);
      assertAllowed(abs, { write: true });
      rel = toWorkspaceRelative(ctx.workdir, abs);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    if (!existsSync(abs)) return errorResult(`notebook not found: ${rel} — create it first, or check the path`);
    if (!/\.ipynb$/i.test(abs)) return errorResult(`not a .ipynb file: ${rel}`);
    try {
      assertReadBeforeWrite(ctx, abs);
    } catch (e) {
      return errorResult(`${errMsg(e)} (${rel})`);
    }

    let nb: Notebook;
    try {
      nb = JSON.parse(readSafely(abs).toString('utf8')) as Notebook;
    } catch (e) {
      return errorResult(`could not parse notebook JSON (${rel}): ${errMsg(e)}`);
    }

    let result: { nb: Notebook; summary: string };
    try {
      result = applyNotebookCellOp(nb, { cell_index: a.cell_index, action: a.action, source: a.source, cell_type: a.cell_type });
    } catch (e) {
      return errorResult(errMsg(e));
    }

    try {
      snapshot(ctx, abs, `notebook_edit ${a.path}`);
      // Preserve a trailing newline (Jupyter writes one) and 1-space indentation like nbformat.
      writeSafely(abs, JSON.stringify(result.nb, null, 1) + '\n');
      recordWrite(ctx, abs);
    } catch (e) {
      return errorResult(`could not write notebook (${rel}): ${errMsg(e)}`);
    }
    return ok(`${result.summary} in ${rel}`);
  },
});

/** Time for a whole notebook: twenty times the limit of one cell, at most ten minutes. */
const notebookMs = (perCell: number): number => Math.min(perCell * 1000 * 20, 600_000);

export const notebookRun = defineTool<{ path: string; cell_index?: number; timeout_s?: number }>({
  name: 'notebook_run',
  description:
    'Execute a Jupyter notebook via `jupyter nbconvert --execute` (runs its code), writing results back in ' +
    'place, and return a summary of cell outputs (truncated). Optionally target a single cell with ' +
    'cell_index. Returns a clear ERROR (never throws) if jupyter is not installed. Executes arbitrary code — ' +
    'requires approval and is excluded from read-only plan mode.',
  toolset: 'notebook',
  risk: 'dangerous',
  sensitive: true,
  hostAccess: true,
  untrustedOutput: true,
  timeoutFor: (a, ctx) => notebookMs(Math.max(1, a.timeout_s ?? 60)) + 15_000 + prepareMargin(ctx),
  needsApproval: (a) => `execute notebook ${a.path}${a.cell_index != null ? ` (cell ${a.cell_index})` : ''}`,
  parameters: params(
    {
      path: str('Notebook (.ipynb) path'),
      cell_index: num('Execute only this cell (default: whole notebook)'),
      timeout_s: num('Per-cell execution timeout in seconds (default 60)'),
    },
    ['path'],
  ),
  async execute(a, ctx: ToolContext) {
    let abs: string;
    let rel: string;
    try {
      abs = resolvePath(ctx, a.path);
      assertAllowed(abs, { write: true });
      rel = toWorkspaceRelative(ctx.workdir, abs);
    } catch (e) {
      return errorResult(errMsg(e));
    }
    if (!existsSync(abs)) return ownErrorResult(`notebook not found: ${rel} — check the path`);
    if (!/\.ipynb$/i.test(abs)) return ownErrorResult(`not a .ipynb file: ${rel}`);

    const perCell = Math.max(1, a.timeout_s ?? 60);
    const argv = [
      'jupyter',
      'nbconvert',
      '--to',
      'notebook',
      '--execute',
      '--inplace',
      `--ExecutePreprocessor.timeout=${perCell}`,
      abs,
    ];
    // nbconvert executes the whole notebook; when cell_index is given we still run all cells (so
    // dependencies resolve) and surface only the requested cell's outputs in the summary below.

    let r: CommandResult;
    try {
      // Allow generous wall-clock time: per-cell timeout * a cushion, capped.
      r = await runInPlace(ctx, argv, { cwd: ctx.workdir, timeoutMs: notebookMs(perCell), runsCode: true });
    } catch (e) {
      return errorResult(`notebook_run failed to start jupyter: ${errMsg(e)}`);
    }
    if (binaryMissing(r)) {
      return ownErrorResult('the "jupyter" CLI is not installed/on PATH — install Jupyter (pip install jupyter nbconvert) to run notebooks');
    }
    if (r.timedOut) return ownErrorResult(`notebook_run timed out (per-cell timeout ${perCell}s) — raise timeout_s or reduce work`);
    if (r.exitCode !== 0) {
      const detail = (r.stderr || r.stdout).trim() || `jupyter exited ${r.exitCode}`;
      return errorResult(`notebook execution failed: ${limitOutput(detail, 4000)}`);
    }

    // Re-read the executed notebook and summarise outputs.
    let outputsSummary = '';
    try {
      const nb = JSON.parse(readSafely(abs).toString('utf8')) as Notebook;
      const parts: string[] = [];
      nb.cells.forEach((cell, i) => {
        if (cell.cell_type !== 'code') return;
        if (a.cell_index != null && i !== a.cell_index) return;
        const outs = Array.isArray(cell.outputs) ? cell.outputs : [];
        for (const out of outs as Array<Record<string, unknown>>) {
          const text =
            typeof out.text !== 'undefined'
              ? sourceToString(out.text as string | string[])
              : out.data && (out.data as Record<string, unknown>)['text/plain']
                ? sourceToString((out.data as Record<string, unknown>)['text/plain'] as string | string[])
                : out.output_type === 'error'
                  ? `${String(out.ename)}: ${String(out.evalue)}`
                  : '';
          if (text) parts.push(`[cell ${i}] ${text.trim()}`);
        }
      });
      outputsSummary = parts.join('\n') || '(no textual cell outputs)';
    } catch (e) {
      outputsSummary = `(executed, but could not re-read outputs: ${errMsg(e)})`;
    }
    return ok(`executed ${rel}${a.cell_index != null ? ` (cell ${a.cell_index})` : ''}`, limitOutput(outputsSummary));
  },
});

export const notebookTools: AnyTool[] = [notebookEdit, notebookRun];
