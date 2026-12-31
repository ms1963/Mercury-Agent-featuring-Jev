/** Makes the changes a command does to the files of a folder part of the checkpoint and the undo data of the run. */
import type { FileChange, ToolContext } from '@mercury/core';
import { watchFolder } from '../coding/index.js';
import { isProtected, walk } from './files.js';

function* listed(dir: string, max: number): Generator<string> {
  for (const f of walk(dir, max)) if (!isProtected(f)) yield f;
}

/**
 * Run `work` and find out which files of the folder it changed. Without a folder, or when the folder is above
 * the limits of `tools.codeMode.shellUndo`, it just runs. What changed before a failure or a stop is kept too.
 */
export async function undoable<T>(ctx: ToolContext, label: string, work: () => Promise<T>): Promise<{ result: T; fileChanges?: FileChange[] }> {
  const { config, checkpoints } = ctx.services;
  const { enabled, ...limits } = config.tools.codeMode.shellUndo;
  const { runId, folder, sessionId, root } = ctx;
  const changed = enabled && folder && runId ? await watchFolder(config.dataDir, folder.dir, listed, limits).catch(() => undefined) : undefined;
  if (!changed || !runId) return { result: await work() };
  let fileChanges: FileChange[] = [];
  let result: T;
  try {
    result = await work();
  } finally {
    fileChanges = await changed().catch(() => []);
    if (fileChanges.length) checkpoints.keep(runId, fileChanges, label, sessionId, root);
  }
  return { result, ...(fileChanges.length ? { fileChanges } : {}) };
}
