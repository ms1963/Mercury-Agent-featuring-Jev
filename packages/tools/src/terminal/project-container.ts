/**
 * The container of a folder (v6.5.0): commands, checks and git of one conversation run here, on the very
 * files the file tools see.
 *
 *   - The folder has the same absolute path inside and outside, so a path from one tool is right in all
 *     others. It is mounted at /workspace as well, the name earlier versions used.
 *   - A project folder brings a home folder that lives as long as the project: caches, Python packages and
 *     `npm install -g` are still there at the next command. Files the user attached can be read.
 *   - In a folder of the user's own machine `.git` can be read but not written: a command in the container
 *     could otherwise leave a hook there that the user's own git runs later, outside. Commits and branches
 *     go through the git tools.
 *   - The rest is as for every container of Mercury: no root, no capabilities, no other folder of the
 *     machine, limits for memory, processor and processes. The network stays on for package installs.
 */
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { authorParts, userWorkspaceDir, type MercuryConfig, type ProjectFolderService, type RunFolder, type ToolContext } from '@mercury/core';
import { IMAGE_KIT, NPM_SERVERS } from '../lsp/languages.js';
import { containerUser, docker, dockerCpus, ensureImage, imageKnown, rememberImage } from '../sandbox/docker.js';
import { CONTAINER_WORKSPACE, containerWorkdir, runArgv, safeEnv, type CommandResult, type RunCommandOptions, type TerminalBackend } from './backends.js';

/** Built on this machine on first use, from the public Node.js image and Debian packages. */
export const PROJECT_DOCKERFILE = `FROM node:22-bookworm-slim
RUN apt-get update \\
 && apt-get install -y --no-install-recommends ca-certificates curl git openssh-client build-essential pkg-config \\
    python3 python3-pip python3-venv ripgrep jq zip unzip patch procps less \\
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable || true
RUN npm install --prefix ${IMAGE_KIT} --no-audit --no-fund --loglevel=error ${Object.values(NPM_SERVERS).join(' ')} \\
 && npm cache clean --force
`;

export const PROJECT_IMAGE = `mercury-project:${createHash('sha256').update(PROJECT_DOCKERFILE).digest('hex').slice(0, 12)}`;

/** Home folder inside the container of a project folder. */
const HOME = '/home/mercury';

const BUILD_MS = 15 * 60_000;

/** The image a folder's commands run in; 'auto' is the one Mercury builds. */
export function projectImage(config: MercuryConfig): string {
  const { image } = config.tools.projectFolders;
  return image === 'auto' ? PROJECT_IMAGE : image;
}

/** Make the image available: build it once ('auto'), or pull the configured one. */
export function ensureProjectImage(config: MercuryConfig, log?: (line: string) => void): Promise<'present' | 'pulled'> {
  const image = projectImage(config);
  if (image !== PROJECT_IMAGE) return ensureImage(image, log);
  return rememberImage(image, async () => {
    if ((await docker(['image', 'inspect', '--format', '{{.Id}}', image], 15_000)).ok) return 'present';
    log?.('Building the image for project folders (first use, one time, a few minutes)...');
    const r = await runArgv(['docker', 'build', '--quiet', '--tag', image, '-'], { cwd: process.cwd(), timeoutMs: BUILD_MS, stdin: PROJECT_DOCKERFILE });
    if (r.exitCode !== 0) {
      const why = r.timedOut ? 'it took longer than 15 minutes' : r.stderr.trim().split('\n').slice(-4).join(' | ').slice(-600) || `docker build ended with ${r.exitCode}`;
      throw new Error(`could not build the image for project folders: ${why}. It needs access to Docker Hub and to the Debian package servers. You can name an image of your own with git and your tools in tools.projectFolders.image. (help: project-folders)`);
    }
    log?.(`Built ${image}.`);
    return 'pulled';
  });
}

/** Extra time for a call that may have to fetch or build its image first. */
export function imageMargin(image: string): number {
  return imageKnown(image) ? 0 : BUILD_MS;
}

export interface FolderContainerOptions {
  /** Whom commits name, when the person said so (`/folder author`). */
  author?: { name: string; email: string };
  image: string;
  folder: RunFolder;
  /** Files the user attached, read-only. */
  uploads?: string;
  memory: string;
  cpus: number;
  /** Share localhost with this container (a server started in the background). */
  joins?: string;
  user?: string;
}

/** Who commits when neither the person nor the repository says so. As the settings of the system they give way to all others. */
const GIT_DEFAULTS = '[user]\\n\\tname = Mercury Agent\\n\\temail = agent@mercury.local\\n[include]\\n\\tpath = /etc/gitconfig\\n';
const GIT_FILE = '/tmp/.mercury-gitconfig';

/** `bash` when the image has it: commands are written for it. */
const shell = (command: string): string[] => ['sh', '-c', `printf '${GIT_DEFAULTS}' >${GIT_FILE} 2>/dev/null && export GIT_CONFIG_SYSTEM=${GIT_FILE}; ` + 'if command -v bash >/dev/null 2>&1; then exec bash -c "$0"; else exec sh -c "$0"; fi', command];

