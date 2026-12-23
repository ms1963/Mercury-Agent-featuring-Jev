/**
 * Mercury's own voice on this computer (v5.21.0): download, check, remove, and the engine behind it.
 *
 * Voice must not depend on what a language model provider offers. This engine speaks and listens
 * without any provider, account or key, and nothing said or heard leaves the computer. It is downloaded
 * once, on request, into `<dataDir>/voice`, so the npm package stays small.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { MercuryError } from '../../types/common.js';
import { VoiceEngine, type EnginePaths } from './engine.js';
import { modelUrl, packageUrl, VOICE_MANIFEST, type VoiceManifest } from './manifest.js';
import { unpackTgz } from './tar.js';

export interface LocalVoiceJob {
  state: 'downloading' | 'checking' | 'failed';
  /** Bytes finished and to do; the file being fetched. */
  done: number;
  total: number;
  file?: string;
  error?: string;
}

export interface LocalVoiceStatus {
  /** Is there an engine for this kind of computer? */
  supported: boolean;
  platform: string;
  installed: boolean;
  /** Size of the whole download. */
  bytes: number;
  job?: LocalVoiceJob;
}

export interface LocalVoiceOptions {
  manifest?: VoiceManifest;
  /** Where the files come from; any mirror works, the checksums are fixed. */
  registry?: string;
  models?: string;
  /** The program that runs the engine (tests put a stand-in here). */
  worker?: URL;
  platform?: string;
  idleMs?: number;
  /** Pause before a broken download is tried again; it doubles each time. */
  retryMs?: number;
}

const HINT = 'Download it in Settings → Voice, or with "mercury voice install".';
/** No byte for this long means the connection is dead. */
const STALL_MS = 60_000;
const ATTEMPTS = 4;

/** Alpine and other musl systems cannot load the engine, which is built for glibc. */
function thisPlatform(): string {
  const key = `${process.platform}-${process.arch}`;
  if (process.platform !== 'linux') return key;
  const header = (process.report?.getReport() as unknown as { header?: { glibcVersionRuntime?: string } } | undefined)?.header;
  return header?.glibcVersionRuntime ? key : `${key}-musl`;
}

let platformKey: string | undefined;

interface Download {
  url: string;
  bytes: number;
  hash: 'sha256' | 'sha512';
  digest: string;
  encoding: 'hex' | 'base64';
  path: string;
}

export class LocalVoice {
  readonly dir: string;
  private manifest: VoiceManifest;
  private job?: LocalVoiceJob;
  private running?: Promise<void>;
  private abort?: AbortController;
  private engine?: VoiceEngine;

  constructor(dataDir: string, private opts: LocalVoiceOptions = {}) {
    this.dir = join(dataDir, 'voice');
    this.manifest = opts.manifest ?? VOICE_MANIFEST;
  }

  private get platform(): string {
    return this.opts.platform ?? (platformKey ??= thisPlatform());
  }
  private get marker(): string {
    return join(this.dir, 'installed.json');
  }
  private get modules(): string {
    return join(this.dir, 'engine', 'node_modules');
  }
  private get paths(): EnginePaths {
    return { modules: this.modules, tts: join(this.dir, this.manifest.tts.dir), stt: join(this.dir, this.manifest.stt.dir), threads: Math.max(1, Math.min(4, cpus().length)) };
  }

  /** Is everything in place? Reads the disk each time, so an installation from the command line counts at once. */
  get installed(): boolean {
    try {
      const m = JSON.parse(readFileSync(this.marker, 'utf8')) as { id?: string; platform?: string };
      if (m.id !== this.manifest.id || m.platform !== this.platform || !existsSync(join(this.modules, this.manifest.native[this.platform]!.name))) return false;
      return [this.manifest.tts, this.manifest.stt].every((set) => set.files.every((f) => statSync(join(this.dir, set.dir, f.name)).size === f.bytes));
    } catch {
      return false;
    }
  }

