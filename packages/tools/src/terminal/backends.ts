/**
 * Terminal backends: where shell commands actually run.
 *  - auto:   (default since v5.14.0) docker when a Docker daemon is reachable, otherwise the
 *            command is refused (fail closed); see sandbox/docker.ts
 *  - docker: `docker run --rm` in a throwaway container: only the per-user workspace is mounted
 *            (read-write, at its own path and at /workspace), non-root user, all capabilities dropped, no-new-privileges,
 *            memory/CPU/pids limits; the default bridge network stays on (package installs)
 *  - local:  child_process on this machine (cwd confined to the path jail) - explicit opt-in
 *  - ssh:    `ssh -n user@host` using the configured key (no password prompts)
 * Backends are selected by `tools.terminal.backend` and can be added by plugins
 * via `registerTerminalBackend`.
 */
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { posix, relative, isAbsolute, sep } from 'node:path';
import type { MercuryConfig } from '@mercury/core';
import { KeptOutput } from '../coding/output-limit.js';
import { IsolationUnavailableError, containerUser, ensureImage, isolationRefusal, probeDocker, type DockerProbeResult } from '../sandbox/docker.js';

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

export interface RunCommandOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  stdin?: string;
  /** Container backends: the per-user workspace, the only host directory mounted (v5.14.0). */
  workspace?: string;
  /** Characters that are kept of the output; of more, the beginning and the end. */
  maxOutput?: number;
}

export interface TerminalBackend {
  name: string;
  /** Build the argv that runs `command` (used for both foreground and background processes). */
  argv(command: string, opts: { cwd: string; workspace?: string }): string[];
  run(command: string, opts: RunCommandOptions): Promise<CommandResult>;
  /**
   * Make the backend ready and return the one that actually runs commands (v5.14.0): `auto` probes
   * for Docker (and throws IsolationUnavailableError without one), docker pulls a missing image.
   */
  resolve?(): Promise<TerminalBackend>;
}

const MAX_OUTPUT = 200_000;

/** Environment variables a shell needs to work normally (no credentials). */
const BASE_ENV = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TERM', 'TZ', 'TMPDIR', 'TEMP', 'TMP', 'PWD',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SSH_AUTH_SOCK', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME',
  // Where compilers and package managers are, when they are not in their usual place.
  'JAVA_HOME', 'MAVEN_HOME', 'GRADLE_USER_HOME', 'GOPATH', 'GOROOT', 'GOMODCACHE', 'GOCACHE', 'CARGO_HOME', 'RUSTUP_HOME', 'PYENV_ROOT', 'VIRTUAL_ENV', 'CONDA_PREFIX', 'DOTNET_ROOT', 'ANDROID_HOME', 'NVM_DIR', 'PNPM_HOME', 'COREPACK_HOME',
];
let passthrough: string[] = [];

/** Configure extra variable names inherited by commands (`tools.terminal.envPassthrough`). */
export function setEnvPassthrough(names: string[]): void {
  passthrough = [...names];
}

/**
 * Scrubbed environment for agent-run commands: only the variables a shell needs (plus configured
 * passthrough), never provider API keys, MERCURY_JWT_SECRET or other secrets from the server env.
 */
export function safeEnv(extra?: Record<string, string>, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (passthrough.includes('*')) return { ...(source as Record<string, string>), ...extra };
  const env: Record<string, string> = {};
  for (const k of [...BASE_ENV, ...passthrough]) if (source[k] !== undefined) env[k] = source[k]!;
  for (const k of Object.keys(source)) if (k.startsWith('LC_')) env[k] = source[k]!;
  if (!env.PATH) env.PATH = '/usr/local/bin:/usr/bin:/bin';
  return { ...env, ...extra };
}

