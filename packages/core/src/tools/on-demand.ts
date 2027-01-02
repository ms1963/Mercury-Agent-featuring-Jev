/**
 * Tools on demand (v6.10.0, GAPS §2db).
 *
 * Every step of a run sends the descriptions of all tools along. With many of them, mostly after an MCP
 * server was connected, that is the largest part of what a run costs, and it fills the context window. With
 * `tools.loading` set to `auto` or `on-demand` a model gets the tools of everyday work as before, the names
 * of the others in the system message, and two more tools: `find_tools` shows the descriptions of tools by
 * name or by search words, `use_tool` runs one of them.
 *
 * Both exist only between the model and the tool loop. They are not in the registry, and the executor only
 * ever sees the real tool: approvals, grants, traffic lights, plan mode, receipts, undo and events work on
 * `archive`, never on `use_tool`. What the model gets stays the same during a conversation, so that the
 * prompt cache of the provider keeps working.
 */
import type { MercuryConfig, ModelProfile } from '../config/schema.js';
import { modelSize, routingQuality } from '../llm/model-hints.js';
import type { ProviderRegistry } from '../llm/registry.js';
import { estimateTokens, safeJsonParse } from '../types/common.js';
import type { ChatMessage, ToolCall, ToolSpec } from '../types/messages.js';
import type { AnyTool } from './types.js';

export const TOOL_LOADING = ['all', 'auto', 'on-demand'] as const;
export type ToolLoading = (typeof TOOL_LOADING)[number];

export const isToolLoading = (v: unknown): v is ToolLoading => (TOOL_LOADING as readonly unknown[]).includes(v);

export const FIND_TOOLS = 'find_tools';
export const USE_TOOL = 'use_tool';

/** Always loaded: what most messages need, and what a model has to know without looking for it. */
export const CORE_TOOLS: readonly string[] = [
  'web_search', 'web_fetch', 'web_read', 'current_time',
  'read_file', 'write_file', 'edit_file', 'list_dir', 'find_files', 'search_files', 'offer_download',
  'execute_code', 'terminal', 'skill_view', 'memory', 'todo', 'ask_user',
];

/** `auto` begins here: below, a further step to look for a tool costs more than the descriptions. */
export const AUTO_TOKENS = 5_000;
/** Less than this is not worth two more tools, whatever the setting says. */
const MIN_TOKENS = 1_000;
/** Models below this size or this quality (see model-hints.ts) get lost between the two tools. */
const MIN_BILLIONS = 20;
const MIN_QUALITY = 0.7;
/** Good models that still ask the user or give up instead of looking for a tool (measured, see GAPS §2db). */
const GIVES_UP = /gpt-oss|gpt-[\d.]+-(mini|nano)|(^|\/)o\d-mini|llama|mistral|qwen3\.5-\d\db|inkling[\w.-]*small/;

/** Tools shown for one search, and for one call altogether. */
const SEARCH_RESULTS = 5;
const MAX_RESULTS = 10;
/** A toolset with more tools than this is named with examples only: an MCP server can bring hundreds. */
const NAMES_PER_SET = 60;
const EXAMPLES = 12;
/** Characters for all names together. */
const NAMES_CHARS = 12_000;

// Some providers refuse descriptions of more than 1024 characters, so the names stand in the system message.
const FIND_SPEC: ToolSpec = {
  name: FIND_TOOLS,
  description:
    'You have more tools than the ones in this list: the system message names them under "More tools". find_tools shows their descriptions and parameters. Pass exact names from there, or say in English what the tool should do. Then run them with use_tool. Look here first when no tool in this list does exactly what was asked, before you ask the user and before you say that it is not possible.',
  parameters: {
    type: 'object',
    properties: {
      names: { type: 'array', items: { type: 'string' }, description: 'Exact names from "More tools". Ask for all tools you will need at once.' },
      query: { type: 'string', description: 'What the tool should do, in English words' },
    },
  },
};

const USE_SPEC: ToolSpec = {
  name: USE_TOOL,
  description: 'Run a tool that is not in this list. Get its parameters with find_tools first, unless you have seen them in this conversation.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Name of the tool' },
      arguments: { type: 'object', description: 'The arguments of that tool, as find_tools showed them', additionalProperties: true },
    },
    required: ['name', 'arguments'],
  },
};

