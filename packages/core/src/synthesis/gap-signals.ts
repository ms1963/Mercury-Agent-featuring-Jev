/**
 * Signals that a run may have lacked a tool. Pure and cheap: no model is asked here.
 *
 * Mercury used to know a single signal, a call of a tool name that is not registered. Current models
 * practically never do that: they are told which tools exist and work around a missing one. So the
 * signals below look for the work-arounds and for the ways a missing tool shows itself in an answer.
 * A run without any signal is not looked at further; a run with one is shown to the model.
 */
import type { LearningTrace } from '../learning/trace.js';

export type GapSignalKind = 'unknown-tool' | 'tool-requested' | 'could-not' | 'throwaway-programs' | 'repeated-calls' | 'repeated-failures' | 'long-way' | 'bad-result';

export interface GapSignal {
  kind: GapSignalKind;
  /** One line for the model and for the person who reads the gap list. */
  text: string;
}

/** Tools that run code or commands the model has just written. */
const PROGRAM_TOOLS = new Set(['execute_code', 'terminal', 'process_start', 'run_command', 'shell']);

const BUILD_EN = /\b(?:build|create|write|make|implement|develop|add|introduce|introducing|generate|need|want)\s+(?:[\w-]+\s+){0,5}?tool\b/i;
const SELF_EXTEND = /\bself[- ]?exten(?:d|ds|ding|sion)\b|\bextend\s+(?:yourself|itself|mercury)\b/i;
const BUILD_DE = /\b(?:bau|baue|erstell|erstelle|schreib|schreibe|entwickle|entwickel|implementiere|erzeuge|ergänze|brauche|möchte)\s+(?:[\wäöüß-]+\s+){0,5}?(?:werkzeug|tool)\b/iu;
const SELF_EXTEND_DE = /\berweiter(?:e|)\s+(?:dich|mercury)\b|\bselbst[- ]?erweiter/iu;

/** True when the request itself asks Mercury for a new tool. */
export function asksForTool(input: string): boolean {
  const t = (input || '').slice(0, 2000);
  return SELF_EXTEND.test(t) || SELF_EXTEND_DE.test(t) || BUILD_EN.test(t) || BUILD_DE.test(t);
}

const CANNOT_EN =
  /\bI(?:'m| am)? (?:can(?:no|')t|unable to|not able to|do(?:n't| not) have (?:a|any|the|access)|couldn't|could not|was unable to|was not able to)|\b(?:no|without a) (?:suitable |matching )?tool\b|\b(?:is|are) not (?:configured|available|supported|possible)\b/i;
const CANNOT_DE =
  /\b(?:kann|konnte|könnte) (?:ich )?(?:das |dies |es |dir |sie |ihnen )*(?:leider )?(?:nicht|kein(?:e|en)?)\b|\b(?:nicht|leider nicht) (?:möglich|verfügbar|konfiguriert|eingerichtet)\b|\bkein(?:e|en)? (?:passendes )?(?:werkzeug|tool|zugriff)\b/iu;

/** True when the answer says that something was not possible. */
export function saysItCouldNot(output: string): boolean {
  const t = (output || '').replace(/[‘’]/g, "'").slice(0, 6000);
  return CANNOT_EN.test(t) || CANNOT_DE.test(t);
}

/** All signals of a run. `score` is the reflection score when there is one (0..1). */
export function gapSignals(trace: LearningTrace, opts: { score?: number | undefined } = {}): GapSignal[] {
  const out: GapSignal[] = [];
  if (trace.misses.length) out.push({ kind: 'unknown-tool', text: `asked for tools that do not exist: ${[...new Set(trace.misses)].slice(0, 5).join(', ')}` });
  if (asksForTool(trace.input)) out.push({ kind: 'tool-requested', text: 'the request asks for a new tool' });
  if (saysItCouldNot(trace.output)) out.push({ kind: 'could-not', text: 'the answer says that something was not possible' });

  const programs = trace.steps.filter((s) => PROGRAM_TOOLS.has(s.tool));
  const long = programs.filter((s) => String(s.args.code ?? s.args.command ?? s.args.script ?? '').split('\n').length >= 15).length;
  if (programs.length >= 2 || long) out.push({ kind: 'throwaway-programs', text: `${programs.length} programs or commands were written for this run only${long ? `, ${long} of them long` : ''}` });

  const by = new Map<string, { n: number; bad: number }>();
  for (const s of trace.steps) {
    const e = by.get(s.tool) ?? { n: 0, bad: 0 };
    e.n += 1;
    if (!s.ok) e.bad += 1;
    by.set(s.tool, e);
  }
  for (const [tool, e] of by) {
    if (e.bad >= 2 && e.bad * 2 >= e.n) out.push({ kind: 'repeated-failures', text: `${tool} failed in ${e.bad} of ${e.n} calls` });
    else if (e.n >= 4 && !PROGRAM_TOOLS.has(tool)) out.push({ kind: 'repeated-calls', text: `${tool} was called ${e.n} times` });
  }
  if (trace.steps.length >= 8) out.push({ kind: 'long-way', text: `${trace.steps.length} tool calls in total` });
  if (trace.status === 'error') out.push({ kind: 'bad-result', text: 'the run ended with an error' });
  else if (opts.score !== undefined && opts.score < 0.6) out.push({ kind: 'bad-result', text: `the result was rated ${opts.score.toFixed(2)} of 1` });
  return out;
}
