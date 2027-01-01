/**
 * Tool folders and skills while Mercury runs: tools of an add-in load, a new, changed or removed tool or skill
 * counts without a restart, a tool whose program is missing is left out, a compiled tool is built again when
 * its source changed — and folders the file tools can write are read only once.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { ConfigSchema, ToolRegistry, scaffoldAddin, watchFiles, type AnyTool, type ToolContext, type ToolResult } from '@mercury/core';
import { programForTool, loadPolyglotTools, manifestToTool, ManifestSchema, missingPrograms, ToolFolders, toolFolders } from '@mercury/tools';
import { directToolContext } from '@mercury/runtime';
import { makeMercury, tempDir } from './helpers.js';

const SOON = { timeout: 8000, interval: 100 };

function writeTool(dir: string, name: string, more: Record<string, unknown> = {}): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'tool.json'), JSON.stringify({ name, description: `${name} test`, risk: 'safe', command: ['node', 'main.js'], ...more }));
  writeFileSync(join(dir, 'main.js'), "process.stdin.resume().on('end',()=>process.stdout.write('v1'));\n");
  return dir;
}

const run = async (t: AnyTool, c: ToolContext): Promise<ToolResult> => {
  const r = await t.execute({}, c);
  return typeof r === 'string' ? { content: r } : r;
};

/** A program that exists only for this test. */
function program(dir: string, name: string, script: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  return file;
}

describe('tool folders of a running Mercury', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let own: string;
  beforeAll(async () => {
    const work = tempDir('mercury-tf-work-');
    const addins = tempDir('mercury-tf-addins-');
    scaffoldAddin('demo', addins);
    ctx = await makeMercury({ addins: { dir: addins }, tools: { jail: { roots: [work] } } });
    // Not there yet when Mercury starts, as on a new installation.
    own = join(ctx.dir, 'tools');
  });
  afterAll(async () => ctx?.close());

  it('loads the tools of an add-in, and they run', async () => {
    const dir = ctx.m.addins.toolDirs[0]!;
    const name = (JSON.parse(readFileSync(join(dir, 'tool.json'), 'utf8')) as { name: string }).name;
    const tool = ctx.m.tools.get(name);
    expect(tool?.source).toBe(`polyglot:${dir}`);
    const r = await run(tool!, directToolContext(ctx.m, await ctx.m.localPrincipal(), 'tf'));
    expect(r.isError).toBeFalsy();
  });

  it('a new tool counts without a restart, also when the folder did not exist at the start', async () => {
    expect(existsSync(own)).toBe(false);
    writeTool(join(own, 'fresh'), 'tf_fresh');
    await vi.waitFor(() => expect(ctx.m.tools.get('tf_fresh')).toBeDefined(), SOON);
    expect((await run(ctx.m.tools.get('tf_fresh')!, directToolContext(ctx.m, await ctx.m.localPrincipal(), 'tf'))).content).toBe('v1');
  });

  it('a changed description counts, a broken tool.json takes only this tool out, and a removed folder is gone', async () => {
    writeTool(join(own, 'other'), 'tf_other');
    await vi.waitFor(() => expect(ctx.m.tools.get('tf_other')).toBeDefined(), SOON);
    writeTool(join(own, 'fresh'), 'tf_fresh', { description: 'says something new' });
    await vi.waitFor(() => expect(ctx.m.tools.get('tf_fresh')?.description).toBe('says something new'), SOON);
    writeFileSync(join(own, 'fresh', 'tool.json'), '{ "name": ');
    await vi.waitFor(() => expect(ctx.m.tools.get('tf_fresh')).toBeUndefined(), SOON);
    expect(ctx.m.tools.get('tf_other')).toBeDefined();
    rmSync(join(own, 'other'), { recursive: true });
    await vi.waitFor(() => expect(ctx.m.tools.get('tf_other')).toBeUndefined(), SOON);
    expect(ctx.m.tools.get('read_file')).toBeDefined();
  });

  it('a skill that is added, changed and removed by hand counts without a restart', async () => {
    const file = join(ctx.dir, 'skills', 'by-hand', 'SKILL.md');
    const text = (d: string) => `---\nname: by-hand\ndescription: ${d}\n---\n\nDo it.\n`;
    mkdirSync(join(ctx.dir, 'skills', 'by-hand'), { recursive: true });
    writeFileSync(file, text('first words'));
    await vi.waitFor(() => expect(ctx.m.skills.get('by-hand')?.meta.description).toBe('first words'), SOON);
    writeFileSync(file, text('other words now'));
    await vi.waitFor(() => expect(ctx.m.skills.get('by-hand')?.meta.description).toBe('other words now'), SOON);
    rmSync(join(ctx.dir, 'skills', 'by-hand'), { recursive: true });
    await vi.waitFor(() => expect(ctx.m.skills.get('by-hand')).toBeUndefined(), SOON);
  });
});

