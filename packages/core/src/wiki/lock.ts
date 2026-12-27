/**
 * One writer at a time per wiki directory, inside this process and across processes (the service and
 * the command line can work on the same wiki). The lock is held only while pages are read, merged and
 * written, never while a model is working.
 */
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';

export const WIKI_LOCK_FILE = '.wiki-lock';

const STALE_MS = 30_000;
const WAIT_MS = 30_000;
const POLL_MS = 50;

const chains = new Map<string, Promise<unknown>>();

interface LockInfo {
  pid?: number;
  host?: string;
  token?: string;
}

async function readLock(path: string): Promise<{ info: LockInfo; ageMs: number } | undefined> {
  try {
    const [raw, st] = [await readFile(path, 'utf8'), await stat(path)];
    let info: LockInfo = {};
    try {
      info = JSON.parse(raw) as LockInfo;
    } catch {
      // Being written right now, or damaged: only its age counts.
    }
    return { info, ageMs: Date.now() - st.mtimeMs };
  } catch {
    return undefined;
  }
}

function ownerIsGone(info: LockInfo): boolean {
  if (!info.pid || info.host !== hostname()) return false;
  try {
    process.kill(info.pid, 0);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** Take a lock nobody holds any more out of the way. Renaming decides who removes it. */
async function removeStale(path: string, token: string | undefined): Promise<void> {
  const aside = `${path}.${randomBytes(6).toString('hex')}`;
  try {
    await rename(path, aside);
  } catch {
    return;
  }
  const taken = await readLock(aside);
  if (taken && taken.info.token !== token) {
    // Another process replaced it in between: give it back unless a new one exists already.
    await writeFile(path, JSON.stringify(taken.info), { flag: 'wx' }).catch(() => undefined);
  }
  await rm(aside, { force: true });
}

async function acquire(dir: string): Promise<() => Promise<void>> {
  const path = join(dir, WIKI_LOCK_FILE);
  const token = randomBytes(12).toString('hex');
  const until = Date.now() + WAIT_MS;
  for (;;) {
    try {
      await writeFile(path, JSON.stringify({ pid: process.pid, host: hostname(), token }), { flag: 'wx' });
      return async () => {
        const held = await readLock(path);
        if (held?.info.token === token) await rm(path, { force: true });
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const held = await readLock(path);
    if (held && (ownerIsGone(held.info) || held.ageMs > STALE_MS)) {
      await removeStale(path, held.info.token);
      continue;
    }
    if (Date.now() > until) throw new Error('another process is writing to the wiki; try again in a moment');
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** Run `fn` as the only writer of this wiki. */
export async function withWikiLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(dir);
  const before = chains.get(key) ?? Promise.resolve();
  const run = before.catch(() => undefined).then(async () => {
    const release = await acquire(key);
    try {
      return await fn();
    } finally {
      await release();
    }
  });
  const tail = run.catch(() => undefined);
  chains.set(key, tail);
  try {
    return await run;
  } finally {
    if (chains.get(key) === tail) chains.delete(key);
  }
}
