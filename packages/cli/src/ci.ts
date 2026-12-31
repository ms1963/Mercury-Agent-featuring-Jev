/**
 * `mercury code --ci`: one task without a person in front of the terminal, for GitHub Actions and other servers.
 * Nothing waits for an answer: a step that needs one is refused, and the model goes on without it. The exit code says
 * whether the work is done, and `--json` writes every step as one line of JSON for programs.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  RunLimits, changesLine, checkLine, cutOffNote, limitText, type CodeMode, type LimitSettings, type Principal, type RunFolder, type RunResult,
} from '@mercury/core';
import { acpCall, type Mercury } from '@mercury/runtime';
import { flag, type Args } from './args.js';
import { codeOptions } from './repl.js';

/** What a build server reads. 130 and 143 are what a shell gives after Ctrl+C and after `kill`. */
export const CI_EXIT = { done: 0, error: 1, check: 2, limit: 3 } as const;

export interface CiRequest {
  task: string;
  json: boolean;
  limits: LimitSettings;
  maxSteps?: number;
  /** Changed files without a passed check do not count as a failure. */
  allowUnchecked: boolean;
}

/** A number above zero from a flag. */
function above(a: Args, name: string, whole = false): number | undefined {
  if (a.flags[name] === undefined) return undefined;
  const n = Number(flag(a, name));
  if (!(n > 0) || !Number.isFinite(n) || (whole && !Number.isInteger(n))) throw new Error(`--${name} needs a ${whole ? 'whole ' : ''}number above 0`);
  return n;
}

/** The request from the command line. The task comes from its words, a file, the standard input, or several of them. */
export function ciRequest(a: Args, stdin: () => string = () => readFileSync(0, 'utf8')): CiRequest {
  const file = flag(a, 'task-file');
  if (a.flags['task-file'] && !file) throw new Error('--task-file needs a file');
  if (file && !existsSync(file)) throw new Error(`the task file ${file} does not exist`);
  const task = [a._.slice(1).join(' '), file ? readFileSync(file, 'utf8') : '', a.flags.stdin ? stdin() : ''].map((t) => t.trim()).filter(Boolean).join('\n\n');
  if (!task) throw new Error('--ci needs a task: mercury code --ci "Fix the failing test", or --task-file <file>, or --stdin');
  const limits: LimitSettings = {};
  const [minutes, tokens, cost] = [above(a, 'max-minutes'), above(a, 'max-tokens', true), above(a, 'max-cost')];
  if (minutes !== undefined) limits.minutes = minutes;
  if (tokens !== undefined) limits.tokens = tokens;
  if (cost !== undefined) limits.cost = cost;
  const maxSteps = above(a, 'max-steps', true);
  return { task, json: !!a.flags.json, limits, ...(maxSteps ? { maxSteps } : {}), allowUnchecked: !!a.flags['allow-unchecked'] };
}

/** The exit code of a run, and why it is not 0. */
export function ciVerdict(r: Pick<RunResult, 'status' | 'error' | 'output' | 'limit' | 'check' | 'cutOff'>, allowUnchecked: boolean): { code: number; why?: string } {
  if (r.limit) return { code: CI_EXIT.limit, why: `the work is not finished: ${limitText(r.limit)}` };
  if (r.status !== 'completed') return { code: CI_EXIT.error, why: r.error ?? r.output };
  if (r.cutOff) return { code: CI_EXIT.limit, why: cutOffNote(r.cutOff) || r.output };
  if (r.check?.state === 'failed') return { code: CI_EXIT.check, why: checkLine(r.check) };
  if (r.check && r.check.state !== 'passed' && !allowUnchecked) return { code: CI_EXIT.check, why: `${checkLine(r.check)}. With --allow-unchecked this is no failure.` };
  return { code: CI_EXIT.done };
}

/** Said to the model, which would otherwise ask or wait. */
const ALONE = `## Nobody is watching
This run is part of an automatic process. Nobody can answer a question or allow a step. Decide for yourself, take the safer way when in doubt, and never end with a question. When a step is refused, go on without it. Your last answer is kept as the report of this run: say what you changed, how it was checked, what you assumed, and what is not done.`;

