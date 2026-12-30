/** v6.5.0 (GAPS §2cr): what the container of a folder may see, and how the file tools look through a folder. */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PathJail, type AnyTool, type RunFolder, type ToolContext } from '@mercury/core';
import { BUILTIN_TOOLS, ProcessManager } from '@mercury/tools';
import { isIgnored, parseIgnore } from '../packages/tools/src/coding/ignore.js';
import { FolderContainer } from '../packages/tools/src/terminal/project-container.js';
import { makeMercury } from './helpers.js';

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-container-')));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

describe('the container of a folder', () => {
  const dir = join(temp, 'app');
  mkdirSync(join(dir, '.git'), { recursive: true });
  const argv = (folder: RunFolder, o: Record<string, unknown> = {}) => new FolderContainer({ image: 'img', folder, memory: '4g', cpus: 2, user: '1000:1000', ...o }).program(['git', 'status'], { cwd: dir, secrets: ['TOKEN_NAME'] }, 'box');
  const mounts = (a: string[]) => a.flatMap((x, i) => (x === '-v' ? [a[i + 1]!] : []));

  it('sees the folder, its installed packages and attached files, and nothing else', () => {
    const a = argv({ kind: 'project', dir, name: 'app', home: join(temp, 'home') }, { uploads: join(temp, 'uploads') });
    expect(mounts(a)).toEqual([`${dir}:/workspace`, `${dir}:${dir}`, `${join(temp, 'home')}:/home/mercury`, `${join(temp, 'uploads')}:${join(temp, 'uploads')}:ro`]);
    const text = a.join(' ');
    for (const part of ['--cap-drop ALL', '--security-opt no-new-privileges', '--pids-limit 1024', '--memory 4g', '--cpus 2', '--user 1000:1000', `-w ${dir}`, '-e TOKEN_NAME ']) expect(text).toContain(part);
    expect(text).not.toMatch(/--privileged|docker\.sock|TOKEN_NAME=/);
    expect(a.slice(-3)).toEqual(['img', 'git', 'status']);
  });

  it('can only read .git in a folder of the own machine: a hook written there would run outside', () => {
    expect(mounts(argv({ kind: 'local', dir }))).toEqual([`${dir}:/workspace`, `${dir}/.git:/workspace/.git:ro`, `${dir}:${dir}`, `${dir}/.git:${dir}/.git:ro`]);
  });

  it('shares localhost with a server started in the background', () => {
    expect(argv({ kind: 'project', dir }, { joins: 'server-1' }).join(' ')).toContain('--network container:server-1');
  });
});

describe('.gitignore', () => {
  const rules = (text: string) => [{ dir: '/r', rules: parseIgnore(text) }];
  it.each([
    ['*.log', 'a/b.log', false, true], ['/build', 'build', true, true], ['/build', 'src/build', true, false], ['out/', 'out', false, false], ['out/', 'x/out', true, true],
    ['docs/*.txt', 'docs/a.txt', false, true], ['docs/*.txt', 'docs/x/a.txt', false, false], ['**/tmp', 'a/b/tmp', true, true], ['a/**/z', 'a/b/c/z', false, true],
    ['*.log\n!keep.log', 'keep.log', false, false], ['# note\n\\#x', '#x', false, true], ['[ab].c', 'a.c', false, true], ['[ab].c', 'c.c', false, false],
  ])('%j and %s', (text, path, isDir, ignored) => expect(isIgnored(rules(text), `/r/${path}`, isDir)).toBe(ignored));
});