describe('ToolFolders', () => {
  const config = ConfigSchema.parse({ tools: { terminal: { backend: 'local' } } });
  const builtin = (name: string, source = 'builtin'): AnyTool => ({ name, description: 'x', toolset: 't', risk: 'safe', parameters: {}, source, execute: async () => 'x' }) as unknown as AnyTool;
  let place: string;
  const make = (isWritable = () => false) => {
    place = tempDir('mercury-tf-');
    const registry = new ToolRegistry(config);
    const errors: string[] = [];
    return { registry, errors, folders: new ToolFolders(registry, { config, places: () => [place], isWritable, onError: (e) => errors.push(e) }) };
  };
  afterEach(() => vi.unstubAllEnvs());

  it('finds a folder that is a tool itself as well as its subfolders, and ignores links that lead nowhere', () => {
    place = tempDir('mercury-tf-');
    writeTool(place, 'tf_self');
    writeTool(join(place, 'sub'), 'tf_sub');
    symlinkSync(join(place, 'nowhere'), join(place, 'dangling'));
    expect(toolFolders([place, join(place, 'missing')])).toEqual([place, join(place, 'sub')]);
    expect(loadPolyglotTools([place]).tools.map((t) => t.name)).toEqual(['tf_self', 'tf_sub']);
  });

  it('a folder the file tools can write is read once: changes and new tools there wait for a restart', () => {
    const t = make(() => true);
    writeTool(join(place, 'a'), 'tf_a');
    t.folders.load();
    const pinned = t.registry.get('tf_a');
    expect(pinned?.hostAccess).toBe(true);
    writeTool(join(place, 'a'), 'tf_a', { description: 'changed by a model' });
    writeTool(join(place, 'b'), 'tf_b');
    t.folders.load();
    expect(t.registry.get('tf_a')).toBe(pinned);
    expect(t.registry.get('tf_b')).toBeUndefined();
    // Except for a tool Mercury wrote itself after an approval.
    t.folders.load(join(place, 'b'));
    expect(t.registry.get('tf_b')).toBeDefined();
    expect(t.registry.get('tf_a')).toBe(pinned);
  });

  it('a built-in tool comes back when the folder that replaced it goes, and a name held by a plugin is not taken', () => {
    const t = make();
    const mine = builtin('tf_same');
    t.registry.register(mine);
    writeTool(join(place, 'same'), 'tf_same');
    t.folders.load();
    expect(t.registry.get('tf_same')?.source).toMatch(/^polyglot:/);
    t.folders.load();
    rmSync(join(place, 'same'), { recursive: true });
    t.folders.load();
    expect(t.registry.get('tf_same')).toBe(mine);

    const plugin = builtin('tf_plugin', 'plugin:x');
    t.registry.register(plugin);
    writeTool(join(place, 'p'), 'tf_plugin');
    t.folders.load();
    expect(t.registry.get('tf_plugin')).toBe(plugin);
    expect(t.errors.join()).toMatch(/name tf_plugin is taken by plugin:x/);
  });

  it('a tool whose program is missing is left out with the reason, and comes when the program is installed', async () => {
    const bin = tempDir('mercury-tf-bin-');
    vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);
    const t = make();
    writeTool(join(place, 'needy'), 'tf_needy', { requires: ['node', 'tf-compiler'] });
    writeTool(join(place, 'plain'), 'tf_plain', { requires: ['node'] });
    t.folders.load();
    expect(t.registry.get('tf_plain')).toBeDefined();
    expect(t.registry.get('tf_needy')).toBeUndefined();
    expect(t.folders.unavailable).toEqual([{ name: 'tf_needy', dir: join(place, 'needy'), missing: ['tf-compiler'] }]);
    const stop = t.folders.watch();
    try {
      program(bin, 'tf-compiler', 'true');
      await vi.waitFor(() => expect(t.registry.get('tf_needy')).toBeDefined(), SOON);
      expect(t.folders.unavailable).toEqual([]);
    } finally {
      stop();
    }
  });

  it('what counts as missing: a path in the folder, a container, and a compiler whose program is there', () => {
    const dir = writeTool(tempDir('mercury-tf-req-'), 'tf_req');
    const m = (o: Record<string, unknown>) => ManifestSchema.parse({ name: 'tf_req', description: 'd', command: ['./prog'], ...o });
    expect(missingPrograms(dir, m({ requires: ['./helper.sh'] }))).toEqual(['./helper.sh']);
    program(dir, 'helper.sh', 'true');
    expect(missingPrograms(dir, m({ requires: ['./helper.sh'] }))).toEqual([]);
    expect(programForTool('no-such-program-tf', dir)).toBeUndefined();
    const compiled = m({ requires: ['tf-go'], build: ['tf-go', 'build'] });
    expect(missingPrograms(dir, compiled)).toEqual(['tf-go']);
    program(dir, 'prog', 'true');
    expect(missingPrograms(dir, compiled)).toEqual([]);
    const docker = ConfigSchema.parse({ tools: { polyglotBackend: 'docker' } });
    expect(missingPrograms(dir, m({ requires: ['tf-go'], image: 'golang:1.24' }), docker)).toEqual([]);
  });
});

