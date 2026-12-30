// v5.14.0 (GAPS §2bp): isolated execution by default. tools.terminal.backend and
// tools.executeCode.backend default to 'auto': a hardened Docker container when a daemon is reachable,
// a refusal (fail closed, never the host) when it is not; explicit local/host/docker/ssh are honoured.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { ConfigSchema, ensureUserWorkspace } from '@mercury/core';
import { directToolContext } from '@mercury/runtime';
import {
  AutoBackend,
  DockerBackend,
  IsolationUnavailableError,
  LocalBackend,
  containerUser,
  containerWorkdir,
  createTerminalBackend,
  effectiveExecution,
  ensureImage,
  isolationRefusal,
  realDockerProbe,
  resolveExecuteCodeBackend,
  resolveExecuteCodeBackendLive,
  setDockerProbe,
} from '@mercury/tools';
import { makeMercury } from './helpers.js';

const cfg = (tools: Record<string, unknown> = {}) => ConfigSchema.parse({ tools });
const up = async () => ({ reachable: true, version: '29.0.0' });
const down = async () => ({ reachable: false, error: 'Cannot connect to the Docker daemon' });
const mustNotProbe = async (): Promise<never> => {
  throw new Error('probe must not run for an explicit backend');
};

describe('defaults', () => {
  it('both backends default to auto', () => {
    const c = cfg();
    expect(c.tools.terminal.backend).toBe('auto');
    expect(c.tools.executeCode.backend).toBe('auto');
  });
  it('the static legacy mapping is unchanged (auto without a docker terminal maps to host)', () => {
    expect(resolveExecuteCodeBackend(cfg())).toBe('host');
    expect(resolveExecuteCodeBackend(cfg({ terminal: { backend: 'docker' } }))).toBe('docker');
  });
});

describe('effectiveExecution (shared by the runtime and mercury doctor)', () => {
  it('auto + reachable docker -> docker for shell and code', () => {
    const e = effectiveExecution(cfg(), true);
    expect(e.shell).toMatchObject({ backend: 'docker', isolated: true, onHost: false, source: 'auto' });
    expect(e.code).toMatchObject({ backend: 'docker', isolated: true, onHost: false, source: 'auto' });
  });
  it('auto + no docker -> refused for both, with the way forward', () => {
    const e = effectiveExecution(cfg(), false, 'daemon down');
    expect(e.shell.backend).toBe('refused');
    expect(e.code.backend).toBe('refused');
    expect(e.shell.refused).toContain('tools.terminal.backend: local');
    expect(e.code.refused).toContain('tools.executeCode.backend: host');
    for (const r of [e.shell.refused, e.code.refused]) {
      expect(r).toMatch(/no Docker daemon is reachable \(daemon down\)/);
      expect(r).toMatch(/Start Docker/);
      expect(r).toContain('https://docs.docker.com/get-docker/');
    }
  });
  it('explicit local / host -> host execution, whatever the daemon says', () => {
    for (const reachable of [true, false]) {
      const e = effectiveExecution(cfg({ terminal: { backend: 'local' }, executeCode: { backend: 'host' } }), reachable);
      expect(e.shell).toMatchObject({ backend: 'local', onHost: true, isolated: false, source: 'explicit' });
      expect(e.code).toMatchObject({ backend: 'host', onHost: true, isolated: false, source: 'explicit' });
      expect(e.shell.refused ?? e.code.refused).toBeUndefined();
    }
  });
  it('explicit docker is honoured even when the probe fails (the run then reports the docker error)', () => {
    const e = effectiveExecution(cfg({ terminal: { backend: 'docker' }, executeCode: { backend: 'docker' } }), false);
    expect(e.shell).toMatchObject({ backend: 'docker', isolated: true, source: 'explicit' });
    expect(e.code).toMatchObject({ backend: 'docker', isolated: true, source: 'explicit' });
  });
  it('execute_code auto follows an explicit terminal backend', () => {
    expect(effectiveExecution(cfg({ terminal: { backend: 'docker' } }), false).code).toMatchObject({ backend: 'docker', source: 'follows-terminal' });
    expect(effectiveExecution(cfg({ terminal: { backend: 'local' } }), true).code).toMatchObject({ backend: 'host', onHost: true, source: 'follows-terminal' });
    expect(effectiveExecution(cfg({ terminal: { backend: 'ssh' } }), true).code).toMatchObject({ backend: 'host', onHost: true });
  });
  it('ssh and plugin shell backends are neither containers nor this host', () => {
    expect(effectiveExecution(cfg({ terminal: { backend: 'ssh' } }), false).shell).toMatchObject({ backend: 'ssh', isolated: false, onHost: false });
    expect(effectiveExecution(cfg({ terminal: { backend: 'my-plugin' } }), false).shell).toMatchObject({ backend: 'my-plugin', source: 'explicit' });
  });
});

