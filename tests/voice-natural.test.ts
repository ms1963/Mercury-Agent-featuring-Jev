/** v5.20.0: natural voices through OpenRouter, a better choice of browser voice, and listening that recovers. */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchema, VoiceService, type MercuryConfig } from '@mercury/core';
// @ts-expect-error browser module without types
import * as voice from '../packages/server/public/js/voice.js';

const dir = mkdtempSync(join(tmpdir(), 'mercury-voice-'));
const config = (over: Record<string, unknown> = {}): MercuryConfig => ConfigSchema.parse({ dataDir: dir, ...over });
const withKey = (over: Record<string, unknown> = {}) => config({ llm: { providers: { openrouter: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'panel-value' } } }, ...over });

describe('server voices', () => {
  beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); vi.stubEnv('OPENROUTER_API_KEY', ''); });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('uses the OpenRouter key from the LLM panel, with 30 voices to choose from', () => {
    const d = new VoiceService(withKey()).describe();
    expect(d.tts).toMatchObject({ ready: true, provider: 'openrouter', voice: 'Sulafat' });
    expect(d.tts.voices).toHaveLength(30);
    expect(d.stt).toMatchObject({ ready: true, provider: 'openrouter' });
    expect(JSON.stringify(d)).not.toContain('panel-value');
  });
  it('is not ready without any key, and keeps a provider the user chose', () => {
    expect(new VoiceService(config()).describe().tts.ready).toBe(false);
    expect(new VoiceService(withKey({ voice: { tts: { provider: 'edge-tts' } } })).describe().tts.provider).toBe('edge-tts');
  });
  it('speaks with the chosen voice and sends a recording as JSON', async () => {
    const calls: Array<{ url: string; body: Record<string, never> }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return String(url).endsWith('/audio/speech')
        ? new Response(new Uint8Array([82, 73, 70, 70]), { headers: { 'content-type': 'audio/wav' } })
        : Response.json({ text: ' Hello there ' });
    });
    const v = new VoiceService(withKey());
    const said = await v.speak('Good morning', 'Puck');
    expect(readFileSync(said.path)).toHaveLength(4);
    expect(calls[0]!.url).toBe('https://openrouter.ai/api/v1/audio/speech');
    expect(calls[0]!.body).toMatchObject({ voice: 'Puck' });
    const file = join(dir, 'recording.webm');
    writeFileSync(file, 'abc');
    expect((await v.transcribe(file, 'audio/webm;codecs=opus')).trim()).toBe('Hello there');
    expect(calls[1]!.body).toMatchObject({ input_audio: { format: 'webm', data: Buffer.from('abc').toString('base64') } });
  });
});

