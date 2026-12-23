/**
 * Config-driven factory that builds the right STT/TTS port from `config.voice.*`.
 *
 * This is what makes swapping commercial ↔ open-source a single declarative change: change
 * `voice.stt.provider` / `voice.tts.provider` (and optionally `baseUrl`) and the correct port is
 * constructed — no code edits. Mirrors the LLM ProviderRegistry philosophy.
 */
import type { MercuryConfig } from '../config/schema.js';
import { openRouterKey, providerKeyFor } from '../llm/registry.js';
import { MercuryError } from '../types/common.js';
import type { LocalVoice } from './local/install.js';
import type { SttPort, TtsPort } from './ports.js';
import { CliSttPort, CliTtsPort, EdgeTtsPort } from './providers/cli.js';
import { LocalSttPort, LocalTtsPort } from './providers/local.js';
import { MockSttPort, MockTtsPort } from './providers/mock.js';
import { isOpenAIHost, OPENAI_DEFAULT_BASE_URL, OpenAICompatibleSttPort, OpenAICompatibleTtsPort } from './providers/openai.js';
import { GEMINI_VOICES, OPENROUTER_VOICE, OpenRouterSttPort, OpenRouterTtsPort } from './providers/openrouter.js';

function mockEnabled(): boolean {
  return process.env.MERCURY_ENABLE_MOCK === '1';
}

/** The OpenAI key of the LLM panel, only for the real OpenAI address. */
const openAiKey = (config: MercuryConfig, baseUrl: string): string | undefined =>
  isOpenAIHost(baseUrl) ? providerKeyFor(config, (u) => isOpenAIHost(u ?? ''), 'openai')?.key : undefined;

/**
 * The provider that really speaks or listens. `auto` (the default) and `openai` take what the language
 * model providers offer: OpenAI, then OpenRouter. With neither, as with Anthropic, Ollama or no provider
 * at all, Mercury's own voice does the job once it is installed. Any other choice stays as it is.
 */
export function effectiveVoiceProvider(config: MercuryConfig, kind: 'stt' | 'tts', local?: LocalVoice): string {
  const c = config.voice[kind];
  const provider = c.provider === 'auto' ? 'openai' : c.provider;
  const baseUrl = c.baseUrl ?? OPENAI_DEFAULT_BASE_URL;
  if (provider !== 'openai' || !isOpenAIHost(baseUrl)) return provider;
  if (process.env[c.apiKeyEnv] || openAiKey(config, baseUrl)) return 'openai';
  return openRouterKey(config) ? 'openrouter' : local?.status().installed ? 'local' : 'openai';
}

/** The provider name an OpenAI-style port reports. */
const named = (provider: string): string => (provider === 'auto' ? 'openai' : provider);

const needLocal = (local: LocalVoice | undefined): LocalVoice => {
  if (!local) throw new MercuryError("Mercury's own voice is not available here.", 'voice_not_installed', 'voice');
  return local;
};

/** A model or voice of the config only counts for OpenRouter when `provider: openrouter` was chosen on purpose. */
const own = (chosen: boolean, value: string | undefined, untouched: string): string | undefined => (chosen && value && value !== untouched ? value : undefined);

export function createSttPort(config: MercuryConfig, outDir: string, local?: LocalVoice, provider = effectiveVoiceProvider(config, 'stt', local)): SttPort {
  const stt = config.voice.stt;
  switch (provider) {
    case 'local':
      return new LocalSttPort(needLocal(local));
    case 'mock':
      if (!mockEnabled()) throw new MercuryError("STT provider 'mock' is test-only (set MERCURY_ENABLE_MOCK=1)", 'stt_unconfigured', 'voice');
      return new MockSttPort();
    case 'openai':
    case 'openai-compatible':
      return new OpenAICompatibleSttPort({
        provider: named(stt.provider),
        baseUrl: stt.baseUrl ?? OPENAI_DEFAULT_BASE_URL,
        apiKeyEnv: stt.apiKeyEnv,
        apiKey: openAiKey(config, stt.baseUrl ?? OPENAI_DEFAULT_BASE_URL),
        model: stt.model,
        format: stt.format,
      });
    case 'openrouter':
      return new OpenRouterSttPort({ key: () => openRouterKey(config), model: own(stt.provider === 'openrouter', stt.model, 'whisper-1') });
    case 'whisper':
    case 'command':
      return new CliSttPort(stt.provider, stt.command, outDir);
    default:
      throw new MercuryError(`Unknown STT provider ${stt.provider}`, 'stt_unconfigured', 'voice');
  }
}

export function createTtsPort(config: MercuryConfig, outDir: string, local?: LocalVoice, provider = effectiveVoiceProvider(config, 'tts', local)): TtsPort {
  const tts = config.voice.tts;
  switch (provider) {
    case 'local':
      return new LocalTtsPort(needLocal(local), tts.voice, outDir, config.locale);
    case 'mock':
      if (!mockEnabled()) throw new MercuryError("TTS provider 'mock' is test-only (set MERCURY_ENABLE_MOCK=1)", 'tts_unconfigured', 'voice');
      return new MockTtsPort(outDir);
    case 'openai':
    case 'openai-compatible':
      return new OpenAICompatibleTtsPort({
        provider: named(tts.provider),
        baseUrl: tts.baseUrl ?? OPENAI_DEFAULT_BASE_URL,
        apiKeyEnv: tts.apiKeyEnv,
        apiKey: openAiKey(config, tts.baseUrl ?? OPENAI_DEFAULT_BASE_URL),
        model: tts.model,
        voice: tts.voice,
        format: tts.format,
        outDir,
      });
    case 'openrouter': {
      const chosen = tts.provider === 'openrouter';
      return new OpenRouterTtsPort({
        key: () => openRouterKey(config),
        model: own(chosen, tts.model, 'gpt-4o-mini-tts'),
        voice: GEMINI_VOICES.some((v) => v.id === tts.voice) ? tts.voice : (own(chosen, tts.voice, 'alloy') ?? OPENROUTER_VOICE),
        format: chosen ? tts.format : undefined,
        outDir,
      });
    }
    case 'edge-tts':
      return new EdgeTtsPort(tts.voice, outDir);
    case 'piper':
    case 'command':
      return new CliTtsPort(tts.provider, tts.command, tts.voice, outDir);
    default:
      throw new MercuryError(`Unknown TTS provider ${tts.provider}`, 'tts_unconfigured', 'voice');
  }
}
