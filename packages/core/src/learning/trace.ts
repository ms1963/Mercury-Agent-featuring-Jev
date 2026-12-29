/**
 * Run traces for reflection.
 *
 * Every learning function (gap reflection, lessons, skills) used to see only the list of tool NAMES of
 * a run. That is why its lessons and skills stayed vague: the arguments, the errors and the detours
 * were missing. This module rebuilds what really happened from the recorded events, in a form that is
 * safe to show to a model:
 *
 *   - what a tool returned from outside (web pages, files, mail) is never quoted. Only success or
 *     failure and an error class from a fixed list remain, so a page cannot plant text here;
 *   - Mercury's own error texts are kept, because they say precisely what went wrong;
 *   - from the first outside result on, arguments are shortened, because the model may have copied
 *     text from a page into them;
 *   - program code in arguments is reduced to its structure (imports, hosts, tools called, loops).
 *
 * Reading only: no model, no writes.
 */
import type { Db } from '../db/db.js';
import { fromJson } from '../db/db.js';
import { safeJsonParse } from '../types/common.js';

/** One tool call of a run together with how it ended. */
export interface LearningStep {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** Error class or Mercury's own error text; undefined when the call succeeded. */
  error?: string;
  /** The result came from outside Mercury. */
  untrusted: boolean;
  durationMs: number;
  denied?: boolean;
}

/** What happened in a run. */
export interface LearningTrace {
  runId: string;
  userId: string | null;
  sessionId: string | null;
  input: string;
  output: string;
  status: string;
  kind: string;
  depth: number;
  model: string | null;
  startedAt: string;
  steps: LearningStep[];
  /** Tool names the model asked for that are not registered. */
  misses: string[];
  /** Index of the first step whose arguments may contain text from outside (Infinity when none). */
  taintedFrom: number;
}

interface RunRow {
  id: string;
  user_id: string | null;
  session_id: string | null;
  input: string | null;
  output: string | null;
  status: string | null;
  kind: string | null;
  depth: number | null;
  model: string | null;
  started_at: string;
}

const MAX_STEPS = 80;

/** Fixed error classes for results that came from outside; nothing of the text itself is kept. */
export function errorClass(text: string): string {
  const t = (text || '').slice(0, 2000);
  const http = /\b(?:HTTP|status(?: code)?)[ :]*([45]\d\d)\b/i.exec(t);
  if (http) return `HTTP ${http[1]}`;
  if (/timed? ?out|ETIMEDOUT|deadline/i.test(t)) return 'timeout';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|could not resolve/i.test(t)) return 'host not found';
  if (/ECONNREFUSED|ECONNRESET|socket hang up|fetch failed/i.test(t)) return 'connection failed';
  if (/not configured|api key|missing key|no provider/i.test(t)) return 'not configured';
  if (/rate.?limit|too many requests|blocked|captcha/i.test(t)) return 'blocked or rate limited';
  if (/no results?|nothing found|0 results/i.test(t)) return 'no results';
  const module = /ModuleNotFoundError: No module named '([\w.]{1,60})'/.exec(t);
  if (module) return `python module "${module[1]}" missing`;
  const notFound = /(?:command not found|: not found)/i.test(t);
  if (notFound) return 'program not found';
  if (/SyntaxError/.test(t)) return 'syntax error';
  if (/permission denied|EACCES|EPERM/i.test(t)) return 'permission denied';
  if (/no such file|ENOENT/i.test(t)) return 'file not found';
  const exc = /\b([A-Z][A-Za-z]{2,40}(?:Error|Exception))\b/.exec(t);
  if (exc) return exc[1]!;
  return 'failed';
}