describe('a compiled tool', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  beforeAll(async () => void (ctx = await makeMercury()));
  afterAll(async () => ctx?.close());

  /** "Compiles" main.c by copying it to an executable, and counts its runs. */
  const make = (writable = false) => {
    const dir = tempDir('mercury-tf-build-');
    const cc = program(tempDir('mercury-tf-cc-'), 'cc', 'echo run >> "$0.log"; cp main.c prog; chmod +x prog');
    const m = ManifestSchema.parse({ name: 'tf_c', description: 'd', command: ['./prog'], build: [cc] });
    const source = (answer: string, age: number) => {
      writeFileSync(join(dir, 'main.c'), `#!/bin/sh\necho ${answer}\n`);
      const at = Date.now() / 1000 + age;
      utimesSync(join(dir, 'main.c'), at, at);
    };
    source('one', -100);
    const builds = () => (existsSync(`${cc}.log`) ? readFileSync(`${cc}.log`, 'utf8').trim().split('\n').length : 0);
    return { dir, cc, source, builds, tool: () => manifestToTool(dir, m, { isWritable: () => writable }) };
  };

  it('is built before the first call, not again, and again when its source is newer', async () => {
    const c = directToolContext(ctx.m, await ctx.m.localPrincipal(), 'tf');
    const t = make();
    const tool = t.tool();
    expect((await Promise.all([run(tool, c), run(tool, c)])).map((r) => r.content)).toEqual(['one', 'one']);
    expect(t.builds()).toBe(1);
    await run(tool, c);
    expect(t.builds()).toBe(1);
    t.source('two', 50);
    expect((await run(tool, c)).content).toBe('two');
    // The program is still older than the source here: the build of this source is not repeated.
    await run(tool, c);
    expect(t.builds()).toBe(2);
  });

  it('runs the program that is there when the compiler is not', async () => {
    const c = directToolContext(ctx.m, await ctx.m.localPrincipal(), 'tf');
    const t = make();
    const tool = t.tool();
    await run(tool, c);
    rmSync(t.cc);
    t.source('two', 50);
    expect((await run(tool, c)).content).toBe('one');
  });

  it('a pinned tool accepts the program of its own build', async () => {
    const c = directToolContext(ctx.m, await ctx.m.localPrincipal(), 'tf');
    const t = make(true);
    const tool = t.tool();
    expect((await run(tool, c)).content).toBe('one');
    expect((await run(tool, c)).content).toBe('one');
    t.source('two', 50);
    expect((await run(tool, c)).content).toMatch(/changed since it was loaded/);
  });
});

describe('watchFiles', () => {
  it('waits until a change is complete, keeps going after an error, and stops', async () => {
    let disk = 'a';
    let known = 'a';
    let calls = 0;
    const stop = watchFiles({
      intervalMs: 20,
      look: () => disk,
      known: () => known,
      changed: () => {
        calls += 1;
        if (calls === 1) throw new Error('not yet');
        known = disk;
      },
    });
    for (let i = 0; i < 10; i++) {
      disk = `growing ${i}`;
      await new Promise((r) => setTimeout(r, 12));
    }
    const early = calls;
    disk = 'done';
    await vi.waitFor(() => expect(known).toBe('done'), { timeout: 2000 });
    expect(early).toBeLessThanOrEqual(1);
    stop();
    disk = 'later';
    await new Promise((r) => setTimeout(r, 100));
    expect(known).toBe('done');
  });
});

it('the bundled compiled tool says which compiler it needs', () => {
  const m = JSON.parse(readFileSync('tools/hash_go/tool.json', 'utf8')) as { requires: string[]; build: string[] };
  expect(m.requires).toContain(m.build[0]);
  expect(statSync('tools/hash_go/main.go').isFile()).toBe(true);
});
