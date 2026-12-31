/**
 * OpenAI Chat Completions compatible provider. Serves OpenAI, OpenRouter, LM Studio,
 * Ollama (/v1), vLLM, llama.cpp server and any other OpenAI-compatible endpoint.
 */
import type { DeltaHandler, LLMRequest, LLMResponse, ModelCapabilities, ModelInfo, TokenUsage, ToolCall } from '../../types/messages.js';
import { MercuryError, safeJsonParse } from '../../types/common.js';
import { nativeImages, textWithAttachments } from '../content.js';
import { CACHE_MARK, cacheMarks, isCutOff, readArguments, requestBody, withCacheUsage } from '../generation.js';
import { guessCapabilities, isEventStream, postJson, ProviderError, sseData, STREAM_ABOVE_TOKENS, type LLMProvider } from '../provider.js';

export interface OpenAICompatibleOptions {
  id: string;
  type?: string;
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  capabilityOverrides?: (model: string) => Partial<ModelCapabilities> | undefined;
}

export const DEFAULT_BASE_URLS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  lmstudio: 'http://localhost:1234/v1',
  ollama: 'http://localhost:11434/v1',
  // Abacus.AI ChatLLM / RouteLLM OpenAI-compatible endpoint.
  chatllm: 'https://routellm.abacus.ai/v1',
};

/**
 * Cloud provider types that cannot work without an API key, mapped to the env var that supplies it.
 * Local/self-hosted endpoints (ollama, lmstudio, openai-compatible) are intentionally absent — they
 * may run without any key, so they are never blocked here.
 */
export const KEY_REQUIRED_ENV: Record<string, string> = {
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  chatllm: 'CHATLLM_API_KEY',
};

/**
 * Known, stable API-key formats for providers whose keys have a documented prefix. Used to catch a
 * MALFORMED key (one that IS present but has the wrong shape) and fail fast with an actionable local
 * message, instead of letting it travel upstream as a `Bearer` token and bouncing back as a cryptic
 * 401 ("Missing Authentication header"). Only OpenRouter has a strict enough public format to
 * validate safely; other providers are intentionally absent so their keys are never second-guessed.
 * Mirrors the `key_looks_valid` / `Test-OpenRouterKey` checks in scripts/mercury-setup.{sh,ps1}.
 */
export const KEY_FORMAT: Record<string, { prefix: string; minLen: number }> = {
  openrouter: { prefix: 'sk-or-v1-', minLen: 40 },
};

/**
 * True when `key` is present but does not match the known format for `type` (wrong prefix, or too
 * short). Returns false for providers without an enforced format, so it never blocks a custom key.
 */
export function isKeyMalformed(type: string, key: string): boolean {
  const fmt = KEY_FORMAT[type];
  if (!fmt) return false;
  return !key.startsWith(fmt.prefix) || key.length < fmt.minLen;
}

type WireMessage = Record<string, unknown>;

interface WireUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number | null; cache_write_tokens?: number | null } | null;
  /** Abacus, not when streaming: tokens that are neither read from nor written to the cache. */
  raw_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Abacus weights `prompt_tokens` by price: a token read from the cache counts 0.05 there. Mercury needs the real number. */
const ABACUS_CACHED_WEIGHT = 0.05;

const usageOf = (u: WireUsage | undefined, abacus: boolean): TokenUsage => {
  const prompt = u?.prompt_tokens ?? 0;
  const outputTokens = u?.completion_tokens ?? 0;
  const read = u?.prompt_tokens_details?.cached_tokens ?? 0;
  if (!abacus) return withCacheUsage({ inputTokens: prompt, outputTokens }, read, u?.prompt_tokens_details?.cache_write_tokens);
  if (typeof u?.raw_input_tokens === 'number') {
    const r = u.cache_read_input_tokens ?? 0;
    const w = u.cache_creation_input_tokens ?? 0;
    return withCacheUsage({ inputTokens: u.raw_input_tokens + r + w, outputTokens }, r, w);
  }
  return withCacheUsage({ inputTokens: Math.max(0, Math.round(prompt - read * ABACUS_CACHED_WEIGHT)) + read, outputTokens }, read, 0);
};

