/**
 * v5.21.0: Mercury's own voice. Speaking and listening must work with every language model provider and
 * with none. A provider's speech service may be used when there is one; it is never needed.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigSchema, LocalVoice, resolveVoicePreset, VOICE_MANIFEST, VoiceService, type LocalVoiceJob, type LocalVoiceOptions } from '@mercury/core';
import { createServer } from '@mercury/server';
import * as cli from '../packages/cli/src/commands.js';
import { isOggOpus, oggOpusPackets, readWav, splitSound } from '../packages/core/src/voice/local/audio.js';
import { unpackTgz } from '../packages/core/src/voice/local/tar.js';
import { detectLanguage, modelLanguage, sentenceChunks, speakable, spokenText } from '../packages/core/src/voice/local/text.js';
// @ts-expect-error browser module without types
import * as ui from '../packages/server/public/js/voice.js';
import { makeMercury, tempDir } from './helpers.js';
import { downloadServer, fakeVoice, fakeWorker, PLATFORM, placeVoice, tgz } from './voice-local-kit.js';

const fake = fakeVoice();
const worker = fakeWorker(tempDir('mercury-voice-worker-'));
const base: LocalVoiceOptions = { manifest: fake.manifest, platform: PLATFORM, worker, registry: 'http://127.0.0.1:9', models: 'http://127.0.0.1:9', retryMs: 5 };
const provider = (name: string, type: string, extra: object = {}) => ({ llm: { providers: { [name]: { type, ...extra } } } });
const open: { close(): void }[] = [];
afterEach(() => { for (const v of open.splice(0)) v.close(); vi.unstubAllGlobals(); });

function service(over: Record<string, unknown> = {}, installed = true, opts: LocalVoiceOptions = {}) {
  const dataDir = tempDir('mercury-voice-');
  if (installed) placeVoice(dataDir, fake);
  const v = new VoiceService(ConfigSchema.parse({ dataDir, ...over }), { local: { ...base, ...opts } });
  open.push(v);
  return { v, dataDir };
}
const saidIn = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as { text: string; lang: string; voice: number; env: string[]; pid: number };

describe('voice works with every provider', () => {
  beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); vi.stubEnv('OPENROUTER_API_KEY', ''); });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['no provider at all', {}],
    ['only Anthropic', provider('anthropic', 'anthropic', { apiKey: ['sk', 'ant', 'x'].join('-') })],
    ['only Ollama', provider('ollama', 'openai-compatible', { baseUrl: 'http://127.0.0.1:11434/v1' })],
    ['only another cloud', provider('groq', 'openai-compatible', { baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'x' })],
  ])('%s: speaks and listens on this computer, without any request to the internet', async (_name, over) => {
    const net = vi.fn();
    vi.stubGlobal('fetch', net);
    const { v } = service(over);
    const d = v.describe();
    expect([d.tts.ready, d.tts.provider, d.stt.ready, d.stt.provider, d.stt.wav]).toEqual([true, 'local', true, 'local', true]);
    expect(d.tts.voices).toHaveLength(10);
    const said = await v.speak('Guten Morgen, das ist ein Test und er ist kurz.', 'M2');
    expect(said.mime).toBe('audio/wav');
    expect(saidIn(said.path)).toMatchObject({ lang: 'de', voice: 6 });
    expect(await v.transcribe(said.path)).toBe('Guten Morgen, das ist ein Test und er ist kurz.');
    expect(net).not.toHaveBeenCalled();
  });

  it('uses the speech service of a provider that has one', () => {
    const { v } = service(provider('openrouter', 'openai-compatible', { baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'x' }));
    expect([v.ttsProvider, v.sttProvider]).toEqual(['openrouter', 'openrouter']);
    vi.stubEnv('OPENAI_API_KEY', 'x');
    expect([v.ttsProvider, v.sttProvider]).toEqual(['openai', 'openai']);
  });

  it('steps in when that service fails, and says why without giving away the key', async () => {
    const secret = `sk-or-v1-${'a1b2c3d4'.repeat(8)}`;
    vi.stubGlobal('fetch', async () => { throw new Error(`402 no credit for ${secret}`); });
    const { v, dataDir } = service(provider('openrouter', 'openai-compatible', { baseUrl: 'https://openrouter.ai/api/v1', apiKey: secret }));
    expect(saidIn((await v.speak('The answer is ready.')).path).text).toBe('The answer is ready.');
    const memo = join(dataDir, 'memo.wav');
    writeFileSync(memo, 'x');
    expect(await v.transcribe(memo)).toBe('heard here');
    const d = v.describe();
    expect(d.tts).toMatchObject({ provider: 'openrouter', problem: expect.stringContaining('402') as string });
    expect(JSON.stringify(d)).not.toContain(secret);
  });

  it('shows the error of the service when the own voice is not there', async () => {
    vi.stubGlobal('fetch', async () => new Response('no credit', { status: 402 }));
    const { v } = service(provider('openrouter', 'openai-compatible', { baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'x' }), false);
    await expect(v.speak('Hello')).rejects.toThrow(/402/);
  });

  it('"local" never goes to a provider, not even when the engine fails', async () => {
    const net = vi.fn();
    vi.stubGlobal('fetch', net);
    vi.stubEnv('OPENAI_API_KEY', 'x');
    const configured = service({ voice: { stt: { provider: 'local' }, tts: { provider: 'local' } } }).v;
    await expect(configured.speak('error')).rejects.toThrow('the engine says no');
    const missing = service({}, false).v;
    await expect(missing.speak('Hello', undefined, 'local')).rejects.toMatchObject({ code: 'voice_not_installed', message: expect.stringContaining('mercury voice install') as string });
    await expect(missing.transcribe('/nowhere.wav', 'audio/wav', 'local')).rejects.toMatchObject({ code: 'voice_not_installed' });
    expect(net).not.toHaveBeenCalled();
  });

  it('refuses what it cannot say instead of making noise', async () => {
    const { v } = service();
    await expect(v.speak('你好，世界，今天天气很好')).rejects.toMatchObject({ code: 'voice_language' });
    await expect(v.speak('🎉')).rejects.toMatchObject({ code: 'voice_nothing_to_say' });
  });

  it('is a preset, and the default is "auto"', () => {
    expect(ConfigSchema.parse({}).voice).toMatchObject({ stt: { provider: 'auto' }, tts: { provider: 'auto' } });
    expect([resolveVoicePreset('stt', 'local').provider, resolveVoicePreset('tts', 'auto').provider]).toEqual(['local', 'auto']);
  });
});

describe('the engine process', () => {
  const engineOf = (opts: LocalVoiceOptions = {}) => { const { v, dataDir } = service({}, true, opts); return { engine: v.local.use(), v, out: join(dataDir, 'o.wav') }; };
  const job = (text: string, out: string) => ({ text, lang: 'en', voice: 0, out });

  it('gets no secrets of the server', async () => {
    vi.stubEnv('SOME_API_KEY', 'x');
    const { engine, out } = engineOf();
    await engine.speak(job('hello', out));
    vi.unstubAllEnvs();
    expect(saidIn(out).env).not.toContain('SOME_API_KEY');
  });
  it('a crash is a readable error, and the next sentence works again', async () => {
    const { engine, out } = engineOf();
    await expect(engine.speak(job('crash', out))).rejects.toThrow(/voice engine stopped \(code 134\).*boom/);
    await engine.speak(job('again', out));
    expect(saidIn(out).text).toBe('again');
  });
  it('is kept for the next sentence and ends when it is not needed', async () => {
    const { engine, out } = engineOf({ idleMs: 150 });
    await engine.speak(job('one', out));
    const { pid } = saidIn(out);
    await engine.speak(job('two', out));
    expect(saidIn(out).pid).toBe(pid);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 5000 });
  });
});

describe('download', () => {
  const setup = async (special?: Parameters<typeof downloadServer>[1], opts: LocalVoiceOptions = {}) => {
    const server = await downloadServer(fake.files, special);
    const dataDir = tempDir('mercury-voice-');
    const local = new LocalVoice(dataDir, { ...base, registry: `${server.url}/`, models: server.url, ...opts });
    open.push(local, { close: () => void server.close() });
    return { local, server, dataDir };
  };

  it('fetches, checks and tries everything, shows progress, and cleans up', async () => {
    const { local, server } = await setup();
    const steps: LocalVoiceJob[] = [];
    expect(local.status()).toMatchObject({ supported: true, installed: false });
    await Promise.all([local.install((j) => steps.push(j)), local.install()]);
    expect(local.status()).toMatchObject({ installed: true });
    expect(local.status().job).toBeUndefined();
    expect(server.seen).toHaveLength(4); // two calls, one download
    expect(steps.at(-1)).toMatchObject({ state: 'checking', done: local.status().bytes, total: local.status().bytes });
    expect(readdirSync(local.dir).sort()).toEqual(['engine', 'installed.json', 'listen', 'speak']);
    expect(existsSync(join(local.dir, 'engine', 'node_modules', '@scope', 'engine', 'index.js'))).toBe(true);
    await local.install();
    expect(server.seen).toHaveLength(4);
  });
  it.each([['goes on where it stopped', true], ['starts again when the server cannot do that', false]])('after a broken connection it %s', async (_n, ranges) => {
    let cut = false;
    const { local, server } = await setup((req, res, body) => {
      if (!req.url!.endsWith('.onnx')) return false;
      if (!cut) { cut = true; res.writeHead(200, { 'content-length': String(body!.length) }); res.write(body!.subarray(0, 60_000), () => setTimeout(() => res.destroy(), 50)); return true; }
      if (ranges) return false;
      res.writeHead(200).end(body);
      return true;
    });
    await local.install();
    expect(local.installed).toBe(true);
    const asked = server.seen.filter((s) => s.url.endsWith('.onnx'));
    expect(asked).toHaveLength(2);
    expect(asked[1]!.range).toMatch(/^bytes=[1-9]\d*-$/);
  });
  it('never uses a file with the wrong content', async () => {
    const { local, server } = await setup((req, res, body) => { if (!req.url!.endsWith('.onnx')) return false; res.writeHead(200).end(Buffer.alloc(body!.length, 'x')); return true; });
    await expect(local.install()).rejects.toMatchObject({ code: 'voice_install', message: expect.stringContaining('the checksum does not match') as string });
    expect(server.seen.filter((s) => s.url.endsWith('.onnx'))).toHaveLength(4);
    expect(local.status()).toMatchObject({ installed: false, job: { state: 'failed' } });
    expect(readdirSync(join(local.dir, 'speak'))).toEqual([]);
  });
  it('stops at a file that is larger than announced, and names the answer of the server', async () => {
    const big = await setup((req, res, body) => { if (!req.url!.endsWith('.onnx')) return false; res.writeHead(200).end(Buffer.concat([body!, body!])); return true; });
    await expect(big.local.install()).rejects.toThrow('larger than expected');
    const gone = await setup((_req, res) => { res.writeHead(503).end(); return true; });
    await expect(gone.local.install()).rejects.toThrow('the server answered 503');
  });
  it('a failed try-out is not an installation', async () => {
    const dumb = tempDir('mercury-voice-worker-');
    writeFileSync(join(dumb, 'w.mjs'), "process.on('message', ({ id, op }) => process.send({ id, result: op === 'speak' ? { seconds: 1 } : { text: 'mumble' } }));");
    const { local } = await setup(undefined, { worker: new URL(`file://${join(dumb, 'w.mjs')}`) });
    await expect(local.install()).rejects.toThrow(/test on this computer failed.*mumble/);
    expect(local.installed).toBe(false);
  });
  it('removing it cancels a running download and leaves nothing behind', async () => {
    const { local } = await setup((req, res, body) => { if (!req.url!.endsWith('.onnx')) return false; res.writeHead(200); res.write(body!.subarray(0, 1000)); return true; });
    const result = expect(local.install()).rejects.toMatchObject({ code: 'voice_cancelled' });
    await vi.waitFor(() => expect(local.status().job?.file).toBe('voice.onnx'));
    await local.remove();
    await result;
    expect(existsSync(local.dir)).toBe(false);
    expect(local.status()).toMatchObject({ installed: false });
    expect(local.status().job).toBeUndefined();
  });
  it('an unknown kind of computer gets an explanation, not a download', async () => {
    const { local, server } = await setup(undefined, { platform: 'plan9-mips' });
    expect(local.status().supported).toBe(false);
    await expect(local.install()).rejects.toMatchObject({ code: 'voice_unsupported' });
    expect(server.seen).toEqual([]);
  });
  it('an installation of an older version counts as missing', () => {
    const { v } = service({}, true, { manifest: { ...fake.manifest, id: 'test-2' } });
    expect(v.local.installed).toBe(false);
  });
  it('covers the usual computers, and pins every file', () => {
    expect(Object.keys(VOICE_MANIFEST.native).sort()).toEqual(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64']);
    for (const p of [...VOICE_MANIFEST.packages, ...Object.values(VOICE_MANIFEST.native)]) expect(Buffer.from(p.sha512, 'base64')).toHaveLength(64);
    for (const f of [...VOICE_MANIFEST.tts.files, ...VOICE_MANIFEST.stt.files]) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('archives', () => {
  it('writes plain files below the target and nothing else', () => {
    const outer = tempDir('mercury-voice-');
    const target = join(outer, 'in');
    const written = unpackTgz(tgz([
      { name: 'package/lib/a.js', data: 'a' }, { name: 'package/../../up.txt', data: 'x' }, { name: 'package//etc/abs.txt', data: 'x' },
      { name: 'package/C:/w.txt', data: 'x' }, { name: 'package/link', type: '2' }, { name: 'package/b.js', data: 'bb' },
    ]), target);
    expect(written.every((p) => p.startsWith(target))).toBe(true);
    expect(written).toEqual(expect.arrayContaining([join(target, 'lib', 'a.js'), join(target, 'b.js')]));
    expect(existsSync(join(outer, 'up.txt'))).toBe(false);
    expect(existsSync(join(target, 'link'))).toBe(false);
  });
});

describe('recordings', () => {
  const wav = (samples: number[], { channels = 1, bits = 16, rate = 16000 } = {}) => {
    const head = Buffer.alloc(44);
    const data = Buffer.alloc(samples.length * (bits / 8));
    samples.forEach((s, i) => (bits === 16 ? data.writeInt16LE(s, i * 2) : data.writeUInt8(s, i)));
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20);
    head.writeUInt16LE(channels, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE((rate * channels * bits) / 8, 28); head.writeUInt16LE((channels * bits) / 8, 32); head.writeUInt16LE(bits, 34);
    head.write('data', 36); head.writeUInt32LE(data.length, 40);
    return Buffer.concat([head, data]);
  };
  it('reads WAV and mixes stereo into one channel', () => {
    expect([...readWav(wav([16384, -16384, 0])).samples]).toEqual([0.5, -0.5, 0]);
    expect([...readWav(wav([16384, 0, 8192, 8192], { channels: 2 })).samples]).toEqual([0.25, 0.25]);
    expect([...readWav(wav([128, 192], { bits: 8, rate: 8000 })).samples]).toEqual([0, 0.5]);
    expect(() => readWav(Buffer.from('RIFF....WAVE'))).toThrow('holds no sound');
    expect(() => readWav(Buffer.from('nonsense, but long enough'))).toThrow('not a WAV file');
  });
  it('reads what the browser records', async () => {
    const blob: Blob = ui.encodeWav(Float32Array.from([0, 0.5, -1, 2]), 16000);
    const { samples, sampleRate } = readWav(Buffer.from(await blob.arrayBuffer()));
    expect(sampleRate).toBe(16000);
    expect([...samples].map((s) => Math.round(s * 100) / 100)).toEqual([0, 0.5, -1, 1]);
  });
  it('takes the packets out of a voice memo', () => {
    const page = (packets: Buffer[]) => { const h = Buffer.alloc(27); h.write('OggS'); h[26] = packets.length; return Buffer.concat([h, Buffer.from(packets.map((p) => p.length)), ...packets]); };
    const head = Buffer.alloc(19);
    head.write('OpusHead'); head[8] = 1; head[9] = 1; head.writeUInt16LE(312, 10);
    const file = Buffer.concat([page([head]), page([Buffer.from('OpusTags')]), page([Buffer.from([1, 2]), Buffer.from([3])])]);
    expect(isOggOpus(file)).toBe(true);
    const { channels, preSkip, packets } = oggOpusPackets(file);
    expect([channels, preSkip, packets.map((p) => [...p])]).toEqual([1, 312, [[1, 2], [3]]]);
  });
  it('cuts long recordings in a quiet moment and loses nothing', () => {
    const samples = new Float32Array(70 * 100).fill(0.5);
    samples.fill(0, 2500, 2520);
    const parts = splitSound({ samples, sampleRate: 100 });
    expect(parts.reduce((n, p) => n + p.length, 0)).toBe(7000);
    expect(parts.every((p) => p.length <= 2800)).toBe(true);
    expect(parts[0]!.length).toBeGreaterThanOrEqual(2500);
    expect(parts[0]!.length).toBeLessThanOrEqual(2520);
  });
});

describe('text for the ear', () => {
  it.each([
    ['The build is done and the tests are green.', 'de', 'en'], ['Der Build ist fertig und die Tests sind grün.', 'en', 'de'], ['Le projet est terminé et les tests sont bons.', 'en', 'fr'],
    ['El proyecto está listo y las pruebas son buenas.', 'en', 'es'], ['Проект готов, и все тесты прошли.', 'en', 'ru'], ['これはテストです。', 'en', 'ja'], ['OK', 'de', 'de'], ['OK', undefined, 'en'], ['你好，世界', 'de', 'na'],
  ])('%s', (text, hint, lang) => expect(detectLanguage(text, hint)).toBe(lang));
  it('only passes language codes the model knows, because it dies on others', () => {
    expect(['de-AT', 'EN_us', 'zh', 'xx', '', undefined].map(modelLanguage)).toEqual(['de', 'en', 'na', 'na', 'na', 'na']);
  });
  it.each([
    ['de', 'Es sind 1.250 Stück für 1.250,75 € am 23.12.2026 um 14:30 Uhr.', 'Es sind eintausendzweihundertfünfzig Stück für eintausendzweihundertfünfzig Euro fünfundsiebzig am dreiundzwanzigsten Dezember zweitausendsechsundzwanzig um vierzehn Uhr dreißig.'],
    ['de', '347 Leute, 1 Termin, 1 neue Datei, Punkt 1 ist wichtig', 'dreihundertsiebenundvierzig Leute, ein Termin, eine neue Datei, Punkt eins ist wichtig'],
    ['de', '1.000.000 Euro, 2 Mio. €, 12,00 €, 1 €', 'eine Million Euro, zwei Millionen Euro, zwölf Euro, ein Euro'],
    ['en', '$1,250.75 on December 23, 2026 at 2:30 pm, 9:00, 14:30', "one thousand two hundred fifty dollars and seventy-five cents on December twenty-third, twenty twenty-six at two thirty pm, nine o'clock, fourteen thirty"],
    ['en', '1st, 23rd; $5 million, £3.01, $0.99', 'first, twenty-third; five million dollars, three pounds and one pence, ninety-nine cents'],
    ['en', 'Version 5.21.0, 3.14, 20 %, 1,000,000', 'Version five point twenty-one point zero, three point one four, twenty percent, one million'],
    ['fr', 'Il y a 1250 personnes, 12 €', 'Il y a 1250 personnes, 12 euros'],
  ])('%s: %s', (lang, text, said) => expect(spokenText(text, lang)).toBe(said));
  it('leaves out what is only made for the eye', () => {
    expect(spokenText('## Plan\n- **one** `two` [three](https://x.y) 🎉\n```js\ncode\n```', 'en').replace(/\s+/g, ' ')).toBe('Plan one two three');
    expect([speakable('🎉 ---'), speakable('a')]).toEqual([false, true]);
  });
  it('cuts at sentences, never above the limit, and loses no word', () => {
    const text = `${'This is a sentence, and it has a comma. '.repeat(20)}${'word '.repeat(60)}`;
    const parts = sentenceChunks(text, 100);
    expect(parts.every((p) => p.length <= 100)).toBe(true);
    expect(parts.join(' ').match(/\w+/g)).toEqual(text.match(/\w+/g));
    expect(sentenceChunks('First line\nSecond line', 100)).toEqual(['First line. Second line']);
  });
});

describe('in the browser', () => {
  const server = { tts: { ready: true, provider: 'openrouter' }, stt: { ready: false, provider: 'openai' }, local: { installed: true } };
  it('keeps the choice "local" and asks the server for exactly that', () => {
    const m = new Map<string, string>();
    const p = ui.createVoicePrefs({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
    p.engine = 'local'; p.listen = 'local'; p.localVoice = 'M1'; p.serverVoice = 'Puck';
    expect([p.engine, p.listen]).toEqual(['local', 'local']);
    expect(ui.speechRequest('Hi', p, server)).toEqual({ text: 'Hi', voice: 'M1', provider: 'local' });
    p.engine = 'auto';
    expect(ui.speechRequest('Hi', p, server)).toEqual({ text: 'Hi', voice: 'Puck' });
    expect(ui.speechRequest('Hi', p, { tts: { provider: 'local' } })).toMatchObject({ provider: 'local' });
  });
  it('knows who does the work and whether it can', () => {
    expect([ui.isLocalVoice('local'), ui.isLocalVoice('auto', { provider: 'local' }), ui.isLocalVoice('browser', { provider: 'local' }), ui.isLocalVoice('auto', { provider: 'openai' })]).toEqual([true, true, false, false]);
    expect([ui.serverCan('stt', 'local', server), ui.serverCan('stt', 'auto', server), ui.serverCan('tts', 'auto', server), ui.serverCan('tts', 'local', undefined)]).toEqual([true, false, true, false]);
  });
  it('"local" speaks through the server when it is installed, else with the voices of the device', async () => {
    const run = async (ready: boolean) => {
      const spoken: string[] = [];
      const win = { speechSynthesis: { cancel() {}, getVoices: () => [{ name: 'S', lang: 'en-US' }], speak: (u: { text: string; onend?: () => void }) => { spoken.push(u.text); u.onend?.(); } }, SpeechSynthesisUtterance: class { constructor(public text: string) {} } };
      const serverSpeak = vi.fn(async () => {
        const audio = { onended: null as null | (() => void), async play() { queueMicrotask(() => audio.onended?.()); }, pause() {} };
        return audio;
      });
      await ui.createSpeaker({ win, serverSpeak, serverReady: () => ready, prefs: { engine: 'local', rate: 1 } }).speak('Hello world');
      return [serverSpeak.mock.calls.length, spoken.length];
    };
    expect([await run(true), await run(false)]).toEqual([[1, 0], [0, 1]]);
  });
  it('sends the recording unchanged when the browser cannot convert it', async () => {
    const recording = new Blob(['x']);
    expect(await ui.toWav(recording, {})).toBe(recording);
    expect(await ui.toWav(recording, { OfflineAudioContext: class { constructor() { throw new Error('no'); } } })).toBe(recording);
  });
});

describe('Web API and command line', () => {
  const PASSWORD = 'voice-pass-123';
  let m: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  let server: Awaited<ReturnType<typeof downloadServer>>;
  // The first account is the administrator, everyone after that is a normal user.
  const register = async (username: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username, password: PASSWORD } });
    return { authorization: `Bearer ${r.json().token as string}` };
  };
  let admin: Record<string, string>;
  let user: Record<string, string>;

  beforeAll(async () => {
    vi.stubEnv('OPENAI_API_KEY', ''); vi.stubEnv('OPENROUTER_API_KEY', '');
    server = await downloadServer(fake.files);
    m = await makeMercury({ llm: { providers: {} } });
    (m.m.voice as { local: LocalVoice }).local = new LocalVoice(m.dir, { ...base, registry: server.url, models: server.url });
    app = await createServer(m.m);
    admin = await register('chief');
    user = await register('guest');
  });
  afterAll(async () => { await app.close(); await m.close(); await server.close(); vi.unstubAllEnvs(); });
  const options = async () => (await app.inject({ method: 'GET', url: '/api/voice/options', headers: user })).json() as { tts: { ready: boolean; provider: string }; local: { installed: boolean; supported: boolean; job?: unknown } };

  it('only an administrator downloads or removes it', async () => {
    for (const method of ['POST', 'DELETE'] as const) {
      expect((await app.inject({ method, url: '/api/voice/local', headers: user })).statusCode).toBe(403);
      expect((await app.inject({ method, url: '/api/voice/local' })).statusCode).toBe(401);
    }
    expect(await options()).toMatchObject({ tts: { ready: false }, local: { installed: false, supported: true } });
  });
  it('downloads in the background; then everyone can speak and listen, without a provider', async () => {
    const missing = await app.inject({ method: 'POST', url: '/api/voice/speak', headers: user, payload: { text: 'Hi', provider: 'local' } });
    expect([missing.statusCode, missing.body]).toEqual([400, expect.stringContaining('not installed')]);
    expect((await app.inject({ method: 'POST', url: '/api/voice/local', headers: admin })).statusCode).toBe(200);
    await vi.waitFor(async () => expect(await options()).toMatchObject({ tts: { ready: true, provider: 'local' }, local: { installed: true } }), { timeout: 10_000 });
    const said = await app.inject({ method: 'POST', url: '/api/voice/speak', headers: user, payload: { text: 'Good evening', voice: 'F2' } });
    expect([said.statusCode, said.headers['content-type']]).toEqual([200, 'audio/wav']);
    expect(JSON.parse(said.body)).toMatchObject({ text: 'Good evening', voice: 1 });
    const heard = await app.inject({ method: 'POST', url: '/api/voice/transcribe?provider=local', headers: { ...user, 'content-type': 'audio/wav' }, payload: Buffer.from('sound') });
    expect(heard.json()).toMatchObject({ text: 'heard here' });
    expect(m.m.db.all<{ action: string }>("SELECT action FROM audit WHERE action LIKE 'voice.%' ORDER BY seq").map((r) => r.action)).toEqual(['voice.install']);
  });
  it('"mercury voice" shows, removes and installs it', async () => {
    const lines: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const run = async (sub: string) => { lines.length = 0; await cli.voiceCmd(m.m, { _: ['voice', sub], flags: {} } as never); return lines.join('\n'); };
    try {
      expect(await run('status')).toMatch(/Speaks with: +local \(Mercury's own voice.*\n.*local.*\nOwn voice: +installed/);
      expect(await run('remove')).toContain('removed');
      expect(await run('status')).toMatch(/not set up[\s\S]*mercury voice install/);
      expect(await run('install')).toContain('without any provider');
      expect(await run('install')).toContain('already installed');
    } finally { log.mockRestore(); err.mockRestore(); }
  });
});
