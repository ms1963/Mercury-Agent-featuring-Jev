/**
 * What Mercury's own voice is made of (v5.21.0): the speech engine from the npm registry and two
 * models from Hugging Face. Every file is pinned by size and checksum, so a mirror can serve them but
 * nobody can swap them.
 *
 * Engine: sherpa-onnx (Apache-2.0). It speaks with Supertonic 3 (31 languages, ten voices) and listens
 * with Whisper base (finds out the language itself). opus-decoder (MIT) reads the voice memos of
 * Telegram and Discord when ffmpeg is not installed.
 */
import type { VoiceInfo } from '../ports.js';

/** One npm package to unpack next to the others. `sha512` is the registry's integrity value. */
export interface EnginePackage {
  name: string;
  version: string;
  sha512: string;
  /** Size of the archive to download, for the progress display. */
  bytes: number;
}

export interface ModelFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface ModelSet {
  /** Folder below `<dataDir>/voice`. */
  dir: string;
  /** Hugging Face repository. */
  repo: string;
  files: ModelFile[];
}

export interface VoiceManifest {
  /** Changes whenever the pinned files change; an installation of another id counts as outdated. */
  id: string;
  /** Packages for every computer. */
  packages: EnginePackage[];
  /** The native part, one package per `<platform>-<arch>`. */
  native: Record<string, EnginePackage>;
  tts: ModelSet;
  stt: ModelSet;
}

const V = '2.0.4';

export const VOICE_MANIFEST: VoiceManifest = {
  id: 'sherpa-2.0.4+supertonic-3+whisper-base',
  packages: [
    { name: 'sherpa-onnx-node', version: V, bytes: 15399, sha512: 'VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA==' },
    { name: 'opus-decoder', version: '0.7.12', bytes: 142208, sha512: '6zpHFDi/MhYvMwyYiuJPqJ2lcRkfm7wHblSvT3lUtx/kLvHkunoe/rhTn1dLKxqVGLeQj3gQi7CnR0N2p3RuOg==' },
    { name: '@wasm-audio-decoders/common', version: '9.0.7', bytes: 18889, sha512: 'WRaUuWSKV7pkttBygml/a6dIEpatq2nnZGFIoPTc5yPLkxL6Wk4YaslPM98OPQvWacvNZ+Py9xROGDtrFBDzag==' },
    { name: '@eshaz/web-worker', version: '1.2.2', bytes: 9172, sha512: 'WxXiHFmD9u/owrzempiDlBB1ZYqiLnm9s6aPc8AlFQalq2tKmqdmMr9GXOupDgzXtqnBipj8Un0gkIm7Sjf8mw==' },
    { name: 'simple-yenc', version: '1.0.4', bytes: 8276, sha512: '5gvxpSd79e9a3V4QDYUqnqxeD4HGlhCakVpb6gMnDD7lexJggSBJRBO5h52y/iJrdXRilX9UCuDaIJhSWm5OWw==' },
  ],
  native: {
    'darwin-arm64': { name: 'sherpa-onnx-darwin-arm64', version: V, bytes: 10822267, sha512: 's4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q==' },
    'darwin-x64': { name: 'sherpa-onnx-darwin-x64', version: V, bytes: 12045255, sha512: '5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q==' },
    'linux-x64': { name: 'sherpa-onnx-linux-x64', version: V, bytes: 11957555, sha512: 'jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ==' },
    'linux-arm64': { name: 'sherpa-onnx-linux-arm64', version: V, bytes: 14753238, sha512: 'iou2bxfwlEhQ+mx5D44dBL3RtpkZGdPmpFUrNEy2wORZRVJHZKSI4o+GyafWw/IkCpRF9eCGGZtFM0K1Nx6eMA==' },
    'win32-x64': { name: 'sherpa-onnx-win-x64', version: V, bytes: 9321134, sha512: 'Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g==' },
    'win32-arm64': { name: 'sherpa-onnx-win-arm64', version: V, bytes: 8901508, sha512: 'kYLuNMj2Gl+smZhqwrxeVa1t+TyM4Q/flcQ05aAWgt9xZp82augzRZCOozrROZ+Ez/z4teI1d92KmNp5tB/lww==' },
  },
  tts: {
    dir: 'supertonic-3',
    repo: 'csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11',
    files: [
      { name: 'duration_predictor.int8.onnx', bytes: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
      { name: 'text_encoder.int8.onnx', bytes: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
      { name: 'vector_estimator.int8.onnx', bytes: 78400833, sha256: '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd' },
      { name: 'vocoder.int8.onnx', bytes: 25991073, sha256: 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152' },
      { name: 'tts.json', bytes: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
      { name: 'unicode_indexer.bin', bytes: 262144, sha256: '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30' },
      { name: 'voice.bin', bytes: 517168, sha256: '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8' },
    ],
  },
  stt: {
    dir: 'whisper-base',
    repo: 'csukuangfj/sherpa-onnx-whisper-base',
    files: [
      { name: 'base-encoder.int8.onnx', bytes: 29120534, sha256: '0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11' },
      { name: 'base-decoder.int8.onnx', bytes: 130672026, sha256: '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d' },
      { name: 'base-tokens.txt', bytes: 816730, sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126' },
    ],
  },
};

/** The ten voices, in the order of the model's speaker numbers. */
export const LOCAL_VOICES: VoiceInfo[] = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'].map((id) => ({ id }));

/** The archive of a package on the npm registry (scoped names drop the scope in the file name). */
export const packageUrl = (registry: string, p: Pick<EnginePackage, 'name' | 'version'>): string =>
  `${registry.replace(/\/+$/, '')}/${p.name}/-/${p.name.split('/').pop()}-${p.version}.tgz`;

export const modelUrl = (host: string, set: ModelSet, file: string): string => `${host.replace(/\/+$/, '')}/${set.repo}/resolve/main/${file}`;
