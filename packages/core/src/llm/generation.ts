/**
 * What a model profile says about generating text: the output limit (`maxOutputTokens`) and the free
 * `params` entry. LLMService applies both to every call, the connection test uses the same values.
 *
 * `params` takes the names people know from the providers. `temperature` and every spelling of the
 * output limit are translated for the provider in use; anything else ("top_p", "seed",
 * "reasoning_effort", ...) goes into the request as it is written. What Mercury itself decides (the
 * model, the messages, the tools, streaming) can not be set there.
 */
import type { ModelProfile } from '../config/schema.js';
import { safeJsonParse } from '../types/common.js';
import type { ChatMessage, TokenUsage, ToolCall } from '../types/messages.js';

/** Spellings of the output limit, in the order in which they count. */
export const OUTPUT_LIMIT_KEYS = ['max_tokens', 'maxTokens', 'max_completion_tokens', 'max_output_tokens', 'maxOutputTokens', 'num_predict'] as const;
/** Parts of the request that Mercury writes itself. */
const RESERVED = new Set(['model', 'messages', 'system', 'tools', 'functions', 'stream', 'stream_options', 'response_format', 'n']);

/** Finish reasons that mean "the model had to stop before it was done". */
const CUT_OFF = /^(?:length|max_tokens|max_output_tokens|model_context_window_exceeded)$/i;
export const isCutOff = (...reasons: Array<string | null | undefined>): boolean => reasons.some((r) => CUT_OFF.test(r ?? ''));

/**
 * The arguments of a tool call from their wire form. Text that can not be read is marked and never replaced
 * by empty arguments: the tool would run with them. Without any text the tool has no arguments, unless
 * the answer was cut off there.
 */
export function readArguments(text: string | Record<string, unknown> | undefined, cutOff: boolean): Pick<ToolCall, 'arguments' | 'incomplete'> {
  // Some gateways send the arguments as an object instead of its JSON text (seen with ChatLLM routing, v6.6.0).
  if (text && typeof text === 'object') return { arguments: text };
  const parsed = text?.trim() ? safeJsonParse<Record<string, unknown> | null>(text) : cutOff ? undefined : {};
  return { arguments: parsed ?? {}, ...(parsed === undefined ? { incomplete: true } : {}) };
}

/**
 * Where a request is marked for the prompt cache of providers that want marks (v6.6.0): behind the part of the
 * system message that stays the same, and at the last two messages that are not from the model. The next step
 * of a run finds the first of the two again. One-off calls get no mark: writing into the cache costs extra.
 */
export function cacheMarks(messages: ChatMessage[], hasTools: boolean): { stable: number; at: Set<ChatMessage> } | undefined {
  const stable = messages.find((m) => m.role === 'system')?.stable;
  if (!stable || !hasTools) return undefined;
  const last: ChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0 && last.length < 2; i--) {
    const m = messages[i]!;
    // Several results of one answer are one message on the wire: a mark on the last of them is enough.
    if ((m.role === 'user' || m.role === 'tool') && m.content.trim() && messages[i + 1]?.role !== 'tool') last.push(m);
  }
  return { stable, at: new Set(last) };
}
export const CACHE_MARK = { cache_control: { type: 'ephemeral' } } as const;

/** Token counts with those of the cache, which are left out when the provider reports none. */
export function withCacheUsage(usage: TokenUsage, read: number | null | undefined, written: number | null | undefined): TokenUsage {
  return { ...usage, ...(read ? { cachedTokens: read } : {}), ...(written ? { cacheWriteTokens: written } : {}) };
}

export interface GenerationSettings {
  /** null: never send a temperature (some models refuse the parameter). */
  temperature?: number | null;
  maxOutputTokens?: number;
  /** Further request fields, passed on unchanged. */
  extra: Record<string, unknown>;
  /** Names in `params` that can not be used, with the reason. */
  ignored: string[];
}

const wholeNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined;
};

export function generationSettings(profile: Pick<ModelProfile, 'maxOutputTokens' | 'params'> | undefined): GenerationSettings {
  const out: GenerationSettings = { extra: {}, ignored: [] };
  const limits = new Map<string, number>();
  for (const [key, value] of Object.entries(profile?.params ?? {})) {
    if (value === undefined) continue;
    if (key === 'temperature') {
      const n = typeof value === 'string' && value.trim() ? Number(value) : value;
      if (n === null || (typeof n === 'number' && n >= 0 && n <= 2)) out.temperature = n;
      else out.ignored.push(`${key} (must be a number from 0 to 2, or null)`);
    } else if ((OUTPUT_LIMIT_KEYS as readonly string[]).includes(key)) {
      const n = wholeNumber(value);
      if (n) limits.set(key, n);
      else out.ignored.push(`${key} (must be a positive whole number)`);
    } else if (RESERVED.has(key)) out.ignored.push(`${key} (set by Mercury)`);
    else out.extra[key] = value;
  }
  // The field of its own counts more than the same thing said in `params`.
  const first = OUTPUT_LIMIT_KEYS.find((k) => limits.has(k));
  const limit = profile?.maxOutputTokens ?? (first ? limits.get(first) : undefined);
  if (limit) out.maxOutputTokens = limit;
  return out;
}

/** The smaller of two limits, where either may be missing. */
export function lowerLimit(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.min(a, b);
}

/** `params` without the output limit, for when the limit is set (or cleared) in its own field. */
export function withoutOutputLimit(params: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!params) return undefined;
  const rest = Object.fromEntries(Object.entries(params).filter(([k]) => !(OUTPUT_LIMIT_KEYS as readonly string[]).includes(k)));
  return Object.keys(rest).length ? rest : undefined;
}

/**
 * The fields of a provider request: `extra` first, then what Mercury sets. Undefined fields are left
 * out, so they can not wipe out an extra one. Settings about tools only make sense next to tools.
 */
export function requestBody(extra: Record<string, unknown> | undefined, own: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = { ...extra };
  for (const [k, v] of Object.entries(own)) if (v !== undefined) body[k] = v;
  if (!body.tools) for (const k of ['tool_choice', 'parallel_tool_calls']) delete body[k];
  return body;
}
