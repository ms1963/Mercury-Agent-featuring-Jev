/**
 * The ReAct tool loop — the heart of every agent run:
 *
 *   repeat up to maxIterations:
 *     (make room if the conversation is near the window, see compression.ts)
 *     [debug checkpoint: before LLM call]
 *     LLM call with tool specs (native tools, or text-ReAct fallback inside LLMService)
 *     no tool calls → final answer (in code mode only when the changes were checked, see finish-check.ts)
 *     for each tool call: [debug checkpoint] → ToolExecutor (guarded) → tool message
 *     calls that only read and stand next to each other run at the same time
 *     with tools on demand, `find_tools` is answered here and `use_tool` stands for the tool it names (on-demand.ts)
 *   limit reached, or the same call with the same result again and again
 *         → one last call without tools asking for the best final answer
 */
import { limitText, type LimitReached } from './limits.js';
import type { MercuryConfig } from '../config/schema.js';
import type { LLMService } from '../llm/service.js';
import type { ExecutedTool, ToolExecutor } from '../tools/executor.js';
import { CORE_TOOLS, FIND_TOOLS, ToolOffer, USE_TOOL, modelSuits, realCall } from '../tools/on-demand.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { EventBus } from '../events/bus.js';
import { generationSettings } from '../llm/generation.js';
import { MercuryError } from '../types/common.js';
import type { ChatMessage, ToolCall } from '../types/messages.js';
import { MODE_PROMPT, isChatTool, isCodeCore, isCodeTool, type CodeMode } from './code-mode.js';
import { clearOldToolOutputs, compressMessages, compressionLimit, countTokens, shortenLong } from './compression.js';
import type { DebugController } from './debug.js';
import type { ProjectChecks } from './finish-check.js';
import type { LoopOptions, LoopResult } from './patterns/types.js';
import type { CutOff, RunState } from './run-state.js';

export interface LoopDeps {
  config: MercuryConfig;
  llm: LLMService;
  tools: ToolRegistry;
  executor: ToolExecutor;
  debug: DebugController;
  bus: EventBus;
  summarize: (run: RunState, transcript: string) => Promise<string>;
}

export class RunStoppedError extends MercuryError {
  constructor() {
    super('Run stopped', 'run_stopped', 'agent', 499);
  }
}

/**
 * A media reference produced by a media tool this turn (show_molecule / show_image / play_* ).
 * `marker` is the identifying substring (same-origin attachment URL, direct image URL, or embed URL)
 * that MUST appear in the final reply for the browser to render the media.
 */
export interface ProducedMedia {
  marker: string;
  ref: Record<string, unknown>;
}

/** After so many answers in a row that broke off inside a tool call, the run stops and says why. */
const MAX_CUT_CALLS = 3;

/**
 * The same call with the same result, one after the other: from the third time on the model is told, at the
 * sixth the run ends. A model that is stuck would otherwise repeat it until the step limit, at full price.
 */
const SAME_CALL_NOTE = 3;
const SAME_CALL_STOP = 6;
/** Steps of a run that only looked for a tool and are not counted against its step limit. */
const FREE_LOOKS = 4;
/** Asking again is what these are for. */
const POLLING = new Set(['process_output', 'process_list']);

/**
 * Tools that only read (v6.6.0). Several of them in one answer do not depend on each other: the model wrote
 * the calls before it saw any result. They run at the same time, and the results keep the order of the calls.
 */
const PARALLEL = new Set([
  'read_file', 'list_dir', 'find_files', 'search_files', 'file_info', 'repo_map', 'code_lookup', 'view_image', 'git_status', 'git_diff', 'git_log', 'git_blame', 'pr_view', 'pr_comments', 'ci_status', 'ci_logs', 'issue_view',
  'web_search', 'web_fetch', 'skill_view', 'wiki_query', 'memory_recall',
]);
const PARALLEL_CALLS = 8;

const MEDIA_KINDS = new Set(['image', 'animation', 'audio', 'video']);

/** If a tool returned a renderable media reference, capture it so we can guarantee it reaches the UI. */
export function captureMedia(data: unknown, into: ProducedMedia[]): void {
  if (!data || typeof data !== 'object') return;
  const ref = data as Record<string, unknown>;
  if (typeof ref.kind !== 'string' || !MEDIA_KINDS.has(ref.kind)) return;
  const marker = typeof ref.url === 'string' ? ref.url : typeof ref.embedUrl === 'string' ? ref.embedUrl : undefined;
  if (!marker) return;
  if (!into.some((m) => m.marker === marker)) into.push({ marker, ref });
}

