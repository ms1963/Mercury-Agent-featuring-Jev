/**
 * Model router: picks the best model per task.
 *
 *   1. explicit model (user `/model`, request, agent spec) wins
 *   2. config rules (regex on task text and/or task tags)
 *   3. capability filter (vision / audio / context size), usable API key + RBAC model policy
 *   4. economics: the cheapest model whose quality is sufficient for the task (router.economics)
 *   5. with economics off: weighted score, then an optional Jev choice among the top-k candidates
 *   6. learned routing, once there is enough outcome data, may override 4 and 5
 *   7. remaining candidates + config fallback chain are returned as fallbacks
 */
import type { MercuryConfig, ModelProfile } from '../config/schema.js';
import type { Judgment } from '../decision/judgment.js';
import { isLocalProvider, routingPrice, routingQuality, type RoutingPrice } from '../llm/model-hints.js';
import type { ProviderRegistry } from '../llm/registry.js';
import { MercuryError } from '../types/common.js';

export interface RouteRequest {
  task: string;
  explicitModel?: string;
  tags?: string[];
  needs?: { tools?: boolean; vision?: boolean; audio?: boolean; minContext?: number };
  /** Filter for models the principal may use (RBAC/ABAC). */
  allowed?: (modelId: string) => boolean;
  runId?: string;
  /** Preview only: decide as if `llm.defaultModel` were "auto" (v5.20.0). */
  asAuto?: boolean;
}

/** Which step of the router made the choice, so a UI can explain it in the user's language (v5.20.0). */
export type RouteStep = 'explicit' | 'default' | 'rule' | 'criteria' | 'fallback' | 'cheapest-sufficient' | 'best-available' | 'score' | 'decision' | 'learned';

export interface RouteDecision {
  model: string;
  reason: string;
  /** Machine-readable counterpart of `reason`. */
  step?: RouteStep;
  fallbacks: string[];
  scores?: Array<{ model: string; score: number }>;
  /** Economic lane the chosen model belongs to ('local' | 'frontier' | 'default'). */
  lane?: ModelProfile['lane'];
  /** Estimated quality need (0..1) for the task, from signals/heuristics. */
  qualityNeed?: number;
  /** True when the final choice was adjusted by learned, observed-outcome statistics. */
  adjustedByLearning?: boolean;
}

/** A learned-routing suggestion (model + human-readable reason). */
export interface RouteSuggestion {
  model: string;
  reason: string;
}

/**
 * Optional learned-routing hook. An implementation (e.g. LearningService) returns the model
 * with the best OBSERVED success rate for a difficulty bucket among the given candidates, or
 * null when there is not enough data — in which case the router keeps its own choice.
 */
export interface RouteLearner {
  suggest(bucket: string, candidateModels: string[]): RouteSuggestion | null;
}

/** Coarse difficulty bucket for a quality-need estimate (0..1). Shared with the learning subsystem. */
export function routeBucket(need: number): string {
  if (need <= 0.35) return 'low';
  if (need <= 0.6) return 'medium';
  return 'high';
}

/**
 * German word lists for the two estimators below (v5.20.0). `\b` knows only ASCII letters, so "Übersetze"
 * or "begründe" needs boundaries that understand Unicode. An entry matches from the start of a word.
 */
