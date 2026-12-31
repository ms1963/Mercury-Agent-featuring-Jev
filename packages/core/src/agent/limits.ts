/**
 * Limits for one task: money, tokens and time. The subagents of a run count towards the limits of that run.
 * When one is reached, the model gets no more tools and is asked for a last answer, so that the work done so far is
 * reported. A run that does not come to its end by itself is stopped a minute after its time is over.
 */
export type LimitKind = 'steps' | 'repeat' | 'time' | 'tokens' | 'cost';

/** Why a run ended before the model was done. */
export interface LimitReached {
  kind: LimitKind;
  /** The limit: steps, minutes, tokens or dollars. Missing for `repeat`. */
  max?: number;
}

export interface LimitSettings {
  minutes?: number;
  tokens?: number;
  cost?: number;
}

/** Time for the last answer once the time is over. */
const GRACE_MS = 60_000;

export class RunLimits {
  private tokens = 0;
  private cost = 0;
  private readonly started = Date.now();

  constructor(readonly settings: LimitSettings) {}

  add(usage: { inputTokens: number; outputTokens: number }, cost: number): void {
    this.tokens += usage.inputTokens + usage.outputTokens;
    this.cost += cost;
  }

  reached(): LimitReached | undefined {
    const { minutes, tokens, cost } = this.settings;
    if (minutes !== undefined && Date.now() - this.started >= minutes * 60_000) return { kind: 'time', max: minutes };
    if (tokens !== undefined && this.tokens >= tokens) return { kind: 'tokens', max: tokens };
    if (cost !== undefined && this.cost >= cost) return { kind: 'cost', max: cost };
    return undefined;
  }

  /** Calls `stop` when the run still goes on a minute after its time. Returns what takes that back. */
  watch(stop: () => void): () => void {
    const { minutes } = this.settings;
    if (minutes === undefined) return () => {};
    const timer = setTimeout(stop, Math.min(minutes * 60_000 + GRACE_MS, 2 ** 31 - 1));
    timer.unref();
    return () => clearTimeout(timer);
  }
}

const number = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** What was reached, in words that fit after "Mercury stopped because": "the limit of 40 steps is reached". */
export function limitText(l: LimitReached): string {
  const max = number(l.max ?? 0);
  const many = l.max === 1 ? '' : 's';
  switch (l.kind) {
    case 'steps':
      return `the limit of ${max} step${many} is reached`;
    case 'time':
      return `the limit of ${max} minute${many} is reached`;
    case 'tokens':
      return `the limit of ${max} token${many} is reached`;
    case 'cost':
      return `the limit of $${max} is reached`;
    case 'repeat':
      return 'the same step gave the same result again and again';
  }
}

/** One line under an answer that is not the end of the work. Empty when no limit was reached. */
export const limitNote = (l: LimitReached | undefined): string => (l ? `The work is not finished: ${limitText(l)}. "continue" goes on from here.` : '');
