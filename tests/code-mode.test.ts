/**
 * v6.6.0 (GAPS §2cs): code mode. What a shell command does, what each mode allows, the conversation that keeps
 * it, the check before the end, reading at the same time, and taking back what a command changed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AnthropicProvider, CODE_PROMPT, ConfigSchema, MODE_PROMPT, OpenAICompatibleProvider, WorkLog, actsOutside, checkLine, checkOf, classifyCodeCall, commandAllowed, commandKey, costOf, createAcpState, deletesOnlyInside, handleAcpMessage, isCodeTool, isReadOnly, localRunFolder, namesOutside, readShell,
  storedCode, systemPrompt, withCode, type CodeMode, type PendingApproval, type RunResult,
  previewChange, readArguments,
} from '@mercury/core';
import { approvalReply } from '@mercury/gateway';
import { acpCall, createAcpAgent, requestPermissionFromClient, type Mercury } from '@mercury/runtime';
import { createServer } from '@mercury/server';
import { discoverChecks, watchFolder } from '@mercury/tools';
import { askInTerminal, codeOptions } from '../packages/cli/src/repl.js';
import { parseArgs } from '../packages/cli/src/args.js';
import { StandInModel, type Answer, type SentBody } from './helpers/stand-in-model.js';
import { makeMercury } from './helpers.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers of routes and requests to an editor, checked field by field
type Loose = any;

const dirs: string[] = [];
const temp = (): string => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'mercury-code-')));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('tool arguments on the wire', () => {
  it('reads arguments that a gateway sends as an object', () => {
    expect(readArguments({ pattern: 'x' }, false)).toEqual({ arguments: { pattern: 'x' } });
    expect(readArguments('{"pattern":"x"}', false)).toEqual({ arguments: { pattern: 'x' } });
    expect(readArguments('{"pattern":', false)).toMatchObject({ incomplete: true });
  });
});

describe('what a command does', () => {
  it('is read with its quotes, redirections and parts', () => {
    expect(readShell(`git commit -m "a; b" && echo 'x > y' 2>&1 | tee out.txt > log`)).toEqual({
      opaque: false,
      parts: [
        { words: ['git', 'commit', '-m', 'a; b'], writes: [], expands: false },
        { words: ['echo', 'x > y'], writes: [], expands: false },
        { words: ['tee', 'out.txt'], writes: ['log'], expands: false },
      ],
    });
    expect(readShell('cat a # rm b\nls').parts.map((p) => p.words)).toEqual([['cat', 'a'], ['ls']]);
    expect(readShell('ls 2>/dev/null').parts[0]!.writes).toEqual([]);
    for (const c of ['echo $(id)', 'echo `id`', 'cat <<E\nx\nE', '(ls)', 'sleep 9 &', "echo 'open", 'echo "$(id)"', 'ls >']) expect(readShell(c).opaque, c).toBe(true);
  });

  it.each([
    'ls -la', 'cat a.ts | head -5', 'rg -n "foo|bar" src', 'git status && git diff --stat', 'git log --oneline -5', 'git -C sub show HEAD:a', 'find . -name "*.ts" -not -path "./x/*"', "sed -n '1,20p' a.ts",
    'cd src && wc -l *.ts', 'npm ls', 'node --version', 'git branch -a', 'git stash list', "awk '{print $1}' a", 'cat a 2>/dev/null', 'du -sh . ; df -h', 'sort a | uniq -c | sort -rn', 'go env GOPATH',
  ])('only reads: %s', (c) => expect(isReadOnly(c)).toBe(true));

  it.each([
    'rm a', 'cat a > b', 'echo x >> b', 'git commit -m x', 'git checkout -- a', 'git branch new', 'git stash', 'git -c core.pager=touch log', 'git diff --output=x', 'find . -delete', 'find . -exec rm {} +', 'sed -i s/a/b/ x',
    "sed -n 'w out' a", "awk '{print > \"f\"}' a", "awk 'BEGIN{system(\"id\")}'", 'npm test', 'node a.js', 'python3 -c "1"', 'sort -o a a', 'uniq a b', 'ls $(touch x)', 'ls; touch x', 'ls & touch x', 'echo $HOME', 'env ls',
    'xargs rm', 'tee a', 'curl https://x.org', 'fd -x rm', 'rg --pre cat x', 'git config user.name x', 'git tag v1', 'git remote add a b', 'yq -i .a=1 f', 'date -s 1', 'go env -w A=b', 'make', './run.sh', 'LS=1 ls', 'ls >| f', 'cat .env',
  ])('is not taken as reading only: %s', (c) => expect(isReadOnly(c)).toBe(false));

  it.each([
    'git push', 'git -C x push origin main', 'cd a && git push', 'npm publish', 'yarn npm publish', 'cargo publish', 'docker push x', 'ssh host ls', 'scp a b:', 'bash -c "git push"', 'echo $(git push)', 'env A=1 git push', 'sudo ssh x',
    'curl -X POST https://x', 'curl -d a=b https://x', 'curl -XDELETE https://x', 'wget --post-data=a https://x', 'gh pr create', 'gh pr merge 1', 'aws s3 cp a s3://b', 'kubectl apply -f x', 'twine upload dist/*', 'gem push x', 'timeout 5 git push',
  ])('reaches beyond the folder: %s', (c) => expect(actsOutside(c)).toBeTruthy());

  it.each(['git commit -m "push it"', 'npm test', 'curl https://x.org', 'curl -X GET https://x', 'gh pr view 1', 'echo "git push"', 'npm run build:release', 'grep push a', 'docker build .'])('stays here: %s', (c) => expect(actsOutside(c)).toBeUndefined());

  it('names paths outside the folder', () => {
    const dir = temp();
    writeFileSync(join(dir, 'a'), '');
    for (const c of ['cat /etc/hosts', 'cat ../../etc', 'cp a ~/x', 'echo x > /var/new-file', 'ls $HOME', 'cat --file=/etc/hosts']) expect(namesOutside(c, dir), c).toBeTruthy();
    for (const c of ['cat a', 'cat ./a > b', 'ls 2>/dev/null', 'sed s/x/y/ a', 'curl https://x.org/etc', 'cat /no/such/file', 'echo x > /tmp/y', `cat ${dir}/a`]) expect(namesOutside(c, dir), c).toBeUndefined();
    mkdirSync(join(dir, 'sub'));
    expect(namesOutside('cat ../a', dir, join(dir, 'sub'))).toBeUndefined();
  });

  it('deleting stays inside only with plain names', () => {
    for (const c of ['rm -rf dist', 'rm -rf dist build && npm run build', 'cd sub && rm -r out']) expect(deletesOnlyInside(c), c).toBe(true);
    for (const c of ['rm -rf /', 'rm -rf .', 'rm -rf *', 'rm -rf ../x', 'rm -rf ~', 'rm -rf $DIR', 'rm -rf .git', 'rm -rf ./.git/hooks', 'cd / && rm -rf dist', 'rm -rf $(cat x)', 'rm -rf a/../..']) expect(deletesOnlyInside(c), c).toBe(false);
  });

  it('what "do not ask again" covers', () => {
    const keys = (c: string) => commandKey(c).prefix;
    expect(keys('npm test -- a.test.ts')).toBe('npm test');
    expect(keys('npm run build')).toBe('npm run build');
    expect(keys('cd sub && npm test | tail -5')).toBe('npm test');
    expect(keys('python3 -m pytest -q')).toBe('python3 -m pytest');
    expect(keys('git commit -m x')).toBe('git commit');
    for (const c of ['python3 x.py', 'bash x.sh', 'rm a', 'node x.js', 'npm test && npm run build', 'npm test > out', 'A=1 npm test', 'npm test $X', 'npm run', 'env npm test', 'curl https://x']) expect(keys(c), c).toBeUndefined();
    const set = new Set(['cmd:npm test', 'cmd:git add']);
    for (const c of ['npm test', 'npm test -- x', 'git add . && npm test', 'cat a | npm test']) expect(commandAllowed(c, set), c).toBe(true);
    for (const c of ['npm testx', 'npm test; rm a', 'npm test > a', 'npm test $(id)', 'npm install', 'npm test &']) expect(commandAllowed(c, set), c).toBe(false);
    const long = `python3 -c "${'x'.repeat(300)}"`;
    expect(commandKey(long).key).toMatch(/^=[0-9a-f]{64}$/);
    expect(commandAllowed(long, new Set([commandKey(long).key]))).toBe(true);
  });
});

describe('what each mode allows', () => {
  const place = { folder: { kind: 'local' as const, dir: '/work' }, contained: false };
  const tool = (name: string, over: Record<string, unknown> = {}) => ({ name, toolset: 'files', risk: 'moderate' as const, ...over });
  const run = (mode: CodeMode, name: string, args: Record<string, unknown> = {}, over: Record<string, unknown> = {}, allowed: string[] = [], contained = false) =>
    classifyCodeCall({ mode, allowed: new Set(allowed) }, tool(name, over), args, { ...place, contained }).decision;
  const safe = { risk: 'safe' };

  it.each<[string, Record<string, unknown>, Record<string, unknown>, string, string, string]>([
    ['read_file', { path: 'a' }, safe, 'allow', 'allow', 'allow'],
    ['web_search', {}, safe, 'allow', 'allow', 'allow'],
    ['package_info', {}, { risk: 'safe', hostAccess: true }, 'allow', 'allow', 'allow'],
    ['run_checks', {}, {}, 'allow', 'allow', 'allow'],
    ['run_checks', { kinds: ['format'] }, {}, 'deny', 'ask', 'allow'],
    ['diagnostics', {}, {}, 'allow', 'allow', 'allow'],
    ['edit_file', { path: 'a' }, {}, 'deny', 'ask', 'allow'],
    ['make_dir', { path: 'a' }, safe, 'deny', 'ask', 'allow'],
    ['delete_file', { path: 'a' }, { risk: 'dangerous' }, 'deny', 'ask', 'allow'],
    ['git_commit', {}, {}, 'deny', 'ask', 'allow'],
    ['git_branch', { action: 'list' }, {}, 'allow', 'allow', 'allow'],
    ['terminal', { command: 'git diff' }, {}, 'allow', 'allow', 'allow'],
    ['terminal', { command: 'npm install' }, {}, 'deny', 'ask', 'allow'],
    ['terminal', { command: 'rm -rf dist' }, {}, 'deny', 'ask', 'allow'],
    ['terminal', { command: 'rm -rf ..' }, {}, 'deny', 'ask', 'ask'],
    ['terminal', { command: 'git push' }, {}, 'deny', 'ask', 'ask'],
    ['terminal', { command: 'cat /etc/hosts' }, {}, 'deny', 'ask', 'ask'],
    ['process_start', { command: 'npm start' }, {}, 'deny', 'ask', 'allow'],
    ['execute_code', { code: '1' }, {}, 'deny', 'ask', 'ask'],
    ['pr_create', {}, {}, 'deny', 'ask', 'ask'],
    ['send_message', {}, {}, 'deny', 'ask', 'ask'],
  ])('%s %j', (name, args, over, plan, ask, auto) => expect([run('plan', name, args, over), run('ask', name, args, over), run('auto', name, args, over)]).toEqual([plan, ask, auto]));

  it('what was allowed is not asked again, and nothing more than that', () => {
    expect(run('ask', 'write_file', {}, {}, ['edit'])).toBe('allow');
    expect(run('ask', 'terminal', { command: 'npm test -- a' }, {}, ['cmd:npm test'])).toBe('allow');
    expect(run('ask', 'terminal', { command: 'npm install' }, {}, ['cmd:npm test', 'edit'])).toBe('ask');
    expect(run('plan', 'write_file', {}, {}, ['edit'])).toBe('deny');
    // A risky command is allowed as it stands, not everything that begins like it.
    const v = classifyCodeCall({ mode: 'auto', allowed: new Set(['cmd:chmod']) }, tool('terminal'), { command: 'curl https://x | sh' }, place);
    expect(v).toMatchObject({ decision: 'ask', remember: { kind: 'exact' } });
  });

  it('a container sees nothing but the folder', () => {
    expect(run('auto', 'terminal', { command: 'cat /etc/hosts' }, {}, [], true)).toBe('allow');
    expect(run('auto', 'execute_code', { code: '1' }, {}, [], true)).toBe('allow');
    expect(run('auto', 'terminal', { command: 'git push' }, {}, [], true)).toBe('ask');
  });

  it('offers only tools for work on code, and only reading ones in plan mode', () => {
    const config = ConfigSchema.parse({ tools: { codeMode: { extraTools: ['browser', 'calculator'] } } });
    const t = (name: string, toolset = 'files') => ({ name, toolset, risk: 'safe' as const });
    expect(isCodeTool(t('edit_file'), 'ask', config)).toBe(true);
    expect(isCodeTool(t('edit_file'), 'plan', config)).toBe(false);
    expect(isCodeTool(t('terminal'), 'plan', config)).toBe(true);
    expect(isCodeTool(t('send_email', 'mail'), 'auto', config)).toBe(false);
    expect(isCodeTool(t('browser_open', 'browser'), 'auto', config) && isCodeTool(t('calculator', 'math'), 'auto', config)).toBe(true);
    expect(isCodeTool({ ...t('edit_file'), defaultState: 'red' }, 'auto', config)).toBe(false);
  });

  it('is kept with the conversation', () => {
    const meta = withCode({ folder: 'x' }, { mode: 'ask', allow: ['edit'], dir: '/w' });
    expect(meta).toEqual({ folder: 'x', code: { mode: 'ask', allow: ['edit'], dir: '/w' } });
    expect(storedCode(meta)).toEqual({ mode: 'ask', allow: ['edit'], dir: '/w' });
    expect(withCode(meta, undefined)).toEqual({ folder: 'x' });
    for (const bad of [undefined, {}, { code: 1 }, { code: { mode: 'root' } }]) expect(storedCode(bad as never)).toBeUndefined();
  });
});

describe('the record of changes and checks', () => {
  it.each<[string, string | undefined, boolean]>([
    ['npm test', 'test', false], ['npm run lint', 'lint', false], ['npx vitest run a.test.ts', 'test', false], ['python3 -m pytest -q', 'test', false], ['cd sub && npx tsc --noEmit', 'types', false], ['npm test | tail -5', 'test', true], ['npm test || true', 'test', true],
    ['npm test && npm run lint', 'test lint', false], ['CI=1 yarn test', 'test', false], ['./gradlew test', 'test', false], ['mvn -q test', 'test', false], ['go vet ./...', 'types', false], ['make', 'build', false], ['make test', 'test', false], ['node --test', 'test', false],
    ['pnpm exec eslint .', 'lint', false], ['uv run pytest', 'test', false], ['echo "npm test"', undefined, false], ['npm install', undefined, false], ['cat test.ts', undefined, false], ['python3 a.py', undefined, false],
  ])('%s', (command, kind, piped) => expect(checkOf(command)).toEqual(kind ? { kinds: kind.split(' '), piped } : undefined));

  const edit = (l: WorkLog, path = 'a.ts') => l.note('edit_file', { path }, { content: '' });
  const check = (l: WorkLog, exitCode: number, command = 'npm test') => l.note('terminal', { command }, { content: '', isError: exitCode !== 0, data: { exitCode } });

  it('counts a check only after the last change', async () => {
    const l = new WorkLog();
    expect(l.summary()).toBeUndefined();
    check(l, 0);
    expect(l.summary()).toBeUndefined(); // nothing changed
    edit(l);
    expect(l.summary()).toMatchObject({ state: 'unchecked', files: 1 });
    expect(await l.reminder(undefined)).toMatch(/a\.ts changed after the last check/);
    check(l, 0);
    expect(l.summary()).toEqual({ state: 'passed', files: 1, checks: [{ kind: 'test', status: 'passed' }] });
    expect(await l.reminder(undefined)).toBeUndefined();
    edit(l, 'b.ts');
    expect(l.summary()!.state).toBe('unchecked');
  });

  it('a failure stays one until the same kind of check passes', () => {
    const l = new WorkLog();
    edit(l);
    check(l, 1);
    expect(l.summary()!.state).toBe('failed');
    edit(l);
    check(l, 0, 'npm run lint');
    expect(l.summary()!.state).toBe('failed');
    check(l, 0);
    expect(l.summary()!.state).toBe('passed');
  });

  it('reminds twice at most, not again when nothing happened, and not where there is nothing to run', async () => {
    const l = new WorkLog();
    edit(l);
    expect(await l.reminder(async () => false)).toBeUndefined();
    expect(await l.reminder(async () => true)).toBeTruthy();
    expect(await l.reminder(async () => true)).toBeUndefined();
    check(l, 1);
    expect(await l.reminder(async () => true)).toMatch(/result of test is a failure/);
    check(l, 1);
    expect(await l.reminder(async () => true)).toBeUndefined();
  });

  it('texts and pictures need no check, a missing program is none, a pipe hides the result', () => {
    const l = new WorkLog();
    edit(l, 'README.md');
    edit(l, 'docs/x.png');
    expect(l.summary()).toBeUndefined();
    l.note('terminal', { command: 'touch x' }, { content: '', data: { exitCode: 0 }, fileChanges: [{ path: '/w/x.py' }] });
    check(l, 127, 'pytest');
    expect(l.summary()!.state).toBe('unchecked');
    check(l, 0, 'pytest | tail -3');
    expect(l.summary()!.state).toBe('ran');
    l.note('run_checks', {}, { content: '', data: { checks: [{ kind: 'test', command: 'x', status: 'passed' }, { kind: 'lint', command: 'x', status: 'missing' }] } });
    expect(l.summary()).toMatchObject({ state: 'passed', checks: [{ kind: 'test', status: 'passed' }] });
  });
});

describe('the prompt', () => {
  const parts = { persona: 'P', canary: 'C', platform: 'cli', workdir: '/w', userName: 'u', depth: 0 } as unknown as Parameters<typeof systemPrompt>[0];

  it('begins with everything that stays the same, whatever the mode, the memory and the time', () => {
    const a = systemPrompt({ ...parts, code: 'plan', memory: 'M1' });
    const b = systemPrompt({ ...parts, code: 'auto', memory: 'M2', extra: 'E' });
    expect(a.text.slice(0, a.stable)).toBe(b.text.slice(0, b.stable));
    expect(a.text.slice(0, a.stable)).toContain(CODE_PROMPT);
    expect(a.text.slice(a.stable)).toContain(MODE_PROMPT.plan);
    expect(a.text.slice(a.stable)).toMatch(/Today: \d{4}-\d\d-\d\d\n/);
    const chat = systemPrompt({ ...parts, memory: 'M' });
    expect(chat.text).not.toContain('## Mode');
    expect(chat.text.indexOf('Date/time: ')).toBeGreaterThan(chat.stable);
  });
});

describe('changes shown before they are made', () => {
  it('signs, context, gaps and limits', () => {
    const before = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n') + '\n';
    const after = before.replace('l3\n', 'L3\n').replace('l25\n', '');
    expect(previewChange('a', before, after).lines).toEqual([' l1', ' l2', '-l3', '+L3', ' l4', ' l5', ' l6', '@ 22', ' l22', ' l23', ' l24', '-l25', ' l26', ' l27', ' l28']);
    expect(previewChange('a', undefined, 'x\ny\n').lines).toEqual(['+x', '+y']);
    expect(previewChange('a', 'x\n', undefined).lines).toEqual(['-x']);
    expect(previewChange('a', '', 'x\n'.repeat(500))).toMatchObject({ more: 300 });
    expect(previewChange('a', 'a\0b', 'c').lines).toEqual([]);
  });
});

describe('what a command changed in a folder', () => {
  it('is found by comparing, with the earlier content, and without what is left out', async () => {
    const data = temp();
    const dir = temp();
    const put = (n: string, t: string) => writeFileSync(join(dir, n), t);
    const { readdirSync } = await import('node:fs');
    const list = (d: string) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
    put('same', '1');
    put('edited', 'old');
    put('gone', 'g');
    const limits = { maxFiles: 10, maxMb: 1 };
    const watch = () => watchFolder(data, dir, list, limits);
    const changed = (await watch())!;
    put('edited', 'new');
    put('same', '1'); // written again with the same text
    rmSync(join(dir, 'gone'));
    put('made', 'm');
    const found = await changed();
    expect(found.map((c) => [c.path.slice(dir.length + 1), c.before && readFileSync(c.before, 'utf8')])).toEqual([['edited', 'old'], ['gone', 'g'], ['made', undefined]]);
    // The next look starts from the new state, and copies only what differs.
    const again = (await watch())!;
    expect(await again()).toEqual([]);
    expect(readFileSync(found[0]!.before!, 'utf8')).toBe('old'); // still there for whoever is using it
    for (let i = 0; i < 12; i++) put(`n${i}`, '');
    expect(await watch()).toBeUndefined();
  });
});

describe('checks of a project', () => {
  it('finds those of Maven, Gradle, make and plain Python, and takes no placeholder for a test', () => {
    const with_ = (files: Record<string, string>) => {
      const d = temp();
      for (const [n, t] of Object.entries(files)) {
        mkdirSync(join(d, n, '..'), { recursive: true });
        writeFileSync(join(d, n), t);
      }
      return discoverChecks(d).map((c) => c.command);
    };
    expect(with_({ 'pom.xml': '' })).toEqual(['mvn -q -B test-compile', 'mvn -q -B test']);
    expect(with_({ 'build.gradle.kts': '', gradlew: '' })).toEqual(['./gradlew -q testClasses', './gradlew -q test']);
    expect(with_({ Makefile: 'test: x\n\tpytest\nlint:\n\truff\nTEST := 1\n' })).toEqual(['make test', 'make lint']);
    expect(with_({ 'tests/test_a.py': '' })).toEqual(['pytest -q']);
    expect(with_({ 'pyproject.toml': '[project]\nname="x"' })).toEqual(['pytest -q']);
    expect(with_({ 'pyproject.toml': '[tool.ruff]\n[tool.mypy]' })).toEqual(['pytest -q', 'ruff check .', 'mypy .']);
    expect(with_({ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' })).toEqual([]);
  });
});

describe('a conversation in code mode', () => {
  const model = new StandInModel();
  let m: Mercury;
  let close: () => Promise<void>;
  let dir: string;
  let asked: PendingApproval[];
  let answer: (req: PendingApproval) => boolean | 'always';
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  beforeEach(async () => {
    model.reset();
    ({ m, close } = await makeMercury(model.config()));
    m.users.register('ann', 'a-long-password-1');
    dir = temp();
    writeFileSync(join(dir, 'a.js'), 'let a = 1;\n');
    writeFileSync(join(dir, 'package.json'), '{"scripts":{"test":"node --check a.js"}}');
    asked = [];
    answer = () => true;
    m.approvals.setHandler('cli', async (req) => {
      asked.push(req);
      return answer(req);
    });
  });
  afterEach(() => close());

  const run = (input: string, over: Record<string, unknown> = {}): Promise<RunResult> => m.agent.run({ principal: m.principalFor(), input, platform: 'cli', folder: localRunFolder(dir), codeMode: 'ask', ...over });
  /** The steps of the run; Mercury also asks for a title and the like. */
  const steps = () => model.bodies.filter((b) => b.tools?.length);
  /** Answers one after the other; the last one stays. */
  const say = (...answers: Answer[]) => (model.next = (b) => (b.tools?.length ? answers[Math.min(steps().length, answers.length) - 1]! : 'title'));
  const last = () => steps().at(-1)!;
  const results = (b: SentBody = last()) => b.messages.filter((x) => x.role === 'tool').map((x) => x.content);
  const READ = [{ name: 'read_file', args: { path: 'a.js' } }];
  const EDIT = [{ name: 'edit_file', args: { path: 'a.js', old_text: '1', new_text: '2' } }];
  const CHECK = [{ name: 'run_checks', args: {} }];
  const sh = (command: string) => [{ name: 'terminal', args: { command } }];

  it('sends its own prompt and fewer tools, and needs a folder', async () => {
    const chat = await run('hi', { codeMode: undefined });
    expect(chat.codeMode).toBeUndefined();
    const all = last().tools!.length;
    const r = await run('hi');
    expect(r.codeMode).toBe('ask');
    expect(last().tools!.length).toBeLessThan(all / 2);
    expect(last().tools!.map((t) => t.function.name)).toEqual(expect.arrayContaining(['edit_file', 'run_checks', 'terminal']));
    expect(last().messages[0]!.content).toContain(MODE_PROMPT.ask);
    await run('hi', { codeMode: 'plan' });
    expect(last().tools!.map((t) => t.function.name)).not.toContain('edit_file');
    await expect(run('hi', { folder: undefined, platform: 'web' })).rejects.toThrow(/project folder/);
    await expect(run('hi', { codeMode: 'root' })).rejects.toThrow(/Unknown code mode/);
  });

  it('asks with the change in view, and not about a change that can not work', async () => {
    say(EDIT, READ, EDIT, CHECK, 'ok');
    const r = await run('go');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ tool: 'edit_file', kind: 'change', preview: [{ path: 'a.js', lines: ['-let a = 1;', '+let a = 2;'] }], remember: { kind: 'edit' } });
    expect(results()[0]).toMatch(/not approved: .*read.*user was not asked/is);
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('let a = 2;\n');
    expect(r.check).toEqual({ state: 'passed', files: 1, checks: [{ kind: 'test', status: 'passed' }] });
  });

  it('a refusal changes nothing and tells the model what to do', async () => {
    answer = () => false;
    say(READ, EDIT, sh('touch b'), 'ok');
    await run('go');
    expect(asked.map((a) => a.kind)).toEqual(['change', 'code']);
    expect(results().slice(1).every((x) => /the user did not allow it.*Do not try the same in another way/s.test(x))).toBe(true);
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('let a = 1;\n');
    expect(existsSync(join(dir, 'b'))).toBe(false);
  });

  it('"do not ask again" lasts for the conversation in this folder', async () => {
    answer = () => 'always';
    say(READ, EDIT, [{ name: 'write_file', args: { path: 'b.js', content: 'b' } }], sh('touch c && ls'), sh('touch d'), CHECK, 'ok');
    const r = await run('go');
    expect(asked.map((a) => a.remember!.kind)).toEqual(['edit', 'command']);
    const { sessionId } = r;
    say([{ name: 'write_file', args: { path: 'c.js', content: 'c' } }], CHECK, 'ok');
    model.bodies = [];
    await run('go', { sessionId, codeMode: undefined });
    expect(asked).toHaveLength(2);
    dir = temp();
    model.bodies = [];
    await run('go', { sessionId, codeMode: undefined });
    expect(asked).toHaveLength(3);
  });

  it('plan mode refuses what changes something, also through the shell', async () => {
    say(sh('touch b'), sh('cat a.js'), EDIT, CHECK, 'plan');
    const r = await run('go', { codeMode: 'plan' });
    expect(asked).toEqual([]);
    expect(results()[0]).toMatch(/plan mode.*Put this step into your plan/s);
    expect(results()[1]).toContain('let a = 1;');
    expect(results()[2]).toMatch(/plan mode/);
    expect(results()[3]).toMatch(/PASS/);
    expect(existsSync(join(dir, 'b'))).toBe(false);
    expect(r.check).toBeUndefined();
  });

  it('auto mode works on its own and asks for what leaves the folder', async () => {
    answer = () => false;
    say(READ, EDIT, sh('touch b && rm -rf b'), sh('git push'), CHECK, 'ok');
    const r = await run('go', { codeMode: 'auto' });
    expect(asked.map((a) => a.args.command)).toEqual(['git push']);
    expect(asked[0]!.detail).toMatch(/sends the work to a server/);
    expect(r.check!.state).toBe('passed');
  });

  it('where nobody can answer, a question is a refusal with a way out', async () => {
    m.approvals.setHandler('cli', undefined);
    say(sh('touch b'), 'ok');
    await run('go', { platform: 'scheduler' });
    expect(results()[0]).toMatch(/nobody can be asked here.*auto mode/s);
  });

  it('tools outside code mode are refused even when the model calls them', async () => {
    say([{ name: 'calculator', args: { expression: '1+1' } }], 'ok');
    await run('go', { codeMode: 'auto' });
    expect(results()[0]).toMatch(/not part of code mode/);
  });

  it('a change of the mode reaches the run that is going on', async () => {
    const s = m.memory.episodic.createSession(m.principalFor().userId, { platform: 'cli' });
    model.next = (b) => {
      const n = b.tools?.length ? steps().length : 9;
      if (n === 1) return READ;
      if (n === 2) {
        m.agent.setCodeMode(s.id, 'auto');
        return EDIT;
      }
      return n === 3 ? CHECK : 'ok';
    };
    const r = await run('go', { sessionId: s.id });
    expect(asked).toEqual([]);
    expect(r.codeMode).toBe('auto');
    expect(last().messages[0]!.content).toContain(MODE_PROMPT.auto);
    expect(last().messages[0]!.content).not.toContain(MODE_PROMPT.ask);
    expect(storedCode(m.memory.episodic.getSession(s.id)!.meta)!.mode).toBe('auto');
  });

  it('a run does not end with unchecked changes', async () => {
    say(READ, EDIT, 'finished!', CHECK, 'checked');
    const r = await run('go', { codeMode: 'auto' });
    expect(r.output).toBe('checked');
    expect(r.check!.state).toBe('passed');
    const reminder = last().messages.find((x) => x.role === 'user' && x.content.startsWith('[Mercury]'));
    expect(reminder!.content).toMatch(/a\.js changed after the last check/);
    // The conversation keeps neither the reminder nor the answer before it.
    const kept = m.memory.episodic.messages(r.sessionId).map((x) => x.content);
    expect(kept.some((c) => c.includes('finished!') || c.includes('[Mercury]'))).toBe(false);
  });

  it('a failure that stays is reported, and the run ends', async () => {
    say(READ, [{ name: 'edit_file', args: { path: 'a.js', old_text: '1;', new_text: '(' } }], CHECK, 'done', 'it fails');
    const r = await run('go', { codeMode: 'auto' });
    expect(r.output).toBe('it fails');
    expect(r.check).toMatchObject({ state: 'failed', checks: [{ kind: 'test', status: 'failed' }] });
    m.config.tools.codeMode.finishCheck = false;
    model.bodies = [];
    say(READ, EDIT, 'done');
    expect((await run('go', { codeMode: 'auto' })).output).toBe('done');
  });

  it('reads at the same time, in the order of the calls, and changes one after the other', async () => {
    let now = 0;
    let most = 0;
    const original = m.tools.get('read_file')!;
    m.tools.register({ ...original, execute: async (a: never, ctx) => {
      most = Math.max(most, ++now);
      await new Promise((ok) => setTimeout(ok, 30));
      now--;
      return original.execute(a, ctx);
    } } as never);
    writeFileSync(join(dir, 'b.js'), 'b');
    writeFileSync(join(dir, 'c.js'), 'c');
    const read = (path: string) => ({ name: 'read_file', args: { path } });
    say([read('a.js'), read('b.js'), read('nope'), ...EDIT, read('c.js')], CHECK, 'ok');
    await run('go', { codeMode: 'auto' });
    expect(most).toBe(3);
    expect(results().slice(0, 5).map((x) => /a\.js|b\.js|nope|c\.js|replaced/.exec(x)?.[0])).toEqual(['a.js', 'b.js', 'nope', 'replaced', 'c.js']);
    expect(results()[4]).toContain('c');
  });

  it('what a command changed can be taken back, with /rollback and with the receipt', async () => {
    say(sh('echo "let b;" > a.js; mkdir d; echo x > d/new; rm package.json'), 'ok');
    const r = await run('go', { codeMode: 'auto' });
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('let b;\n');
    expect(r.receipt?.undoable).toBe(true);
    const back = m.receipts.undo(r.receipt!.id, { ...m.principalFor(), role: 'admin' });
    expect(back.restored.length).toBe(3);
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('let a = 1;\n');
    expect(existsSync(join(dir, 'package.json')) && !existsSync(join(dir, 'd/new'))).toBe(true);
    model.bodies = [];
    const again = await run('go', { codeMode: 'auto' });
    m.checkpoints.rollback(undefined, again.sessionId);
    expect(readFileSync(join(dir, 'a.js'), 'utf8')).toBe('let a = 1;\n');
    m.config.tools.codeMode.shellUndo.enabled = false;
    model.bodies = [];
    expect((await run('go', { codeMode: 'auto' })).receipt?.undoable).toBeFalsy();
  });

  it('a filter for tests can not start another command', async () => {
    say([{ name: 'run_checks', args: { kinds: ['test'], test_filter: 'x; touch pwned' } }], 'ok');
    await run('go', { codeMode: 'plan' });
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });

  it('subagents have the same rules, and their work counts', async () => {
    model.next = (b) => {
      const text = b.messages.map((x) => x.content).join('\n');
      const calls = b.messages.filter((x) => x.role === 'tool').length;
      if (text.includes('sub task')) return calls === 0 ? READ : calls === 1 ? EDIT : 'sub done';
      return calls === 0 ? [{ name: 'delegate_task', args: { goal: 'sub task' } }] : calls === 1 && !text.includes('[Mercury]') ? 'done' : calls === 1 ? CHECK : 'ok';
    };
    const r = await run('go');
    expect(asked.map((a) => a.tool)).toEqual(['edit_file']);
    const sub = model.bodies.find((b) => b.messages.some((x) => x.content === 'sub task'))!;
    expect(sub.messages[0]!.content).toContain(MODE_PROMPT.ask);
    expect(r.check).toMatchObject({ state: 'passed', files: 1 });
  });

  it('/code shows and changes it', async () => {
    const s = m.memory.episodic.createSession(m.principalFor().userId, { platform: 'cli' });
    const cmd = (input: string, folder = true) => m.commands.handle({ principal: m.principalFor(), input, platform: 'cli', sessionId: s.id, ...(folder ? { folder: localRunFolder(dir) } : {}) });
    expect((await cmd('/code')).output).toMatch(/: off/);
    expect((await cmd('/code plan', false)).output).toMatch(/Choose one first/);
    expect((await cmd('/code plan')).data).toEqual({ code: 'plan' });
    expect((await cmd('/code')).output).toMatch(/: plan/);
    expect((await cmd('/code fast')).output).toMatch(/no code mode "fast"/);
    say('ok');
    expect((await cmd('hello')).run!.codeMode).toBe('plan');
    expect((await cmd('/code off')).data).toEqual({ code: null });
    expect((await cmd('hello')).run!.codeMode).toBeUndefined();
  });
});

