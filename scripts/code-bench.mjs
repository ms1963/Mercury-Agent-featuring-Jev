#!/usr/bin/env node
/**
 * How well does Mercury repair code? (evals/code/tasks.json: fixes from its own history, undone.)
 *
 *   node scripts/code-bench.mjs --model <id> [--mercury <checkout>] [--tasks id,id] [--out file.jsonl] [--minutes 10]
 *                               [--price 2,10,0.1]
 *
 * For each task a folder gets the code before the fix and the tests of the fix, as a new git repository
 * without history and without the other tests. A Mercury of its own (temporary data folder) works there as `mercury code --auto` does; the
 * tests decide. --mercury names the checkout whose build is measured, so two versions can be compared.
 * The first part of the model id names the source: "openrouter/<vendor>/<model>" takes its key from
 * OPENROUTER_API_KEY, "chatllm/<model>" from CHATLLM_API_KEY or ABACUS_API_KEY.
 * --price: dollars per million tokens (input, output, input from the cache), to see what a task costs.
 */
/* global AbortSignal */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
const SOURCES = {
  openrouter: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY },
  chatllm: { type: 'chatllm', key: process.env.CHATLLM_API_KEY ?? process.env.ABACUS_API_KEY },
};
const sourceId = model?.split('/')[0];
const source = SOURCES[sourceId];

if (process.argv.includes('--work')) await work();
else measure();

/** One run, in the folder of the task. Prints its facts as the last line. */
async function work() {
  const from = (p) => import(pathToFileURL(join(checkout, 'packages', p, 'dist/index.js')).href);
  const core = await from('core');
  const { createMercury } = await from('runtime');
  const dataDir = mkdtempSync(join(tmpdir(), 'mercury-bench-data-'));
  const { key, ...provider } = source;
  const [costPer1MInput = 0, costPer1MOutput = 0, costPer1MCached] = arg('price', '').split(',').filter(Boolean).map(Number);
  const m = await createMercury({
    isolated: true,
    startServices: false,
    overrides: {
      dataDir, logLevel: 'error', reflection: { enabled: false }, router: { fallback: [] },
      llm: { defaultModel: model, providers: { [sourceId]: { ...provider, apiKey: key, enabled: true } }, models: [{ id: model, contextWindow: 200_000, maxOutputTokens: 16_000, costPer1MInput, costPer1MOutput, ...(costPer1MCached === undefined ? {} : { costPer1MCached }) }] },
    },
  });
  m.approvals.setHandler('cli', async () => true);
  const calls = {};
  m.bus.on('tool.call', (e) => (calls[e.data?.name ?? e.data?.tool] = (calls[e.data?.name ?? e.data?.tool] ?? 0) + 1));
  const stop = AbortSignal.timeout(minutes * 60_000);
  // Code mode came with v6.6.0; older versions get the tools for work on code by name.
  const way = core.CODE_MODES ? { codeMode: 'auto' } : { pattern: 'react', toolsets: TOOLSETS };
  const r = await m.agent.run({ input: readFileSync(0, 'utf8'), model, principal: core.SYSTEM_PRINCIPAL, platform: 'cli', ...way, signal: stop, folder: core.localRunFolder?.(process.cwd(), dataDir) });
  await m.shutdown();
  rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n@@${JSON.stringify({ status: r.status, usage: r.usage, check: r.check, calls, said: r.output.slice(-600) })}`);
  process.exit(0);
}

function measure() {
  const only = arg('tasks')?.split(',');
  const tasks = JSON.parse(readFileSync(join(root, 'evals/code/tasks.json'), 'utf8')).tasks.filter((t) => !only || only.includes(t.id));
  if (!source?.key) throw new Error(`needs --model (${Object.keys(SOURCES).map((s) => `${s}/...`).join(' or ')}) and the key of that source`);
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
    // Only the tests of the task stay: running all 3,000 again and again measures the computer, not the model.
    for (const f of readdirSync(join(dir, 'tests')).filter((f) => f.endsWith('.test.ts') && !t.tests.includes(`tests/${f}`))) rmSync(join(dir, 'tests', f));
    execFileSync('cp', ['-al', join(root, 'node_modules'), join(dir, 'node_modules')]);
    for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=bench', '-c', 'user.email=bench@localhost', 'commit', '-qm', 'start']]) sh('git', a);
    sh('npx', ['tsc', '-b', 'packages/cli', 'packages/server']);
    const task = [
      'This repository has a fault or lacks a function. Tests that describe the right behaviour are there already and fail:', '',
      ...t.failing.slice(0, 25).map((f) => `- ${f}`), '', `They are in ${t.tests.join(', ')}.`,
      'Find the cause in the source under packages/ (or plugins/) and repair it there. Do not change tests. The tests of server and tools use the build: run `npx tsc -b packages/cli packages/server` before `npx vitest run <file>`.',
    ].join('\n');
    const started = Date.now();
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--work', '--mercury', checkout, '--model', model, '--minutes', String(minutes), '--price', arg('price', '')], { cwd: dir, env: { ...env, [`${sourceId.toUpperCase()}_API_KEY`]: source.key }, input: task, encoding: 'utf8', timeout: (minutes + 2) * 60_000, maxBuffer: 1 << 28 });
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
