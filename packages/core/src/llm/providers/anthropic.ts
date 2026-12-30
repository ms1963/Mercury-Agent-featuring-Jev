/**
 * Anthropic Messages API provider (native tool use, vision, streaming).
 */
import type { ChatMessage, DeltaHandler, LLMRequest, LLMResponse, ModelCapabilities, ModelInfo, TokenUsage, ToolCall } from '../../types/messages.js';
import { MercuryError, safeJsonParse } from '../../types/common.js';
import { nativeImages, textWithAttachments } from '../content.js';
import { CACHE_MARK, cacheMarks, isCutOff, readArguments, requestBody, withCacheUsage } from '../generation.js';
import { guessCapabilities, isEventStream, postJson, ProviderError, sseData, STREAM_ABOVE_TOKENS, type LLMProvider } from '../provider.js';

export interface AnthropicOptions {
  id?: string;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

type Block = Record<string, unknown>;

/**
 * The Messages API insists on `max_tokens`. Without a limit from the user Mercury asks for the maximum
 * of the model. When the service does not say what that is (a gateway without the Models API), it
 * starts here, and a refusal names the right number (or leads to the smallest one every model takes).
 */
const UNKNOWN_MAXIMUM = 32_000;
const SMALLEST_MAXIMUM = 4_096;

/** Tokens from and into the prompt cache are counted apart from `input_tokens`. */
interface WireUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

const usageOf = (u: WireUsage | undefined): TokenUsage =>
  withCacheUsage({ inputTokens: (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0), outputTokens: u?.output_tokens ?? 0 }, u?.cache_read_input_tokens, u?.cache_creation_input_tokens);

/** Shape of the Anthropic Messages streaming SSE events we consume. */
interface AnthropicStreamEvent {
  type?: string;
  index?: number;
  message?: { usage?: WireUsage };
  content_block?: { type?: string; id?: string; name?: string };
  delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string };
  usage?: { output_tokens?: number };
  error?: { type?: string; message?: string };
}

export class AnthropicProvider implements LLMProvider {
  readonly id: string;
  readonly type = 'anthropic';
  private baseUrl: string;
  /** Highest `max_tokens` per model, as the service told it. */
  private readonly maxima = new Map<string, number>();
  /** The service behind the address does not know marks for the prompt cache. */
  private noCache = false;
  constructor(private opts: AnthropicOptions) {
    this.id = opts.id ?? 'anthropic';
    this.baseUrl = opts.baseUrl ?? 'https://api.anthropic.com/v1';
  }

