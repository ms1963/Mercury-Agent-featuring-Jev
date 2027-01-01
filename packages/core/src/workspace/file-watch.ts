/**
 * Notices changed files by looking at them every second.
 *
 * The notification service of the operating system (fs.watch) is not used: it cannot watch a folder that
 * does not exist yet, says nothing about many network drives and container mounts, and on Linux needs one
 * entry per subfolder. A look costs one `stat` per file.
 */
import { statSync } from 'node:fs';

/** Changes when the file is written, replaced, created or deleted. '-' while there is no such file. */
export function fileMark(file: string): string {
  try {
    const s = statSync(file);
    return `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    return '-';
  }
}

export interface FileWatch {
  /** What is on disk now, as one text. */
  look: () => string;
  /** The text of the state that is loaded. `changed` has to bring it up to date. */
  known: () => string;
  changed: () => void | Promise<void>;
  onError?: (err: unknown) => void;
  intervalMs?: number;
}

/**
 * Calls `changed` once the files differ from the loaded state and were the same for two looks, so that a
 * folder that is still being copied is not read half finished. Never keeps the process alive. Returns a stop function.
 */
export function watchFiles(w: FileWatch): () => void {
  let before: string | undefined;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        const now = w.look();
        const settled = now === before;
        before = now;
        if (settled && now !== w.known()) await w.changed();
      } catch (err) {
        w.onError?.(err);
      } finally {
        busy = false;
      }
    })();
  }, w.intervalMs ?? 1000);
  timer.unref();
  return () => clearInterval(timer);
}
