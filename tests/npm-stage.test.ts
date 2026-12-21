// v5.13.0: scripts/npm-stage.mjs builds the publishable `mercury-agent-jev` package from the monorepo.
// Regression guard for the first staging attempt, where npm skipped the third-party dependencies of
// the bundled @mercury/* copies and left empty node_modules/<dep> directories behind.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain ESM script without type declarations
import { stage, NPM_NAME } from '../scripts/npm-stage.mjs';

const root = join(import.meta.dirname, '..');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };

describe('npm staging (mercury-agent-jev)', () => {
  const { stageDir, manifest } = stage() as {
    stageDir: string;
    manifest: { name: string; version: string; bin: Record<string, string>; private?: boolean; dependencies: Record<string, string>; bundleDependencies: string[] };
  };

  it('stages a public package named mercury-agent-jev at the root version with a mercury bin', () => {
    expect(NPM_NAME).toBe('mercury-agent-jev');
    expect(manifest.name).toBe('mercury-agent-jev');
    expect(manifest.version).toBe(rootPkg.version);
    expect(manifest.private).toBeUndefined();
    expect(manifest.bin.mercury).toBe('bin/mercury.js');
    expect(existsSync(join(stageDir, 'bin', 'mercury.js'))).toBe(true);
  });

  it('bundles the seven workspace packages and hoists every third-party dependency to the top level', () => {
    expect(manifest.bundleDependencies.sort()).toEqual(
      ['cli', 'core', 'gateway', 'mcp', 'runtime', 'server', 'tools'].map((w) => `@mercury/${w}`),
    );
    for (const dep of ['zod', 'yaml', 'fastify', '@modelcontextprotocol/sdk']) expect(manifest.dependencies[dep]).toBeTruthy();
    for (const b of manifest.bundleDependencies) {
      const pkg = JSON.parse(readFileSync(join(stageDir, 'node_modules', b, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
      // Only sibling edges may remain on a bundled copy; anything else would be treated as "in bundle" and never fetched.
      expect(Object.keys(pkg.dependencies ?? {}).filter((d) => !d.startsWith('@mercury/'))).toEqual([]);
      expect(existsSync(join(stageDir, 'node_modules', b, 'dist'))).toBe(true);
    }
  });

  it('ships scripts/self-update.sh for the Web UI self-update of an npm install (§2bw)', () => {
    expect(existsSync(join(stageDir, 'scripts', 'self-update.sh'))).toBe(true);
    expect((manifest as unknown as { files: string[] }).files).toContain('scripts/self-update.sh');
  });

  it('ships the runtime assets that assetsDir() and the web UI look for', () => {
    for (const p of ['locales/en.json', 'locales/de.json', 'docs/help', 'skills', 'node_modules/@mercury/server/public/index.html']) {
      expect(existsSync(join(stageDir, p)), p).toBe(true);
    }
  });
});