  status(): LocalVoiceStatus {
    const supported = !!this.manifest.native[this.platform];
    return { supported, platform: this.platform, installed: supported && this.installed, bytes: this.downloads().reduce((n, d) => n + d.bytes, 0), ...(this.job ? { job: { ...this.job } } : {}) };
  }

  private packages() {
    const native = this.manifest.native[this.platform];
    return native ? [...this.manifest.packages, native] : [];
  }

  private downloads(): Download[] {
    const registry = this.opts.registry ?? process.env.MERCURY_VOICE_REGISTRY ?? 'https://registry.npmjs.org';
    const models = this.opts.models ?? process.env.MERCURY_VOICE_MODELS ?? 'https://huggingface.co';
    return [
      ...this.packages().map((p): Download => ({ url: packageUrl(registry, p), bytes: p.bytes, hash: 'sha512', digest: p.sha512, encoding: 'base64', path: join(this.dir, 'download', `${p.name.replace('/', '-')}-${p.version}.tgz`) })),
      ...[this.manifest.tts, this.manifest.stt].flatMap((set) => set.files.map((f): Download => ({ url: modelUrl(models, set, f.name), bytes: f.bytes, hash: 'sha256', digest: f.sha256, encoding: 'hex', path: join(this.dir, set.dir, f.name) }))),
    ];
  }

  /** Download what is missing, check it and try the engine once. A second call joins the running one. */
  install(onProgress?: (job: LocalVoiceJob) => void): Promise<void> {
    this.running ??= this.doInstall(onProgress).finally(() => (this.running = undefined));
    return this.running;
  }

  private async doInstall(onProgress?: (job: LocalVoiceJob) => void): Promise<void> {
    if (!this.manifest.native[this.platform]) throw new MercuryError(`Mercury's own voice is not available for this kind of computer (${this.platform}).`, 'voice_unsupported', 'voice');
    if (this.installed) return;
    const list = this.downloads();
    const job: LocalVoiceJob = (this.job = { state: 'downloading', done: 0, total: list.reduce((n, d) => n + d.bytes, 0) });
    const { signal } = (this.abort = new AbortController());
    const tell = () => onProgress?.({ ...job });
    try {
      for (const d of list) {
        job.file = d.path.split(/[\\/]/).pop();
        const before = job.done;
        tell();
        await this.fetchFile(d, signal, (bytes) => { job.done = before + bytes; tell(); });
        job.done = before + d.bytes;
      }
      rmSync(join(this.dir, 'engine'), { recursive: true, force: true });
      this.packages().forEach((p, i) => unpackTgz(readFileSync(list[i]!.path), join(this.modules, ...p.name.split('/'))));
      job.state = 'checking';
      job.file = undefined;
      tell();
      await this.selfTest();
      signal.throwIfAborted();
      writeFileSync(this.marker, `${JSON.stringify({ id: this.manifest.id, platform: this.platform, at: new Date().toISOString() }, null, 2)}\n`);
      rmSync(join(this.dir, 'download'), { recursive: true, force: true });
      // Leftovers of a download that was cut off with its program.
      for (const set of [this.manifest.tts, this.manifest.stt]) for (const f of readdirSync(join(this.dir, set.dir))) if (f.endsWith('.part')) rmSync(join(this.dir, set.dir, f), { force: true });
      this.job = undefined;
    } catch (err) {
      if (signal.aborted) {
        this.job = undefined;
        throw new MercuryError('The download was cancelled.', 'voice_cancelled', 'voice');
      }
      const message = err instanceof Error ? err.message : String(err);
      this.job = { ...job, state: 'failed', error: message };
      throw err instanceof MercuryError ? err : new MercuryError(message, 'voice_install', 'voice');
    } finally {
      this.abort = undefined;
    }
  }