/** Spawn argv, collect output (capped), enforce timeout and abort signal. */
export function runArgv(argv: string[], opts: RunCommandOptions & { spawnCwd?: string; onKill?: () => void }): Promise<CommandResult> {
  return new Promise((resolve) => {
    // Own process group (POSIX) so a timeout/abort also kills background grandchildren.
    const group = process.platform !== 'win32';
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd: opts.spawnCwd ?? opts.cwd,
      env: safeEnv(opts.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: group,
    });
    const kill = () => {
      try {
        if (group && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
      opts.onKill?.();
    };
    const stdout = new KeptOutput(opts.maxOutput ?? MAX_OUTPUT);
    const stderr = new KeptOutput(opts.maxOutput ?? MAX_OUTPUT);
    let timedOut = false;
    // A character of several bytes can lie on the border of two parts.
    child.stdout.setEncoding('utf8').on('data', (d: string) => stdout.add(d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => stderr.add(d));
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    const onAbort = () => kill();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (opts.signal?.aborted) kill();
    child.on('error', (err) => {
      stderr.add(String(err));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({ stdout: stdout.text, stderr: stderr.text, exitCode: code, timedOut });
    });
    // A program may end without reading its input; the broken pipe is not an error of its own.
    child.stdin.on('error', () => undefined);
    if (opts.stdin !== undefined) child.stdin.end(opts.stdin);
    else child.stdin.end();
  });
}

export class LocalBackend implements TerminalBackend {
  name = 'local';
  argv(command: string): string[] {
    return ['bash', '-lc', command];
  }
  run(command: string, opts: RunCommandOptions): Promise<CommandResult> {
    return runArgv(this.argv(command), opts);
  }
}

/** Where the per-user workspace appears inside a shell container. */
export const CONTAINER_WORKSPACE = '/workspace';

export interface DockerShellOptions {
  /** `uid:gid` inside the container (default: this process's ids when not root, else 65534). */
  user?: string;
  memory?: string;
  cpus?: string;
  pidsLimit?: number;
  /** Called with status lines (image pull). */
  log?: (line: string) => void;
}

/** The container working directory for `cwd`: the same relative path when cwd is inside the workspace. */
export function containerWorkdir(workspace: string, cwd: string): string {
  const rel = relative(workspace, cwd);
  if (!rel || !inside(workspace, cwd)) return CONTAINER_WORKSPACE;
  return posix.join(CONTAINER_WORKSPACE, ...rel.split(sep));
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export class DockerBackend implements TerminalBackend {
  name = 'docker';
  private pulledNote = false;
  constructor(private image: string, private options: DockerShellOptions = {}) {}
  argv(command: string, opts: { cwd: string; workspace?: string }, name = `mercury-${randomBytes(6).toString('hex')}`): string[] {
    // Only the per-user workspace is mounted (read-write, fixed path); without one (legacy callers)
    // the working directory takes its place. The default bridge network stays enabled: agents often
    // need package installs. Hardening: non-root user, every capability dropped, no privilege gain via
    // setuid, memory/CPU/process caps (fork bombs) and an init reaper.
    // The workspace has its own path inside as well (v6.5.0): a path the file tools name is then right in a
    // command, and the other way round. Windows paths do not exist in the container.
    const hostDir = opts.workspace ?? opts.cwd;
    const inWorkspace = opts.workspace ? containerWorkdir(opts.workspace, opts.cwd) : CONTAINER_WORKSPACE;
    const same = !!opts.workspace && process.platform !== 'win32' && inside(opts.workspace, opts.cwd);
    const workdir = same ? opts.cwd : inWorkspace;
    const o = this.options;
    return [
      'docker', 'run', '--rm', '-i', '--init', '--name', name,
      '--user', o.user ?? containerUser(), '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--pids-limit', String(o.pidsLimit ?? 512), '--memory', o.memory ?? '1g', '--cpus', o.cpus ?? '1',
      '-e', 'HOME=/tmp', '-e', 'LANG=C.UTF-8',
      '-v', `${hostDir}:${CONTAINER_WORKSPACE}`, ...(same ? ['-v', `${hostDir}:${hostDir}`] : []), '-w', workdir,
      this.image, 'sh', '-lc', command,
    ];
  }
  /** Pull the image once when it is missing (clear status; a failed pull throws an actionable error). */
  async resolve(): Promise<TerminalBackend> {
    if ((await ensureImage(this.image, this.options.log)) === 'pulled') this.pulledNote = true;
    return this;
  }
  async run(command: string, opts: RunCommandOptions): Promise<CommandResult> {
    await this.resolve();
    // Killing the docker CLI does not stop the container: remove it explicitly on timeout/abort.
    const name = `mercury-${randomBytes(6).toString('hex')}`;
    const onKill = () => {
      spawn('docker', ['rm', '-f', name], { stdio: 'ignore', env: safeEnv() }).on('error', () => undefined).unref();
    };
    const r = await runArgv(this.argv(command, opts, name), { ...opts, spawnCwd: process.cwd(), onKill });
    if (this.pulledNote) {
      this.pulledNote = false;
      r.stderr = `[mercury] pulled the sandbox image ${this.image} (first use)\n${r.stderr}`;
    }
    return r;
  }
}

/**
 * `auto` (the default since v5.14.0): the first command probes for a Docker daemon. Reachable -> every
 * command runs in the hardened DockerBackend. Not reachable -> IsolationUnavailableError with the way
 * forward; Mercury never falls back to the host on its own. A refusal is not cached, so starting Docker
 * is picked up within seconds (the probe caches failures for 10 s).
 */
export class AutoBackend implements TerminalBackend {
  name = 'auto';
  private docker?: DockerBackend;
  constructor(
    private config: MercuryConfig,
    private probe: () => Promise<DockerProbeResult> = probeDocker,
    private options: DockerShellOptions = {},
  ) {}
  async resolve(): Promise<TerminalBackend> {
    if (!this.docker) {
      const p = await this.probe();
      if (!p.reachable) throw new IsolationUnavailableError(isolationRefusal('shell', p.error));
      this.docker = new DockerBackend(this.config.tools.terminal.dockerImage, this.options);
    }
    return this.docker.resolve();
  }
  argv(command: string, opts: { cwd: string; workspace?: string }): string[] {
    if (!this.docker) throw new IsolationUnavailableError('the auto terminal backend is not resolved yet (call resolve() first)');
    return this.docker.argv(command, opts);
  }
  async run(command: string, opts: RunCommandOptions): Promise<CommandResult> {
    return (await this.resolve()).run(command, opts);
  }
}

export class SshBackend implements TerminalBackend {
  name = 'ssh';
  constructor(private host: string, private user?: string, private keyPath?: string) {
    // A host/user beginning with "-" would be parsed by ssh as an option (e.g. -oProxyCommand=…).
    if (host.startsWith('-') || user?.startsWith('-') || !/^[\w.:[\]-]+$/.test(host)) throw new Error(`invalid ssh host: ${host}`);
    if (user !== undefined && !/^[\w.-]+$/.test(user)) throw new Error(`invalid ssh user: ${user}`);
  }
  argv(command: string): string[] {
    const target = this.user ? `${this.user}@${this.host}` : this.host;
    const key = this.keyPath ? ['-i', this.keyPath] : [];
    return ['ssh', '-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', ...key, '--', target, command];
  }
  run(command: string, opts: RunCommandOptions): Promise<CommandResult> {
    return runArgv(this.argv(command), { ...opts, spawnCwd: process.cwd() });
  }
}

const custom = new Map<string, (config: MercuryConfig) => TerminalBackend>();

export function registerTerminalBackend(name: string, factory: (config: MercuryConfig) => TerminalBackend): void {
  custom.set(name, factory);
}

export function createTerminalBackend(config: MercuryConfig, name = config.tools.terminal.backend): TerminalBackend {
  const t = config.tools.terminal;
  setEnvPassthrough(t.envPassthrough ?? []);
  if (custom.has(name)) return custom.get(name)!(config);
  if (name === 'auto') return new AutoBackend(config);
  if (name === 'docker') return new DockerBackend(t.dockerImage);
  if (name === 'ssh') {
    if (!t.ssh.host) throw new Error('tools.terminal.ssh.host is not configured');
    return new SshBackend(t.ssh.host, t.ssh.user, t.ssh.keyPath);
  }
  return new LocalBackend();
}
