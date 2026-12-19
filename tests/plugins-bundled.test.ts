/**
 * Plugin install fixes + bundled first-party plugins (v5.18.0, Phase 1 item 9):
 *  - a single-file install lands as `<name>/index.mjs|.js`, so discovery actually loads it
 *  - `update` of a single-file install recopies to index.* and removes the legacy `<name>.js`
 *  - `installPlugin(dir, '<bundled-name>', { bundledDir })` installs `<bundledDir>/<name>/`,
 *    idempotently (unchanged / refreshed on a newer bundled version / --force)
 *  - `listBundled`, `mercury plugins bundled|install` and the npm package shipping `plugins/`
 * Offline: real temp directories only.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bundledPluginsDir, discoverPlugins, installPlugin, listBundled, listInstalled, readManifest, updatePlugin } from '@mercury/core';
import { memoryCmd, parseArgs, pluginsCmd } from '@mercury/cli';
import { makeMercury, tempDir } from './helpers.js';

const dirs: string[] = [];
const tmp = (): string => {
  const d = tempDir('mercury-mp-bundled-');
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A bundled-plugins directory with `memory-<name>/` folders (package.json + index.mjs). */
function bundle(version = '1.0.0', names = ['memory-demo']): string {
  const root = tmp();
  for (const n of names) writeBundled(root, n, version);
  return root;
}
function writeBundled(root: string, name: string, version: string): void {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ name, version, description: `${name} provider`, type: 'module' }));
  writeFileSync(join(d, 'index.mjs'), `export default { name: '${name}', version: '${version}', setup() {} };\n`);
}

describe('single-file plugin installs', () => {
  it('saves a single .mjs file as index.mjs so discovery loads it', () => {
    const file = join(tmp(), 'solo.mjs');
    writeFileSync(file, 'export default { name: "solo", setup() {} };\n');
    const plugins = tmp();
    const res = installPlugin(plugins, file);
    expect(existsSync(join(res.dir, 'index.mjs'))).toBe(true);
    expect(existsSync(join(res.dir, 'solo.js'))).toBe(false);
    expect(listInstalled(plugins)[0]).toMatchObject({ name: 'solo', entryPresent: true, managed: true });
    expect(discoverPlugins([plugins])).toEqual([join(res.dir, 'index.mjs')]);
  });

  it('update recopies to index.* and removes the legacy <name>.js of older installs', () => {
    const file = join(tmp(), 'solo.js');
    writeFileSync(file, 'export default { name: "solo", setup() {} }; // v1\n');
    const plugins = tmp();
    const res = installPlugin(plugins, file);
    writeFileSync(join(res.dir, 'solo.js'), '// written by an install before v5.18.0\n');
    writeFileSync(file, 'export default { name: "solo", setup() {} }; // v2\n');
    expect(updatePlugin(plugins, 'solo').method).toBe('recopy');
    expect(readFileSync(join(res.dir, 'index.js'), 'utf8')).toContain('v2');
    expect(existsSync(join(res.dir, 'solo.js'))).toBe(false);
  });
});