/** OpenRouter says "tool_calls" for a call that was cut off; the word of the model's own service has the truth. */
interface FinishReasons {
  finish_reason?: string | null;
  native_finish_reason?: string | null;
}

/** An entry of /models. The size of the window has no common name: OpenRouter and Abacus, Groq, vLLM. */
interface ListedModel {
  id: string;
  context_length?: number | null;
  context_window?: number | null;
  max_model_len?: number | null;
}
/** A service that did not say how much a model can read is not asked again at every step. */
const ASK_AGAIN_MS = 10 * 60_000;

/**
 * Abacus tells GPT-5.6 and later to keep only the system message in the prompt cache, so that everything a run adds
 * is paid in full at each step. This asks for what OpenAI does by itself: the conversation up to its last message is
 * kept, too. Other models behind Abacus take no notice of it. Measured in v6.8.1, see docs/CHANGELOG_DETAILS.md.
 */
const GROWING_CACHE = { prompt_cache_options: { mode: 'implicit' } } as const;

export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  readonly type: string;
  /** The service refused {@link GROWING_CACHE}. */
  private noCacheOption = false;
  /** Models that want the output limit as `max_completion_tokens`, learned from their answer. */
  private readonly newLimitName = new Set<string>();
  /** Tokens each model can read, as far as the list of the service says so. */
  private readonly windows = new Map<string, number>();
  private windowsAsked = -Infinity;
  constructor(private opts: OpenAICompatibleOptions) {
    this.id = opts.id;
    this.type = opts.type ?? 'openai-compatible';
  }

  capabilities(model: string): ModelCapabilities {
    const contextWindow = this.windows.get(model);
    const caps = { ...guessCapabilities(model), ...(contextWindow ? { contextWindow } : {}), ...this.opts.capabilityOverrides?.(model) };
    // What Ollama gives the model counts, whatever the profile says: the rest of a longer text is cut off without a word.
    return this.type === 'ollama' && contextWindow ? { ...caps, contextWindow: Math.min(contextWindow, caps.contextWindow) } : caps;
  }

  async learnWindow(model: string): Promise<void> {
    if (this.windows.has(model) || Date.now() - this.windowsAsked < ASK_AGAIN_MS) return;
    this.windowsAsked = Date.now();
    if (this.type === 'ollama') return this.askOllama(model);
    await this.listModels().catch(() => []);
  }

  /** Ollama tells the size only of a model that is loaded. The next message loads it anyway. */
  private async askOllama(model: string): Promise<void> {
    const root = this.opts.baseUrl.replace(/\/v1\/?$/, '');
    const size = async (): Promise<number | undefined> => {
      const res = await fetch(`${root}/api/ps`, { headers: this.headers(), signal: AbortSignal.timeout(10_000) });
      const { models = [] } = (await res.json()) as { models?: Array<{ name?: string; context_length?: number }> };
      return models.find((m) => m.name === model || m.name === `${model}:latest`)?.context_length;
    };
    try {
      let window = await size();
      if (!window) {
        await (await fetch(`${root}/api/generate`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ model }), signal: AbortSignal.timeout(180_000) })).text();
        window = await size();
      }
      if (window) this.windows.set(model, window);
    } catch {
      // An Ollama that does not answer is reported by the message itself.
    }
  }

  /**
   * Fail fast with an actionable message when a key-requiring cloud provider has no API key.
   * Without this, a keyless provider silently sends a request with no Authorization header and the
   * upstream returns a cryptic 401 ("Missing Authentication header" / "No cookie auth credentials
   * found") that gives the user no hint about what to fix.
   */
  private ensureAuth(): void {
    const envName = KEY_REQUIRED_ENV[this.type];
    const key = this.opts.apiKey;
    if (envName && !key) {
      throw new MercuryError(
        `No API key for provider "${this.id}". Set ${envName} in ~/.mercury/.env (or llm.providers.${this.id}.apiKey in config.yaml). ` +
          `Note: keys in a ./.env of the current directory, or an exported shell variable of the same name, take precedence and can shadow ~/.mercury/.env.`,
        'missing_api_key',
        'models',
        401,
      );
    }
    // A key that IS present but has the wrong shape (e.g. an OpenRouter key missing its "sk-or-v1-"
    // prefix) would otherwise be sent upstream and bounce back as a cryptic 401 "Missing
    // Authentication header". This is the SAME key resolution the Web UI (`mercury serve`) uses, so
    // the failure appears identically in the browser. Fail fast and name the usual cause.
    if (key && isKeyMalformed(this.type, key)) {
      const fmt = KEY_FORMAT[this.type]!;
      throw new MercuryError(
        `The API key for provider "${this.id}" is malformed: an ${envName ?? this.type} value must start with "${fmt.prefix}" and be at least ${fmt.minLen} characters. ` +
          `The supplied value has the wrong shape (its length and prefix do not match), so the upstream rejects it with a 401 "Missing Authentication header". ` +
          `This most often happens when an exported shell variable ${envName ?? this.type} (e.g. in ~/.zshrc or ~/.bashrc) shadows the correct key in ~/.mercury/.env. ` +
          `Remove or fix that export to the full "${fmt.prefix}..." key, then restart "mercury serve" (Web UI) or "mercury chat" from a NEW shell.`,
        'malformed_api_key',
        'models',
        401,
      );
    }
  }

  /** See {@link LLMProvider.ready}: the same two conditions as ensureAuth(), without the error. */
  ready(): boolean {
    const key = this.opts.apiKey;
    return key ? !isKeyMalformed(this.type, key) : !KEY_REQUIRED_ENV[this.type];
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { ...this.opts.headers };
    if (this.opts.apiKey) h.authorization = `Bearer ${this.opts.apiKey}`;
    if (this.type === 'openrouter') {
      h['HTTP-Referer'] ??= 'https://github.com/mercury-agent/mercury';
      h['X-Title'] ??= 'Mercury';
    }
    return h;
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await fetch(`${this.opts.baseUrl}/models`, { headers: this.headers(), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: ListedModel[] };
    for (const m of json.data ?? []) {
      const window = Number(m.context_length ?? m.context_window ?? m.max_model_len);
      if (window > 0) this.windows.set(m.id, window);
    }
    return (json.data ?? []).map((m) => ({ id: `${this.id}/${m.id}`, provider: this.id, model: m.id, capabilities: this.capabilities(m.id) }));
  }

  toWire(req: LLMRequest): WireMessage[] {
    const caps = this.capabilities(req.model);
    // Most services find a repeated beginning on their own. Claude behind OpenRouter wants it marked.
    const marks = this.type === 'openrouter' && /^~?anthropic\//.test(req.model) ? cacheMarks(req.messages, !!req.tools?.length) : undefined;
    const marked = (text: string): WireMessage[] => [{ type: 'text', text, ...CACHE_MARK }];
    return req.messages.map((m): WireMessage => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: marks?.at.has(m) ? marked(m.content) : m.content };
      if (marks && m.role === 'system' && m.stable && m.stable < m.content.length) return { role: 'system', content: [...marked(m.content.slice(0, m.stable)), { type: 'text', text: m.content.slice(m.stable) }] };
      if (m.role === 'assistant') {
        return {
          role: 'assistant',
          content: m.content || null,
          ...(m.toolCalls?.length
            ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) }
            : {}),
        };
      }
      const images = nativeImages(m, caps);
      const text = textWithAttachments(m, caps, images.length > 0);
      if (!images.length) return { role: m.role, content: marks?.at.has(m) ? marked(text) : text };
      return {
        role: m.role,
        content: [{ type: 'text', text }, ...images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.base64}` } }))],
      };
    });
  }

  async chat(req: LLMRequest, onDelta?: DeltaHandler): Promise<LLMResponse> {
    this.ensureAuth();
    const stream = !!onDelta || (req.maxTokens ?? 0) > STREAM_ABOVE_TOKENS;
    let growing = this.type === 'chatllm' && !this.noCacheOption && !('prompt_cache_options' in (req.extra ?? {})) && !!cacheMarks(req.messages, !!req.tools?.length);
    const post = (): Promise<Response> => {
      const body = requestBody(req.extra, {
        model: req.model,
        messages: this.toWire(req),
        temperature: req.temperature,
        [this.limitName(req.model)]: req.maxTokens,
        stop: req.stop,
        tools: req.tools?.length ? req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) : undefined,
        response_format: req.responseFormat === 'json' ? { type: 'json_object' } : undefined,
        ...(growing ? GROWING_CACHE : {}),
        ...(stream ? { stream: true, stream_options: { include_usage: true } } : {}),
      });
      return postJson(`${this.opts.baseUrl}/chat/completions`, body, this.headers(), req.signal, this.opts.timeoutMs, stream);
    };
    const postCached = async (): Promise<Response> => {
      try {
        return await post();
      } catch (err) {
        if (!growing || !(err instanceof ProviderError) || err.status !== 400 || !/prompt_cache_options/.test(err.message)) throw err;
        this.noCacheOption = true;
        growing = false;
        return post();
      }
    };
    let res: Response;
    try {
      res = await postCached();
    } catch (err) {
      // "Unsupported parameter: 'max_tokens' ... Use 'max_completion_tokens' instead": the newer OpenAI
      // models behind any address (Azure, a proxy). Ask once more with the other name and remember it.
      const renamed = req.maxTokens !== undefined && err instanceof ProviderError && err.status === 400 && /max_completion_tokens/.test(err.message);
      if (!renamed || this.limitName(req.model) !== 'max_tokens') throw err;
      this.newLimitName.add(req.model);
      res = await postCached();
    }
    if (onDelta) return this.readStream(res, req.model, onDelta);
    return stream && isEventStream(res) ? this.readStream(res, req.model, () => undefined) : this.readJson(res, req.model);
  }

  /** OpenAI itself takes only `max_completion_tokens` for its newer models; most others know `max_tokens`. */
  private limitName(model: string): 'max_tokens' | 'max_completion_tokens' {
    return this.newLimitName.has(model) || /^https:\/\/api\.openai\.com(?:\/|$)/.test(this.opts.baseUrl) ? 'max_completion_tokens' : 'max_tokens';
  }

  private async readJson(res: Response, model: string): Promise<LLMResponse> {
    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } } & FinishReasons>;
      usage?: WireUsage;
      error?: { message?: string; code?: number | string };
    };
    // OpenRouter reports some upstream failures as HTTP 200 with an `error` object and no choices.
    if (json.error && !json.choices?.length) {
      const status = typeof json.error.code === 'number' ? json.error.code : undefined;
      throw new ProviderError(`${status ?? 'error'} from ${new URL(this.opts.baseUrl).host}: ${json.error.message ?? 'no details'}`, status, status === undefined || status === 429 || status >= 500);
    }
    const choice = json.choices?.[0];
    const cutOff = isCutOff(choice?.finish_reason, choice?.native_finish_reason);
    const toolCalls: ToolCall[] = (choice?.message?.tool_calls ?? []).map((c) => ({ id: c.id, name: c.function.name, ...readArguments(c.function.arguments, cutOff) }));
    return {
      content: choice?.message?.content ?? '',
      toolCalls,
      usage: usageOf(json.usage, this.type === 'chatllm'),
      model: json.model ?? model,
      finishReason: toolCalls.length ? 'tool_calls' : (choice?.finish_reason ?? 'stop'),
      ...(cutOff ? { cutOff } : {}),
    };
  }

  private async readStream(res: Response, model: string, onDelta: DeltaHandler): Promise<LLMResponse> {
    let content = '';
    let finish = 'stop';
    let native: string | undefined;
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    const calls = new Map<number, { id: string; name: string; args: string }>();
    for await (const data of sseData(res)) {
      if (data === '[DONE]') break;
      const chunk = safeJsonParse<{
        choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> } } & FinishReasons>;
        usage?: WireUsage;
      }>(data);
      if (!chunk) continue;
      if (chunk.usage) usage = usageOf(chunk.usage, this.type === 'chatllm');
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.delta?.content) {
        content += choice.delta.content;
        onDelta(choice.delta.content);
      }
      for (const tc of choice.delta?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments);
        calls.set(tc.index, cur);
      }
      if (choice.finish_reason) finish = choice.finish_reason;
      if (choice.native_finish_reason) native = choice.native_finish_reason;
    }
    const cutOff = isCutOff(finish, native);
    const toolCalls = [...calls.values()].map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, ...readArguments(c.args, cutOff) }));
    return { content, toolCalls, usage, model, finishReason: toolCalls.length ? 'tool_calls' : finish, ...(cutOff ? { cutOff } : {}) };
  }
}