describe('runtime resolution', () => {
  it('execute_code: auto + docker -> docker; auto + no docker -> IsolationUnavailableError', async () => {
    await expect(resolveExecuteCodeBackendLive(cfg(), up)).resolves.toBe('docker');
    await expect(resolveExecuteCodeBackendLive(cfg(), down)).rejects.toBeInstanceOf(IsolationUnavailableError);
    await expect(resolveExecuteCodeBackendLive(cfg(), down)).rejects.toThrow(/Refused to run this execute_code script/);
  });
  it('execute_code: explicit values never probe', async () => {
    await expect(resolveExecuteCodeBackendLive(cfg({ executeCode: { backend: 'host' } }), mustNotProbe)).resolves.toBe('host');
    await expect(resolveExecuteCodeBackendLive(cfg({ executeCode: { backend: 'docker' } }), mustNotProbe)).resolves.toBe('docker');
    await expect(resolveExecuteCodeBackendLive(cfg({ terminal: { backend: 'local' } }), mustNotProbe)).resolves.toBe('host');
    await expect(resolveExecuteCodeBackendLive(cfg({ terminal: { backend: 'docker' } }), mustNotProbe)).resolves.toBe('docker');
  });
  it('shell: the default creates the auto backend; explicit local is the host backend', () => {
    expect(createTerminalBackend(cfg())).toBeInstanceOf(AutoBackend);
    expect(createTerminalBackend(cfg({ terminal: { backend: 'local' } }))).toBeInstanceOf(LocalBackend);
    expect(createTerminalBackend(cfg({ terminal: { backend: 'docker' } }))).toBeInstanceOf(DockerBackend);
  });
  it('shell: auto without docker refuses run() and never builds a host argv', async () => {
    const b = new AutoBackend(cfg(), down);
    await expect(b.run('echo hi', { cwd: process.cwd(), timeoutMs: 5_000 })).rejects.toThrow(/Refused to run this shell command/);
    expect(() => b.argv('echo hi', { cwd: process.cwd() })).toThrow(IsolationUnavailableError);
  });
  it('the refusal text names both escape hatches', () => {
    expect(isolationRefusal('shell')).toContain('mercury config set tools.terminal.backend local');
    expect(isolationRefusal('code')).toContain('mercury config set tools.executeCode.backend host');
    expect(isolationRefusal('code')).toContain('mercury setup --execution host');
  });
});

describe('docker shell argv', () => {
  const ws = join('/data', 'workspace', 'alice');
  const argv = new DockerBackend('node:22-slim', { user: '1000:1000' }).argv('ls', { cwd: join(ws, 'docs'), workspace: ws }, 'mercury-t1');
  const s = argv.join(' ');
  it('mounts only the per-user workspace, read-write, at /workspace', () => {
    // The same folder a second time under its own path (v6.5.0): the file tools and the shell name files alike.
    expect(argv.filter((a) => a === '-v')).toHaveLength(2);
    expect(s).toContain(`-v ${ws}:/workspace -v ${ws}:${ws} `);
    expect(s).not.toMatch(/:\/workspace:ro/);
    expect(s).toContain(`-w ${ws}/docs`);
  });
  it('runs as a non-root user with every capability dropped and no privilege gain', () => {
    expect(s).toContain('--user 1000:1000');
    expect(s).toContain('--cap-drop ALL');
    expect(s).toContain('--security-opt no-new-privileges');
    expect(s).not.toContain('--privileged');
    expect(s).not.toContain('--cap-add');
  });
  it('caps memory, CPU and processes, and removes the container afterwards', () => {
    for (const f of ['--rm', '--init', '--pids-limit 512', '--memory 1g', '--cpus 1', '--name mercury-t1']) expect(s).toContain(f);
  });
  it('keeps the default bridge network (documented shell policy) and runs the command with sh -lc', () => {
    expect(s).not.toContain('--network');
    expect(argv.slice(-4)).toEqual(['node:22-slim', 'sh', '-lc', 'ls']);
  });
  it('a cwd outside the workspace runs in /workspace; the default user is never root', () => {
    expect(containerWorkdir(ws, '/etc')).toBe('/workspace');
    expect(containerWorkdir(ws, ws)).toBe('/workspace');
    expect(containerUser()).not.toMatch(/^0:/);
    const dflt = new DockerBackend('alpine').argv('id', { cwd: ws, workspace: ws }, 'n').join(' ');
    expect(dflt).toContain(`--user ${containerUser()}`);
  });
});