describe('the prompt cache of the providers', () => {
  let sent: Array<Record<string, Loose>>;
  let reply: (body: Record<string, Loose>) => { status?: number; json: unknown };
  const real = globalThis.fetch;
  beforeEach(() => {
    sent = [];
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      sent.push(body);
      const { status = 200, json } = reply(body);
      return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = real; });

  const MARK = { cache_control: { type: 'ephemeral' } };
  const call = (id: string) => ({ id, name: 'read_file', arguments: {} });
  const messages = [
    { role: 'system', content: 'fixed|today', stable: 6 }, { role: 'user', content: 'go' }, { role: 'assistant', content: '', toolCalls: [call('a'), call('b')] },
    { role: 'tool', content: 'A', toolCallId: 'a' }, { role: 'tool', content: 'B', toolCallId: 'b' },
  ];
  const tools = [{ name: 'read_file', description: 'd', parameters: { type: 'object', properties: {} } }];
  const marks = (v: unknown) => (JSON.stringify(v).match(/cache_control/g) ?? []).length;

  it('Anthropic: marks behind the fixed part and at the last two messages, and counts what came from the cache', async () => {
    const p = new AnthropicProvider({ id: 'anthropic', apiKey: 'k', baseUrl: 'http://x', timeoutMs: 1000 } as never);
    reply = () => ({ json: { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 80, cache_creation_input_tokens: 10 }, stop_reason: 'end_turn' } });
    const r = await p.chat({ model: 'claude-x', messages, tools } as never);
    expect(sent[0]!.system).toEqual([{ type: 'text', text: 'fixed|', ...MARK }, { type: 'text', text: 'today' }]);
    expect(sent[0]!.messages[0].content[0]).toMatchObject(MARK);
    expect(sent[0]!.messages[2].content.map((b: object) => 'cache_control' in b)).toEqual([false, true]);
    expect(marks(sent[0])).toBe(3); // four are allowed
    expect(r.usage).toMatchObject({ inputTokens: 100, outputTokens: 5, cachedTokens: 80, cacheWriteTokens: 10 });
    // Without tools it is a single question: writing into the cache would only cost.
    await p.chat({ model: 'claude-x', messages: messages.slice(0, 2) } as never);
    expect(marks(sent[1])).toBe(0);
  });

  it('a service that does not know the marks is asked again without them, once', async () => {
    const p = new AnthropicProvider({ id: 'gateway', apiKey: 'k', baseUrl: 'http://x', timeoutMs: 1000 } as never);
    reply = (b) => (marks(b) ? { status: 400, json: { error: { message: 'cache_control: Extra inputs are not permitted' } } } : { json: { content: [{ type: 'text', text: 'ok' }] } });
    await p.chat({ model: 'claude-x', messages, tools } as never);
    await p.chat({ model: 'claude-x', messages, tools } as never);
    expect(sent.map(marks)).toEqual([3, 0, 0]);
    expect(sent[1]!.system).toBe('fixed|today');
  });

  it('Abacus weights its number of input tokens by price; the real one is counted', async () => {
    const p = new OpenAICompatibleProvider({ id: 'chatllm', type: 'chatllm', apiKey: 'k', baseUrl: 'http://x', timeoutMs: 1000 } as never);
    const ask = async (usage: object) => {
      reply = () => ({ json: { choices: [{ message: { content: 'ok' } }], usage: { completion_tokens: 5, ...usage } } });
      return (await p.chat({ model: 'claude-x', messages, tools } as never)).usage;
    };
    expect(await ask({ prompt_tokens: 20_280, raw_input_tokens: 4, cache_creation_input_tokens: 16_221 })).toEqual({ inputTokens: 16_225, outputTokens: 5, cacheWriteTokens: 16_221 });
    expect(await ask({ prompt_tokens: 461, raw_input_tokens: 11, cache_read_input_tokens: 9_012, prompt_tokens_details: { cached_tokens: 9_012 } })).toEqual({ inputTokens: 9_023, outputTokens: 5, cachedTokens: 9_012 });
    // An answer that is streamed has no `raw_input_tokens`.
    expect(await ask({ prompt_tokens: 814, prompt_tokens_details: { cached_tokens: 16_215 } })).toEqual({ inputTokens: 16_218, outputTokens: 5, cachedTokens: 16_215 });
    expect(await ask({ prompt_tokens: 12 })).toEqual({ inputTokens: 12, outputTokens: 5 });
  });

  it('OpenRouter: marks for Claude only', async () => {
    const p = new OpenAICompatibleProvider({ id: 'openrouter', type: 'openrouter', apiKey: `sk-or-v1-${'0'.repeat(64)}`, baseUrl: 'http://x', timeoutMs: 1000 } as never);
    reply = () => ({ json: { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 60 } } } });
    const r = await p.chat({ model: 'anthropic/claude-x', messages, tools } as never);
    expect(sent[0]!.messages[0].content).toEqual([{ type: 'text', text: 'fixed|', ...MARK }, { type: 'text', text: 'today' }]);
    expect(marks(sent[0])).toBe(3);
    expect(r.usage).toMatchObject({ inputTokens: 100, cachedTokens: 60 });
    await p.chat({ model: 'openai/gpt-x', messages, tools } as never);
    expect(marks(sent[1])).toBe(0);
    expect(sent[1]!.messages[0].content).toBe('fixed|today');
  });

  it('costs less for what came from the cache', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 900_000, cacheWriteTokens: 100_000 };
    const price = { costPer1MInput: 10, costPer1MOutput: 0 };
    expect(costOf({ ...price, id: 'anthropic/claude-x' }, usage)).toBeCloseTo(0.9 + 1.25);
    expect(costOf({ ...price, id: 'openai/gpt' }, usage)).toBeCloseTo(10); // no price known: the full one
    expect(costOf({ ...price, id: 'openai/gpt', costPer1MCached: 1 }, usage)).toBeCloseTo(0.9 + 1);
    expect(costOf({ ...price, id: 'x' }, { inputTokens: 100_000, outputTokens: 0 })).toBeCloseTo(1);
  });
});

