/**
 * What `tools.loading` means on this installation: how many descriptions go out with every step, with all
 * tools and on demand, and for which model. Shown by `mercury tools loading` and in the Tools panel.
 */
import { isChatTool } from '../agent/code-mode.js';
import type { MercuryConfig } from '../config/schema.js';
import type { Db } from '../db/db.js';
import type { ProviderRegistry } from '../llm/registry.js';
import { MercuryError } from '../types/common.js';
import { AUTO_TOKENS, CORE_TOOLS, ToolOffer, isToolLoading, modelSuits, type ToolLoading } from './on-demand.js';
import type { ToolRegistry } from './registry.js';

export interface LoadingReport {
  loading: ToolLoading;
  /** What goes out with every step when all tools are loaded. */
  all: { tools: number; tokens: number };
  /** The same on demand. */
  onDemand: { tools: number; tokens: number };
  /** `auto` begins when the tools that are left out have so many tokens. */
  autoFrom: number;
  /** Tokens of the tools that are left out on demand. */
  leftOut: number;
  /** The model this was worked out for; without one the router decides. */
  model?: string;
  /** Whether that model can work with tools on demand. */
  suits?: boolean;
  /** Whether that model gets its tools on demand now. */
  active?: boolean;
  /** Tools that are always loaded: the built-in choice, and the own one (`tools.alwaysLoaded`). */
  core: string[];
  alwaysLoaded: string[];
}

interface Deps {
  config: MercuryConfig;
  tools: ToolRegistry;
  providers: ProviderRegistry;
}

/** The text about tools that goes out with every step to this model, for `mercury prompt-size`. */
export function toolText({ config, tools, providers }: Deps, model: string, platform = 'cli'): string {
  const known = providers.get(model.split('/')[0]!);
  const offer = new ToolOffer(tools.usable(platform, undefined, isChatTool), config, (name) => CORE_TOOLS.includes(name), (id) => !!known && modelSuits(providers, id)).for(model);
  return JSON.stringify(offer.tools) + (offer.note ?? '');
}

/** @param model  the model in use; `auto` and a model of an unknown provider count as not known */
export function loadingReport({ config, tools, providers }: Deps, model?: string, platform = 'web'): LoadingReport {
  const usable = tools.usable(platform, undefined, isChatTool);
  const offerWith = (loading: ToolLoading): ToolOffer =>
    new ToolOffer(usable, { ...config, tools: { ...config.tools, loading } }, (name) => CORE_TOOLS.includes(name), (id) => modelSuits(providers, id));
  const known = model && model !== 'auto' && providers.get(model.split('/')[0]!) ? model : undefined;
  const some = known ?? '';
  const all = offerWith('all');
  const less = offerWith('on-demand');
  return {
    loading: config.tools.loading,
    all: { tools: all.all.length, tokens: all.tokens(some) },
    onDemand: { tools: less.for(some).tools.length, tokens: less.tokens(some) },
    autoFrom: AUTO_TOKENS,
    leftOut: less.leftOut,
    ...(known ? { model: known, suits: modelSuits(providers, known), active: offerWith(config.tools.loading).active(known) } : {}),
    core: usable.filter((t) => CORE_TOOLS.includes(t.name)).map((t) => t.name),
    alwaysLoaded: config.tools.alwaysLoaded,
  };
}

/** Checks a change and puts it into the live configuration. The caller saves what is returned. */
export function changeLoading({ config, tools }: Omit<Deps, 'providers'>, change: { loading?: unknown; alwaysLoaded?: unknown }): Array<[key: string, value: unknown]> {
  const saved: Array<[string, unknown]> = [];
  const { loading, alwaysLoaded } = change;
  if (loading !== undefined && !isToolLoading(loading)) throw new MercuryError('tools.loading must be all, auto or on-demand', 'invalid_config', 'tools', 400);
  if (alwaysLoaded !== undefined) {
    if (!Array.isArray(alwaysLoaded) || alwaysLoaded.some((n) => typeof n !== 'string')) throw new MercuryError('tools.alwaysLoaded must be a list of names', 'invalid_config', 'tools', 400);
    const sets = new Set(tools.toolsets().map((s) => s.name));
    // A name that was there before may stay: its plugin or MCP server can be switched off at the moment.
    const unknown = (alwaysLoaded as string[]).find((n) => !tools.get(n) && !sets.has(n) && !config.tools.alwaysLoaded.includes(n));
    if (unknown !== undefined) throw new MercuryError(`unknown tool or toolset "${unknown}"`, 'not_found', 'tools', 404);
    config.tools.alwaysLoaded = [...new Set(alwaysLoaded as string[])];
    saved.push(['tools.alwaysLoaded', config.tools.alwaysLoaded]);
  }
  if (loading !== undefined) {
    config.tools.loading = loading;
    saved.push(['tools.loading', loading]);
  }
  // A run that is going on works with the new setting from its next step on.
  tools.touch();
  return saved;
}

const DAY = 86_400_000;

/** Tools this installation used most in the last 30 days that are not always loaded: candidates for the own list. */
export function oftenUsed(db: Db, { config, tools }: Omit<Deps, 'providers'>, max = 6): Array<{ name: string; calls: number }> {
  const since = new Date(Date.now() - 30 * DAY).toISOString();
  const keep = new Set([...CORE_TOOLS, ...config.tools.alwaysLoaded]);
  return db
    .all<{ name: string; calls: number }>("SELECT json_extract(data, '$.name') name, COUNT(*) calls FROM events WHERE type = 'tool.call' AND ts >= ? GROUP BY 1 HAVING calls >= 5 ORDER BY calls DESC LIMIT 60", since)
    .filter(({ name }) => {
      const tool = tools.get(name);
      return !!tool && tools.isEnabled(tool) && isChatTool(tool) && !keep.has(name) && !keep.has(tool.toolset);
    })
    .slice(0, max);
}
