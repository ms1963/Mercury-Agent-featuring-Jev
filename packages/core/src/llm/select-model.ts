/**
 * Routing-ready model-selection seam (v5.3.0).
 *
 * `selectModel(prompt, context)` is the single, documented place a future prompt-aware router can
 * plug into: hand it the user prompt plus a small, serializable {@link SelectModelContext} and it
 * returns the (provider, model) to use plus the ordered fallback chain to try after it. The DEFAULT
 * implementation — {@link defaultSelectModel} — carries NO routing intelligence of its own: it just
 * reports the configured default (`llm.default` / `llm.defaultModel`) and the configured
 * `llm.fallback` / `llm.fallbacks` chain, so behaviour is unchanged until someone supplies a smarter
 * {@link ModelSelector}. This keeps the seam clean and makes the wiring testable offline.
 *
 * It intentionally reuses the existing primitives in `llm/fallback.ts` (criteria routing + the
 * effective fallback chain) rather than re-deriving them, so a selector can opt into the
 * already-shipped criteria routing simply by passing `useCriteria: true`.
 */
import type { MercuryConfig } from '../config/schema.js';
import { entryModelId, getFallbackChain, selectModelByCriteria, type SelectionContext } from './fallback.js';

/** A (provider, model) pair, plus the "<provider>/<model>" id for convenience. */
export interface ModelChoice {
  provider: string;
  model: string;
  /** Canonical "<provider>/<model>" id (what the registry resolves). */
  id: string;
}

/** The outcome of a selection: the primary choice + the ordered fallback ids to try after it. */
export interface ModelSelection extends ModelChoice {
  /** Ordered "<provider>/<model>" fallback ids (already deduped, excluding the primary). */
  fallbacks: string[];
}

/** Request signals a selector may use. Kept small + serializable so selectors stay side-effect-free. */
export interface SelectModelContext extends SelectionContext {
  /** Whether the caller explicitly pinned a model (then the selector should honour it). */
  explicitModel?: string;
}

/**
 * A pluggable selector: given the prompt + context (and the live config), decide which model to use.
 * Returning `undefined` means "no opinion — fall back to the default selection".
 */
export type ModelSelector = (
  prompt: string,
  context: SelectModelContext,
  config: MercuryConfig,
) => ModelSelection | undefined;

/** Parse "<provider>/<model>" into its parts (everything after the FIRST slash is the model). */
export function splitModelId(id: string): ModelChoice {
  const slash = id.indexOf('/');
  if (slash < 0) return { provider: '', model: id, id };
  return { provider: id.slice(0, slash), model: id.slice(slash + 1), id };
}

/**
 * Default selection: honour an explicitly pinned model, else the configured default
 * (`llm.default` → `llm.defaultModel`), optionally consulting the criteria router when
 * `useCriteria` is set and routing is configured. The fallback list is always the effective
 * `llm.fallback` chain (which `normalizeLlmConfig` also fills from `llm.fallbacks`), minus the
 * chosen primary so it is never tried twice.
 */
export function defaultSelectModel(prompt: string, context: SelectModelContext, config: MercuryConfig): ModelSelection {
  let primaryId = context.explicitModel && context.explicitModel !== 'auto' ? context.explicitModel : undefined;
  if (!primaryId && (context.tags?.length || context.needsVision)) {
    primaryId = selectModelByCriteria(config, context);
  }
  if (!primaryId) {
    const d = config.llm.default;
    primaryId = d ? entryModelId(d) : config.llm.defaultModel;
  }
  const chain = getFallbackChain(config).filter((id) => id !== primaryId);
  return { ...splitModelId(primaryId), fallbacks: chain };
}

/**
 * Resolve a selection using the provided selector (if any), falling back to {@link defaultSelectModel}.
 * This is the function the service layer calls; a product that wants prompt-aware routing passes its
 * own {@link ModelSelector} here and everything downstream (fallback, circuit breaker) is unchanged.
 */
export function selectModel(
  prompt: string,
  context: SelectModelContext,
  config: MercuryConfig,
  selector?: ModelSelector,
): ModelSelection {
  return selector?.(prompt, context, config) ?? defaultSelectModel(prompt, context, config);
}