describe('bundled plugins', () => {
  it('ships plugins/ in the repo and the npm package', () => {
    expect(bundledPluginsDir().endsWith('plugins')).toBe(true);
    expect(existsSync(join(bundledPluginsDir(), 'README.md'))).toBe(true);
    expect(readFileSync(join(process.cwd(), 'scripts', 'npm-stage.mjs'), 'utf8')).toMatch(/const ASSETS = \[[^\]]*'plugins'/);
    expect(readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8')).toMatch(/COPY plugins \.\/plugins/);
  });

  it('lists bundled plugins (folders with an entry point only)', () => {
    const root = bundle('1.2.3', ['memory-b', 'memory-a']);
    mkdirSync(join(root, 'not-a-plugin'));
    writeFileSync(join(root, 'README.md'), '# readme');
    expect(listBundled(root)).toEqual([
      { name: 'memory-a', dir: join(root, 'memory-a'), version: '1.2.3', description: 'memory-a provider' },
      { name: 'memory-b', dir: join(root, 'memory-b'), version: '1.2.3', description: 'memory-b provider' },
    ]);
    expect(listBundled(join(root, 'missing'))).toEqual([]);
  });

  it('installs by bare name, idempotently, and refreshes on a newer bundled version', () => {
    const root = bundle('1.0.0');
    const plugins = tmp();
    const first = installPlugin(plugins, 'memory-demo', { bundledDir: root });
    expect(first).toMatchObject({ name: 'memory-demo', version: '1.0.0', reinstalled: false });
    expect(first.source).toMatchObject({ type: 'path', bundled: true, location: join(root, 'memory-demo') });
    expect(discoverPlugins([plugins])).toEqual([join(plugins, 'memory-demo', 'index.mjs')]);

    const again = installPlugin(plugins, 'memory-demo', { bundledDir: root });
    expect(again).toMatchObject({ unchanged: true, reinstalled: false, version: '1.0.0' });

    writeBundled(root, 'memory-demo', '1.1.0');
    const upgraded = installPlugin(plugins, 'memory-demo', { bundledDir: root });
    expect(upgraded).toMatchObject({ reinstalled: true, version: '1.1.0' });
    expect(upgraded.unchanged).toBeUndefined();
    expect(readFileSync(join(plugins, 'memory-demo', 'index.mjs'), 'utf8')).toContain('1.1.0');
    const mani = readManifest(join(plugins, 'memory-demo'))!;
    expect(mani).toMatchObject({ version: '1.1.0', source: { bundled: true } });
    expect(mani.updatedAt).toBeTruthy();

    const forced = installPlugin(plugins, 'memory-demo', { bundledDir: root, force: true });
    expect(forced).toMatchObject({ reinstalled: true, version: '1.1.0' });
  });

  it('does not overwrite a non-bundled plugin of the same name, and a local path wins over a bundled name', () => {
    const root = bundle();
    const plugins = tmp();
    mkdirSync(join(plugins, 'memory-demo'));
    writeFileSync(join(plugins, 'memory-demo', 'index.js'), '// hand-made\n');
    expect(() => installPlugin(plugins, 'memory-demo', { bundledDir: root })).toThrow(/already installed/);

    const cwd = process.cwd();
    const work = tmp();
    mkdirSync(join(work, 'memory-demo'));
    writeFileSync(join(work, 'memory-demo', 'index.js'), '// local copy\n');
    try {
      process.chdir(work);
      const res = installPlugin(tmp(), 'memory-demo', { bundledDir: root });
      expect(res.source.bundled).toBeUndefined();
      expect(res.source.location).toBe(join(work, 'memory-demo'));
    } finally {
      process.chdir(cwd);
    }
  });

  it('rejects unknown bare names as before (no bundled plugin, no local path)', () => {
    expect(() => installPlugin(tmp(), 'memory-nope', { bundledDir: bundle() })).toThrow(/source path not found/);
  });
});

describe('mercury plugins bundled | install <name>', () => {
  async function run(m: Parameters<typeof pluginsCmd>[0], ...args: string[]): Promise<string> {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
    try {
      await pluginsCmd(m, parseArgs(['plugins', ...args]));
    } finally {
      spy.mockRestore();
    }
    return lines.join('\n');
  }

  it('lists the bundled plugins shipped with Mercury', async () => {
    const { m, close } = await makeMercury();
    try {
      const json = JSON.parse(await run(m, 'bundled', '--json')) as Array<{ name: string }>;
      expect(json).toEqual(listBundled());
      const text = await run(m, 'bundled');
      if (json.length) expect(text).toContain(json[0]!.name);
      else expect(text).toBe(m.i18n.t('cli.plugins.noBundled'));
    } finally {
      await close();
    }
  });

  it('installs a single-file plugin into a discoverable entry via the CLI', async () => {
    const { m, close } = await makeMercury();
    try {
      const file = join(tmp(), 'cli-solo.mjs');
      writeFileSync(file, 'export default { name: "cli-solo", setup() {} };\n');
      const res = JSON.parse(await run(m, 'install', file, '--json')) as { dir: string };
      expect(existsSync(join(res.dir, 'index.mjs'))).toBe(true);
      const listed = JSON.parse(await run(m, 'list', '--json')) as Array<{ name: string; entryPresent: boolean }>;
      expect(listed).toEqual([expect.objectContaining({ name: 'cli-solo', entryPresent: true })]);
    } finally {
      await close();
    }
  });
});

describe('mercury memory provider list | status | use | off', () => {
  async function run(m: Parameters<typeof memoryCmd>[0], ...args: string[]): Promise<string> {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void lines.push(a.join(' ')));
    try {
      await memoryCmd(m, parseArgs(['memory', 'provider', ...args]));
    } finally {
      spy.mockRestore();
    }
    return lines.join('\n');
  }

  it('selects, reports and disables a registered provider, persisting memory.external.provider', async () => {
    const { m, dir, close } = await makeMercury();
    try {
      const configFile = join(dir, 'config.yaml');
      (m as { configFile?: string }).configFile = configFile;
      await m.localPrincipal();
      m.memory.addProvider({ name: 'demo', async remember() {}, async recall() { return []; }, async health() { return { ok: true }; } });
      expect(JSON.parse(await run(m, 'status', '--json'))).toMatchObject({ state: 'off', active: null, health: null });
      expect(await run(m, 'list')).toContain('demo');
      await expect(run(m, 'use', 'nope')).rejects.toThrow();
      const used = JSON.parse(await run(m, 'use', 'demo', '--json'));
      expect(used).toMatchObject({ provider: 'demo', state: 'active' });
      expect(m.config.memory.external.provider).toBe('demo');
      expect(readFileSync(configFile, 'utf8')).toMatch(/provider: demo/);
      const st = JSON.parse(await run(m, 'status', '--json'));
      expect(st).toMatchObject({ state: 'active', active: 'demo', health: { provider: 'demo', ok: true } });
      expect(JSON.parse(await run(m, 'off', '--json'))).toMatchObject({ provider: 'none' });
      expect(m.config.memory.external.provider).toBe('none');
    } finally {
      await close();
    }
  });
});