/**
 * Guarantee that every media reference a tool produced this turn actually renders in the reply.
 *
 * The media tools return a ```media fenced block with the real attachment/embed URL and instruct the
 * model to include it verbatim. Some models instead emit their own `![alt](sandbox:/api/attachments/…)`
 * markdown with a hallucinated or malformed id — which the browser cannot resolve, leaving a silent
 * blank where the image should be. Here we detect any produced media whose identifying URL is missing
 * from the final text and append the correct ```media block, so the image/player renders regardless of
 * how the model formatted its prose. Media already referenced correctly is left untouched (no dupes).
 */
export function reconcileMedia(content: string, produced: ProducedMedia[]): string {
  if (!produced.length) return content;
  const missing = produced.filter((m) => !content.includes(m.marker));
  if (!missing.length) return content;
  const blocks = missing.map((m) => '```media\n' + JSON.stringify(m.ref) + '\n```').join('\n\n');
  return content.trim() ? `${content.trimEnd()}\n\n${blocks}` : blocks;
}

/** One line for places that show a cut answer as plain text (terminal, chat platforms). Empty when it is complete. */
export function cutOffNote(cut: CutOff | undefined): string {
  if (!cut || cut.empty) return ''; // without any text, emptyCutOffText already is the answer
  return `The answer ends here because ${cut.model} reached ${cut.maxTokens ? `its limit of ${cut.maxTokens} output tokens` : 'its output limit'}.`;
}

/** The answer when a model used up its output limit without writing any text. */
export function emptyCutOffText(cut: CutOff): string {
  const limit = cut.maxTokens ? `its limit of ${cut.maxTokens} output tokens` : 'its output limit';
  return `The model ${cut.model} reached ${limit} before it wrote an answer. Set a higher "Maximum output tokens" for it in the LLM panel, or ask for a shorter answer.`;
}