const de = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})`, 'iu');
const DE = {
  code: de('programmier|quell(?:code|text)|skript|refaktor|kompilier|debugg|algorithm|datenbankabfrage|fehlermeldung|(?:schreib|implementier|erstell)[^.?!]{0,40}funktion'),
  reasoning: de('beweis|begründ|analys|logik|logisch|strateg|warum|weshalb|wieso|vergleich|bewerte|abwäg|wäge|mathe|plane (?:mir|uns|ein|die|den|das|mein|unser)|planung'),
  writing: de('schreib|verfass|formulier|aufsatz|gedicht|e-mail|blogbeitrag|übersetz'),
  private: de('vertraulich|privat|nur lokal'),
  hard: de('beweis|begründ|analysier|herleit|leite[^.?!]{0,40}her|optimier|architektur|abwäg|wäge|strateg|komplex|schritt für schritt|durchdenk'),
  math: de('mathe|wahrscheinlichkeit|gleichung|ableitung'),
  easy: de('hallo|danke|guten (?:tag|morgen|abend)|(?:ja|nein)(?![\\p{L}])|wie spät|uhrzeit|wetter|liste(?![\\p{L}])|fasse[^.?!]{0,40}kurz'),
};

/**
 * Estimate how much reasoning quality a task is LIKELY to need (0..1), from cheap offline
 * signals. Routine/short/lookup tasks score low (→ cheap local lane); code, multi-step
 * reasoning, math/proof and long or explicitly hard tasks score high (→ frontier lane).
 * Pure and deterministic so routing is testable and free.
 */
export function inferDifficulty(task: string, tags: string[] = []): number {
  const t = task.toLowerCase();
  let d = 0.3; // baseline: assume routine until evidence says otherwise
  const bump = (v: number) => (d = Math.min(1, d + v));
  if (tags.includes('reasoning') || /\b(prove|reason|analy[sz]e|derive|theorem|optimi[sz]e|architect|trade-?off|strategy|complex|step by step|chain of thought)\b/.test(t) || DE.hard.test(t)) bump(0.4);
  if (tags.includes('code') || /\b(code|function|bug|refactor|compile|stack trace|algorithm|regex|typescript|rust|concurrency)\b/.test(t) || DE.code.test(t)) bump(0.25);
  if (/\b(math|calculus|integral|matrix|probability|equation)\b/.test(t) || DE.math.test(t)) bump(0.2);
  if (tags.includes('fast') || /\b(hi|hello|thanks|yes|no|ok|what time|weather|list|summari[sz]e briefly)\b/.test(t) || DE.easy.test(t)) d = Math.max(0, d - 0.2);
  if (task.length > 600) bump(0.2);
  else if (task.length < 60) d = Math.max(0, d - 0.1);
  return Math.round(Math.min(1, Math.max(0, d)) * 1000) / 1000;
}

/** Total list price per 1M tokens (in + out) for a profile — the cost proxy for ranking. */
export function profilePrice(p: ModelProfile): number {
  return p.costPer1MInput + p.costPer1MOutput;
}

/**
 * Cheapest-model-likely-to-succeed selection.
 *
 * Among candidates, keep those whose quality tier is sufficient for `need` (quality ≥
 * need + margin). Routine tasks (need ≤ localMaxDifficulty) may use the near-zero-cost
 * local lane; harder tasks exclude the local lane so real reasoning goes to frontier/default
 * models. From the eligible set pick the CHEAPEST (ties broken by higher quality, then lower
 * latency). If nothing meets the quality bar, fall back to the highest-quality candidate.
 *
 * `quality` and `price` let the caller supply what it knows about unrated and unpriced models (see
 * llm/model-hints.ts); by default the profile's own figures count.
 */
export function selectCheapestSufficient(
  pool: ModelProfile[],
  need: number,
  opts: { localMaxDifficulty: number; qualityMargin: number; quality?: (p: ModelProfile) => number; price?: (p: ModelProfile) => RoutingPrice },
): { chosen: ModelProfile; reason: string; sufficient: boolean } | null {
  if (!pool.length) return null;
  const quality = opts.quality ?? ((p: ModelProfile) => p.quality);
  const price = opts.price ?? ((p: ModelProfile) => ({ price: profilePrice(p), known: true }));
  const routine = need <= opts.localMaxDifficulty;
  const laneOk = (p: ModelProfile) => (routine ? true : p.lane !== 'local');
  const byCost = (a: ModelProfile, b: ModelProfile) =>
    price(a).price - price(b).price || quality(b) - quality(a) || a.latencyMs - b.latencyMs;
  const laneEligible = pool.filter(laneOk);
  const sufficient = laneEligible.filter((p) => quality(p) + 1e-9 >= need + opts.qualityMargin).sort(byCost);
  if (sufficient.length) {
    const chosen = sufficient[0]!;
    const cost = price(chosen);
    return {
      chosen,
      sufficient: true,
      reason: `cheapest ${chosen.lane} model meeting quality need ${need.toFixed(2)} (${cost.known ? `$${Math.round(cost.price * 1000) / 1000}/1M` : 'price unknown'})`,
    };
  }
  // Nothing clears the bar → best-effort: highest quality available (prefer lane-eligible).
  const fallbackPool = (laneEligible.length ? laneEligible : pool).slice().sort((a, b) => quality(b) - quality(a) || price(a).price - price(b).price);
  const chosen = fallbackPool[0]!;
  return { chosen, sufficient: false, reason: `no model meets quality need ${need.toFixed(2)}; best available (quality ${quality(chosen)})` };
}

/** Infer coarse task tags from text so rules and scoring can use them. */
export function inferTags(task: string): string[] {
  const t = task.toLowerCase();
  const tags: string[] = [];
  if (/\b(code|function|bug|typescript|python|refactor|compile|stack trace|regex|sql)\b/.test(t) || DE.code.test(t)) tags.push('code');
  if (/\b(prove|reason|plan|analy[sz]e|math|logic|strategy|why)\b/.test(t) || DE.reasoning.test(t)) tags.push('reasoning');
  if (/\b(write|essay|story|poem|email|blog|rewrite)\b/.test(t) || DE.writing.test(t)) tags.push('writing');
  if (/\b(private|confidential|offline|local only)\b/.test(t) || DE.private.test(t)) tags.push('private');
  if (t.length < 80 && !tags.length) tags.push('fast');
  return tags;
}

/** Test a rule's pattern. An invalid one matches nothing instead of failing every request (v5.20.0). */
function matches(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(text);
  } catch {
    return false;
  }
}

export class ModelRouter {
  constructor(
    private config: MercuryConfig,
    private registry: ProviderRegistry,
    private judgment?: Judgment,
    /** Optional learned-routing hook (observed-outcome stats); null → economics/weighted only. */
    private learner?: RouteLearner,
  ) {}

  /** Attach a learned-routing hook after construction (e.g. once the learning service exists). */
  setLearner(learner: RouteLearner | undefined): void {
    this.learner = learner;
  }

  candidates(req: RouteRequest): ModelProfile[] {
    const needs = req.needs ?? {};
    const matching = this.registry.profilesList().filter((p) => {
      if (!p.enabled) return false;
      if (!this.registry.get(p.id.split('/')[0]!)) return false;
      if (needs.vision && !p.vision) return false;
      if (needs.audio && !p.audio) return false;
      if (needs.minContext && p.contextWindow < needs.minContext) return false;
      // Models without native tools still work via the text-ReAct fallback; route() prefers the others.
      return req.allowed ? req.allowed(p.id) : true;
    });
    // A cloud provider without a usable key can only fail, so its models are left out (v5.20.0). When
    // nothing else remains they stay, and the user gets the provider's "No API key" message.
    const ready = matching.filter((p) => this.isReady(p.id));
    return ready.length ? ready : matching;
  }

  /** False when the model's provider is known to lack a usable API key. */
  isReady(modelId: string): boolean {
    return this.registry.get(modelId.split('/')[0]!)?.ready?.() !== false;
  }

  /** The figures `auto` ranks a model with; estimates are flagged (see llm/model-hints.ts). */
  facts(p: ModelProfile): { quality: number; qualityEstimated: boolean; price: number; priceKnown: boolean; local: boolean } {
    const provider = p.id.split('/')[0]!;
    const local = isLocalProvider(this.config, provider, this.registry.get(provider)?.type);
    const q = routingQuality(p);
    const c = routingPrice(p, local);
    return { quality: q.quality, qualityEstimated: q.estimated, price: c.price, priceKnown: c.known, local };
  }

  score(p: ModelProfile, tags: string[], needsTools: boolean, pool: ModelProfile[]): number {
    const w = this.config.router.weights;
    const maxCost = Math.max(1e-9, ...pool.map((c) => this.facts(c).price));
    const maxLat = Math.max(1, ...pool.map((c) => c.latencyMs));
    const own = this.facts(p);
    const cost = own.price / maxCost;
    const lat = p.latencyMs / maxLat;
    const tagBonus = tags.filter((t) => p.tags.includes(t)).length * 0.1;
    const toolPenalty = needsTools && !p.tools ? 0.3 : 0;
    const mockPenalty = p.tags.includes('mock') && pool.some((c) => !c.tags.includes('mock')) ? 1 : 0;
    return w.quality * own.quality - w.cost * cost - w.latency * lat + tagBonus - toolPenalty - mockPenalty;
  }

  async route(req: RouteRequest): Promise<RouteDecision> {
    const fallbackChain = this.config.router.fallback.filter((m) => this.isUsable(m, req) && this.isReady(m));
    if (req.explicitModel && req.explicitModel !== 'auto') {
      return { model: req.explicitModel, reason: 'explicit', step: 'explicit', fallbacks: fallbackChain.filter((m) => m !== req.explicitModel) };
    }
    const configured = req.asAuto ? 'auto' : this.config.llm.defaultModel;
    if (!this.config.router.enabled && configured !== 'auto') {
      return { model: configured, reason: 'default (router disabled)', step: 'default', fallbacks: fallbackChain };
    }
    const tags = [...new Set([...(req.tags ?? []), ...inferTags(req.task)])];
    for (const rule of this.config.router.rules) {
      const textOk = !rule.match || matches(rule.match, req.task);
      const tagsOk = !rule.tags?.length || rule.tags.every((t) => tags.includes(t));
      if (textOk && tagsOk && this.isUsable(rule.model, req) && this.isReady(rule.model)) return { model: rule.model, reason: `rule ${rule.match ?? rule.tags?.join('+')}`, step: 'rule', fallbacks: fallbackChain };
    }
    if (configured !== 'auto' && this.isUsable(configured, req)) {
      return { model: configured, reason: 'default model', step: 'default', fallbacks: fallbackChain.filter((m) => m !== configured) };
    }
    const pool = this.candidates(req);
    if (!pool.length) {
      if (fallbackChain.length) return { model: fallbackChain[0]!, reason: 'no candidate matched; fallback', step: 'fallback', fallbacks: fallbackChain.slice(1) };
      throw new MercuryError(
        'No LLM model is available. Configure a provider (chatllm, openrouter, ollama, lmstudio, an openai-compatible API, or anthropic) and set llm.defaultModel — see docs/INSTALL_GUIDE.md or run `mercury setup`.',
        'no_model_configured',
        'models',
      );
    }
    const scored = pool.map((p) => ({ model: p.id, score: this.score(p, tags, !!req.needs?.tools, pool) })).sort((a, b) => b.score - a.score);
    let chosen = scored[0]!.model;
    let reason = 'highest weighted score';
    let step: RouteStep = 'score';
    const need = inferDifficulty(req.task, tags);

    // Economics lane: prefer the cheapest model likely to succeed for this task's difficulty.
    // Non-mock pool only (so test/mock setups keep deterministic weighted-score behaviour).
    const econ = this.config.router.economics;
    // Models without native tools only take a tool task when no other model is there (v5.20.0): the
    // text protocol they fall back to is less reliable, whatever the price says.
    const real = pool.filter((p) => !p.tags.includes('mock'));
    const withTools = req.needs?.tools ? real.filter((p) => p.tools) : real;
    const realPool = withTools.length ? withTools : real;
    let econPicked = false;
    if (econ.enabled && realPool.length) {
      const pick = selectCheapestSufficient(realPool, need, {
        localMaxDifficulty: econ.localLaneMaxDifficulty,
        qualityMargin: econ.qualityMargin,
        quality: (p) => this.facts(p).quality,
        price: (p) => {
          const f = this.facts(p);
          return { price: f.price, known: f.priceKnown };
        },
      });
      if (pick) {
        chosen = pick.chosen.id;
        reason = pick.reason;
        step = pick.sufficient ? 'cheapest-sufficient' : 'best-available';
        econPicked = true;
      }
    }
    const top = scored
      .slice(0, this.config.router.topK)
      .map((s) => pool.find((p) => p.id === s.model)!)
      .map((p) => ({ ...p, quality: this.facts(p).quality }));
    // The decision engine refines the choice only when economics is not the authoritative chooser.
    if (!econPicked && this.config.router.useDecisions && this.judgment && top.length > 1 && !top.every((p) => p.tags.includes('mock'))) {
      const pick = await this.judgment.selectModel(req.task, top, req.runId);
      if (pick && top.some((p) => p.id === pick.model) && (pick.confidence ?? 0) >= 0.4) {
        chosen = pick.model;
        reason = `decision engine (confidence ${pick.confidence?.toFixed(2)})`;
        step = 'decision';
      }
    }

    // Auto-tuned routing: prefer the model with the best OBSERVED success rate for this
    // difficulty bucket among the real candidates. Falls back to the choice above when the
    // learner has insufficient data (graceful, backward-compatible).
    let adjustedByLearning = false;
    if (this.learner) {
      const suggestion = this.learner.suggest(routeBucket(need), realPool.map((p) => p.id));
      if (suggestion && realPool.some((p) => p.id === suggestion.model)) {
        chosen = suggestion.model;
        reason = suggestion.reason;
        step = 'learned';
        adjustedByLearning = true;
      }
    }

    const fallbacks = [...scored.map((s) => s.model).filter((m) => m !== chosen), ...fallbackChain.filter((m) => m !== chosen)];
    const lane = pool.find((p) => p.id === chosen)?.lane;
    return { model: chosen, reason, step, fallbacks: [...new Set(fallbacks)], scores: scored, lane, qualityNeed: need, adjustedByLearning };
  }

  private isUsable(modelId: string, req: RouteRequest): boolean {
    try {
      this.registry.resolve(modelId);
    } catch {
      return false;
    }
    return req.allowed ? req.allowed(modelId) : true;
  }
}
