/**
 * Per-run mutable state shared by the loop, patterns and tools: identity, abort
 * signal, tool context, security state, usage accumulator and skill usage.
 */
import type { LimitReached, RunLimits } from './limits.js';
import type { Principal } from '../types/common.js';
import type { ChatMessage, DeltaHandler } from '../types/messages.js';
import type { RunSecurityState } from '../tools/executor.js';
import type { ToolContext } from '../tools/types.js';
import type { ChatResult } from '../llm/service.js';

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  cost: number;
  llmCalls: number;
  /** Part of the input that came from the prompt cache of the provider (v6.6.0). Missing when none did. */
  cachedTokens?: number;
}

/** The last model call of a run ended at the output limit: its text is not complete. */
export interface CutOff {
  model: string;
  /** The limit Mercury asked for. Missing when the provider decided. */
  maxTokens?: number;
  /** The limit was used up before any text came (typical for models that think first). */
  empty?: boolean;
}

export class RunState {
  readonly usage: RunUsage = { inputTokens: 0, outputTokens: 0, cost: 0, llmCalls: 0 };
  toolCalls = 0;
  readonly toolNames: string[] = [];
  readonly skillsUsed = new Set<string>();
  lastModel?: string;
  cutOff?: CutOff;
  /** The limit that ended the work before the model was done. */
  limit?: LimitReached;
  /** Limits of the whole task, shared with the run that started this one. */
  limits?: RunLimits;
  /** The messages the current tool loop has made so far. Kept in the session when the run is stopped (v6.5.0). */
  unfinished?: ChatMessage[];
  /** The latest summary made in this run, and the last message it covers. */
  compaction?: { summary: string; last: ChatMessage };
  /** Where messages of this run stand in the stored conversation. */
  readonly stored = new WeakMap<ChatMessage, { id: string; seq: number }>();

  constructor(
    readonly runId: string,
    readonly sessionId: string,
    readonly principal: Principal,
    readonly platform: string,
    readonly depth: number,
    readonly controller: AbortController,
    readonly toolCtx: ToolContext,
    readonly security: RunSecurityState,
    readonly model: string | undefined,
    readonly allowedToolsets: string[] | undefined,
    readonly onDelta?: DeltaHandler,
  ) {}

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  addUsage(res: ChatResult): void {
    this.usage.inputTokens += res.usage.inputTokens;
    this.usage.outputTokens += res.usage.outputTokens;
    if (res.usage.cachedTokens) this.usage.cachedTokens = (this.usage.cachedTokens ?? 0) + res.usage.cachedTokens;
    this.usage.cost += res.cost;
    this.usage.llmCalls++;
    this.limits?.add(res.usage, res.cost);
    this.lastModel = res.modelId;
    // Always about the latest call: an earlier cut that the model worked around is no longer of interest.
    this.cutOff = res.cutOff ? { model: res.modelId, ...(res.maxTokens !== undefined ? { maxTokens: res.maxTokens } : {}), ...(res.content.trim() ? {} : { empty: true }) } : undefined;
  }
}
