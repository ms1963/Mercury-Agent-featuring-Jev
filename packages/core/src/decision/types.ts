/**
 * Typed decision primitives modelled on Jev ("System One" decision model by TypeSafe AI):
 *   choice — pick one of up to 255 options, with confidence and probabilities
 *   noul   — Bernoulli yes/no, probability of "yes" in [0,1]
 *   score  — ordinal rubric of 2..10 levels, probability-weighted position
 */

export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  /** option key → description of when to choose it */
  criteria: Record<string, string>;
}

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: { true?: string; false?: string };
}

export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  /** Level descriptions ordered lowest (index 0) → highest. 2..10 entries. */
  criteria: string[];
}

export type Question = ChoiceQuestion | NoulQuestion | ScoreQuestion;

export interface ChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence?: number;
  probabilities?: Record<string, number>;
}

export interface NoulAnswer {
  type: 'noul';
  noul: number;
}

export interface ScoreAnswer {
  type: 'score';
  score: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
  confidence?: number;
}

export type Answer = ChoiceAnswer | NoulAnswer | ScoreAnswer;

export interface DecisionRequest {
  /** What the questions are about (text or JSON object). */
  state: unknown;
  questions: Record<string, Question>;
  /** Why we ask (routing, tool_gate, injection, triage, reflection...) — for logging/calibration. */
  purpose?: string;
  runId?: string;
}

export interface DecisionResult {
  answers: Record<string, Answer>;
  provider: string;
  model?: string;
  latencyMs: number;
  cost?: number;
  /** Id of the logged decision (for calibration via recordOutcome). */
  id?: string;
}

export interface DecisionProvider {
  readonly name: string;
  available(): boolean;
  decide(req: DecisionRequest): Promise<DecisionResult>;
}

/** Validate question shapes against Jev limits. Throws on invalid input. */
export function validateQuestions(questions: Record<string, Question>): void {
  for (const [id, q] of Object.entries(questions)) {
    if (!q.instructions) throw new Error(`question ${id}: instructions required`);
    if (q.type === 'choice') {
      const n = Object.keys(q.criteria ?? {}).length;
      if (n < 2 || n > 255) throw new Error(`question ${id}: choice needs 2..255 options (got ${n})`);
    }
    if (q.type === 'score' && (q.criteria.length < 2 || q.criteria.length > 10)) {
      throw new Error(`question ${id}: score needs 2..10 levels (got ${q.criteria.length})`);
    }
  }
}

/**
 * Check that every question got a usable answer. Throws on a refusal (`type: "refusal"`), a missing
 * answer, another answer type and a value outside the question's range, so that a caller never mistakes
 * "not answered" for a harmless or negative verdict. Answers to questions that were not asked are ignored.
 * The error never repeats what the model wrote: it was reading untrusted text.
 */
export function validateAnswers(questions: Record<string, Question>, answers: Record<string, unknown>, provider?: string): void {
  for (const [id, q] of Object.entries(questions)) {
    const problem = answerProblem(q, Object.hasOwn(answers, id) ? answers[id] : undefined);
    if (problem) throw new Error(`${provider ? `${provider}: ` : ''}no usable answer to "${id}" (${problem})`);
  }
}

function answerProblem(q: Question, answer: unknown): string | undefined {
  if (!answer || typeof answer !== 'object') return 'missing';
  const a = answer as Record<string, unknown>;
  if (a.type === 'refusal') return 'the model refused to answer';
  if (a.type !== q.type) return `expected a ${q.type} answer`;
  const within = (v: unknown, max: number) => typeof v === 'number' && v >= 0 && v <= max;
  if (q.type === 'noul') return within(a.noul, 1) ? undefined : 'the probability is not a number from 0 to 1';
  if (q.type === 'choice') return typeof a.choice === 'string' && Object.hasOwn(q.criteria, a.choice) ? undefined : 'the choice is not one of the options';
  const top = q.criteria.length - 1;
  return within(a.score, top) ? undefined : `the score is not a number from 0 to ${top}`;
}

/** Normalised 0..1 position of a score answer on its scale. */
export function scoreFraction(a: ScoreAnswer, levels: number): number {
  return levels > 1 ? Math.max(0, Math.min(1, a.score / (levels - 1))) : 0;
}
