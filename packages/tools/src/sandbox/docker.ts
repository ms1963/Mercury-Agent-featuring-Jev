/**
 * v5.14.0 (GAPS §2bp) — isolated execution by default.
 *
 * `tools.terminal.backend` and `tools.executeCode.backend` both default to `auto`: model-requested
 * shell commands and execute_code scripts run in a throwaway Docker container when a Docker daemon is
 * reachable, and are REFUSED (fail closed) when it is not. Host execution is still available, but only
 * as an explicit choice (`tools.terminal.backend: local`, `tools.executeCode.backend: host`).
 *
 * This module holds the daemon probe (cached, short timeout, injectable for tests), the one-time image
 * pull, the refusal message and the pure resolution of the effective backends (also used by
 * `mercury doctor`).
 */
import { execFile } from 'node:child_process';
import type { MercuryConfig } from '@mercury/core';

export interface DockerProbeResult {
  reachable: boolean;
  /** Server version reported by the daemon (when reachable). */
  version?: string;
  /** First line of the docker CLI error (when not reachable). */
  error?: string;
}

/** Variables the docker CLI needs to find its daemon (nothing else from the server env). */
const DOCKER_CLI_ENV = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'SystemRoot', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'];

/** Environment for docker CLI calls: only what reaches the daemon (no API keys or secrets). */
export function dockerCliEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of DOCKER_CLI_ENV) if (source[k] !== undefined) env[k] = source[k]!;
  if (!env.PATH) env.PATH = '/usr/local/bin:/usr/bin:/bin';
  return env;
}

export function docker(args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string; error: string }> {
  return new Promise((resolve) => {
    execFile('docker', args, { timeout: timeoutMs, env: dockerCliEnv(), maxBuffer: 4_000_000, windowsHide: true }, (err, stdout, stderr) => {
      const first = (s: string) => s.trim().split('\n').find((l) => l.trim())?.trim() ?? '';
      if (err) {
        const timedOut = (err as { killed?: boolean }).killed || (err as { signal?: string }).signal === 'SIGTERM';
        const code = (err as NodeJS.ErrnoException).code;
        const why = code === 'ENOENT' ? 'the docker CLI is not installed' : timedOut ? `no answer within ${Math.round(timeoutMs / 1000)}s` : first(String(stderr)) || first(err.message);
        resolve({ ok: false, stdout: String(stdout ?? ''), error: why });
      } else {
        resolve({ ok: true, stdout: String(stdout ?? ''), error: '' });
      }
    });
  });
}

/** Ask the daemon for its version (3 s timeout). */
export async function realDockerProbe(timeoutMs = 3_000): Promise<DockerProbeResult> {
  const r = await docker(['version', '--format', '{{.Server.Version}}'], timeoutMs);
  const version = r.stdout.trim();
  if (r.ok && version) return { reachable: true, version };
  return { reachable: false, error: r.error || 'the Docker daemon did not report a version' };
}

const OK_TTL_MS = 60_000;
const FAIL_TTL_MS = 10_000;
let probeImpl: () => Promise<DockerProbeResult> = () => realDockerProbe();
let cached: { at: number; result: DockerProbeResult } | undefined;
let inflight: Promise<DockerProbeResult> | undefined;

/**
 * Is a Docker daemon reachable? Cached (60 s after success, 10 s after a failure) so a busy agent does
 * not pay a CLI round trip per command, while a daemon that was just started is noticed quickly.
 */
export async function probeDocker(opts: { fresh?: boolean } = {}): Promise<DockerProbeResult> {
  const now = Date.now();
  if (!opts.fresh && cached && now - cached.at < (cached.result.reachable ? OK_TTL_MS : FAIL_TTL_MS)) return cached.result;
  inflight ??= probeImpl().then(
    (result) => {
      cached = { at: Date.now(), result };
      inflight = undefined;
      return result;
    },
    (err: unknown) => {
      inflight = undefined;
      const result = { reachable: false, error: err instanceof Error ? err.message : String(err) };
      cached = { at: Date.now(), result };
      return result;
    },
  );
  return inflight;
}

/** Replace the probe (tests) or restore the real one (no argument). Clears the cache. */
export function setDockerProbe(fn?: () => Promise<DockerProbeResult>): void {
  probeImpl = fn ?? (() => realDockerProbe());
  cached = undefined;
  inflight = undefined;
}

const images = new Map<string, Promise<'present' | 'pulled'>>();
const ready = new Set<string>();

/** Run `make` once per image, however many commands ask for it at the same time; again after a failure. */
export function rememberImage(image: string, make: () => Promise<'present' | 'pulled'>): Promise<'present' | 'pulled'> {
  let p = images.get(image);
  if (!p) {
    p = make();
    images.set(image, p);
    p.then(() => ready.add(image), () => images.delete(image));
  }
  return p;
}

/** Has this process seen the image on this machine? */
export function imageKnown(image: string): boolean {
  return ready.has(image);
}

let cpus: Promise<number | undefined> | undefined;

/** Number of processors the daemon has: with Docker Desktop fewer than the machine. */
export function dockerCpus(): Promise<number | undefined> {
  cpus ??= docker(['info', '--format', '{{.NCPU}}'], 10_000).then((r) => {
    const n = Number(r.stdout.trim());
    if (r.ok && n > 0) return n;
    cpus = undefined;
    return undefined;
  });
  return cpus;
}

/**
 * Make sure `image` exists locally, pulling it once (10 min timeout) when it does not. Resolves to
 * 'pulled' the first time an image had to be fetched so callers can tell the user; a failed pull
 * rejects with an actionable message and is retried on the next call.
 */