export class FolderContainer implements TerminalBackend {
  readonly name = 'docker';
  constructor(private o: FolderContainerOptions) {}

  /** docker argv that runs a program in `cwd`. `secrets`: names of variables docker takes from its own environment. */
  program(argv: string[], opts: { cwd: string; secrets?: string[] }, name = containerName()): string[] {
    const { folder } = this.o;
    const same = process.platform !== 'win32';
    const git = folder.kind === 'local' ? join(folder.dir, '.git') : '';
    const env: Record<string, string> = {
      HOME: folder.home ? HOME : '/tmp',
      LANG: 'C.UTF-8',
      GIT_TERMINAL_PROMPT: '0',
      // The files may belong to another user id than the one in the container; git would refuse to work then.
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'safe.directory',
      GIT_CONFIG_VALUE_0: '*',
      ...(folder.home
        ? {
            PATH: `${HOME}/.local/bin:${HOME}/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
            NPM_CONFIG_PREFIX: `${HOME}/.local`,
          }
        : {}),
      ...(this.o.author ? { GIT_AUTHOR_NAME: this.o.author.name, GIT_AUTHOR_EMAIL: this.o.author.email, GIT_COMMITTER_NAME: this.o.author.name, GIT_COMMITTER_EMAIL: this.o.author.email } : {}),
      PIP_BREAK_SYSTEM_PACKAGES: '1',
      PIP_DISABLE_PIP_VERSION_CHECK: '1',
    };
    const mount = (from: string, to: string, ro = false): string[] => ['-v', `${from}:${to}${ro ? ':ro' : ''}`];
    return [
      'docker', 'run', '--rm', '-i', '--init', '--name', name,
      '--user', this.o.user ?? containerUser(), '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--pids-limit', '1024', '--memory', this.o.memory, '--cpus', String(this.o.cpus),
      ...(this.o.joins ? ['--network', `container:${this.o.joins}`] : []),
      ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      ...(opts.secrets ?? []).flatMap((k) => ['-e', k]),
      ...mount(folder.dir, CONTAINER_WORKSPACE),
      ...(git && existsSync(git) ? mount(git, `${CONTAINER_WORKSPACE}/.git`, true) : []),
      ...(same ? mount(folder.dir, folder.dir) : []),
      ...(same && git && existsSync(git) ? mount(git, git, true) : []),
      ...(folder.home ? mount(folder.home, HOME) : []),
      ...(this.o.uploads && same ? mount(this.o.uploads, this.o.uploads, true) : []),
      '-w', same ? opts.cwd : containerWorkdir(folder.dir, opts.cwd),
      this.o.image, ...argv,
    ];
  }

  argv(command: string, opts: { cwd: string }): string[] {
    return this.program(shell(command), opts);
  }

  run(command: string, opts: RunCommandOptions): Promise<CommandResult> {
    return this.exec(shell(command), opts);
  }

  exec(argv: string[], opts: RunCommandOptions & { secrets?: Record<string, string> }): Promise<CommandResult> {
    const name = containerName();
    const { secrets, ...rest } = opts;
    return runArgv(this.program(argv, { cwd: opts.cwd, secrets: Object.keys(secrets ?? {}) }, name), {
      ...rest,
      env: secrets,
      spawnCwd: process.cwd(),
      onKill: () => removeContainer(name),
    });
  }
}

export const containerName = (): string => `mercury-${randomBytes(6).toString('hex')}`;

/** Stopping the docker program does not stop the container: it has to be removed by name. */
export function removeContainer(name: string): void {
  spawn('docker', ['rm', '-f', name], { stdio: 'ignore', env: safeEnv() }).on('error', () => undefined).unref();
}

/** Attached files of the user; the folder exists since the run asked for its paths. */
export function uploadsOf(ctx: ToolContext): string | undefined {
  const dir = join(userWorkspaceDir(ctx.services.config.dataDir, ctx.principal.username), 'uploads');
  return existsSync(dir) ? dir : undefined;
}

/** The container for `folder`, with its image ready. */
export async function folderContainer(ctx: ToolContext, folder: RunFolder, joins?: string): Promise<FolderContainer> {
  const { config, logger } = ctx.services;
  await ensureProjectImage(config, (l) => logger.info(l));
  return new FolderContainer({
    image: projectImage(config),
    folder,
    uploads: folder.kind === 'project' ? uploadsOf(ctx) : undefined,
    memory: config.tools.projectFolders.memory,
    // docker refuses a container that asks for more processors than there are
    cpus: Math.min(config.tools.projectFolders.cpus, (await dockerCpus()) ?? Infinity),
    joins,
    author: authorParts((ctx.services.extra.projectFolders as ProjectFolderService | undefined)?.author?.(ctx.principal.userId) ?? ''),
  });
}
