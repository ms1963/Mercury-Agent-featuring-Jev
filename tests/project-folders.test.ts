/**
 * v6.5.0 (GAPS §2cr): one folder per conversation, shared by files, commands, checks and git.
 * Names and links, the place of a run, the fixed model, /folder, the HTTP API and the command line.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  ConfigSchema, SYSTEM_PRINCIPAL, beginProjectFolder, createProjectFolder, deleteProjectFolder, dropProjectFolder, finishProjectFolder, folderNameOfGitUrl, listProjectFolders, localRunFolder,
  looksLikeProject, projectFolder, projectFolderName, projectFoldersDir, requireProjectFolder, runPlace, userWorkspaceDir, withoutCredentials, type Principal,
} from '@mercury/core';
import { createServer } from '@mercury/server';
import { gitText, repositoryUrl } from '@mercury/tools';
import { chatFolder } from '../packages/cli/src/repl.js';
import { StandInModel } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

const dirs: string[] = [];
const temp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-folders-')));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const alice: Principal = { userId: 'u1', username: 'alice', role: 'user', kind: 'user', scopes: [] };

describe('names', () => {
  it.each([
    ['My App', 'my-app'], ['  notes  ', 'notes'], ['../../etc', 'etc'], ['a/b', 'a-b'], ['.hidden', 'hidden'], ['Ünïcode', 'n-code'], ['v1.2_x', 'v1.2_x'],
  ])('%j becomes %s', (typed, name) => expect(projectFolderName(typed)).toBe(name));

  it('nothing usable, no folder', () => {
    for (const bad of ['', '..', '///', '---', 'äöü']) expect(projectFolderName(bad), bad).toBeUndefined();
    expect(projectFolderName('x'.repeat(200))).toHaveLength(64);
  });

  it('a git address suggests its last part', () => {
    expect(folderNameOfGitUrl('https://github.com/me/My-App.git')).toBe('my-app');
    expect(folderNameOfGitUrl('https://github.com/me/tool/?tab=readme')).toBe('tool');
    expect(folderNameOfGitUrl('git@github.com:me/thing.git')).toBe('thing');
  });

  it('an address is shown without the credentials in it', () => {
    expect(withoutCredentials('https://me:secret@host/x')).toBe('https://host/x');
    expect(withoutCredentials('https://host/a@b')).toBe('https://host/a@b');
  });
});

describe('the folders of a user', () => {
  it('are created, listed and deleted with what was installed for them', () => {
    const data = temp();
    const f = createProjectFolder(data, 'alice', 'My App');
    expect(f).toMatchObject({ kind: 'project', name: 'my-app', dir: join(projectFoldersDir(data, 'alice'), 'my-app') });
    expect(f.home && existsSync(f.home)).toBe(true);
    expect(f.home!.startsWith(f.dir)).toBe(false); // installed packages are no part of the project
    writeFileSync(join(f.dir, 'a.txt'), 'x');
    expect(listProjectFolders(data, 'alice')).toMatchObject([{ name: 'my-app', entries: 1 }]);
    expect(() => createProjectFolder(data, 'alice', 'my app')).toThrow(/already exists/);
    expect(listProjectFolders(data, 'bob')).toEqual([]);
    expect(() => requireProjectFolder(data, 'bob', 'my-app')).toThrow(/no project folder "my-app"/);
    deleteProjectFolder(data, 'alice', 'my-app');
    expect(existsSync(f.dir) || existsSync(f.home!)).toBe(false);
  });

  it('show branch and origin of a repository without running git', () => {
    const data = temp();
    const { dir } = createProjectFolder(data, 'alice', 'repo');
    mkdirSync(join(dir, '.git'));
    writeFileSync(join(dir, '.git/HEAD'), 'ref: refs/heads/feat/x\n');
    writeFileSync(join(dir, '.git/config'), '[core]\n\tfsmonitor = touch /tmp/never\n[remote "origin"]\n\turl = https://me:tok@github.com/me/x.git\n\tfetch = +refs\n');
    expect(listProjectFolders(data, 'alice')[0]).toMatchObject({ branch: 'feat/x', remote: 'https://github.com/me/x.git' });
  });

  it('a link in the place of a folder is no project folder: it could lead anywhere', () => {
    const data = temp();
    createProjectFolder(data, 'alice', 'good');
    const root = projectFoldersDir(data, 'alice');
    symlinkSync('/', join(root, 'evil'));
    expect(projectFolder(data, 'alice', 'evil')).toBeUndefined();
    expect(listProjectFolders(data, 'alice').map((f) => f.name)).toEqual(['good']);
    // The whole folder of projects replaced by a link.
    rmSync(root, { recursive: true });
    const outside = temp();
    mkdirSync(join(outside, 'secret'));
    symlinkSync(outside, root);
    expect(projectFolder(data, 'alice', 'secret')).toBeUndefined();
    expect(listProjectFolders(data, 'alice')).toEqual([]);
    createProjectFolder(data, 'alice', 'fresh'); // the link is replaced, not followed
    expect(existsSync(join(outside, 'fresh'))).toBe(false);
    expect(projectFolder(data, 'alice', 'fresh')).toBeDefined();
  });

  it('a folder that is still being filled cannot be used yet', () => {
    const data = temp();
    const { name, dir } = beginProjectFolder(data, 'alice', 'big');
    writeFileSync(join(dir, 'half'), '');
    expect(listProjectFolders(data, 'alice')).toEqual([]);
    expect(() => requireProjectFolder(data, 'alice', 'big')).toThrow(/still being copied/);
    expect(finishProjectFolder(data, 'alice', name).name).toBe('big');
    beginProjectFolder(data, 'alice', 'other');
    dropProjectFolder(data, 'alice', 'other');
    expect(() => requireProjectFolder(data, 'alice', 'other')).toThrow(/no project folder/);
  });
});

describe('a folder of the own machine', () => {
  it('is refused when it holds the home folder or the data of Mercury', () => {
    const data = temp();
    const project = temp();
    expect(localRunFolder(project, data)).toEqual({ kind: 'local', dir: project });
    expect(localRunFolder('/', data)).toBeUndefined();
    expect(localRunFolder(homedir(), data)).toBeUndefined();
    expect(localRunFolder(data, data)).toBeUndefined();
    expect(localRunFolder(join(project, 'missing'), data)).toBeUndefined();
    writeFileSync(join(project, 'f'), '');
    expect(localRunFolder(join(project, 'f'), data)).toBeUndefined();
  });

  it('stays inside tools.jail.roots', () => {
    const data = temp();
    const project = temp();
    mkdirSync(join(project, 'sub'));
    expect(localRunFolder(join(project, 'sub'), data, [project])?.dir).toBe(join(project, 'sub'));
    expect(localRunFolder(project, data, [join(project, 'sub')])).toBeUndefined();
  });

  it('a software project is recognised by its files or the repository around it', () => {
    const dir = temp();
    expect(looksLikeProject(dir)).toBe(false);
    mkdirSync(join(dir, 'a/b'), { recursive: true });
    mkdirSync(join(dir, '.git'));
    expect(looksLikeProject(join(dir, 'a/b'))).toBe(true);
    const py = temp();
    writeFileSync(join(py, 'pyproject.toml'), '');
    expect(looksLikeProject(py)).toBe(true);
  });
});

describe('where a run works', () => {
  const config = (data: string, jail: Record<string, unknown> = {}) => ConfigSchema.parse({ dataDir: data, tools: { jail } });

  it('a project folder: that folder and attached files, nothing else', () => {
    const data = temp();
    const f = createProjectFolder(data, 'alice', 'app');
    createProjectFolder(data, 'alice', 'other');
    const place = runPlace(config(data), { principal: alice, platform: 'web', projectFolder: 'app' });
    expect(place).toMatchObject({ workdir: f.dir, folder: { name: 'app' } });
    expect(place.jail!.check('src/x.ts', place.workdir)).toBe(join(f.dir, 'src/x.ts'));
    expect(place.jail!.check(join(userWorkspaceDir(data, 'alice'), 'uploads/a.png'), place.workdir)).toContain('uploads');
    for (const bad of ['../other/x', '/etc/passwd', join(data, 'mercury.db'), process.cwd()]) expect(() => place.jail!.check(bad, place.workdir), bad).toThrow();
  });

  it('a chat without a folder works in the workspace of its user, not where the server was started', () => {
    const data = temp();
    const place = runPlace(config(data), { principal: alice, platform: 'web' });
    expect(place.workdir).toBe(userWorkspaceDir(data, 'alice'));
    expect(place.folder).toBeUndefined();
    expect(() => place.jail!.check(process.cwd(), place.workdir)).toThrow();
  });

  it('the command line, the scheduler and configured roots stay as they were', () => {
    const data = temp();
    for (const platform of ['cli', 'scheduler', 'mcp']) expect(runPlace(config(data), { principal: alice, platform })).toEqual({ workdir: process.cwd() });
    const root = temp();
    expect(runPlace(config(data, { roots: [root] }), { principal: alice, platform: 'web' })).toEqual({ workdir: root });
  });
});

describe('the address of a repository', () => {
  it('is a public https address without credentials', async () => {
    await expect(repositoryUrl('https://93.184.215.14/a/b')).resolves.toBe('https://93.184.215.14/a/b');
    await expect(repositoryUrl('not an address')).rejects.toThrow(/web address/);
    await expect(repositoryUrl('https://me:pw@93.184.215.14/a')).rejects.toThrow(/without user name/);
    for (const bad of ['http://93.184.215.14/a', 'file:///etc', 'ssh://git@93.184.215.14/a', 'ext::sh -c id']) await expect(repositoryUrl(bad), bad).rejects.toThrow();
    await expect(repositoryUrl('https://127.0.0.1/a')).rejects.toThrow();
    await expect(repositoryUrl('https://169.254.169.254/latest')).rejects.toThrow();
  });
});

describe('a conversation in a project folder', () => {
  const model = new StandInModel();
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(() => model.reset());

  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let me: Principal;
  const boot = async (extra: Record<string, unknown> = {}) => {
    ctx = await makeMercury({ ...model.config(), ...extra });
    ctx.m.users.register('alice', 'a-long-password-1');
    me = ctx.m.principalFor('alice');
  };
  afterEach(() => ctx.close());
  const chat = (input: string, o: Record<string, unknown> = {}) => ctx.m.agent.run({ input, principal: me, platform: 'web', ...o });
  const system = () => model.last.messages[0]!.content;

  it('remembers the folder: the next message needs no name, null takes it away', async () => {
    await boot();
    await ctx.m.folders.create(me, { name: 'app' });
    const { sessionId } = await chat('hi', { projectFolder: 'app' });
    expect(system()).toContain('Project folder: app.');
    await chat('go on', { sessionId });
    expect(system()).toContain('Project folder: app.');
    expect(system()).toContain(`Working directory: ${projectFolder(ctx.dir, 'alice', 'app')!.dir}`);
    await chat('without', { sessionId, projectFolder: null });
    expect(system()).not.toContain('Project folder');
    await chat('still without', { sessionId });
    expect(system()).not.toContain('Project folder');
  });

  it('a folder that does not exist starts nothing and stores nothing', async () => {
    await boot();
    await expect(chat('hi', { projectFolder: 'nope' })).rejects.toThrow(/no project folder "nope"/);
    expect(model.bodies).toHaveLength(0);
    expect(ctx.m.memory.episodic.listSessions(me.userId)).toHaveLength(0);
  });

  it('files, commands and git see the same folder; /workspace names it too', async () => {
    await boot();
    ctx.m.approvals.setHandler('web', async () => true);
    await ctx.m.folders.create(me, { name: 'app' });
    const steps = [
      { name: 'write_file', args: { path: '/workspace/src/hello.txt', content: 'hello from a file tool' } },
      { name: 'terminal', args: { command: 'cat src/hello.txt; git init -q; pwd' } },
      { name: 'git_status', args: {} },
    ];
    model.next = (_b, n) => (steps[n - 1] ? [steps[n - 1]!] : 'done');
    const { sessionId } = await chat('build it', { projectFolder: 'app' });
    const dir = projectFolder(ctx.dir, 'alice', 'app')!.dir;
    expect(readFileSync(join(dir, 'src/hello.txt'), 'utf8')).toBe('hello from a file tool');
    const results = ctx.m.memory.episodic.messages(sessionId, 50).filter((m) => m.role === 'tool').map((m) => m.content);
    expect(results[1]).toContain('hello from a file tool');
    expect(results[1]).toContain(dir);
    expect(results[2]).toContain('src/');
  });

  it('uses the fixed model of project folders, and only there', async () => {
    await boot({ tools: { projectFolders: { model: 'acme/coder' } } });
    await ctx.m.folders.create(me, { name: 'app' });
    await chat('hi', { projectFolder: 'app' });
    expect(model.last.model).toBe('coder');
    await chat('hi');
    expect(model.last.model).toBe('m');
    await chat('hi', { projectFolder: 'app', model: 'acme/m' }); // what the user picked counts
    expect(model.last.model).toBe('m');
    await chat('hi', { projectFolder: 'app', model: 'auto' });
    expect(model.last.model).toBe('coder');
  });

  it('works up to tools.projectFolders.maxIterations, other chats up to agent.maxIterations', async () => {
    await boot({ agent: { maxIterations: 2 }, tools: { projectFolders: { maxIterations: 5 } } });
    await ctx.m.folders.create(me, { name: 'app' });
    let n = 0;
    model.next = (b) => (b.tools?.length ? [{ name: 'write_file', args: { path: `f${++n}.txt`, content: 'x' } }] : 'out of steps');
    await chat('hi', { projectFolder: 'app' });
    expect(n).toBe(5);
    n = 0;
    await chat('hi');
    expect(n).toBe(2);
  });

  it('delegated work happens in the same folder', async () => {
    await boot();
    await ctx.m.folders.create(me, { name: 'app' });
    model.next = (b) => {
      const text = b.messages.map((m) => m.content).join('\n');
      if (text.includes('subagent')) return text.includes('OK wrote') || b.messages.some((m) => m.role === 'tool') ? 'child done' : [{ name: 'write_file', args: { path: 'child.txt', content: 'x' } }];
      return b.messages.some((m) => m.role === 'tool') ? 'done' : [{ name: 'delegate_task', args: { goal: 'write a file' } }];
    };
    await chat('delegate', { projectFolder: 'app' });
    expect(existsSync(join(projectFolder(ctx.dir, 'alice', 'app')!.dir, 'child.txt'))).toBe(true);
  });

  it('/folder lists, creates, switches and leaves', async () => {
    await boot();
    const { sessionId } = await chat('hi');
    const say = async (text: string) => (await ctx.m.commands.handle({ input: text, principal: me, platform: 'web', sessionId }));
    const text = async (t: string) => (await say(t)).output;
    expect(await text('/folder')).toContain('You have none yet');
    expect(await say('/folder new My App')).toMatchObject({ data: { folder: 'my-app' } });
    await expect(say('/folder new git@github.com:me/x.git')).rejects.toThrow(/web address/);
    expect(await say('/folder new other')).toMatchObject({ data: { folder: 'other' } });
    expect(await text('/folder')).toMatch(/works in the project folder "other"[\s\S]*my-app/);
    expect(await say('/folder my-app')).toMatchObject({ data: { folder: 'my-app' } });
    expect(await text('/folder nothing')).toContain('There is no project folder "nothing"');
    await chat('hi', { sessionId });
    expect(system()).toContain('Project folder: my-app.');
    expect(await say('/folder none')).toMatchObject({ data: { folder: null } });
    await chat('hi', { sessionId });
    expect(system()).not.toContain('Project folder');
  });

  it('@diff runs git in the folder of the run', async () => {
    await boot();
    await ctx.m.folders.create(me, { name: 'app' });
    const { dir } = projectFolder(ctx.dir, 'alice', 'app')!;
    const c = { ...(ctx.m.services as object) };
    const run = { principal: me, workdir: dir, folder: { kind: 'project', dir, name: 'app' }, services: c } as never;
    await gitText(run, ['init', '-q']);
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    await gitText(run, ['add', 'a.txt']);
    writeFileSync(join(dir, 'a.txt'), 'two\n');
    await chat('look at @diff', { projectFolder: 'app' });
    expect(model.last.messages.at(-1)!.content).toContain('+two');
  });
});

describe('the HTTP API', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  const who: Record<string, string> = {};
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, user: string | undefined, payload?: unknown) =>
    app.inject({ method, url, headers: user ? { authorization: `Bearer ${who[user]}` } : {}, payload: payload as never });

  beforeAll(async () => {
    ctx = await makeMercury();
    app = await createServer(ctx.m);
    for (const username of ['root', 'eve']) who[username] = (await call('POST', '/api/auth/register', undefined, { username, password: `${username}-long-password` })).json().token;
  });
  afterAll(async () => {
    await app.close();
    await ctx.close();
  });

  it('creates, lists and deletes the folders of the user who asks', async () => {
    expect((await call('GET', '/api/folders', undefined)).statusCode).toBe(401);
    expect((await call('POST', '/api/folders', 'eve', { name: 'Shop' })).json()).toMatchObject({ folder: { name: 'shop', entries: 0 } });
    expect((await call('POST', '/api/folders', 'eve', { name: 'shop' })).statusCode).toBe(409);
    expect((await call('POST', '/api/folders', 'eve', { name: '..' })).statusCode).toBe(400);
    expect((await call('GET', '/api/folders', 'eve')).json().folders).toMatchObject([{ name: 'shop' }]);
    expect((await call('GET', '/api/folders', 'root')).json().folders).toEqual([]);
    expect((await call('DELETE', '/api/folders/shop', 'root')).statusCode).toBe(404);
    expect((await call('DELETE', '/api/folders/shop', 'eve')).statusCode).toBe(200);
    expect((await call('GET', '/api/folders', 'eve')).json().folders).toEqual([]);
  });

  it('refuses addresses it may not open', async () => {
    for (const url of ['https://127.0.0.1/x', 'http://93.184.215.14/x', 'https://me:pw@93.184.215.14/x', 'file:///etc']) expect((await call('POST', '/api/folders', 'eve', { url })).statusCode, url).toBeGreaterThanOrEqual(400);
    expect((await call('GET', '/api/folders', 'eve')).json().folders).toEqual([]);
  });

  it('a chat names its folder once; a wrong name leaves no conversation behind', async () => {
    await call('POST', '/api/folders', 'eve', { name: 'app' });
    const bad = await call('POST', '/api/chat', 'eve', { message: 'hi', folder: 'missing' });
    expect(bad.statusCode).toBe(404);
    expect((await call('GET', '/api/sessions', 'eve')).json().sessions).toEqual([]);
    const { sessionId } = (await call('POST', '/api/chat', 'eve', { message: 'hi', folder: 'app' })).json();
    const detail = async () => (await call('GET', `/api/sessions/${sessionId}`, 'eve')).json().session;
    expect(await detail()).toMatchObject({ id: sessionId, folder: 'app' });
    expect(await detail()).not.toHaveProperty('meta'); // it holds the summary of earlier messages
    // Switch, leave, and rename without touching the folder.
    await call('POST', '/api/folders', 'eve', { name: 'two' });
    expect((await call('PATCH', `/api/sessions/${sessionId}`, 'eve', { folder: 'two' })).statusCode).toBe(200);
    expect((await detail()).folder).toBe('two');
    await call('PATCH', `/api/sessions/${sessionId}`, 'eve', { title: 'Renamed' });
    expect(await detail()).toMatchObject({ title: 'Renamed', folder: 'two' });
    expect((await call('PATCH', `/api/sessions/${sessionId}`, 'eve', { folder: 'missing' })).statusCode).toBe(404);
    await call('PATCH', `/api/sessions/${sessionId}`, 'eve', { folder: null });
    expect(await detail()).toMatchObject({ title: 'Renamed' });
    expect((await detail()).folder ?? null).toBeNull();
    expect((await call('PATCH', `/api/sessions/${sessionId}`, 'root', { folder: 'app' })).statusCode).toBe(404);
  });
});

describe('the command line', () => {
  it('works in the folder it is started in when that is a software project', async () => {
    const { m, close } = await makeMercury();
    try {
      const plain = temp();
      const project = temp();
      writeFileSync(join(project, 'package.json'), '{}');
      expect(chatFolder(m, {}, plain)).toBeUndefined();
      expect(chatFolder(m, {}, project)).toEqual({ kind: 'local', dir: project });
      expect(chatFolder(m, { 'no-folder': true }, project)).toBeUndefined();
      expect(chatFolder(m, { folder: plain }, project)).toEqual({ kind: 'local', dir: plain });
      expect(() => chatFolder(m, { folder: true }, project)).toThrow(/needs a folder/);
      expect(() => chatFolder(m, { folder: '/' }, project)).toThrow(/cannot work in/);
    } finally {
      await close();
    }
  });

  it('the prompt says where commands run', async () => {
    const model = await new StandInModel().start();
    const dir = temp();
    const text = async (backend: string) => {
      const { m, close } = await makeMercury({ ...model.config(), tools: { terminal: { backend } } });
      try {
        await m.agent.run({ input: 'hi', principal: SYSTEM_PRINCIPAL, platform: 'cli', folder: { kind: 'local', dir } });
        return model.last.messages[0]!.content;
      } finally {
        await close();
      }
    };
    try {
      expect(await text('local')).not.toContain('Linux container');
      expect(await text('auto')).toContain('Linux container that sees only this folder; its .git is read-only');
    } finally {
      await model.stop();
    }
  });
});