  /** One file: kept when it is already complete and correct, resumed after a broken connection, never used unchecked. */
  private async fetchFile(d: Download, signal: AbortSignal, onBytes: (n: number) => void): Promise<void> {
    if (existsSync(d.path) && statSync(d.path).size === d.bytes && createHash(d.hash).update(readFileSync(d.path)).digest(d.encoding) === d.digest) return;
    mkdirSync(dirname(d.path), { recursive: true });
    const part = `${d.path}.${process.pid}.part`;
    const name = d.path.split(/[\\/]/).pop();
    let hash = createHash(d.hash);
    let got = 0;
    let problem = '';
    try {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        if (attempt > 1) await new Promise((r) => setTimeout(r, (this.opts.retryMs ?? 2000) * 2 ** (attempt - 2)));
        signal.throwIfAborted();
        const stall = new AbortController();
        const timer = setTimeout(() => stall.abort(new Error('the connection stopped answering')), STALL_MS);
        try {
          const res = await fetch(d.url, { headers: got ? { range: `bytes=${got}-` } : {}, signal: AbortSignal.any([signal, stall.signal]) });
          if (!res.ok || !res.body) {
            await res.body?.cancel();
            throw new Error(`the server answered ${res.status}`);
          }
          if (got && res.status !== 206) { got = 0; hash = createHash(d.hash); }
          const out = await open(part, got ? 'a' : 'w');
          try {
            for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
              timer.refresh();
              if (got + chunk.length > d.bytes) throw new Error('the file is larger than expected');
              await out.appendFile(chunk);
              hash.update(chunk);
              onBytes((got += chunk.length));
            }
          } finally {
            await out.close();
          }
          if (got < d.bytes) throw new Error('the connection ended too early');
          if (hash.digest(d.encoding) === d.digest) return renameSync(part, d.path);
          got = 0;
          hash = createHash(d.hash);
          throw new Error('the checksum does not match');
        } catch (err) {
          signal.throwIfAborted();
          const cause = (err as { cause?: { code?: string; message?: string } }).cause;
          problem = [(err as Error).message, cause?.code ?? cause?.message].filter(Boolean).join(': ');
          if ((err as { code?: string }).code === 'ENOSPC') throw new MercuryError('There is not enough free disk space for the voice.', 'voice_install', 'voice');
        } finally {
          clearTimeout(timer);
        }
      }
    } finally {
      rmSync(part, { force: true });
    }
    throw new MercuryError(`Could not download ${name} from ${new URL(d.url).host}: ${problem}. Files already downloaded are kept; try again.`, 'voice_install', 'voice');
  }

  /** Speak a sentence and listen to it: "installed" means that both really work on this computer. */
  private async selfTest(): Promise<void> {
    const wav = join(this.dir, 'download', 'test.wav');
    mkdirSync(dirname(wav), { recursive: true });
    this.engine?.close();
    this.engine = undefined;
    const engine = this.open();
    await engine.speak({ text: 'Good morning, this is a test.', lang: 'en', voice: 0, out: wav });
    const heard = await engine.transcribe({ path: wav });
    if (!/morning|test/i.test(heard.text)) throw new MercuryError(`The voice was downloaded, but the test on this computer failed (understood: "${heard.text.slice(0, 80)}").`, 'voice_install', 'voice');
  }

  private open(): VoiceEngine {
    return (this.engine ??= new VoiceEngine(this.paths, { worker: this.opts.worker, idleMs: this.opts.idleMs }));
  }

  /** The engine for speaking and listening; explains how to get it when it is not there. */
  use(): VoiceEngine {
    const s = this.status();
    if (!s.supported) throw new MercuryError(`Mercury's own voice is not available for this kind of computer (${s.platform}).`, 'voice_unsupported', 'voice');
    if (!s.installed) throw new MercuryError(`Mercury's own voice is not installed. ${HINT}`, 'voice_not_installed', 'voice');
    return this.open();
  }

  /** Stop a running download, unload the engine and delete all files. */
  async remove(): Promise<void> {
    this.abort?.abort();
    await this.running?.catch(() => undefined);
    this.close();
    this.job = undefined;
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  close(): void {
    this.engine?.close();
    this.engine = undefined;
  }
}
