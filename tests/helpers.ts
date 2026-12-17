/** Shared test helpers: isolated Mercury instances in throw-away data directories. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deepMerge } from '@mercury/core';
import { createMercury, type Mercury } from '@mercury/runtime';

export function tempDir(prefix = 'mercury-test-'): string {
  return mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), prefix));
}

export async function makeMercury(overrides: Record<string, unknown> = {}, opts: Parameters<typeof createMercury>[0] = {}): Promise<{ m: Mercury; dir: string; close: () => Promise<void> }> {
  const dir = tempDir();
  // v5.14.0: shell/code default to Docker isolation ('auto', fail closed). Test instances run them on
  // the host so the suite is hermetic and fast; tests/isolation.test.ts covers the auto/docker paths.
  const hostExec = { tools: { terminal: { backend: 'local' }, executeCode: { backend: 'host' } } };
  const m = await createMercury({ isolated: true, startServices: false, ...opts, overrides: deepMerge({ dataDir: dir, logLevel: 'error', ...hostExec }, overrides) });
  return {
    m,
    dir,
    close: async () => {
      await m.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
