/**
 * Voice: speech-to-text and text-to-speech behind small, swappable provider ports.
 *
 * VoiceService is a thin facade. The actual work is delegated to an {@link SttPort} / {@link TtsPort}
 * built by the config-driven factory (see ./factory.ts), so STT and TTS can each be switched between
 * a commercial cloud API and an open-source/self-hosted server with a single config change:
 *
 *   STT providers: auto | local (Mercury's own voice, see ./local) | openai | openai-compatible
 *                  (OpenAI-style /audio/transcriptions; point baseUrl at a self-hosted server) |
 *                  openrouter | whisper | command (local CLI) | mock (test-only)
 *   TTS providers: auto | local | openai | openai-compatible (OpenAI-style /audio/speech) | openrouter |
 *                  edge-tts | piper | command (local CLI) | mock (test-only)
 *
 * Voice never depends on a language model provider (v5.21.0): `auto` uses the speech service of OpenAI or
 * OpenRouter when there is a key for it, and Mercury's own voice otherwise. When any other provider fails
 * and Mercury's own voice is installed, that one steps in. Never the other way round: with `local`,
 * nothing said or heard leaves the computer.
 *
 * Command templates may use {input}, {output}, {outdir} and {text} placeholders, e.g.
 *   stt.command: "whisper-cli -m ggml-base.bin -f {input} -otxt -of {output}"
 *   tts.command: "piper --model en_US-lessac-medium.onnx --output_file {output}"   (text on stdin)
 * Wake-word: `voice.wakeWord.command` is an external detector process that prints a line whenever the
 * wake word is heard; `startWakeWord()` turns lines into callbacks.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { MercuryConfig } from '../config/schema.js';
import { splitArgs } from './exec.js';
import { createSttPort, createTtsPort, effectiveVoiceProvider } from './factory.js';
import { openRouterKey, providerKeyFor } from '../llm/registry.js';
import { redactSecrets } from '../security/redact.js';
import { LocalVoice, type LocalVoiceOptions, type LocalVoiceStatus } from './local/install.js';
import { LOCAL_VOICES } from './local/manifest.js';
import type { SpeechResult, SttPort, TtsPort, VoiceInfo } from './ports.js';
import { isOpenAIHost, OPENAI_DEFAULT_BASE_URL } from './providers/openai.js';
import { GEMINI_VOICES, OPENROUTER_STT_MODEL, OPENROUTER_TTS_MODEL, OPENROUTER_VOICE } from './providers/openrouter.js';

/** The voices of OpenAI's speech models. */
const OPENAI_VOICES = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'];
/** A short choice of Microsoft Edge voices; any other one can be set with `voice.tts.voice`. */
const EDGE_VOICES = ['en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-GB-SoniaNeural', 'de-DE-SeraphinaMultilingualNeural', 'de-DE-FlorianMultilingualNeural', 'de-DE-KatjaNeural', 'de-DE-ConradNeural'];

export interface VoiceCapabilities {
  tts: { ready: boolean; provider: string; model?: string; voice: string; voices: VoiceInfo[]; problem?: string };
  /** `wav`: listening works best with a WAV recording (the engine reads it without ffmpeg). */
  stt: { ready: boolean; provider: string; model?: string; wav?: boolean; problem?: string };
  /** Mercury's own voice on this computer. */
  local: LocalVoiceStatus & { voices: VoiceInfo[] };
}

/** Is this program installed? Looks through PATH, starts nothing. */
function onPath(bin: string | undefined): boolean {
  if (!bin) return false;
  if (bin.includes('/') || bin.includes('\\')) return existsSync(bin);
  return (process.env.PATH ?? '').split(delimiter).some((dir) => dir && ['', '.exe', '.cmd'].some((ext) => existsSync(join(dir, bin + ext))));
}

export class VoiceService {
  private outDir: string;
  /** Mercury's own voice: status, download, removal. */
  readonly local: LocalVoice;
  /** Why the configured service did not work the last time and Mercury's own voice stepped in. */
  private problem: { stt?: string; tts?: string } = {};

  constructor(private config: MercuryConfig, opts: { local?: LocalVoiceOptions } = {}) {
    this.outDir = join(config.dataDir, 'attachments', 'tts');
    mkdirSync(this.outDir, { recursive: true });
    this.local = new LocalVoice(config.dataDir, opts.local);
  }

  // Ports are built on every use, so a provider or key changed in the LLM panel counts at once, and so an invalid/test-only provider only fails when voice is actually used
  // (and the gateway's transcribe try/catch keeps working), not at runtime construction time.
  private stt = (provider?: string): SttPort => createSttPort(this.config, this.outDir, this.local, provider);
  private tts = (provider?: string): TtsPort => createTtsPort(this.config, this.outDir, this.local, provider);