describe('browser voices', () => {
  const mac = [
    { name: 'Albert', lang: 'en-US' }, { name: 'Bad News', lang: 'en-US' }, { name: 'Eddy (English (US))', lang: 'en-US' },
    { name: 'Samantha', lang: 'en-US', default: true }, { name: 'Ava (Premium)', lang: 'en-US' }, { name: 'Anna', lang: 'de-DE' },
  ];
  it('never starts with a joke voice when a real one is there', () => {
    expect(voice.pickVoice(mac, 'en-US').name).toBe('Ava (Premium)');
    expect(voice.pickVoice(mac.filter((v) => !v.name.includes('Premium')), 'en-US').name).toBe('Samantha');
    expect(voice.rankVoices(mac, 'en-US').map((v: { name: string }) => v.name).slice(-3)).toEqual(expect.arrayContaining(['Albert', 'Bad News']));
  });
  it("uses the user's choice only for the language it speaks", () => {
    expect(voice.pickVoice(mac, 'en-US', 'Samantha').name).toBe('Samantha');
    expect(voice.pickVoice(mac, 'de-DE', 'Samantha').name).toBe('Anna');
  });
  it('speaks German text in German and English text in English, whatever the UI language', () => {
    expect(voice.detectSpeechLang('Der Build ist fertig und die Tests sind grün.', 'en-US')).toBe('de-DE');
    expect(voice.detectSpeechLang('The build is done and the tests are green.', 'de-DE')).toBe('en-US');
    expect(voice.detectSpeechLang('OK', 'de-DE')).toBe('de-DE');
  });
  it('cuts long text at sentences and loses nothing', () => {
    const text = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i}, and it ends here.`).join(' ');
    const parts: string[] = voice.splitForSpeech(text, 220, 100);
    expect(parts[0]!.length).toBeLessThanOrEqual(100);
    expect(parts.every((p) => p.length <= 220 && p.endsWith('.'))).toBe(true);
    expect(parts.join(' ')).toBe(text);
    expect(voice.splitForSpeech('x'.repeat(500), 200)).toHaveLength(3);
  });
  it('keeps the choices, and ignores nonsense', () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) };
    const p = voice.createVoicePrefs(store);
    expect([p.engine, p.rate, p.listen]).toEqual(['auto', 1, 'auto']);
    p.engine = 'browser'; p.rate = '1.25'; p.serverVoice = 'Puck';
    expect([voice.createVoicePrefs(store).engine, p.rate, p.serverVoice]).toEqual(['browser', 1.25, 'Puck']);
    m.set('mercury.voice.engine', 'x'); m.set('mercury.voice.rate', '99');
    expect([p.engine, p.rate]).toEqual(['auto', 1]);
  });
});

describe('speaker', () => {
  const browser = () => {
    const spoken: string[] = [];
    return { spoken, win: {
      speechSynthesis: { cancel() {}, getVoices: () => [{ name: 'Samantha', lang: 'en-US' }], speak: (u: { text: string; onend?: () => void }) => { spoken.push(u.text); u.onend?.(); } },
      SpeechSynthesisUtterance: class { constructor(public text: string) {} },
    } };
  };
  const clip = (over = {}) => ({ onended: null as null | (() => void), onerror: null, async play() { queueMicrotask(() => this.onended?.()); }, pause() {}, ...over });

  it('prefers the natural voice when the server has one', async () => {
    const b = browser();
    const serverSpeak = vi.fn(async () => clip());
    const onEnd = vi.fn();
    await voice.createSpeaker({ win: b.win, serverSpeak, serverReady: () => true }).speak('Hello world', { onEnd });
    expect(serverSpeak).toHaveBeenCalledOnce();
    expect(b.spoken).toEqual([]);
    expect(onEnd).toHaveBeenCalledOnce();
  });
  it('falls back to the browser when the service fails, and says so', async () => {
    const b = browser();
    const onServerError = vi.fn();
    const onEnd = vi.fn();
    await voice.createSpeaker({ win: b.win, serverSpeak: async () => { throw new Error('402'); }, serverReady: () => true, onServerError }).speak('Hello world', { onEnd });
    expect(b.spoken).toEqual(['Hello world']);
    expect(onServerError).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
  });
  it('sends nothing to the server when the user wants the voices of the device', async () => {
    const b = browser();
    const serverSpeak = vi.fn();
    await voice.createSpeaker({ win: b.win, serverSpeak, serverReady: () => true, prefs: { engine: 'browser', rate: 1 } }).speak('Hello world');
    expect(serverSpeak).not.toHaveBeenCalled();
    expect(b.spoken).toEqual(['Hello world']);
  });
  it('stays silent when it was stopped while the audio was loading', async () => {
    let deliver: (c: unknown) => void = () => {};
    const play = vi.fn();
    const onEnd = vi.fn();
    const s = voice.createSpeaker({ win: {}, serverSpeak: () => new Promise((r) => { deliver = r; }) });
    const done = s.speak('Hello world', { onEnd });
    await Promise.resolve();
    s.cancel();
    deliver(clip({ play }));
    await done;
    expect(play).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
  });
});

describe('listening', () => {
  it('shows what it understands while the user speaks and delivers the final text', () => {
    let rec: { onresult: (e: unknown) => void } | undefined;
    const got: string[] = [];
    const l = voice.createRecognitionListener({
      win: { SpeechRecognition: class { onresult = () => {}; constructor() { rec = this as never; } start() {} stop() {} } },
      onInterim: (x: string) => got.push(`~${x}`), onFinal: (x: string) => got.push(x),
    });
    l.start();
    rec!.onresult({ results: [Object.assign([{ transcript: 'open the' }], { isFinal: false })] });
    rec!.onresult({ results: [Object.assign([{ transcript: 'open the report' }], { isFinal: true })] });
    expect(got).toEqual(['~open the', 'open the report']);
  });
  it('knows which errors a recording can work around, and explains the others', () => {
    expect(['network', 'service-not-allowed', 'language-not-supported'].every(voice.recognitionNeedsServer)).toBe(true);
    expect(voice.recognitionNeedsServer('not-allowed')).toBe(false);
    const en = JSON.parse(readFileSync('locales/en.json', 'utf8')).voice;
    const de = JSON.parse(readFileSync('locales/de.json', 'utf8')).voice;
    for (const code of ['not-allowed', 'NotAllowedError', 'audio-capture', 'NotFoundError', 'no-speech', 'empty', 'insecure', 'network']) {
      const key = voice.listenErrorKey(code).split('.')[1];
      expect(en[key]).toBeTruthy();
      expect(de[key]).toBeTruthy();
    }
  });
});
