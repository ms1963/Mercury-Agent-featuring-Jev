/**
 * The ReAct tool loop — the heart of every agent run:
 *
 *   repeat up to maxIterations:
 *     (compress context if near the window)
 *     [debug checkpoint: before LLM call]
 *     LLM call with tool specs (native tools, or text-ReAct fallback inside LLMService)
 *     no tool calls → final answer
 *     for each tool call: [debug checkpoint] → ToolExecutor (guarded) → tool message
 *   limit reached → one last call without tools asking for the best final answer
 */
import type { MercuryConfig } from '../config/schema.js';
import type { LLMService } from '../llm/service.js';
import type { ToolExecutor } from '../tools/executor.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { EventBus } from '../events/bus.js';
import { generationSettings } from '../llm/generation.js';
import { MercuryError } from '../types/common.js';
import type { ChatMessage, ToolSpec } from '../types/messages.js';
import { compressMessages, needsCompression } from './compression.js';
import type { DebugController } from './debug.js';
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
  const producedMedia: ProducedMedia[] = [];
  let toolCalls = 0;
  let cutInARow = 0;
  let toolsVersion = deps.tools.version;
  let specs = opts.tools === false ? [] : deps.tools.specs(run.platform, run.allowedToolsets);

  for (let i = 0; i < max; i++) {
    if (run.signal.aborted) throw new RunStoppedError();
    // A tool built or installed during this run is usable in the next step, not only in the next run.
    if (opts.tools !== false && deps.tools.version !== toolsVersion) {
      toolsVersion = deps.tools.version;
      specs = deps.tools.specs(run.platform, run.allowedToolsets);
    }
    messages = await maybeCompress(deps, run, messages, specs);

    const dbg = await deps.debug.checkpoint(run.runId, 'llm', { iteration: i, messages }, run.signal);
    if (dbg.action === 'abort') throw new RunStoppedError();
    if (dbg.action === 'continue' && Array.isArray(dbg.payload?.messages)) messages = dbg.payload.messages as ChatMessage[];

    const res = await deps.llm.chat({
      principal: run.principal,
      messages,
      model: run.model,
      tools: specs.length ? specs : undefined,
      temperature: opts.temperature,
      onDelta: opts.stream !== false ? run.onDelta : undefined,
      signal: run.signal,
      runId: run.runId,
      sessionId: run.sessionId,
    });
    run.addUsage(res);

    if (!res.toolCalls.length) {
      const output = reconcileMedia(res.content, producedMedia) || (run.cutOff ? emptyCutOffText(run.cutOff) : '');
      const final: ChatMessage = { role: 'assistant', content: output };
      newMessages.push(final);
      return { output, newMessages, toolCalls, iterations: i + 1, exhausted: false };
    }

    const assistant: ChatMessage = { role: 'assistant', content: res.content, toolCalls: res.toolCalls };
    messages.push(assistant);
    newMessages.push(assistant);
    if (res.content.trim()) deps.bus.emit({ type: 'thought', runId: run.runId, data: { text: res.content } });

    for (const call of res.toolCalls) {
      if (run.signal.aborted) throw new RunStoppedError();
      const step = await deps.debug.checkpoint(run.runId, 'tool', { tool: call.name, args: call.arguments }, run.signal);
      if (step.action === 'abort') throw new RunStoppedError();
      let toolMsg: ChatMessage;
      if (step.action === 'skip') {
        toolMsg = { role: 'tool', toolCallId: call.id, name: call.name, content: 'Skipped by the operator (debug mode).' };
      } else if (call.incomplete) {
        // Half of the arguments is not a call: a file would be written with half of its text, or empty.
        const limit = res.maxTokens ? ` of ${res.maxTokens} tokens` : '';
        const why = res.cutOff
          ? `your answer reached the output limit${limit} in the middle of this call, so its arguments are incomplete. Send the call again with shorter arguments, or split the work into several smaller calls.`
          : 'the arguments of this call are not valid JSON. Send the call again with corrected arguments.';
        toolMsg = { role: 'tool', toolCallId: call.id, name: call.name, content: `Not run: ${why}` };
      } else {
        const args = (step.payload?.args as Record<string, unknown> | undefined) ?? call.arguments;
        const ex = await deps.executor.execute({ ...call, arguments: args }, run.toolCtx, run.security);
        toolCalls++;
        run.toolCalls++;
        run.toolNames.push(call.name);
        if (call.name === 'skill_view' && typeof args.name === 'string') run.skillsUsed.add(args.name);
        if (ex.ok) captureMedia(ex.result?.data, producedMedia);
        toolMsg = { role: 'tool', toolCallId: call.id, name: call.name, content: ex.modelContent, untrusted: ex.modelContent.includes('<untrusted_content') };
      }
      messages.push(toolMsg);
      newMessages.push(toolMsg);
    }

    // A limit that is too small for any call would repeat this until the step limit, at full price.
    cutInARow = run.cutOff && res.toolCalls.every((c) => c.incomplete) ? cutInARow + 1 : 0;
    if (run.cutOff && cutInARow === MAX_CUT_CALLS) {
      run.cutOff = { ...run.cutOff, empty: true }; // the explanation is the whole answer
      const output = reconcileMedia(emptyCutOffText(run.cutOff), producedMedia);
      newMessages.push({ role: 'assistant', content: output });
      return { output, newMessages, toolCalls, iterations: i + 1, exhausted: false };
    }
  }

  // Iteration budget exhausted: ask for the best answer with what we have.
  const closing: ChatMessage = { role: 'user', content: 'You have reached the step limit. Give your best final answer now based on the information gathered, and say what remains undone.' };
  const res = await deps.llm.chat({ principal: run.principal, messages: [...messages, closing], model: run.model, onDelta: run.onDelta, signal: run.signal, runId: run.runId, sessionId: run.sessionId });
  run.addUsage(res);
  const output = reconcileMedia(res.content, producedMedia) || (run.cutOff ? emptyCutOffText(run.cutOff) : '');
  newMessages.push({ role: 'assistant', content: output });
  return { output, newMessages, toolCalls, iterations: max, exhausted: true };
}

async function maybeCompress(deps: LoopDeps, run: RunState, messages: ChatMessage[], tools: ToolSpec[]): Promise<ChatMessage[]> {
  const { threshold, keepLast } = deps.config.agent.compression;
  const { registry } = deps.llm;
  const tooLong = (model: string) => needsCompression(messages, registry.capabilities(model).contextWindow, threshold, generationSettings(registry.profile(model)).maxOutputTokens);
  let model = run.lastModel ?? run.model;
  if (!model || model === 'auto') {
    // Before the first answer of a run only the router knows the model. It is asked when the
    // conversation is too long for one of the models it can choose from.
    const possible = registry.profilesList().filter((p) => p.enabled && registry.get(p.id.split('/')[0]!));
    if (possible.length && !possible.some((p) => tooLong(p.id))) return messages;
    model = await deps.llm.modelFor({ principal: run.principal, messages, model, tools, runId: run.runId });
    if (!registry.get(model.split('/')[0]!)) return messages; // the call itself reports it, or falls back
  }
  if (!tooLong(model)) return messages;
  const out = await compressMessages(messages, keepLast, (t) => deps.summarize(run, t));
  if (out.removed) deps.bus.emit({ type: 'context.compressed', runId: run.runId, data: { removed: out.removed } });
  return out.messages;
}