/**
 * The call a model means: `use_tool {name, arguments}` is a call of the tool `name`. Any other call is returned
 * as it is. Conversations are stored the way the model wrote them, so everything that shows or reads the calls
 * of a stored message goes through here.
 */
export function realCall(call: ToolCall): ToolCall {
  const wrapped = call.arguments as { name?: unknown; arguments?: unknown } | undefined;
  if (call.name !== USE_TOOL || call.incomplete || typeof wrapped?.name !== 'string' || !wrapped.name.trim()) return call;
  const { name, arguments: inner, ...rest } = wrapped as { name: string; arguments?: unknown };
  const real = { ...call, name: name.trim() };
  // Some models write the arguments as text, some put them next to the name.
  if (inner === undefined || inner === null) return { ...real, arguments: rest };
  const args = typeof inner === 'string' ? (inner.trim() ? safeJsonParse<unknown>(inner) : {}) : inner;
  return args && typeof args === 'object' && !Array.isArray(args) ? { ...real, arguments: args as Record<string, unknown> } : { ...real, arguments: {}, incomplete: true };
}

/** Whether a model finds its way with two steps for a tool. Small models do better with all tools in front of them. */
export function suitsOnDemand(profile: ModelProfile): boolean {
  return profile.tools && !GIVES_UP.test(profile.id) && (modelSize(profile.id) ?? MIN_BILLIONS) >= MIN_BILLIONS && routingQuality(profile).quality >= MIN_QUALITY;
}

/** The same for a model id, with what its provider says about tools. */
export const modelSuits = (providers: ProviderRegistry, modelId: string): boolean => suitsOnDemand({ ...providers.profile(modelId), tools: providers.capabilities(modelId).tools });

/** What one model is sent. */
export interface ToolsForModel {
  tools: ToolSpec[];
  /** Belongs into the system message, behind the part that stays the same. */
  note?: string;
}

export interface FoundTools {
  text: string;
  /** Tools whose description was shown. */
  names: string[];
}

const specOf = ({ name, description, parameters }: ToolSpec): ToolSpec => ({ name, description, parameters });
const tokensOf = (o: ToolsForModel): number => (o.tools.length ? estimateTokens(JSON.stringify(o.tools)) : 0) + estimateTokens(o.note ?? '');

/** The tools of a run, for every model that may answer in it. The model is only known when a call goes out. */
export class ToolOffer {
  readonly all: ToolSpec[];
  /** Tokens of the descriptions that are left out. */
  readonly leftOut: number;
  private readonly cold: AnyTool[];
  private readonly wrapped: ToolsForModel | undefined;
  private readonly sizes = new Map<ToolsForModel, number>();
  private readonly full: ToolsForModel;
  private search?: ToolSearch;

  /**
   * @param tools  what the run may use
   * @param core   the tools that stay loaded, besides the list of the user
   * @param suits  whether a model can work like this (asked with `auto` only)
   */
  constructor(private readonly tools: AnyTool[], private readonly config: MercuryConfig, core: (name: string) => boolean, private readonly suits: (modelId: string) => boolean, reserved = false) {
    this.all = tools.map(specOf);
    this.full = { tools: this.all };
    const { loading, alwaysLoaded } = config.tools;
    const keep = new Set(alwaysLoaded);
    this.cold = loading === 'all' || reserved ? [] : tools.filter((t) => !core(t.name) && !keep.has(t.name) && !keep.has(t.toolset));
    this.leftOut = this.cold.length ? estimateTokens(JSON.stringify(this.cold.map(specOf))) : 0;
    if (this.leftOut < (loading === 'auto' ? AUTO_TOKENS : MIN_TOKENS)) this.cold = [];
    if (!this.cold.length) return;
    const names = new Set(this.cold.map((t) => t.name));
    this.wrapped = { tools: [...this.all.filter((t) => !names.has(t.name)), FIND_SPEC, USE_SPEC], note: noteFor(this.cold, tools) };
  }

  /** Whether this model gets only a part of the tools. */
  active(modelId: string): boolean {
    return !!this.wrapped && (this.config.tools.loading === 'on-demand' || this.suits(modelId));
  }