export function ensureImage(image: string, log?: (line: string) => void): Promise<'present' | 'pulled'> {
  return rememberImage(image, async () => {
    if ((await docker(['image', 'inspect', '--format', '{{.Id}}', image], 15_000)).ok) return 'present' as const;
    log?.(`Pulling the sandbox image ${image} (first use, one time)...`);
    const r = await docker(['pull', '--quiet', image], 600_000);
    if (!r.ok) {
      throw new Error(
        `could not pull the sandbox image ${image}: ${r.error}. Pull it yourself (\`docker pull ${image}\`), or point ` +
          'tools.terminal.dockerImage / tools.executeCode.pythonImage / tools.executeCode.nodeImage at an image you have.',
      );
    }
    log?.(`Pulled ${image}.`);
    return 'pulled' as const;
  });
}

/** Forget which images were checked (tests). */
export function resetImageCache(): void {
  images.clear();
  ready.clear();
  cpus = undefined;
}

/** Thrown when `auto` finds no Docker daemon: Mercury refuses instead of falling back to the host. */
export class IsolationUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IsolationUnavailableError';
  }
}

/** The refusal text: what happened, and the two ways forward (Docker, or an explicit host opt-in). */
export function isolationRefusal(what: 'shell' | 'code', detail?: string): string {
  const subject = what === 'shell' ? 'this shell command' : 'this execute_code script';
  const key = what === 'shell' ? 'tools.terminal.backend: local' : 'tools.executeCode.backend: host';
  const cli = what === 'shell' ? 'mercury config set tools.terminal.backend local' : 'mercury config set tools.executeCode.backend host';
  return (
    `Refused to run ${subject}: isolated execution is the default (backend "auto") and no Docker daemon is reachable` +
    `${detail ? ` (${detail})` : ''}. Start Docker (Docker Desktop on macOS/Windows, \`sudo systemctl start docker\` on Linux) ` +
    `or install it (https://docs.docker.com/get-docker/). To run on the host instead, opt in explicitly with ${key} ` +
    `(\`${cli}\`, or \`mercury setup --execution host\` for both), then restart Mercury.`
  );
}

export interface EffectiveBackend {
  /** What runs the command: 'docker', 'local'/'host', 'ssh', a plugin backend name, or 'refused'. */
  backend: string;
  /** Runs in a container (not on the Mercury host and not on a remote machine). */
  isolated: boolean;
  /** Runs directly on the machine Mercury runs on. */
  onHost: boolean;
  /** 'auto' = picked by the probe; 'explicit' = configured; 'follows-terminal' = execute_code auto. */
  source: 'auto' | 'explicit' | 'follows-terminal';
  /** Set when `auto` found no daemon: the refusal message. */
  refused?: string;
}

const BUILTIN_SHELL: Record<string, Omit<EffectiveBackend, 'source'>> = {
  docker: { backend: 'docker', isolated: true, onHost: false },
  local: { backend: 'local', isolated: false, onHost: true },
  ssh: { backend: 'ssh', isolated: false, onHost: false },
};

/**
 * The effective backends for shell commands and execute_code, given the configuration and whether a
 * Docker daemon is reachable. Pure: the runtime resolvers and `mercury doctor` share it.
 *
 *   shell  auto   -> docker when reachable, else refused
 *          docker / local / ssh / <plugin>  -> as configured
 *   code   host / docker -> as configured
 *          auto + terminal auto   -> docker when reachable, else refused
 *          auto + terminal docker -> docker
 *          auto + terminal local / ssh / <plugin> -> host (the operator chose host execution)
 */
export function effectiveExecution(config: MercuryConfig, dockerReachable: boolean, detail?: string): { shell: EffectiveBackend; code: EffectiveBackend } {
  const t = config.tools.terminal.backend;
  const c = config.tools.executeCode.backend ?? 'auto';
  const dockerAuto = (what: 'shell' | 'code'): EffectiveBackend =>
    dockerReachable
      ? { backend: 'docker', isolated: true, onHost: false, source: 'auto' }
      : { backend: 'refused', isolated: false, onHost: false, source: 'auto', refused: isolationRefusal(what, detail) };
  const shell: EffectiveBackend = t === 'auto' ? dockerAuto('shell') : { ...(BUILTIN_SHELL[t] ?? { backend: t, isolated: false, onHost: false }), source: 'explicit' };
  let code: EffectiveBackend;
  if (c === 'host') code = { backend: 'host', isolated: false, onHost: true, source: 'explicit' };
  else if (c === 'docker') code = { backend: 'docker', isolated: true, onHost: false, source: 'explicit' };
  else if (t === 'auto') code = dockerAuto('code');
  else if (t === 'docker') code = { backend: 'docker', isolated: true, onHost: false, source: 'follows-terminal' };
  else code = { backend: 'host', isolated: false, onHost: true, source: 'follows-terminal' };
  return { shell, code };
}

/** Runtime resolution for execute_code: probes only when the answer depends on the daemon. */
export async function resolveExecuteCodeBackendLive(config: MercuryConfig, probe: () => Promise<DockerProbeResult> = probeDocker): Promise<'host' | 'docker'> {
  const needsProbe = (config.tools.executeCode.backend ?? 'auto') === 'auto' && config.tools.terminal.backend === 'auto';
  const p = needsProbe ? await probe() : { reachable: false };
  const { code } = effectiveExecution(config, p.reachable, p.error);
  if (code.refused) throw new IsolationUnavailableError(code.refused);
  return code.backend === 'docker' ? 'docker' : 'host';
}

/** The user and group shell containers run as: this process's uid/gid when not root, else nobody. */
export function containerUser(): string {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const gid = typeof process.getgid === 'function' ? process.getgid() : undefined;
  return uid !== undefined && uid !== 0 && gid !== undefined ? `${uid}:${gid}` : '65534:65534';
}
