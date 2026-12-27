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
import { MercuryError } from '../types/common.js';
import type { ChatMessage } from '../types/messages.js';
import { compressMessages, needsCompression } from './compression.js';
import type { DebugController } from './debug.js';
import type { LoopOptions, LoopResult } from './patterns/types.js';
import type { RunState } from './run-state.js';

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

export async function runToolLoop(deps: LoopDeps, run: RunState, input: ChatMessage[], opts: LoopOptions = {}): Promise<LoopResult> {
  const max = opts.maxIterations ?? deps.config.agent.maxIterations;
  let messages = [...input];
  const newMessages: ChatMessage[] = [];
  const producedMedia: ProducedMedia[] = [];
  let toolCalls = 0;
  let toolsVersion = deps.tools.version;
  let specs = opts.tools === false ? [] : deps.tools.specs(run.platform, run.allowedToolsets);

  for (let i = 0; i < max; i++) {
    if (run.signal.aborted) throw new RunStoppedError();
    // A tool built or installed during this run is usable in the next step, not only in the next run.
    if (opts.tools !== false && deps.tools.version !== toolsVersion) {
      toolsVersion = deps.tools.version;
      specs = deps.tools.specs(run.platform, run.allowedToolsets);
    }
    messages = await maybeCompress(deps, run, messages);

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
      const output = reconcileMedia(res.content, producedMedia);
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
  }

  // Iteration budget exhausted: ask for the best answer with what we have.
  const closing: ChatMessage = { role: 'user', content: 'You have reached the step limit. Give your best final answer now based on the information gathered, and say what remains undone.' };
  const res = await deps.llm.chat({ principal: run.principal, messages: [...messages, closing], model: run.model, onDelta: run.onDelta, signal: run.signal, runId: run.runId, sessionId: run.sessionId });
  run.addUsage(res);
  const output = reconcileMedia(res.content, producedMedia);
  newMessages.push({ role: 'assistant', content: output });
  return { output, newMessages, toolCalls, iterations: max, exhausted: true };
}

async function maybeCompress(deps: LoopDeps, run: RunState, messages: ChatMessage[]): Promise<ChatMessage[]> {
  const window = deps.llm.registry.capabilities(run.lastModel ?? run.model ?? deps.config.router.fallback[0] ?? 'mock/echo').contextWindow;
  const { threshold, keepLast } = deps.config.agent.compression;
  if (!needsCompression(messages, window, threshold)) return messages;
  const out = await compressMessages(messages, keepLast, (t) => deps.summarize(run, t));
  if (out.removed) deps.bus.emit({ type: 'context.compressed', runId: run.runId, data: { removed: out.removed } });
  return out.messages;
}