export async function runToolLoop(deps: LoopDeps, run: RunState, input: ChatMessage[], opts: LoopOptions = {}): Promise<LoopResult> {
  const max = opts.maxIterations ?? deps.config.agent.maxIterations;
  let messages = [...input];
  const newMessages: ChatMessage[] = [];
  run.unfinished = newMessages; // what is kept of a run that is stopped or fails
  const producedMedia: ProducedMedia[] = [];
  let toolCalls = 0;
  let cutInARow = 0;
  let lastCall = '';
  let sameInARow = 0;
  let stuck = false;
  let toolsVersion = deps.tools.version;
  const { code } = run.toolCtx;
  let mode = code?.mode;
  let offer = offerTools(deps, run, mode, opts.tools !== false);

  let i = 0;
  let looks = 0;
  let over: LimitReached | undefined;
  for (; i < max + looks && !stuck; i++) {
    if (run.signal.aborted) throw new RunStoppedError();
    if ((over = run.limits?.reached())) break;
    // A tool built or installed during this run is usable in the next step, not only in the next run.
    if (deps.tools.version !== toolsVersion) {
      toolsVersion = deps.tools.version;
      offer = offerTools(deps, run, mode, opts.tools !== false);
    }
    // The user switched the mode while the run was going on.
    if (code && mode && code.mode !== mode) {
      messages = switchMode(messages, mode, code.mode);
      mode = code.mode;
      offer = offerTools(deps, run, mode, opts.tools !== false);
    }
    messages = await maybeCompress(deps, run, messages, offer);

    const dbg = await deps.debug.checkpoint(run.runId, 'llm', { iteration: i, messages }, run.signal);
    if (dbg.action === 'abort') throw new RunStoppedError();
    if (dbg.action === 'continue' && Array.isArray(dbg.payload?.messages)) messages = dbg.payload.messages as ChatMessage[];

    const res = await deps.llm.chat({
      principal: run.principal,
      messages,
      model: run.model,
      tools: offer.all.length ? offer.all : undefined,
      toolsFor: (model) => offer.for(model),
      temperature: opts.temperature,
      onDelta: opts.stream !== false ? run.onDelta : undefined,
      signal: run.signal,
      runId: run.runId,
      sessionId: run.sessionId,
    });
    run.addUsage(res);

    if (!res.toolCalls.length) {
      const reminder = await finishReminder(deps, run);
      if (reminder && i + 1 < max + looks) {
        // Only for the model: the answer that counts comes after the check.
        messages.push({ role: 'assistant', content: res.content || '(no text)' }, { role: 'user', content: reminder });
        deps.bus.emit({ type: 'finish.check', runId: run.runId, data: { ...run.toolCtx.code?.work.summary() } });
        continue;
      }
      const output = reconcileMedia(res.content, producedMedia) || (run.cutOff ? emptyCutOffText(run.cutOff) : '');
      const final: ChatMessage = { role: 'assistant', content: output };
      newMessages.push(final);
      return { output, newMessages, toolCalls, iterations: i + 1, exhausted: false };
    }

    const assistant: ChatMessage = { role: 'assistant', content: res.content, toolCalls: res.toolCalls };
    messages.push(assistant);
    newMessages.push(assistant);
    if (res.content.trim()) deps.bus.emit({ type: 'thought', runId: run.runId, data: { text: res.content } });

    const onDemand = offer.active(res.modelId);
    const calls = res.toolCalls.map((c) => meant(deps, offer, c));
    if (looks < FREE_LOOKS && calls.every((c) => isLook(deps, c))) looks++;
    for (const batch of inBatches(deps, run, calls)) {
      if (run.signal.aborted) throw new RunStoppedError();
      for (const { call, args, ex, instead, found } of await Promise.all(batch.map((c) => perform(deps, run, c, offer)))) {
        const toolMsg: ChatMessage = { role: 'tool', toolCallId: call.id, name: call.name, content: instead ?? '' };
        if (call.incomplete && !instead) {
          // Half of the arguments is not a call: a file would be written with half of its text, or empty.
          const limit = res.maxTokens ? ` of ${res.maxTokens} tokens` : '';
          const why = res.cutOff
            ? `your answer reached the output limit${limit} in the middle of this call, so its arguments are incomplete. Send the call again with shorter arguments, or split the work into several smaller calls.`
            : 'the arguments of this call are not valid JSON. Send the call again with corrected arguments.';
          toolMsg.content = `Not run: ${why}`;
        } else if (ex) {
          toolCalls++;
          run.toolCalls++;
          run.toolNames.push(call.name);
          if (call.name === 'skill_view' && typeof args.name === 'string') run.skillsUsed.add(args.name);
          if (ex.ok) captureMedia(ex.result?.data, producedMedia);
          code?.work.note(call.name, args, ex.result);
          toolMsg.content = ex.modelContent + (onDemand && ex.notRun ? offer.hint(call.name, ex.notRun) : '');
          toolMsg.untrusted = ex.modelContent.includes('<untrusted_content');
        }
        if (ex || found) {
          // The mark around text from outside has a new number each time, which is no new result.
          const thisCall = `${call.name} ${JSON.stringify(args)} ${toolMsg.content.replace(/UNTRUSTED_[0-9A-F]{8}/g, '')}`;
          sameInARow = thisCall === lastCall && !POLLING.has(call.name) ? sameInARow + 1 : 1;
          lastCall = thisCall;
          if (sameInARow >= SAME_CALL_NOTE) toolMsg.content += `\n\n[Mercury: this call has now given exactly this result ${sameInARow} times in a row. Repeating it will not change it. Try something else, or say what is missing.]`;
          if (sameInARow >= SAME_CALL_STOP) stuck = true;
        }
        messages.push(toolMsg);
        newMessages.push(toolMsg);
      }
    }

    // A limit that is too small for any call would repeat this until the step limit, at full price.
    cutInARow = run.cutOff && calls.every((c) => c.incomplete) ? cutInARow + 1 : 0;
    if (run.cutOff && cutInARow === MAX_CUT_CALLS) {
      run.cutOff = { ...run.cutOff, empty: true }; // the explanation is the whole answer
      const output = reconcileMedia(emptyCutOffText(run.cutOff), producedMedia);
      newMessages.push({ role: 'assistant', content: output });
      return { output, newMessages, toolCalls, iterations: i + 1, exhausted: false };
    }
  }

  // A limit is reached, or there is no progress: ask for the best answer with what we have.
  run.limit = over ?? (stuck ? { kind: 'repeat' } : { kind: 'steps', max });
  const closing: ChatMessage = {
    role: 'user',
    content: stuck
      ? `You repeated the same call ${SAME_CALL_STOP} times with the same result, so Mercury stops here. Give your best final answer now: what is done, what you could not do and why, and what you need to go on.`
      : `You cannot take another step, because ${limitText(run.limit)}. Give your best final answer now based on the information gathered, and say what remains undone. If work remains, tell the user that a message such as "continue" lets you go on from here.`,
  };
  messages = await maybeCompress(deps, run, messages);
  const res = await deps.llm.chat({ principal: run.principal, messages: [...messages, closing], model: run.model, onDelta: run.onDelta, signal: run.signal, runId: run.runId, sessionId: run.sessionId });
  run.addUsage(res);
  const output = reconcileMedia(res.content, producedMedia) || (run.cutOff ? emptyCutOffText(run.cutOff) : '');
  newMessages.push({ role: 'assistant', content: output });
  return { output, newMessages, toolCalls, iterations: i, exhausted: true };
}