  capabilities(model: string): ModelCapabilities {
    return { ...guessCapabilities(model), vision: true, contextWindow: 200_000 };
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(`${this.baseUrl}/models`, { headers: this.headers(), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    if (!res?.ok) return [];
    const json = (await res.json()) as { data?: Array<{ id: string }> };
    return (json.data ?? []).map((m) => ({ id: `${this.id}/${m.id}`, provider: this.id, model: m.id, capabilities: this.capabilities(m.id) }));
  }

  ready(): boolean {
    return !!this.opts.apiKey;
  }

  private headers(): Record<string, string> {
    return { 'x-api-key': this.opts.apiKey ?? '', 'anthropic-version': '2023-06-01' };
  }

  /** Anthropic wants system separately and tool results as user content blocks. */
  toWire(req: LLMRequest, marked: ReadonlySet<ChatMessage> = new Set()): { system: string; messages: Array<{ role: string; content: Block[] }> } {
    const caps = this.capabilities(req.model);
    const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const messages: Array<{ role: string; content: Block[] }> = [];
    const push = (role: string, blocks: Block[]) => {
      const last = messages[messages.length - 1];
      if (last && last.role === role) last.content.push(...blocks);
      else messages.push({ role, content: blocks });
    };
    for (const m of req.messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        push('user', [{ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content, ...(marked.has(m) ? CACHE_MARK : {}) }]);
      } else if (m.role === 'assistant') {
        const blocks: Block[] = [];
        if (m.content) blocks.push({ type: 'text', text: m.content });
        for (const c of m.toolCalls ?? []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments });
        push('assistant', blocks.length ? blocks : [{ type: 'text', text: '' }]);
      } else {
        const images = nativeImages(m, caps);
        push('user', [
          ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.base64 } })),
          { type: 'text', text: textWithAttachments(m, caps, images.length > 0) || ' ', ...(marked.has(m) ? CACHE_MARK : {}) },
        ]);
      }
    }
    return { system, messages };
  }

  async chat(req: LLMRequest, onDelta?: DeltaHandler): Promise<LLMResponse> {
    if (!this.opts.apiKey) {
      throw new MercuryError(
        `No API key for provider "${this.id}". Set ANTHROPIC_API_KEY in ~/.mercury/.env (or llm.providers.${this.id}.apiKey in config.yaml). ` +
          `Note: keys in a ./.env of the current directory, or an exported shell variable of the same name, take precedence and can shadow ~/.mercury/.env.`,
        'missing_api_key',
        'models',
        401,
      );
    }
    const post = async (maxTokens: number): Promise<Response> => {
      const marks = this.noCache ? undefined : cacheMarks(req.messages, !!req.tools?.length);
      const { system: text, messages } = this.toWire(req, marks?.at);
      const system = req.responseFormat === 'json' ? `${text}\n\nRespond with a single JSON object only.` : text;
      const stream = !!onDelta || maxTokens > STREAM_ABOVE_TOKENS;
      const body = requestBody(req.extra, {
        model: req.model,
        system: marks && marks.stable < system.length ? [{ type: 'text', text: system.slice(0, marks.stable), ...CACHE_MARK }, { type: 'text', text: system.slice(marks.stable) }] : system,
        messages,
        max_tokens: maxTokens,
        temperature: req.temperature,
        stop_sequences: req.stop,
        stream,
        tools: req.tools?.length ? req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) : undefined,
      });
      try {
        return await postJson(`${this.baseUrl}/messages`, body, this.headers(), req.signal, this.opts.timeoutMs, stream);
      } catch (err) {
        // A gateway that speaks the same protocol without the cache: once more, and from now on, without marks.
        if (!marks || !(err instanceof ProviderError) || err.status !== 400 || !/cache_control/.test(err.message)) throw err;
        this.noCache = true;
        return post(maxTokens);
      }
    };
    const res = req.maxTokens ? await post(req.maxTokens) : await this.postWithMaximum(req.model, post);
    if (onDelta) return this.readStream(res, req.model, onDelta);
    return isEventStream(res) ? this.readStream(res, req.model, () => undefined) : this.readJson(res, req.model);
  }

  /** Send with the largest `max_tokens` the model allows. A refusal of that number is corrected, not reported. */
  private async postWithMaximum(model: string, post: (maxTokens: number) => Promise<Response>): Promise<Response> {
    let max = this.maxima.get(model) ?? (await this.askMaximum(model)) ?? UNKNOWN_MAXIMUM;
    for (let attempt = 0; ; attempt++) {
      try {
        return await post(max);
      } catch (err) {
        if (!(err instanceof ProviderError) || err.status !== 400 || !/max_tokens/.test(err.message) || attempt >= 2) throw err;
        // "input length and `max_tokens` exceed context limit: 188240 + 21333 > 200000": what is left of the window.
        const sum = /(\d+)\s*\+\s*\d+\s*>\s*(\d+)/.exec(err.message);
        // "max_tokens: 200000 > 64000, which is the maximum allowed number of output tokens for ..."
        const named = sum ? Number(sum[2]) - Number(sum[1]) - 64 : Number(/>\s*(\d+)/.exec(err.message)?.[1] ?? SMALLEST_MAXIMUM);
        if (!(named > 0 && named < max)) throw err;
        max = named;
        if (!sum) this.maxima.set(model, max);
      }
    }
  }

  /** `max_tokens` of the model from the Models API; undefined when the service does not tell. */
  private async askMaximum(model: string): Promise<number | undefined> {
    const res = await fetch(`${this.baseUrl}/models/${encodeURIComponent(model)}`, { headers: this.headers(), signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
    if (!res) return undefined;
    const info = res.ok ? ((await res.json().catch(() => undefined)) as { max_tokens?: unknown } | undefined) : undefined;
    const max = info?.max_tokens;
    const known = typeof max === 'number' && Number.isSafeInteger(max) && max > 0 ? max : undefined;
    // An answer without the number is final too: do not ask again before every call.
    if (known || res.ok || res.status === 404) this.maxima.set(model, known ?? UNKNOWN_MAXIMUM);
    return known;
  }

  private async readJson(res: Response, model: string): Promise<LLMResponse> {
    const json = (await res.json()) as { content?: Block[]; usage?: WireUsage; stop_reason?: string; model?: string };
    let content = '';
    const toolCalls: ToolCall[] = [];
    for (const b of json.content ?? []) {
      if (b.type === 'text') content += String(b.text ?? '');
      if (b.type === 'tool_use') toolCalls.push({ id: String(b.id), name: String(b.name), arguments: (b.input as Record<string, unknown>) ?? {} });
    }
    const cutOff = isCutOff(json.stop_reason);
    // The block that was being written when the limit came is the last one.
    if (cutOff && json.content?.at(-1)?.type === 'tool_use') toolCalls.at(-1)!.incomplete = true;
    return {
      content,
      toolCalls,
      usage: usageOf(json.usage),
      model: json.model ?? model,
      finishReason: toolCalls.length ? 'tool_calls' : (json.stop_reason ?? 'stop'),
      ...(cutOff ? { cutOff } : {}),
    };
  }

  private async readStream(res: Response, model: string, onDelta: DeltaHandler): Promise<LLMResponse> {
    let content = '';
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    const blocks = new Map<number, { id: string; name: string; json: string }>();
    let stop = 'stop';
    for await (const data of sseData(res)) {
      const ev = safeJsonParse<AnthropicStreamEvent>(data);
      if (!ev) continue;
      // An error in the middle of a stream (overloaded). It can be repeated as long as nothing was shown.
      if (ev.type === 'error') throw new ProviderError(`${ev.error?.type ?? 'error'} from ${new URL(this.baseUrl).host}: ${ev.error?.message ?? 'no details'}`, undefined, !content && /overloaded|api_error|rate_limit|timeout/.test(ev.error?.type ?? ''));
      if (ev.type === 'message_start') usage = { ...usageOf(ev.message?.usage), outputTokens: 0 };
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use' && ev.index !== undefined) {
        blocks.set(ev.index, { id: ev.content_block.id ?? '', name: ev.content_block.name ?? '', json: '' });
      }
      if (ev.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta' && ev.delta.text !== undefined) {
          content += ev.delta.text;
          onDelta(ev.delta.text);
        }
        if (ev.delta?.type === 'input_json_delta' && ev.index !== undefined) {
          const b = blocks.get(ev.index);
          if (b) b.json += ev.delta.partial_json ?? '';
        }
      }
      if (ev.type === 'message_delta') {
        usage.outputTokens = ev.usage?.output_tokens ?? usage.outputTokens;
        stop = ev.delta?.stop_reason ?? stop;
      }
    }
    const cutOff = isCutOff(stop);
    const toolCalls: ToolCall[] = [...blocks.values()].map((b) => ({ id: b.id, name: b.name, ...readArguments(b.json, cutOff) }));
    return { content, toolCalls, usage, model, finishReason: toolCalls.length ? 'tool_calls' : stop, ...(cutOff ? { cutOff } : {}) };
  }
}