describe('code mode in the front-ends', () => {
  const model = new StandInModel();
  beforeAll(() => model.start());
  afterAll(() => model.stop());
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  beforeEach(async () => {
    model.reset();
    ctx = await makeMercury(model.config());
    ctx.m.users.register('ann', 'a-long-password-1');
  });
  afterEach(() => ctx.close());

  it('web: starts, shows, changes and ends it, and answers a question with "always"', async () => {
    const { m } = ctx;
    const app = await createServer(m);
    const { token } = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ann', password: 'a-long-password-1' } })).json();
    const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
      const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
      return { status: r.statusCode, body: r.json() };
    };
    try {
      expect((await call('GET', '/api/folders')).body).toEqual({ folders: [], codeMode: 'ask' });
      await call('POST', '/api/folders', { name: 'app' });
      expect((await call('POST', '/api/chat', { message: 'hi', folder: 'app', codeMode: 'root' })).status).toBe(400);
      expect((await call('POST', '/api/chat', { message: 'hi', codeMode: 'ask' })).status).toBe(400);
      const { sessionId } = (await call('POST', '/api/chat', { message: 'hi', folder: 'app', codeMode: 'plan' })).body;
      const session = async () => (await call('GET', `/api/sessions/${sessionId}`)).body.session;
      expect(await session()).toMatchObject({ folder: 'app', code: 'plan' });
      expect((await call('PATCH', `/api/sessions/${sessionId}`, { code: 'ask' })).status).toBe(200);
      expect((await call('PATCH', `/api/sessions/${sessionId}`, { code: 'x' })).status).toBe(400);
      expect((await call('PATCH', '/api/sessions/ses_none', { code: 'ask' })).status).toBe(404);
      expect(await session()).toMatchObject({ code: 'ask' });

      model.next = (b) => (!b.tools?.length ? 'title' : b.messages.some((x) => x.role === 'tool') ? 'done' : [{ name: 'write_file', args: { path: 'a.txt', content: 'x' } }]);
      const turn = call('POST', '/api/chat', { message: 'write', sessionId });
      let open: Array<Record<string, Loose>> = [];
      while (!open.length) {
        await new Promise((ok) => setTimeout(ok, 20));
        open = (await call('GET', '/api/approvals')).body.approvals;
      }
      expect(open[0]).toMatchObject({ kind: 'change', preview: [{ path: 'a.txt', lines: ['+x'] }], remember: { kind: 'edit' } });
      expect((await call('POST', `/api/approvals/${open[0]!.id}`, { approved: true, always: true })).body).toEqual({ ok: true });
      expect((await turn).body.run).toMatchObject({ codeMode: 'ask' });
      expect(storedCode(m.memory.episodic.getSession(sessionId)!.meta)!.allow).toEqual(['edit']);

      // What stands under an answer is still there when the conversation is opened again.
      model.next = (b) => (!b.tools?.length ? 'title' : b.messages.filter((x) => x.role === 'tool').length > 1 ? 'done' : [{ name: 'write_file', args: { path: 'b.js', content: 'let b = 1;' } }]);
      const { run } = (await call('POST', '/api/chat', { message: 'more', sessionId })).body;
      expect(run.check).toEqual({ state: 'unchecked', checks: [], files: 1 });
      expect((await call('GET', `/api/sessions/${sessionId}`)).body.notes[run.runId]).toEqual({ check: run.check, changes: { files: 1, added: 1, removed: 0 } });

      // `/folder` brings the usual mode along, and without a folder there is none.
      const other = (await call('POST', '/api/chat', { message: '/folder app' })).body;
      expect(other.data).toEqual({ folder: 'app', code: 'ask' });
      await call('PATCH', `/api/sessions/${sessionId}`, { folder: null, code: null });
      expect(await session()).toMatchObject({ folder: null, code: null });
      expect((await call('PATCH', `/api/sessions/${sessionId}`, { code: 'ask' })).status).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('command line: mercury code', async () => {
    const dir = temp();
    const options = (line: string) => codeOptions(ctx.m, parseArgs(line.split(' ')).flags, dir);
    expect(options('code fix it')).toEqual({ folder: { kind: 'local', dir }, codeMode: 'ask' });
    expect(parseArgs(['code', '--auto', 'fix', 'it'])._).toEqual(['code', 'fix', 'it']);
    expect(options('code --auto fix').codeMode).toBe('auto');
    expect(options('code --mode plan fix').codeMode).toBe('plan');
    expect(() => options('code --mode fast')).toThrow(/--mode needs one of/);
    expect(() => options('code --plan --auto')).toThrow(/one mode/);
    expect(() => options('code --no-folder')).toThrow(/works on a folder/);

    const req = { id: 'apr_1', title: 'Allow edit_file?', detail: 'd', risk: 'moderate', userId: 'u', platform: 'cli', createdAt: '', preview: [{ path: 'a.js', lines: ['-1', '+2'], more: 3 }], remember: { key: 'edit', kind: 'edit' } } as PendingApproval;
    let shown = '';
    const say = (typed: string, r = req) => askInTerminal(r, async (text) => { shown = text; return typed; });
    expect([await say('y'), await say('A'), await say(''), await say('no'), await say('maybe')]).toEqual([true, 'always', false, false, false]);
    expect(shown).toContain('  a.js\n  -1\n  +2\n  ... 3 more lines\n  [y] yes  [a] all file changes  [N] no');
    expect(await say('a', { ...req, remember: undefined })).toBe(false);
  });

  it('editor: offers the modes, changes them, and shows the change it asks about', async () => {
    const { m } = ctx;
    const dir = temp();
    writeFileSync(join(dir, 'a.txt'), 'x\n');
    const agent = createAcpAgent(m, m.principalFor());
    const state = createAcpState();
    const updates: Array<Record<string, Loose>> = [];
    const send = async (method: string, params: Record<string, unknown> = {}, client?: never) => (await handleAcpMessage(state, agent, { jsonrpc: '2.0', id: 1, method, params }, (_method: string, p: Loose) => void updates.push(p?.update ?? {}), client)) as { result?: Loose; error?: { message: string } };
    await send('initialize');
    const { sessionId, modes } = (await send('session/new', { cwd: dir })).result;
    expect(modes).toMatchObject({ currentModeId: 'ask', availableModes: [{ id: 'plan' }, { id: 'ask' }, { id: 'auto' }, { id: 'chat' }] });
    expect((await send('session/new', {})).result.modes).toBeUndefined();
    expect((await send('session/set_mode', { sessionId, modeId: 'root' })).error!.message).toMatch(/unknown mode/);

    const asked: Array<Record<string, Loose>> = [];
    const client = (async (_method: string, params: Record<string, Loose>) => {
      asked.push(params);
      return { outcome: { outcome: 'selected', optionId: 'allow-always' } };
    }) as never;
    let n = 0;
    model.next = (b) => (!b.tools?.length ? 'title' : ++n % 2 ? [{ name: 'write_file', args: { path: `n${n}`, content: 'x' } }] : 'done');
    const prompt = () => send('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'go' }] }, client);
    expect((await prompt()).result).toEqual({ stopReason: 'end_turn' });
    await prompt();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.toolCall).toMatchObject({ kind: 'edit', content: [{ type: 'content', content: { text: '```diff\n+x\n```' } }] });
    expect(asked[0]!.options[1].name).toBe('Allow all file changes');
    // The question belongs to the call that the editor already shows.
    expect(asked[0]!.toolCall).toMatchObject({ title: 'Write n1' });
    const shown = updates.filter((u) => u.sessionUpdate === 'tool_call');
    expect(shown[0]).toMatchObject({ toolCallId: asked[0]!.toolCall.toolCallId, title: 'Write n1', kind: 'edit', locations: [{ path: join(dir, 'n1') }] });

    expect((await send('session/set_mode', { sessionId, modeId: 'plan' })).result).toEqual({});
    await prompt();
    expect(model.bodies.filter((b) => b.tools?.length).at(-1)!.messages[0]!.content).toContain(MODE_PROMPT.plan);
    await send('session/set_mode', { sessionId, modeId: 'chat' });
    await prompt();
    expect(model.bodies.filter((b) => b.tools?.length).at(-1)!.messages[0]!.content).not.toContain('## Mode');
    // "Always" is only an answer where the question offered it.
    expect(await requestPermissionFromClient(client, 's', { id: 'a', title: 't', detail: '', risk: 'moderate', userId: 'u', platform: 'acp', createdAt: '' } as PendingApproval)).toBe(true);
  });

  it('editor: says what a call does, not the name of the tool', () => {
    expect([
      acpCall('read_file', '{"path":"src/a.js"}'), acpCall('terminal', { command: 'npm test\necho' }), acpCall('search_files', { pattern: 'x+', path: 'src' }),
      acpCall('move_file', { from: 'a', to: 'b' }), acpCall('apply_patch', { patch: '*** Begin Patch\n*** Update File: a\n@@\n*** Add File: b\n+x\n*** End Patch' }),
      acpCall('run_checks', {}), acpCall('pr_view', undefined), acpCall('read_file', '{"path":"cut'),
    ].map((c) => `${c.kind}: ${c.title}`)).toEqual(['read: Read src/a.js', 'execute: npm test', 'search: Search for x+', 'move: Move a to b', 'edit: Edit a, b', 'execute: Run the checks', 'other: pr view', 'read: Read']);
  });

  it('chat apps: "approve 7f3a always"', () => {
    expect(approvalReply('approve 7f3a always')).toEqual({ approve: true, ref: '7f3a', always: true });
    expect(approvalReply('approve 7f3a')).toEqual({ approve: true, ref: '7f3a' });
    expect(approvalReply('/deny apr_1 always')).toEqual({ approve: false, ref: 'apr_1' });
    expect(approvalReply('approve 7f3a please')).toBeUndefined();
  });

  it('says how the changes were checked, in the web interface and in the terminal', async () => {
    const g = globalThis as Record<string, unknown>;
    g.localStorage ??= { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    const { checkText, rememberText } = await import('../packages/server/public/js/code-mode.js');
    const line = (state: string, status = 'passed') => ({ state, files: 2, checks: [{ kind: 'test', status }] }) as never;
    expect([line('passed'), line('failed', 'failed'), line('ran', 'ran'), line('unchecked')].map(checkLine)).toEqual([
      'Checked: tests passed', 'Check failed: tests', 'Checks ran, but the result is not certain: tests', 'Changed files without a check: 2',
    ]);
    expect(checkText(line('failed', 'failed'))).toMatchObject({ tone: 'bad' });
    expect(checkText(undefined) ?? checkLine(undefined)).toBeUndefined();
    expect(rememberText({ kind: 'command', what: 'npm test' })).toContain('npm test');
    expect(rememberText(undefined)).toBeUndefined();
  });
});