describe('the file tools', () => {
  const root = join(temp, 'repo');
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  const tool = (name: string): AnyTool => BUILTIN_TOOLS.find((t) => t.name === name)!;
  const run = async (name: string, args: Record<string, unknown>) => {
    const c = {
      principal: { userId: 'u', username: 'u', role: 'user' }, runId: 'r', sessionId: 's', workdir: root, platform: 'web', depth: 0,
      services: { ...ctx.m.services, jail: new PathJail([root], false) }, emit: () => undefined,
    } as unknown as ToolContext;
    const r = await tool(name).execute(args, c);
    return typeof r === 'string' ? r : r.content;
  };
  beforeAll(async () => {
    ctx = await makeMercury();
    for (const d of ['.git', 'src', 'gen', 'node_modules/x']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'gen/\n');
    for (const f of ['src/a.ts', 'src/b.py', 'gen/a.ts', 'node_modules/x/a.ts']) writeFileSync(join(root, f), 'const needle = 1;\n');
    writeFileSync(join(root, '.env'), 'needle=secret-value\n');
    writeFileSync(join(root, 'long.txt'), Array.from({ length: 5000 }, (_, i) => `line ${i + 1} ${'.'.repeat(20)}`).join('\n'));
    writeFileSync(join(root, 'evil.txt'), `${'a'.repeat(40)}!\n`);
    writeFileSync(join(temp, 'outside.txt'), 'needle outside\n');
    symlinkSync(temp, join(root, 'up'));
    symlinkSync(join(temp, 'outside.txt'), join(root, 'link.txt'));
    symlinkSync(join(temp, 'not-there-yet'), join(root, 'dangling'));
  });
  afterAll(() => ctx.close());

  it('search leaves out what .gitignore lists, secrets, and what links lead to', async () => {
    const r = await run('search_files', { pattern: 'needle' });
    expect(r).toContain('src/a.ts:1: const needle');
    expect(r).toContain('src/b.py:1:');
    expect(r).not.toMatch(/gen\/|node_modules\/|outside|secret-value/);
    expect(r).toContain('1 protected file(s)');
    expect(await run('search_files', { pattern: 'needle', include_ignored: true })).toContain('gen/a.ts:1:');
    expect(await run('search_files', { pattern: 'needle', glob: '*.{ts,tsx}' })).not.toContain('b.py');
    expect(await run('search_files', { pattern: '[' })).toContain('ERROR');
  });

  it('a pattern that needs exponential time does not hold up the server', async () => {
    const started = Date.now();
    expect(await run('search_files', { pattern: '^(a+)+$', path: 'evil.txt' })).toMatch(/takes too long/);
    expect(Date.now() - started).toBeLessThan(6000);
  });

  it('finds files with paths that the other tools take', async () => {
    expect((await run('find_files', { glob: '**/*.ts' })).split('\n')).toEqual(['src/a.ts']);
    expect(await run('find_files', { glob: '*.py', path: 'src' })).toBe('src/b.py');
  });

  it('a long file comes in whole parts that name the next one', async () => {
    const first = await run('read_file', { path: 'long.txt' });
    const next = Number(/offset=(\d+)/.exec(first)![1]);
    expect(first).toContain(`${next - 1}| line ${next - 1} `);
    expect(await run('read_file', { path: 'long.txt', offset: next, limit: 1 })).toContain(`${next}| line ${next} `);
    expect(await run('read_file', { path: 'long.txt', offset: 9999 })).toContain('behind its end');
  });

  it('writing through a link to a file that does not exist yet stays inside', async () => {
    await expect(run('write_file', { path: 'dangling', content: 'x' }).then((r) => (r.includes('ERROR') ? Promise.reject(new Error(r)) : r))).rejects.toThrow();
    expect(existsSync(join(temp, 'not-there-yet'))).toBe(false);
  });

  it('a protected file gets no new name and goes into no download', async () => {
    await expect(run('move_file', { from: '.env', to: 'env.txt' })).rejects.toThrow(/denied/);
    const r = await run('offer_download', { path: 'src/../.env' });
    expect(r).toContain('ERROR');
  });
});

describe('servers started in the background', () => {
  it('end with Mercury', async () => {
    const { m, close } = await makeMercury();
    const manager = new ProcessManager();
    m.services.extra.processes = manager;
    const p = manager.start('u', [process.execPath, '-e', 'setInterval(() => {}, 1000)'], temp, 'server');
    await close();
    await expect.poll(() => p.running, { timeout: 5000 }).toBe(false);
  });
});