describe('tools under the default (auto) configuration', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  beforeAll(async () => {
    ctx = await makeMercury({ tools: { terminal: { backend: 'auto' }, executeCode: { backend: 'auto' } } }, { startServices: true });
    ctx.m.config.tools.approvals.mode = 'auto';
  });
  afterEach(() => setDockerProbe());
  afterAll(async () => {
    setDockerProbe();
    await ctx.close();
  });
  const exec = async (name: string, args: Record<string, unknown>) =>
    ctx.m.executor.execute({ id: `c${Math.random()}`, name, arguments: args } as never, directToolContext(ctx.m, await ctx.m.localPrincipal(), 'cli'), { untrustedSeen: false, userRequest: 'test' } as never);

  it('no docker: the terminal tool refuses instead of running on the host', async () => {
    setDockerProbe(down);
    delete ctx.m.services.extra.terminal;
    const r = await exec('terminal', { command: 'echo should-not-run' });
    expect(r.ok).toBe(false);
    expect(r.result.content).toContain('Refused to run this shell command');
    expect(r.result.content).not.toContain('should-not-run\n');
  });
  it('no docker: execute_code refuses instead of running on the host', async () => {
    setDockerProbe(down);
    const r = await exec('execute_code', { code: 'print("should-not-run")' });
    expect(r.result.content).toContain('Refused to run this execute_code script');
    expect(r.result.content).not.toContain('stdout');
  });
  it('a docker shell backend gets the per-user workspace', async () => {
    const seen: Array<{ cwd: string; workspace?: string }> = [];
    ctx.m.services.extra.terminal = {
      name: 'docker',
      argv: () => ['true'],
      run: async (_c: string, o: { cwd: string; workspace?: string }) => {
        seen.push(o);
        return { stdout: 'ok', stderr: '', exitCode: 0, timedOut: false };
      },
    };
    const r = await exec('terminal', { command: 'pwd' });
    delete ctx.m.services.extra.terminal;
    expect(r.ok).toBe(true);
    const user = await ctx.m.localPrincipal();
    expect(seen[0]?.workspace).toBe(ensureUserWorkspace(ctx.m.config.dataDir, user.username));
  });
});

// Real containers: only when a Docker daemon is reachable and the default images can be obtained.
const probe = await realDockerProbe();
const image = cfg().tools.terminal.dockerImage;
const imageReady = probe.reachable && (await ensureImage(image).then(() => true, () => false));

describe.skipIf(!imageReady)('integration: real containers (Docker reachable)', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  beforeAll(async () => {
    setDockerProbe();
    ctx = await makeMercury({ tools: { terminal: { backend: 'auto' }, executeCode: { backend: 'auto' } } }, { startServices: true });
    ctx.m.config.tools.approvals.mode = 'auto';
  });
  afterAll(() => ctx.close());
  const exec = async (name: string, args: Record<string, unknown>) =>
    ctx.m.executor.execute({ id: `c${Math.random()}`, name, arguments: args } as never, directToolContext(ctx.m, await ctx.m.localPrincipal(), 'cli'), { untrustedSeen: false, userRequest: 'test' } as never);

  it('the terminal tool runs in a container: /.dockerenv, other hostname, non-root, no capabilities, workspace mounted', async () => {
    const r = await exec('terminal', { command: 'test -f /.dockerenv && echo DOCKERENV; echo "HOST=$(hostname)"; echo "UID=$(id -u)"; echo "PWD=$(pwd)"; grep CapEff /proc/self/status; echo hello > isolation-probe.txt' });
    expect(r.ok, r.result.content).toBe(true);
    const out = r.result.content;
    expect(out).toContain('DOCKERENV');
    expect(out).not.toContain(`HOST=${hostname()}\n`);
    expect(out).toContain('PWD=/workspace');
    expect(out).toMatch(/CapEff:\s+0+\b/);
    expect(out).not.toContain('UID=0\n');
    const ws = ensureUserWorkspace(ctx.m.config.dataDir, (await ctx.m.localPrincipal()).username);
    expect(readFileSync(join(ws, 'isolation-probe.txt'), 'utf8')).toBe('hello\n');
  });
  it('the host filesystem outside the workspace is not visible', async () => {
    const r = await exec('terminal', { command: `test -e ${JSON.stringify(join(process.cwd(), 'package.json'))} && echo VISIBLE || echo HIDDEN` });
    expect(r.result.content).toContain('HIDDEN');
  });
  it('execute_code runs in a container without network', async () => {
    const code = [
      "import fs from 'node:fs';",
      "import os from 'node:os';",
      "console.log('dockerenv=' + fs.existsSync('/.dockerenv') + ' host=' + os.hostname());",
      "console.log('ifaces=' + Object.keys(os.networkInterfaces()).filter((n) => n !== 'lo').length);",
    ].join('\n');
    const r = await exec('execute_code', { code, language: 'javascript' });
    expect(r.result.content).toContain('dockerenv=true');
    expect(r.result.content).not.toContain(`host=${hostname()}\n`);
    expect(r.result.content).toContain('ifaces=0');
    expect(existsSync(join(ctx.m.config.dataDir, 'tmp'))).toBe(true);
  });
});
