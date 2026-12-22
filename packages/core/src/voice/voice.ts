/**
 * Voice: speech-to-text and text-to-speech behind small, swappable provider ports.
 *
 * VoiceService is a thin facade. The actual work is delegated to an {@link SttPort} / {@link TtsPort}
 * built by the config-driven factory (see ./factory.ts), so STT and TTS can each be switched between
 * a commercial cloud API and an open-source/self-hosted server with a single config change:
 *
 *   STT providers: openai | openai-compatible (OpenAI-style /audio/transcriptions; point baseUrl at a
 *                  self-hosted server) | whisper | command (local CLI) | mock (test-only)
 *   TTS providers: openai | openai-compatible (OpenAI-style /audio/speech) | edge-tts | piper |
 *                  command (local CLI) | mock (test-only)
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
import type { SpeechResult, SttPort, TtsPort, VoiceInfo } from './ports.js';
import { isOpenAIHost, OPENAI_DEFAULT_BASE_URL } from './providers/openai.js';
import { GEMINI_VOICES, OPENROUTER_STT_MODEL, OPENROUTER_TTS_MODEL, OPENROUTER_VOICE } from './providers/openrouter.js';

/** The voices of OpenAI's speech models. */
const OPENAI_VOICES = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'];
/** A short choice of Microsoft Edge voices; any other one can be set with `voice.tts.voice`. */
const EDGE_VOICES = ['en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-GB-SoniaNeural', 'de-DE-SeraphinaMultilingualNeural', 'de-DE-FlorianMultilingualNeural', 'de-DE-KatjaNeural', 'de-DE-ConradNeural'];

export interface VoiceCapabilities {
  tts: { ready: boolean; provider: string; model?: string; voice: string; voices: VoiceInfo[] };
  stt: { ready: boolean; provider: string; model?: string };
}

/** Is this program installed? Looks through PATH, starts nothing. */
function onPath(bin: string | undefined): boolean {
  if (!bin) return false;
  if (bin.includes('/') || bin.includes('\\')) return existsSync(bin);
  return (process.env.PATH ?? '').split(delimiter).some((dir) => dir && ['', '.exe', '.cmd'].some((ext) => existsSync(join(dir, bin + ext))));
}

export class VoiceService {
  private outDir: string;

  constructor(private config: MercuryConfig) {
    this.outDir = join(config.dataDir, 'attachments', 'tts');
    mkdirSync(this.outDir, { recursive: true });
  }

  // Ports are built on every use, so a provider or key changed in the LLM panel counts at once, and so an invalid/test-only provider only fails when voice is actually used
  // (and the gateway's transcribe try/catch keeps working), not at runtime construction time.
  private get stt(): SttPort {
    return createSttPort(this.config, this.outDir);
  }
  private get tts(): TtsPort {
    return createTtsPort(this.config, this.outDir);
  }

  get sttProvider(): string {
    return effectiveVoiceProvider(this.config, 'stt');
  }
  get ttsProvider(): string {
    return effectiveVoiceProvider(this.config, 'tts');
  }

  async transcribe(path: string, mime = 'audio/wav'): Promise<string> {
    return this.stt.transcribe(path, mime);
  }

  async speak(text: string, voice?: string): Promise<SpeechResult> {
    return this.tts.speak(text, voice);
  }

  /**
   * What the web UI can offer (v5.20.0): whether the server can speak and listen, with what, and the
   * voices to choose from. `ready` means "configured"; it does not call the service.
   */
  describe(): VoiceCapabilities {
    const { stt, tts } = this.config.voice;
    const ready = (kind: 'stt' | 'tts'): boolean => {
      const c = kind === 'stt' ? stt : tts;
      const provider = effectiveVoiceProvider(this.config, kind);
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
      viaOpenRouter && ttsModel.includes('gemini') ? GEMINI_VOICES
      : ttsProvider === 'openai' ? OPENAI_VOICES.map((id) => ({ id }))
      : ttsProvider === 'edge-tts' ? [...new Set([tts.voice === 'alloy' ? 'en-US-AriaNeural' : tts.voice, ...EDGE_VOICES])].map((id) => ({ id }))
      : [{ id: tts.voice }];
    return {
      tts: { ready: ready('tts'), provider: ttsProvider, model: ['edge-tts', 'piper', 'command', 'mock'].includes(ttsProvider) ? undefined : ttsModel, voice: voices.some((v) => v.id === tts.voice) ? tts.voice : viaOpenRouter ? OPENROUTER_VOICE : voices[0]!.id, voices },
      stt: { ready: ready('stt'), provider: this.sttProvider, model: this.sttProvider === 'openrouter' ? (stt.provider === 'openrouter' && stt.model !== 'whisper-1' ? stt.model : OPENROUTER_STT_MODEL) : ['whisper', 'command', 'mock'].includes(this.sttProvider) ? undefined : stt.model },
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