  for(modelId: string): ToolsForModel {
    return this.active(modelId) ? this.wrapped! : this.full;
  }

  /** What the tools cost in every step with this model. */
  tokens(modelId: string): number {
    const offer = this.for(modelId);
    let n = this.sizes.get(offer);
    if (n === undefined) this.sizes.set(offer, (n = tokensOf(offer)));
    return n;
  }

  /** The full name for the one a model wrote: the tools of MCP servers are named without their beginning. */
  nameOf(name: string): string {
    if (this.tools.some((t) => t.name === name)) return name;
    const same = this.tools.filter((t) => shortName(t) === name);
    return same.length === 1 ? same[0]!.name : name;
  }

  /** The answer to `find_tools`. */
  find(args: Record<string, unknown>): FoundTools {
    const wanted = (Array.isArray(args.names) ? args.names : typeof args.names === 'string' ? args.names.split(/[\s,]+/) : []).filter((n): n is string => typeof n === 'string' && !!n.trim()).map((n) => n.trim());
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!wanted.length && !query) return { text: 'Nothing to look for: pass names from "More tools", or a query in English words.', names: [] };
    const cold = new Set(this.cold);
    const shown = new Set<AnyTool>();
    const loaded = new Set<AnyTool>();
    const unknown: string[] = [];
    for (const n of wanted) {
      const hits = this.tools.filter((t) => t.name === n || shortName(t) === n);
      if (!hits.length) unknown.push(n);
      for (const t of hits) (cold.has(t) ? shown : loaded).add(t);
    }
    this.search ??= new ToolSearch(this.tools);
    // A name that does not exist is often nearly right, or says what the tool should do.
    const questions = [query, ...unknown].filter(Boolean);
    for (const q of questions) {
      const ranked = this.search.rank(q);
      for (const t of ranked.filter((x) => cold.has(x)).slice(0, query === q ? SEARCH_RESULTS : 2)) shown.add(t);
      for (const t of ranked.slice(0, 2)) if (!cold.has(t)) loaded.add(t);
    }
    const found = [...shown].slice(0, MAX_RESULTS);
    const text = [
      unknown.length ? `There is no tool named ${unknown.join(', ')}.${found.length ? ' These come closest:' : ''}` : '',
      ...found.map((t) => JSON.stringify(specOf(t))),
      found.length ? 'Run one of them with use_tool.' : '',
      shown.size > found.length ? `Left out: ${[...shown].slice(MAX_RESULTS).map((t) => t.name).join(', ')}. Ask for them by name.` : '',
      loaded.size ? `Already in your list, call directly: ${[...loaded].map((t) => t.name).join(', ')}.` : '',
      !found.length && !loaded.size ? 'Nothing found. Use other English words, or the exact names from "More tools".' : '',
    ].filter(Boolean).join('\n');
    return { text, names: found.map((t) => t.name) };
  }

  /**
   * What a model needs to know after a call that went wrong: it may have written the arguments without having
   * seen the parameters, or a name that does not exist.
   */
  hint(name: string, problem: 'arguments' | 'unknown'): string {
    if (problem === 'arguments') {
      const tool = this.cold.find((t) => t.name === name);
      return tool ? `\nParameters of ${name}: ${JSON.stringify(tool.parameters)}` : '';
    }
    this.search ??= new ToolSearch(this.tools);
    const near = this.search.rank(name).slice(0, 3).map((t) => t.name);
    return `\n${near.length ? `Tools that come close: ${near.join(', ')}. ` : ''}Look for the right one with find_tools.`;
  }
}

/** `click` for the tool `mcp_playwright_click` of the server `playwright`. */
function shortName(t: AnyTool): string {
  const server = /^mcp:(.+)$/.exec(t.source ?? t.toolset)?.[1];
  const begin = server === undefined ? '' : `mcp_${server.replace(/[^a-zA-Z0-9_-]/g, '_')}_`;
  return begin && t.name.startsWith(begin) ? t.name.slice(begin.length) : t.name;
}