export async function runCi(m: Mercury, principal: Principal, req: CiRequest, opts: { folder: RunFolder; codeMode: CodeMode; model?: string; sessionId?: string; pattern?: string }, out = { line: (s: string) => void process.stdout.write(`${s}\n`), note: (s: string) => void process.stderr.write(`${s}\n`) }): Promise<number> {
  const started = Date.now();
  const event = (type: string, data: Record<string, unknown> = {}): void => {
    if (req.json) out.line(JSON.stringify({ type, ...data }));
  };
  // A process that waits for a person would hang until the server ends it.
  m.config.tools.approvals.unattended = m.config.tools.approvals.unattended === 'wait' ? 'deny' : m.config.tools.approvals.unattended;
  const { folder, codeMode } = opts;
  const model = m.agent.modelInUse(opts.model ?? (opts.sessionId ? m.memory.episodic.getSession(opts.sessionId)?.model : undefined), true, principal.userId);
  if (req.limits.cost !== undefined && !m.providers.hasPrice(model)) throw new Error(`the price of ${model} is not known, so --max-cost cannot work. Use --max-tokens, or enter the price of the model in its profile`);

  const controller = new AbortController();
  let signal = 0;
  const stop = (code: number) => () => {
    signal = code;
    controller.abort();
  };
  const [onInt, onTerm] = [stop(130), stop(143)];
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);

  let main = '';
  const sub = (runId?: string): Record<string, unknown> => (runId && main && runId !== main ? { subagent: true } : {});
  const titles = new Map<string, string>();
  const offs = [
    m.bus.on('run.start', (e) => {
      if (main) return;
      main = e.runId ?? '';
      event('start', { run: e.runId, session: e.sessionId, model, mode: codeMode, folder: folder.dir });
    }),
    m.bus.on('thought', (e) => {
      const text = String(e.data.text ?? '').trim();
      event('text', { text, ...sub(e.runId) });
      if (!req.json) out.note(text);
    }),
    m.bus.on('tool.call', (e) => {
      const { title } = acpCall(String(e.data.name), e.data.args);
      titles.set(String(e.data.id), title);
      event('step', { id: e.data.id, tool: e.data.name, title, ...sub(e.runId) });
      if (!req.json) out.note(`  ${title}`);
    }),
    m.bus.on('tool.result', (e) => event('step.end', { id: e.data.id, tool: e.data.name, ok: e.data.ok, ms: e.data.durationMs, ...sub(e.runId) })),
    m.bus.on('tool.denied', (e) => {
      const reason = String(e.data.error ?? 'not allowed').replace(/^Error: /, '');
      event('refused', { id: e.data.id, tool: e.data.name, reason, ...sub(e.runId) });
      if (!req.json) out.note(`  refused: ${titles.get(String(e.data.id)) ?? String(e.data.name)}: ${reason.split('\n', 1)[0]}`);
    }),
  ];
  try {
    const r = await m.agent.run({
      principal, input: req.task, platform: 'cli', folder, codeMode, reflect: false, systemExtra: ALONE, signal: controller.signal,
      ...(opts.model ? { model: opts.model } : {}), ...(opts.sessionId ? { sessionId: opts.sessionId } : {}), ...(opts.pattern ? { pattern: opts.pattern } : {}),
      ...(req.maxSteps ? { maxIterations: req.maxSteps } : {}), ...(Object.keys(req.limits).length ? { limits: new RunLimits(req.limits) } : {}),
    });
    const verdict = signal ? { code: signal, why: 'stopped from outside' } : ciVerdict(r, req.allowUnchecked);
    if (req.json) {
      const files = m.checkpoints.changes(r.sessionId, { runId: r.runId, within: folder.dir }).map((f) => ({ path: f.path, kind: f.kind, added: f.added, removed: f.removed }));
      event('result', {
        ok: verdict.code === 0, exitCode: verdict.code, ...(verdict.why ? { reason: verdict.why } : {}), status: r.status, answer: r.output, session: r.sessionId, run: r.runId, model: r.model,
        steps: r.toolCalls, usage: { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, cachedTokens: r.usage.cachedTokens ?? 0, modelCalls: r.usage.llmCalls, cost: m.providers.hasPrice(r.model ?? model) ? r.usage.cost : null },
        files, check: r.check ? { state: r.check.state, checks: r.check.checks } : null, limit: r.limit ?? null, ms: Date.now() - started,
      });
      return verdict.code;
    }
    out.line(r.output);
    const seconds = Math.round((Date.now() - started) / 1000);
    out.note(`\n${r.model ?? model}, ${r.toolCalls} steps, ${r.usage.inputTokens + r.usage.outputTokens} tokens, ${seconds >= 60 ? `${Math.floor(seconds / 60)} min ` : ''}${seconds % 60} s`);
    if (r.changes) out.note(changesLine(r.changes));
    const check = checkLine(r.check);
    if (check) out.note(check);
    if (verdict.code) out.note(`Exit code ${verdict.code}: ${verdict.why}`);
    return verdict.code;
  } finally {
    offs.forEach((off) => off());
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
  }
}

/** Run `mercury code --ci`. What is wrong before the task starts is an event, too: a program reads only those. */
export async function ciInTerminal(m: Mercury, principal: Principal, a: Args, about: { model?: string; sessionId?: string; pattern?: string }): Promise<number> {
  try {
    // Nobody can allow a change here, so it works on its own unless told otherwise.
    return await runCi(m, principal, ciRequest(a), { ...about, ...codeOptions(m, a.flags, process.cwd(), 'auto') });
  } catch (err) {
    if (!a.flags.json) throw err;
    console.log(JSON.stringify({ type: 'result', ok: false, exitCode: CI_EXIT.error, reason: (err as Error).message }));
    return CI_EXIT.error;
  }
}