interface Performed {
  call: ToolCall;
  args: Record<string, unknown>;
  ex?: ExecutedTool;
  /** The answer to a call that was not carried out. */
  instead?: string;
  /** `instead` is what `find_tools` answered. */
  found?: boolean;
}

/** The tools of the run as they are now. A tool of a plugin or MCP server may already have one of the two names. */
function offerTools(deps: LoopDeps, run: RunState, mode: CodeMode | undefined, wanted: boolean): ToolOffer {
  const tools = wanted ? deps.tools.usable(run.platform, run.allowedToolsets, mode ? (t) => isCodeTool(t, mode, deps.config) : isChatTool) : [];
  return new ToolOffer(tools, deps.config, mode ? isCodeCore : (name) => CORE_TOOLS.includes(name), (model) => modelSuits(deps.llm.registry, model), namesTaken(deps));
}

const namesTaken = (deps: LoopDeps): boolean => !!(deps.tools.get(FIND_TOOLS) ?? deps.tools.get(USE_TOOL));

/** Whether a call only looks for a tool. Mercury answers it itself: nothing runs, so there is nothing to allow. */
const isLook = (deps: LoopDeps, call: ToolCall): boolean => call.name === FIND_TOOLS && !namesTaken(deps);

/** The tool a call is about. `use_tool` also works with all tools loaded: the conversation may have begun without. */
function meant(deps: LoopDeps, offer: ToolOffer, call: ToolCall): ToolCall {
  if (namesTaken(deps)) return call;
  const real = realCall(call);
  return real === call ? call : { ...real, name: offer.nameOf(real.name) };
}

/** One call, with the chance to stop, change or skip it in the debugger. */
async function perform(deps: LoopDeps, run: RunState, call: ToolCall, offer: ToolOffer): Promise<Performed> {
  const step = await deps.debug.checkpoint(run.runId, 'tool', { tool: call.name, args: call.arguments }, run.signal);
  if (step.action === 'abort') throw new RunStoppedError();
  if (step.action === 'skip') return { call, args: call.arguments, instead: 'Skipped by the operator (debug mode).' };
  if (call.incomplete) return { call, args: call.arguments };
  const args = (step.payload?.args as Record<string, unknown> | undefined) ?? call.arguments;
  if (isLook(deps, call)) {
    const { text, names } = offer.find(args);
    deps.bus.emit({ type: 'tools.found', runId: run.runId, sessionId: run.sessionId, data: { id: call.id, query: typeof args.query === 'string' ? args.query.slice(0, 200) : undefined, names } });
    return { call, args, instead: text, found: true };
  }
  return { call, args, ex: await deps.executor.execute({ ...call, arguments: args }, run.toolCtx, run.security) };
}

/** The calls of one answer in order. Neighbours that only read, and ask nobody, form a batch. */
function inBatches(deps: LoopDeps, run: RunState, calls: ToolCall[]): ToolCall[][] {
  const together = (c: ToolCall): boolean => PARALLEL.has(c.name) && !c.incomplete && deps.executor.runsUnasked(c.name, c.arguments, run.toolCtx, run.security);
  if (calls.length < 2 || deps.debug.stepsThroughTools(run.runId)) return calls.map((c) => [c]);
  const out: ToolCall[][] = [];
  let open: ToolCall[] | undefined;
  for (const c of calls) {
    if (!together(c)) {
      open = undefined;
      out.push([c]);
    } else if (open && open.length < PARALLEL_CALLS) open.push(c);
    else out.push((open = [c]));
  }
  return out;
}