/** The names of the other tools, for the system message. */
function noteFor(cold: AnyTool[], all: AnyTool[]): string {
  const taken = new Map<string, number>();
  for (const t of all) for (const n of new Set([t.name, shortName(t)])) taken.set(n, (taken.get(n) ?? 0) + 1);
  const label = (t: AnyTool): string => (taken.get(shortName(t)) === 1 ? shortName(t) : t.name);
  const sets = new Map<string, AnyTool[]>();
  for (const t of cold) sets.set(t.toolset, [...(sets.get(t.toolset) ?? []), t]);
  const list = (max: number): string =>
    [...sets].map(([set, tools]) => {
      if (tools.length <= max) return `${set}: ${tools.map(label).join(', ')}`;
      const every = Math.ceil(tools.length / Math.min(EXAMPLES, max));
      return `${set}: ${tools.length} tools, for example ${tools.filter((_, i) => i % every === 0).map(label).join(', ')} (search for the others)`;
    }).join('\n');
  let text = list(NAMES_PER_SET);
  for (let max = NAMES_PER_SET / 2; text.length > NAMES_CHARS && max >= 1; max = Math.floor(max / 2)) text = list(max);
  if (text.length > NAMES_CHARS) text = `${text.slice(0, NAMES_CHARS)}\n(and more: search for them)`;
  return `## More tools\nYou also have the tools named here; only their descriptions are left out. When a request needs one of them, your first step is find_tools with its name, then you run it with use_tool. Do that before you ask the user for anything, before you say that something is not possible, and instead of a command, a script or a tool that fits less.\n${text}`;
}

/** The messages with a note behind the part of the system message that stays the same. */
export function withToolNote(messages: ChatMessage[], note: string | undefined): ChatMessage[] {
  if (!note) return messages;
  const at = messages.findIndex((m) => m.role === 'system');
  if (at < 0) return [{ role: 'system', content: note }, ...messages];
  const m = messages[at]!;
  const end = m.stable ?? m.content.length;
  const added = `\n\n${note}`;
  const out = [...messages];
  out[at] = { ...m, content: `${m.content.slice(0, end)}${added}${m.content.slice(end)}`, ...(m.stable === undefined ? {} : { stable: m.stable + added.length }) };
  return out;
}

// ---- search ---------------------------------------------------------------------------------------------

const STOP = new Set('a an the of to for and or in on with from by is are be it this that as at into your you me my can use tool tools get do does how'.split(' '));
const stem = (w: string): string => w.replace(/ies$/, 'y').replace(/(ing|ed|es|(?<!s)s|e)$/, '');
const words = (s: string): string[] =>
  s.slice(0, 4000).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

/** Word search (BM25) over names, toolsets, descriptions and parameter names. Needs no model and no network. */
export class ToolSearch {
  private readonly docs: Array<{ tool: AnyTool; words: Map<string, number>; length: number }>;
  private readonly seenIn = new Map<string, number>();
  private readonly average: number;

  constructor(tools: AnyTool[]) {
    this.docs = tools.map((tool) => {
      const count = new Map<string, number>();
      const add = (text: string, weight: number): void => {
        for (const w of words(text)) count.set(w, (count.get(w) ?? 0) + weight);
      };
      add(shortName(tool), 4);
      add(tool.toolset.replace('mcp:', ''), 2);
      add(tool.description, 1);
      add(Object.keys(tool.parameters?.properties ?? {}).join(' '), 0.5);
      return { tool, words: count, length: [...count.values()].reduce((a, b) => a + b, 0) };
    });
    for (const d of this.docs) for (const w of d.words.keys()) this.seenIn.set(w, (this.seenIn.get(w) ?? 0) + 1);
    this.average = this.docs.reduce((n, d) => n + d.length, 0) / (this.docs.length || 1) || 1;
  }

  /** The tools that share a word with the question, the best first. */
  rank(question: string): AnyTool[] {
    const asked = [...new Set(words(question))];
    return this.docs
      .map((d) => {
        let score = 0;
        for (const w of asked) {
          const f = d.words.get(w);
          if (!f) continue;
          const n = this.seenIn.get(w)!;
          score += (Math.log(1 + (this.docs.length - n + 0.5) / (n + 0.5)) * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.length) / this.average));
        }
        return { tool: d.tool, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.tool);
  }
}