  get sttProvider(): string {
    return effectiveVoiceProvider(this.config, 'stt', this.local);
  }
  get ttsProvider(): string {
    return effectiveVoiceProvider(this.config, 'tts', this.local);
  }

  /** `provider: 'local'` keeps this one recording on the computer, whatever the configuration says. */
  async transcribe(path: string, mime = 'audio/wav', provider?: 'local'): Promise<string> {
    return this.withFallback('stt', this.stt, (port) => port.transcribe(path, mime), provider);
  }

  async speak(text: string, voice?: string, provider?: 'local'): Promise<SpeechResult> {
    return this.withFallback('tts', this.tts, (port) => port.speak(text, voice), provider);
  }

  /** Unload the speech engine (it starts again when it is needed). */
  close(): void {
    this.local.close();
  }

  private async withFallback<P extends { provider: string }, T>(kind: 'stt' | 'tts', make: (provider?: string) => P, use: (port: P) => Promise<T>, provider?: 'local'): Promise<T> {
    let port: P | undefined;
    try {
      port = make(provider);
      const result = await use(port);
      if (!provider) this.problem[kind] = undefined;
      return result;
    } catch (err) {
      if (provider || port?.provider === 'local' || !this.local.status().installed) throw err;
      const result = await use(make('local')).catch(() => { throw err; });
      this.problem[kind] = redactSecrets(err instanceof Error ? err.message : String(err)).text.slice(0, 300);
      return result;
    }
  }

  /**
   * What the web UI can offer (v5.20.0): whether the server can speak and listen, with what, and the
   * voices to choose from. `ready` means "configured"; it does not call the service.
   */
  describe(): VoiceCapabilities {
    const { stt, tts } = this.config.voice;
    const local = this.local.status();
    const ready = (kind: 'stt' | 'tts'): boolean => {
      const c = kind === 'stt' ? stt : tts;
      const provider = effectiveVoiceProvider(this.config, kind, this.local);
      if (provider === 'local') return local.installed;
      if (provider === 'openrouter') return !!openRouterKey(this.config);
      if (provider === 'mock') return process.env.MERCURY_ENABLE_MOCK === '1';
      if (provider === 'openai' || provider === 'openai-compatible') {
        return !isOpenAIHost(c.baseUrl ?? OPENAI_DEFAULT_BASE_URL) || !!process.env[c.apiKeyEnv] || !!providerKeyFor(this.config, (u) => isOpenAIHost(u ?? ''), 'openai');
      }
      return onPath(c.command ? splitArgs(c.command)[0] : provider);
    };
    const ttsProvider = this.ttsProvider;
    const viaOpenRouter = ttsProvider === 'openrouter';
    const ttsModel = viaOpenRouter && tts.provider !== 'openrouter' ? OPENROUTER_TTS_MODEL : viaOpenRouter && tts.model === 'gpt-4o-mini-tts' ? OPENROUTER_TTS_MODEL : tts.model;
    const voices: VoiceInfo[] =
      ttsProvider === 'local' ? LOCAL_VOICES
      : viaOpenRouter && ttsModel.includes('gemini') ? GEMINI_VOICES
      : ttsProvider === 'openai' ? OPENAI_VOICES.map((id) => ({ id }))
      : ttsProvider === 'edge-tts' ? [...new Set([tts.voice === 'alloy' ? 'en-US-AriaNeural' : tts.voice, ...EDGE_VOICES])].map((id) => ({ id }))
      : [{ id: tts.voice }];
    return {
      tts: { ready: ready('tts'), provider: ttsProvider, model: ['local', 'edge-tts', 'piper', 'command', 'mock'].includes(ttsProvider) ? undefined : ttsModel, voice: voices.some((v) => v.id === tts.voice) ? tts.voice : viaOpenRouter ? OPENROUTER_VOICE : voices[0]!.id, voices, problem: this.problem.tts },
      stt: { ready: ready('stt'), provider: this.sttProvider, model: this.sttProvider === 'openrouter' ? (stt.provider === 'openrouter' && stt.model !== 'whisper-1' ? stt.model : OPENROUTER_STT_MODEL) : ['local', 'whisper', 'command', 'mock'].includes(this.sttProvider) ? undefined : stt.model, wav: local.installed || undefined, problem: this.problem.stt },
      local: { ...local, voices: LOCAL_VOICES },
    };
  }

  /** Start the external wake-word detector; returns a stop function (or undefined if not configured). */
  startWakeWord(onWake: (line: string) => void): (() => void) | undefined {
    const cmd = this.config.voice.wakeWord.command;
    if (!cmd) return undefined;
    const [bin, ...args] = splitArgs(cmd);
    const child: ChildProcess = spawn(bin!, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout?.on('data', (d: Buffer) => d.toString().split('\n').filter(Boolean).forEach(onWake));
    return () => child.kill();
  }
}
