/**
 * Speech over OpenRouter (v5.20.0): natural voices and transcription with the key that already serves
 * the chat. `POST /audio/speech` has OpenAI's shape; `POST /audio/transcriptions` takes JSON with the
 * audio as base64 instead of a form upload, so it needs a port of its own.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { MercuryError, newId } from '../../types/common.js';
import type { SpeechResult, SttPort, TtsPort, VoiceInfo } from '../ports.js';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const OPENROUTER_TTS_MODEL = 'google/gemini-3.8-flash-lite-tts';
export const OPENROUTER_STT_MODEL = 'openai/gpt-4o-mini-transcribe';
export const OPENROUTER_VOICE = 'Sulafat';

/** The voices of Google's speech models with the character Google gives them. Every voice speaks every language. */
export const GEMINI_VOICES: VoiceInfo[] = (
  [
    ['Sulafat', 'warm'], ['Achird', 'friendly'], ['Vindemiatrix', 'gentle'], ['Achernar', 'soft'], ['Aoede', 'breezy'],
    ['Callirrhoe', 'easy-going'], ['Umbriel', 'easy-going'], ['Zubenelgenubi', 'casual'], ['Despina', 'smooth'], ['Algieba', 'smooth'],
    ['Charon', 'informative'], ['Rasalgethi', 'informative'], ['Sadaltager', 'knowledgeable'], ['Iapetus', 'clear'], ['Erinome', 'clear'],
    ['Kore', 'firm'], ['Orus', 'firm'], ['Alnilam', 'firm'], ['Schedar', 'even'], ['Gacrux', 'mature'],
    ['Zephyr', 'bright'], ['Autonoe', 'bright'], ['Puck', 'upbeat'], ['Laomedeia', 'upbeat'], ['Sadachbia', 'lively'],
    ['Fenrir', 'excitable'], ['Leda', 'youthful'], ['Pulcherrima', 'forward'], ['Enceladus', 'breathy'], ['Algenib', 'gravelly'],
  ] as const
).map(([id, style]) => ({ id, style }));

type KeyOf = () => string | undefined;

function needKey(keyOf: KeyOf, kind: 'stt' | 'tts'): string {
  const key = keyOf();
  if (!key) throw new MercuryError('No OpenRouter key for speech: add an OpenRouter provider with a key in the LLM panel, or set OPENROUTER_API_KEY.', `${kind}_unconfigured`, 'voice');
  return key;
}

async function failure(kind: 'STT' | 'TTS', res: Response): Promise<MercuryError> {
  const body = (await res.text().catch(() => '')).slice(0, 300);
  return new MercuryError(`${kind} failed: ${res.status} ${body}`, `${kind.toLowerCase()}_failed`, 'voice');
}

export interface OpenRouterSpeechOptions {
  key: KeyOf;
  baseUrl?: string;
  model?: string;
  voice?: string;
  format?: string;
  outDir: string;
}

export class OpenRouterTtsPort implements TtsPort {
  readonly provider = 'openrouter';
  constructor(private opts: OpenRouterSpeechOptions) {}

  async speak(text: string, voice?: string): Promise<SpeechResult> {
    const key = needKey(this.opts.key, 'tts');
    const model = this.opts.model ?? OPENROUTER_TTS_MODEL;
    // Google's speech models answer with wav or raw pcm only.
    const format = this.opts.format ?? (model.startsWith('google/') ? 'wav' : 'mp3');
    const res = await fetch(`${(this.opts.baseUrl ?? OPENROUTER_BASE_URL).replace(/\/+$/, '')}/audio/speech`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, voice: voice ?? this.opts.voice ?? OPENROUTER_VOICE, input: text.slice(0, 4000), response_format: format }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw await failure('TTS', res);
    const path = join(this.opts.outDir, `${newId('tts')}.${format}`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
    return { path, mime: format === 'wav' ? 'audio/wav' : format === 'mp3' ? 'audio/mpeg' : (res.headers.get('content-type') ?? 'application/octet-stream') };
  }
}

/** The container name OpenRouter expects, from the MIME type of the recording or the file name. */
export function audioFormat(mime: string, path = ''): string {
  const m = mime.toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('wav') || m.includes('wave')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('flac')) return 'flac';
  if (m.includes('aac')) return 'aac';
  return extname(path).slice(1).toLowerCase() || 'wav';
}

export class OpenRouterSttPort implements SttPort {
  readonly provider = 'openrouter';
  constructor(private opts: { key: KeyOf; baseUrl?: string; model?: string }) {}

  async transcribe(path: string, mime: string): Promise<string> {
    const key = needKey(this.opts.key, 'stt');
    const res = await fetch(`${(this.opts.baseUrl ?? OPENROUTER_BASE_URL).replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.opts.model ?? OPENROUTER_STT_MODEL, input_audio: { data: readFileSync(path).toString('base64'), format: audioFormat(mime, path) } }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) throw await failure('STT', res);
    return (((await res.json()) as { text?: string }).text ?? '').trim();
  }
}
