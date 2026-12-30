#!/usr/bin/env node
/**
 * How well does Mercury repair code? (evals/code/tasks.json: fixes from its own history, undone.)
 *
 *   node scripts/code-bench.mjs --model <id> [--mercury <checkout>] [--tasks id,id] [--out file.jsonl] [--minutes 10]
 *
 * For each task a folder gets the code before the fix and the tests of the fix, as a new git repository
 * without history. A Mercury of its own (temporary data folder) works there as `mercury chat` does; the tests
 * decide. --mercury names the checkout whose build is measured, so two versions can be compared.
 * The key comes from OPENROUTER_API_KEY; the model id is one of OpenRouter ("openrouter/<vendor>/<model>").
 */
/* global AbortSignal */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const TOOLSETS = ['files', 'coding', 'terminal', 'process', 'git'];
const checkout = resolve(arg('mercury', root));
const model = arg('model');
const minutes = Number(arg('minutes', 10));

if (process.argv.includes('--work')) await work();
else measure();

/** One run, in the folder of the task. Prints its facts as the last line. */
async function work() {
  const from = (p) => import(pathToFileURL(join(checkout, 'packages', p, 'dist/index.js')).href);
  const core = await from('core');
  const { createMercury } = await from('runtime');
  const dataDir = mkdtempSync(join(tmpdir(), 'mercury-bench-data-'));
  const m = await createMercury({
    isolated: true,
    startServices: false,
    overrides: {
      dataDir, logLevel: 'error', reflection: { enabled: false }, router: { fallback: [] },
      llm: { defaultModel: model, providers: { openrouter: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', apiKey: process.env.OPENROUTER_API_KEY, enabled: true } }, models: [{ id: model, contextWindow: 200_000, maxOutputTokens: 16_000 }] },
    },
  });
  m.approvals.setHandler('cli', async () => true);
  const calls = {};
  m.bus.on('tool.call', (e) => (calls[e.data?.name ?? e.data?.tool] = (calls[e.data?.name ?? e.data?.tool] ?? 0) + 1));
  const stop = AbortSignal.timeout(minutes * 60_000);
  const r = await m.agent.run({ input: readFileSync(0, 'utf8'), model, principal: core.SYSTEM_PRINCIPAL, pattern: 'react', platform: 'cli', toolsets: TOOLSETS, signal: stop, folder: core.localRunFolder?.(process.cwd(), dataDir) });
  await m.shutdown();
  rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n@@${JSON.stringify({ status: r.status, iterations: r.iterations, usage: r.usage, calls, said: r.output.slice(-600) })}`);
  process.exit(0);
}

function measure() {
  const only = arg('tasks')?.split(',');
  const tasks = JSON.parse(readFileSync(join(root, 'evals/code/tasks.json'), 'utf8')).tasks.filter((t) => !only || only.includes(t.id));
  if (!model || !process.env.OPENROUTER_API_KEY) throw new Error('needs --model and OPENROUTER_API_KEY');
  let solved = 0;
  for (const t of tasks) {
    const r = one(t);
    solved += r.solved ? 1 : 0;
    if (arg('out')) appendFileSync(arg('out'), `${JSON.stringify(r)}\n`);
    console.log(`${t.id}  ${r.solved ? 'solved    ' : 'not solved'}  ${String(r.seconds).padStart(4)} s  ${JSON.stringify(r.calls ?? {})}  ${t.title.slice(0, 70)}`);
  }
  console.log(`${solved} of ${tasks.length} solved, ${model}, ${checkout}`);
}

function one(t) {
  const dir = mkdtempSync(join(tmpdir(), `mercury-bench-${t.id}-`));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' };
  const sh = (cmd, args, timeout = 300_000) => spawnSync(cmd, args, { cwd: dir, env, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });
  const put = (commit, paths = []) => execFileSync('sh', ['-c', 'git -C "$1" archive "$2" -- $4 | tar -x -C "$3"', 'sh', root, commit, dir, paths.join(' ')]);
  try {
    put(t.base);
    put(t.fix, t.tests);
    execFileSync('cp', ['-al', join(root, 'node_modules'), join(dir, 'node_modules')]);
    for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=bench', '-c', 'user.email=bench@localhost', 'commit', '-qm', 'start']]) sh('git', a);
    sh('npx', ['tsc', '-b', 'packages/cli', 'packages/server']);
    const task = [
      'This repository has a fault or lacks a function. Tests that describe the right behaviour are there already and fail:', '',
      ...t.failing.slice(0, 25).map((f) => `- ${f}`), '', `They are in ${t.tests.join(', ')}.`,
      'Find the cause in the source under packages/ (or plugins/) and repair it there. Do not change tests. The tests of server and tools use the build: run `npx tsc -b packages/cli packages/server` before `npx vitest run <file>`.',
    ].join('\n');
    const started = Date.now();
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--work', '--mercury', checkout, '--model', model, '--minutes', String(minutes)], { cwd: dir, env: { ...env, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY }, input: task, encoding: 'utf8', timeout: (minutes + 2) * 60_000, maxBuffer: 1 << 28 });
    const seconds = Math.round((Date.now() - started) / 1000);
    const facts = /\n@@(.*)/.exec(r.stdout ?? '')?.[1];
    const changed = sh('git', ['diff', '--stat', 'HEAD', '--', 'packages', 'plugins', 'locales']).stdout.trim().split('\n').pop();
    put(t.fix, t.tests); // whatever happened to the tests
    sh('npx', ['tsc', '-b', 'packages/cli', 'packages/server']);
    sh('npx', ['vitest', 'run', '--reporter=json', '--outputFile=.bench.json', ...t.tests]);
    let failed = ['no result'];
    try {
      const files = JSON.parse(readFileSync(join(dir, '.bench.json'), 'utf8')).testResults;
      const bad = files.flatMap((f) => (f.assertionResults.length ? f.assertionResults.filter((a) => a.status !== 'passed').map((a) => a.fullName) : [f.name.split('/').pop()]));
      failed = t.failing.filter((f) => bad.includes(f) || bad.some((b) => b.endsWith('.test.ts')));
    } catch { /* the tests did not run */ }
    return { id: t.id, model, mercury: checkout, solved: failed.length === 0, failed, seconds, changed, ...(facts ? JSON.parse(facts) : { error: (r.stderr ?? '').slice(-600) }) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