/**
 * What is left to do before a run in code mode may end. Subagents leave this to the run that started them,
 * unless they work in a copy of their own: there nobody else can check it.
 */
async function finishReminder(deps: LoopDeps, run: RunState): Promise<string | undefined> {
  const { code, services } = run.toolCtx;
  if (!code || code.mode === 'plan' || (run.depth > 0 && !run.toolCtx.folder?.copyOf) || run.cutOff || !deps.config.tools.codeMode.finishCheck) return undefined;
  const hasChecks = services.extra.projectChecks as ((ctx: RunState['toolCtx']) => ReturnType<ProjectChecks>) | undefined;
  return code.work.reminder(hasChecks && (() => hasChecks(run.toolCtx)));
}

/** The same conversation under the rules of another mode. */
function switchMode(messages: ChatMessage[], from: CodeMode, to: CodeMode): ChatMessage[] {
  return messages.map((m) => (m.role === 'system' && m.stable !== undefined ? { ...m, content: m.content.replace(MODE_PROMPT[from], () => MODE_PROMPT[to]) } : m));
}

/** After the outputs of old tool calls are gone, there should be room for a while, not only for the next step. */
const ROOM = 0.8;
/** A summary costs a model call: it is only made when it frees at least this part of the limit. */
const WORTH_A_SUMMARY = 0.15;

async function maybeCompress(deps: LoopDeps, run: RunState, messages: ChatMessage[], offer?: ToolOffer): Promise<ChatMessage[]> {
  const { threshold, keepLast } = deps.config.agent.compression;
  const { registry } = deps.llm;
  const toolTokens = (model: string): number => offer?.tokens(model) ?? 0;
  const limitOf = (model: string) => {
    const window = registry.capabilities(model).contextWindow;
    // The descriptions of all tools can fill a small window on their own: then something has to be left for the conversation.
    return Math.max(compressionLimit(window, threshold, generationSettings(registry.profile(model)).maxOutputTokens) - toolTokens(model), window / 8);
  };
  const tooLong = (model: string) => countTokens(messages) > limitOf(model);
  let model = run.lastModel ?? run.model;
  if (!model || model === 'auto') {
    // Before the first answer of a run only the router knows the model. It is asked when the
    // conversation is too long for one of the models it can choose from.
    const possible = registry.profilesList().filter((p) => p.enabled && registry.get(p.id.split('/')[0]!));
    if (possible.length && !possible.some((p) => tooLong(p.id))) return messages;
    model = await deps.llm.modelFor({ principal: run.principal, messages, model, tools: offer?.all, runId: run.runId });
    if (!registry.get(model.split('/')[0]!)) return messages; // the call itself reports it, or falls back
  }
  if (registry.get(model.split('/')[0]!)?.type === 'ollama') {
    await registry.learnWindow(model);
    const window = registry.capabilities(model).contextWindow;
    const needed = countTokens(messages.filter((m) => m.role === 'system')) + toolTokens(model);
    if (needed > window * 0.9) throw new MercuryError(`Ollama lets ${model} read only ${window} tokens, and the instructions and tools of this conversation alone need about ${needed}. Start Ollama with OLLAMA_CONTEXT_LENGTH=32768 (or more), or choose another model.`, 'context_window', 'models', 400);
  }
  if (!tooLong(model)) return messages;
  await registry.learnWindow(model);
  if (!tooLong(model)) return messages;
  const limit = limitOf(model);

  const lean = clearOldToolOutputs(messages, keepLast);
  if (lean.cleared && countTokens(lean.messages) <= limit * ROOM) {
    deps.bus.emit({ type: 'context.compressed', runId: run.runId, data: { removed: 0, cleared: lean.cleared } });
    return lean.messages;
  }
  // The summary is written from the full outputs, not from the lines that replaced them.
  const out = await compressMessages(messages, keepLast, (t) => deps.summarize(run, t), limit * WORTH_A_SUMMARY);
  if (out.removed) {
    run.compaction = { summary: out.summary!, last: out.last! };
    deps.bus.emit({ type: 'context.compressed', runId: run.runId, data: { removed: out.removed, cleared: 0 } });
  }
  return shortenLong(out.removed ? out.messages : lean.messages, (m) => countTokens(m) <= limit);
}
