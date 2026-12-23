/**
 * Runs the speech engine in a process of its own (v5.21.0). The engine is native code that ends its
 * process on some errors, so it must never run inside the server. The process starts on the first use,
 * does one job after the other, and ends when it was not needed for a while (it holds about 1 GB).
 * It gets no environment variables of the server except the few a program needs to start.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { MercuryError } from '../../types/common.js';

export interface EnginePaths {
  modules: string;
  tts: string;
  stt: string;
  threads: number;
}

export interface SpeakJob {
  text: string;
  /** Language code of the model, or `na` for "any other language". */
  lang: string;
  /** Speaker number, 0 to 9. */
  voice: number;
  out: string;
}

export interface TranscribeJob {
  path: string;
}

export interface TranscribeResult {
  text: string;
  /** What the engine took the language for, e.g. `de`. */
  lang?: string;
}

const PASS_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'SYSTEMROOT', 'WINDIR'];
const JOB_MS = 300_000;

export class VoiceEngine {
  private child?: ChildProcess;
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private idle?: NodeJS.Timeout;
  private seq = 0;

  constructor(private paths: EnginePaths, private opts: { worker?: URL; idleMs?: number } = {}) {}

  speak(job: SpeakJob): Promise<{ seconds: number }> {
    return this.enqueue('speak', job);
  }

  transcribe(job: TranscribeJob): Promise<TranscribeResult> {
    return this.enqueue('transcribe', job);
  }

  close(): void {
    clearTimeout(this.idle);
    this.child?.kill('SIGKILL');
    this.child = undefined;
  }

  private enqueue<T>(op: string, job: object): Promise<T> {
    this.waiting++;
    clearTimeout(this.idle);
    const result = this.queue.then(() => this.run<T>(op, job)).finally(() => {
      if (--this.waiting === 0) this.idle = setTimeout(() => this.close(), this.opts.idleMs ?? 300_000).unref();
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private start(): ChildProcess {
    const env = Object.fromEntries(PASS_ENV.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
    const child = fork(this.opts.worker ?? new URL('./worker.js', import.meta.url), [JSON.stringify(this.paths)], { env, execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    child.unref();
    (child.stderr as unknown as { unref?: () => void } | null)?.unref?.();
    child.once('exit', () => { if (this.child === child) this.child = undefined; });
    return (this.child = child);
  }

  private run<T>(op: string, job: object): Promise<T> {
    const child = this.child ?? this.start();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      let stderr = '';
      const onStderr = (d: Buffer) => { stderr = (stderr + d.toString()).slice(-1500); };
      const finish = (act: () => void) => {
        clearTimeout(timer);
        child.off('message', onMessage).off('exit', onExit).off('error', onError);
        child.stderr?.off('data', onStderr);
        child.channel?.unref();
        act();
      };
      const fail = (message: string) => finish(() => reject(new MercuryError(message, 'voice_engine', 'voice')));
      const onMessage = (m: unknown) => {
        const r = m as { id?: number; error?: string; result?: T };
        if (r?.id !== id) return;
        if (r.error) fail(r.error);
        else finish(() => resolve(r.result as T));
      };
      const onExit = (code: number | null, signal: string | null) => fail(`The voice engine stopped (${signal ?? `code ${code}`}). ${stderr.trim().split('\n').pop() ?? ''}`.trim());
      const onError = (err: Error) => fail(`The voice engine could not be started: ${err.message}`);
      const timer = setTimeout(() => { this.close(); fail('The voice engine took too long and was stopped.'); }, JOB_MS);
      child.on('message', onMessage).on('exit', onExit).on('error', onError);
      child.stderr?.on('data', onStderr);
      child.channel?.ref();
      child.send({ id, op, job }, (err) => { if (err) fail(`The voice engine does not answer: ${err.message}`); });
    });
  }
}
