/**
 * The process that runs the speech engine (v5.21.0), started by ./engine.ts. It gets the folders as its
 * first argument, then jobs over the message channel, and answers each one. Models are loaded on first use.
 */
import { execFile } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { isOggOpus, loudness, oggOpusPackets, readWav, splitSound, type Sound } from './audio.js';
import type { EnginePaths, SpeakJob, TranscribeJob, TranscribeResult } from './engine.js';
import { sentenceChunks } from './text.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- the engine is loaded at run time and has no types here */
const paths = JSON.parse(process.argv[2] ?? '{}') as EnginePaths;
const run = promisify(execFile);
let engine: any;
let tts: any;
let stt: any;

const sherpa = (): any => (engine ??= createRequire(join(paths.modules, 'x.js'))('sherpa-onnx-node'));

function speaker(): any {
  const f = (name: string) => join(paths.tts, name);
  return (tts ??= new (sherpa().OfflineTts)({
    model: {
      supertonic: {
        durationPredictor: f('duration_predictor.int8.onnx'), textEncoder: f('text_encoder.int8.onnx'), vectorEstimator: f('vector_estimator.int8.onnx'),
        vocoder: f('vocoder.int8.onnx'), ttsJson: f('tts.json'), unicodeIndexer: f('unicode_indexer.bin'), voiceStyle: f('voice.bin'),
      },
      numThreads: paths.threads,
      provider: 'cpu',
    },
  }));
}

function listener(): any {
  const f = (name: string) => join(paths.stt, name);
  return (stt ??= new (sherpa().OfflineRecognizer)({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { whisper: { encoder: f('base-encoder.int8.onnx'), decoder: f('base-decoder.int8.onnx'), language: '', task: 'transcribe' }, tokens: f('base-tokens.txt'), numThreads: paths.threads, provider: 'cpu' },
  }));
}

function speak(job: SpeakJob): { seconds: number } {
  const voice = speaker();
  const parts: Float32Array[] = [];
  let sampleRate = 44100;
  for (const text of sentenceChunks(job.text, 400)) {
    const made = voice.generate({ text, generationConfig: new (sherpa().GenerationConfig)({ sid: job.voice, speed: 1, numSteps: 8, extra: { lang: job.lang } }) });
    sampleRate = made.sampleRate;
    if (parts.length) parts.push(new Float32Array(Math.floor(sampleRate / 8)));
    parts.push(made.samples);
  }
  const samples = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { samples.set(p, at); at += p.length; }
  if (!samples.length) throw new Error('There was nothing to say.');
  sherpa().writeWave(job.out, { samples, sampleRate });
  return { seconds: samples.length / sampleRate };
}

async function readOpus(file: Buffer): Promise<Sound> {
  const { channels, preSkip, packets } = oggOpusPackets(file);
  const { OpusDecoder } = (await import(pathToFileURL(join(paths.modules, 'opus-decoder', 'index.js')).href)) as any;
  const decoder = new OpusDecoder({ sampleRate: 48000, channels, streamCount: 1, coupledStreamCount: channels > 1 ? 1 : 0, channelMappingTable: channels > 1 ? [0, 1] : [0], preSkip });
  await decoder.ready;
  const { channelData, sampleRate } = decoder.decodeFrames(packets) as { channelData: Float32Array[]; sampleRate: number };
  decoder.free();
  const samples = new Float32Array(channelData[0]?.length ?? 0);
  for (const c of channelData) for (let i = 0; i < samples.length; i++) samples[i]! += c[i]! / channelData.length;
  return { samples, sampleRate };
}

/** WAV and Opus are read here; everything else needs ffmpeg. */
async function readSound(path: string): Promise<Sound> {
  const file = readFileSync(path);
  if (file.toString('latin1', 0, 4) === 'RIFF') return readWav(file);
  if (isOggOpus(file)) return readOpus(file);
  const wav = `${path}.16k.wav`;
  try {
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '16000', wav], { timeout: 120_000 });
    return readWav(readFileSync(wav));
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') throw new Error('Mercury can read WAV recordings and voice memos on its own. For this audio format, install ffmpeg on the computer Mercury runs on.');
    throw new Error('This audio file could not be read.');
  } finally {
    rmSync(wav, { force: true });
  }
}

async function transcribe(job: TranscribeJob): Promise<TranscribeResult> {
  const sound = await readSound(job.path);
  const texts: string[] = [];
  let lang: string | undefined;
  for (const samples of splitSound(sound)) {
    // Silence makes the recogniser invent polite sentences.
    if (samples.length < sound.sampleRate / 10 || loudness(samples) < 0.0008) continue;
    const stream = listener().createStream();
    stream.acceptWaveform({ sampleRate: sound.sampleRate, samples });
    listener().decode(stream);
    const r = listener().getResult(stream) as { text?: string; lang?: string };
    const text = (r.text ?? '').trim();
    if (text) { texts.push(text); lang ??= r.lang; }
  }
  return { text: texts.join(' ').replace(/\s+/g, ' ').trim(), lang };
}

process.on('message', (m: { id: number; op: string; job: any }) => {
  void (async () => {
    try {
      process.send?.({ id: m.id, result: m.op === 'speak' ? speak(m.job as SpeakJob) : await transcribe(m.job as TranscribeJob) });
    } catch (err) {
      process.send?.({ id: m.id, error: err instanceof Error ? err.message : String(err) });
    }
  })();
});
// The server is gone: nothing left to do.
process.on('disconnect', () => process.exit(0));