/** Structure of a program without quoting it: language hints, imports, hosts, tools called, loops. */
export function summarizeCode(code: string): string {
  const text = code || '';
  const lines = text.split('\n').length;
  const uniq = (re: RegExp, max: number): string[] => {
    const out = new Set<string>();
    for (const m of text.matchAll(re)) {
      const v = (m[1] ?? m[2] ?? '').trim();
      if (v && v.length <= 60) out.add(v);
      if (out.size >= max) break;
    }
    return [...out];
  };
  const imports = uniq(/^[ \t]*(?:import|from)\s+([A-Za-z_][\w.]*)|require\(['"]([\w@/.-]+)['"]\)/gm, 10);
  const tools = uniq(/call_tool\(\s*['"]([\w.-]+)['"]/g, 8);
  const hosts = uniq(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi, 8);
  const programs = uniq(/(?:subprocess\.\w+|os\.system|exec(?:File)?(?:Sync)?|spawn(?:Sync)?)\(\s*(?:\[\s*)?['"]([\w./-]+)/g, 8);
  const loops = (text.match(/^[ \t]*(?:for|while)\b|\.map\(|\.forEach\(/gm) ?? []).length;
  const parts = [`${lines} lines`];
  if (imports.length) parts.push(`imports ${imports.join(', ')}`);
  if (tools.length) parts.push(`calls tools ${tools.join(', ')}`);
  if (programs.length) parts.push(`starts ${programs.join(', ')}`);
  if (hosts.length) parts.push(`contacts ${hosts.join(', ')}`);
  if (loops) parts.push(`${loops} loop${loops === 1 ? '' : 's'}`);
  return `program (${parts.join('; ')})`;
}

const CODE_KEYS = new Set(['code', 'script', 'source', 'program']);
const TEXT_KEYS = new Set(['content', 'body', 'text', 'markdown', 'html', 'new_string', 'old_string', 'patch']);
const LONG = 160;
const SHORT = 60;

const clip = (s: string, n: number): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}…` : one;
};

/** Arguments of a call in a short, readable form. `tainted` cuts free text harder. */
export function compactArgs(args: Record<string, unknown>, tainted = false): Record<string, unknown> {
  const max = tainted ? SHORT : LONG;
  const walk = (key: string, v: unknown, depth: number): unknown => {
    if (typeof v === 'string') {
      if (CODE_KEYS.has(key) || (key === 'command' && v.length > 300)) return summarizeCode(v);
      if (TEXT_KEYS.has(key)) return `text (${v.length} characters)`;
      return clip(v, max);
    }
    if (Array.isArray(v)) {
      const head = v.slice(0, 4).map((x) => walk(key, x, depth + 1));
      return v.length > 4 ? [...head, `… ${v.length} entries`] : head;
    }
    if (v && typeof v === 'object') {
      if (depth >= 2) return 'object';
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 12).map(([k, x]) => [k, walk(k, x, depth + 1)]));
    }
    return v;
  };
  return Object.fromEntries(Object.entries(args ?? {}).slice(0, 12).map(([k, v]) => [k, walk(k, v, 0)]));
}

/** Rebuild what happened in a run from the recorded events. Undefined when the run is unknown. */
export function loadRunTrace(db: Db, runId: string): LearningTrace | undefined {
  const run = db.get<RunRow>('SELECT id, user_id, session_id, input, output, status, kind, depth, model, started_at FROM runs WHERE id = ?', runId);
  if (!run) return undefined;
  const events = db.all<{ type: string; data: unknown }>(
    "SELECT type, data FROM events WHERE run_id = ? AND type IN ('tool.call','tool.result','tool.denied','tool.miss','taint.mark') ORDER BY ts, rowid",
    runId,
  );
  const steps: LearningStep[] = [];
  const byId = new Map<string, LearningStep>();
  const misses: string[] = [];
  let taintedFrom = Infinity;
  for (const e of events) {
    const d = fromJson<{ id?: string; name?: string; args?: unknown; ok?: boolean; error?: string; durationMs?: number; untrusted?: boolean; preview?: string }>(e.data, {});
    if (e.type === 'tool.miss') {
      if (d.name) misses.push(String(d.name));
      continue;
    }
    if (e.type === 'taint.mark') {
      taintedFrom = Math.min(taintedFrom, steps.length);
      continue;
    }
    if (e.type === 'tool.call') {
      const args = typeof d.args === 'string' ? safeJsonParse<Record<string, unknown>>(d.args) ?? {} : ((d.args ?? {}) as Record<string, unknown>);
      const step: LearningStep = { tool: String(d.name ?? ''), args, ok: true, untrusted: false, durationMs: 0 };
      steps.push(step);
      if (d.id) byId.set(d.id, step);
      continue;
    }
    // A call the executor refused before it started has a result but no call event.
    let step = d.id ? byId.get(d.id) : undefined;
    if (!step) {
      step = { tool: String(d.name ?? ''), args: {}, ok: true, untrusted: false, durationMs: 0 };
      steps.push(step);
      if (d.id) byId.set(d.id, step);
    }
    step.ok = e.type !== 'tool.denied' && d.ok !== false;
    step.durationMs = Number(d.durationMs ?? 0);
    step.untrusted = d.untrusted === true;
    if (e.type === 'tool.denied') step.denied = true;
    if (!step.ok) {
      // `error` is only set by Mercury's own executor; a tool's preview may come from outside.
      step.error = d.error !== undefined ? clip(String(d.error), 200) : step.untrusted ? errorClass(String(d.preview ?? '')) : clip(String(d.preview ?? 'failed'), 200);
    }
    if (step.untrusted) taintedFrom = Math.min(taintedFrom, steps.indexOf(step) + 1);
  }
  return {
    runId: run.id, userId: run.user_id, sessionId: run.session_id, input: run.input ?? '', output: run.output ?? '',
    status: run.status ?? '', kind: run.kind ?? 'chat', depth: Number(run.depth ?? 0), model: run.model, startedAt: run.started_at,
    steps, misses, taintedFrom,
  };
}

/** One line per step, with repeats of the same tool folded; readable for a model and for a person. */
export function renderSteps(trace: LearningTrace, maxChars = 6000): string {
  if (!trace.steps.length) return '(no tool was called)';
  const lines: string[] = [];
  const total = trace.steps.length;
  const shown = total <= MAX_STEPS ? trace.steps.map((s, i) => ({ s, i })) : [...trace.steps.slice(0, 50).map((s, i) => ({ s, i })), ...trace.steps.slice(-25).map((s, k) => ({ s, i: total - 25 + k }))];
  let last = -1;
  for (const { s, i } of shown) {
    if (last >= 0 && i !== last + 1) lines.push(`… ${i - last - 1} further steps …`);
    last = i;
    const args = JSON.stringify(compactArgs(s.args, i >= trace.taintedFrom));
    lines.push(`${i + 1}. ${s.tool} ${args.length > 420 ? `${args.slice(0, 420)}…` : args} -> ${s.ok ? 'ok' : `${s.denied ? 'refused' : 'FAILED'}: ${s.error ?? 'unknown'}`}`);
  }
  const text = lines.join('\n');
  if (text.length <= maxChars) return text;
  const head = text.slice(0, Math.floor(maxChars * 0.7));
  const tail = text.slice(-Math.floor(maxChars * 0.25));
  return `${head}\n… (shortened) …\n${tail}`;
}

/** Calls per tool with the number of failures, most used first: "web_search 12 (7 failed)". */
export function toolSummary(trace: LearningTrace): string {
  const by = new Map<string, { n: number; bad: number }>();
  for (const s of trace.steps) {
    const e = by.get(s.tool) ?? { n: 0, bad: 0 };
    e.n += 1;
    if (!s.ok) e.bad += 1;
    by.set(s.tool, e);
  }
  return [...by.entries()].sort((a, b) => b[1].n - a[1].n).map(([t, e]) => `${t} ${e.n}${e.bad ? ` (${e.bad} failed)` : ''}`).join(', ') || 'none';
}
