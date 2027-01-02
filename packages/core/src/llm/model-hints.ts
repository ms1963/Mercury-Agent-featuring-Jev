/**
 * What the router can know about a model nobody rated (v5.20.0).
 *
 * A model added in the LLM panel or in config.yaml usually carries no quality and no price. The schema
 * defaults (quality 0.5, price 0) made such a model look free and mediocre, so `auto` sent every short
 * question to it and never used a strong one. This module fills the two gaps for ROUTING ONLY:
 *
 *   - quality: a coarse tier from the model family in the name, used while the profile still has the
 *     default of 0.5. A rating the user entered always wins.
 *   - price: 0 is taken literally only where it is true (a local server, or a `:free` model). Anywhere
 *     else it means "unknown", and the router ranks the model with a rough figure derived from quality.
 *
 * Neither value is written to the config, shown as a real price, or used for budgets and cost reports.
 */
import type { MercuryConfig, ModelProfile } from '../config/schema.js';

/** The schema default: a profile with exactly this quality has not been rated. */
export const UNRATED_QUALITY = 0.5;

/** Coarse quality tier (0..1) from the model family in the name, or undefined for an unknown family. */
export function guessQuality(model: string): number | undefined {
  // "qwen4-35b-a3b" has 35 billion parameters; the 3 are those that work at the same time.
  const m = model.slice(0, 200).toLowerCase().replace(/-a\d+(\.\d+)?b\b/, '');
  // Small models first: "gpt-5-nano" must not be read as "gpt-5".
  if (/nano|tiny|(^|[^\d.])[1-9](\.\d)?b\b|phi-?[234]|gemma|flash-lite|embed/.test(m)) return 0.55;
  if (/gpt-4o-mini|gpt-4\.1-mini|haiku|flash|muse-(glimmer|ember)|nemotron.*lightning|inkling.*(mini|small)|nova.*lite|seed.*(lite|mini|turbo)|mistral-(small|medium|nemo)|ministral|llama.*(70b|scout)|qwen.*(14b|30b|32b)|gpt-3\.5|gpt-oss-20b/.test(m)) return 0.72;
  if (/gpt-[5-9].*(mini|luna)|(^|\/)o[134]-mini|gpt-4o|gpt-4\.1|gpt-4-turbo|gemini.*pro-1\.5|gemini-1\.5-pro|deepseek|llama.*(405b|maverick)|qwen|mistral-large|kimi|glm-|minimax|gpt-oss-120b|command-r-plus|grok-[23]|route-llm|muse|nemotron|inkling|(^|\/)(hy|step-)\d|mimo|ernie|command-a|nova|seed-/.test(m)) return 0.85;
  if (/gpt-[5-9]|(^|\/)o[134]\b|claude|sonnet|opus|gemini.*pro|gemini-[4-9]|grok/.test(m)) return 0.92;
  return undefined;
}

/** The quality the router works with, and whether it is an estimate rather than the user's rating. */
export function routingQuality(p: Pick<ModelProfile, 'id' | 'quality'>): { quality: number; estimated: boolean } {
  if (p.quality !== UNRATED_QUALITY) return { quality: p.quality, estimated: false };
  const guess = guessQuality(p.id.slice(p.id.indexOf('/') + 1));
  return guess === undefined ? { quality: p.quality, estimated: true } : { quality: guess, estimated: true };
}

/** True for a host on this machine or in a private network, where calls have no list price. */
export function isLocalUrl(url: string | undefined): boolean {
  let host: string;
  try {
    host = new URL(url ?? '').hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  return (
    host === 'localhost' || host === '::1' || host === '0.0.0.0' || host === 'host.docker.internal' ||
    host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.lan') || !/[.:]/.test(host) ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
  );
}

/** True when the provider runs on the user's own machine or network. */
export function isLocalProvider(config: MercuryConfig, providerId: string, providerType?: string): boolean {
  const pc = config.llm.providers[providerId];
  if (pc?.baseUrl) return isLocalUrl(pc.baseUrl);
  const type = pc?.type ?? providerType ?? providerId;
  return type === 'ollama' || type === 'lmstudio';
}

export interface RoutingPrice {
  /** USD per 1M tokens, input plus output. */
  price: number;
  /** False when the profile has no price and the figure is only a rough rank derived from quality. */
  known: boolean;
}

/** The price the router ranks with. `local` says whether the model's provider is a local server. */
export function routingPrice(p: ModelProfile, local: boolean): RoutingPrice {
  const price = p.costPer1MInput + p.costPer1MOutput;
  if (price > 0 || local || p.lane === 'local' || p.tags.includes('mock') || /:free$/.test(p.id)) return { price, known: true };
  return { price: Math.round(20 * routingQuality(p).quality ** 4 * 100) / 100, known: false };
}

/** Billions of parameters named in a model id: `ollama/qwen3:4b` has 4, `qwen3-30b-a3b` 30. */
export function modelSize(id: string): number | undefined {
  const sizes = [...id.toLowerCase().matchAll(/(?<![a-z\d.])(\d+(?:\.\d+)?)b(?![a-z\d])/g)].map((m) => Number(m[1]));
  return sizes.length ? Math.max(...sizes) : undefined;
}

/** Below this size a model often makes mistakes in work with many steps. */
const SMALL_BILLIONS = 20;

/** Said when a small model is chosen for code. Empty for others, and when the name does not tell the size. */
export function smallModelText(id: string): string {
  const size = modelSize(id);
  return size !== undefined && size < SMALL_BILLIONS ? `\n${id} is a small model. It suits small, clear tasks and makes more mistakes than a large one: look at its changes before you keep them.` : '';
}
