/**
 * v6.3.0 (GAPS §2cn): Mercury from Homebrew, winget, Scoop, apt, dnf and zypper.
 *   - every copy knows which package manager installed it, and `mercury update`, the Settings panel and the
 *     update script use that one instead of npm;
 *   - scripts/package-manifests.mjs writes the formula and the Scoop and winget manifests;
 *   - the package files, the install page and the workflow agree with each other.
 * The packages themselves are installed with the real package managers by .github/workflows/packages.yml.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { CHANNEL_FILE, HOMEBREW_FORMULA, PACKAGE_NAME, WINGET_ID, detectPackageChannel } from '@mercury/core';
import { detectInstall, runUpdate, type UpdateDeps } from '../packages/cli/src/npm-update.js';
import { __clearStatusCache, detectServerInstall, getVersionStatus, startUpdate } from '../packages/server/src/self-update.js';
// @ts-expect-error: plain browser JavaScript without type declarations
import { updateByPackageManager } from '../packages/server/public/js/self-update.js';
// @ts-expect-error: plain JavaScript without type declarations
import * as manifests from '../scripts/package-manifests.mjs';

const root = join(import.meta.dirname, '..');
const text = (path: string) => readFileSync(join(root, path), 'utf8');
const memFs = (files: Record<string, string>) => ({
  exists: (p: string) => p in files,
  read: (p: string) => {
    if (!(p in files)) throw new Error(`ENOENT ${p}`);
    return files[p]!;
  },
});
const npmPkg = (version: string) => JSON.stringify({ name: 'mercury-agent-jev', version });

const CELLAR = '/opt/homebrew/Cellar/mercury-agent/6.3.0/libexec/lib/node_modules/mercury-agent-jev';
const LINUX = '/usr/lib/mercury-agent/app';
const copy = (dir: string, channel: string, more: Record<string, string> = {}) =>
  memFs({ [join(dir, 'package.json')]: npmPkg('6.3.0'), [join(dir, CHANNEL_FILE)]: JSON.stringify({ channel }), ...more });

const temp: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'mercury-channel-'));
  temp.push(d);
  return d;
};
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('which package manager installed this copy', () => {
  it('Homebrew is recognised by its folder, on every prefix', () => {
    for (const prefix of ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew']) {
      const c = detectPackageChannel(`${prefix}/Cellar/mercury-agent/6.3.0/libexec/lib/node_modules/mercury-agent-jev`, memFs({}));
      expect(c).toMatchObject({ channel: 'homebrew', label: 'Homebrew', prefix, inPlace: true, update: `brew upgrade ${HOMEBREW_FORMULA}` });
    }
  });
  it('npm inside the Homebrew prefix stays an npm install', () => {
    const dir = '/opt/homebrew/lib/node_modules/mercury-agent-jev';
    const fs = memFs({ [`${dir}/package.json`]: npmPkg('6.3.0') });
    expect(detectPackageChannel(dir, fs)).toBeUndefined();
    expect(detectInstall(dir, fs).kind).toBe('npm-global');
  });
  it('deb is apt, rpm is zypper where zypper exists and dnf elsewhere', () => {
    expect(detectPackageChannel(LINUX, copy(LINUX, 'deb'))).toMatchObject({ label: 'apt', inPlace: false, update: 'sudo apt update && sudo apt install --only-upgrade mercury-agent' });
    expect(detectPackageChannel(LINUX, copy(LINUX, 'rpm'))).toMatchObject({ label: 'dnf', update: 'sudo dnf upgrade --refresh mercury-agent' });
    expect(detectPackageChannel(LINUX, copy(LINUX, 'rpm', { '/usr/bin/zypper': '' }))?.label).toBe('zypper');
  });
  it('the Windows zip is winget, Scoop or a plain copy, by its folder', () => {
    const winget = 'C:\\Users\\eve\\AppData\\Local\\Microsoft\\WinGet\\Packages\\ms1963.MercuryAgent_Microsoft.Winget.Source_8wekyb3d8bbwe\\app';
    expect(detectPackageChannel(winget, copy(winget, 'windows-zip'))).toMatchObject({ channel: 'winget', update: `winget upgrade --id ${WINGET_ID}` });
    const scoop = 'C:/Users/eve/scoop/apps/mercury-agent/6.3.0/app';
    for (const note of ['scoop-install.json', 'install.json']) {
      expect(detectPackageChannel(scoop, copy(scoop, 'windows-zip', { [join(scoop, '..', note)]: '{}' }))).toMatchObject({ channel: 'scoop', update: 'scoop update mercury-agent' });
    }
    expect(detectPackageChannel(scoop, copy(scoop, 'windows-zip'))?.channel).toBe('windows-zip');
    const plain = 'D:/tools/mercury/app';
    expect(detectPackageChannel(plain, copy(plain, 'windows-zip'))).toMatchObject({ channel: 'windows-zip', update: expect.stringMatching(/^https:.*\/releases\/latest$/) });
  });
  it('a damaged or unknown marker means no package manager', () => {
    expect(detectPackageChannel(LINUX, memFs({ [join(LINUX, CHANNEL_FILE)]: 'not json' }))).toBeUndefined();
    expect(detectPackageChannel(LINUX, copy(LINUX, 'something'))).toBeUndefined();
  });
});

describe('mercury update', () => {
  const run = (dir: string, fs: ReturnType<typeof memFs>, opts = {}, offered = '6.4.0', after = offered) => {
    const lines: string[] = [];
    const commands: string[] = [];
    const deps: UpdateDeps = {
      fs: { exists: fs.exists, read: (p) => (p.startsWith('/opt/homebrew/opt/') ? npmPkg(after) : fs.read(p)) },
      log: (l) => lines.push(l),
      capture: (cmd, args) => {
        commands.push([cmd, ...args].join(' '));
        return args[0] === 'info' ? JSON.stringify({ formulae: [{ versions: { stable: offered } }] }) : '';
      },
      run: (cmd, args) => void commands.push([cmd, ...args].join(' ')),
    };
    return { result: runUpdate(dir, opts, deps), out: lines.join('\n'), commands };
  };
  const brewed = memFs({ [`${CELLAR}/package.json`]: npmPkg('6.3.0'), '/opt/homebrew/bin/brew': '' });

  it('Homebrew: updates the list, upgrades the formula and checks the installed version', () => {
    const { result, out, commands } = run(CELLAR, brewed);
    expect(result).toEqual({ kind: 'package', action: 'updated', from: '6.3.0', to: '6.4.0' });
    expect(commands).toEqual([
      '/opt/homebrew/bin/brew update',
      `/opt/homebrew/bin/brew info --json=v2 ${HOMEBREW_FORMULA}`,
      `/opt/homebrew/bin/brew upgrade ${HOMEBREW_FORMULA}`,
    ]);
    expect(out).toContain('brew services restart mercury-agent');
  });
  it('Homebrew: nothing newer, only a check, and a dry run install nothing', () => {
    expect(run(CELLAR, brewed, {}, '6.3.0').result.action).toBe('current');
    const check = run(CELLAR, brewed, { check: true });
    expect(check.out).toContain('Update available: 6.3.0 -> 6.4.0');
    expect(run(CELLAR, brewed, { dryRun: true }).commands).toEqual([]);
    for (const r of [run(CELLAR, brewed, {}, '6.3.0'), check]) expect(r.commands.join()).not.toContain('upgrade');
  });
  it('Homebrew: says so when the version did not change', () => {
    expect(run(CELLAR, brewed, {}, '6.4.0', '6.3.0').result.action).toBe('mismatch');
  });
  it('apt and the others: shows their command and runs nothing', () => {
    const { result, out, commands } = run(LINUX, copy(LINUX, 'deb'));
    expect(result).toMatchObject({ kind: 'package', action: 'manual' });
    expect(out).toContain('apt does the update');
    expect(out).toContain('sudo apt update && sudo apt install --only-upgrade mercury-agent');
    expect(commands).toEqual([]);
  });
  it('a certain version is not possible and says what is', () => {
    expect(() => run(LINUX, copy(LINUX, 'deb'), { spec: '6.2.0' })).toThrow('npm install -g mercury-agent-jev@6.2.0');
  });
});

describe('Settings -> Updates', () => {
  const channelOf = (dir: string, channel: string) => detectPackageChannel(dir, copy(dir, channel))!;
  const answer = (body: string, status = 200) => vi.fn(async () => ({ ok: status === 200, status, text: async () => body })) as unknown as typeof fetch;

  it('asks what the package manager offers, not the newest release', async () => {
    const brew = detectPackageChannel(CELLAR, memFs({}))!;
    const cases = [
      [brew, 'class X\n  url "https://registry.npmjs.org/mercury-agent-jev/-/mercury-agent-jev-6.4.0.tgz"\n'],
      [channelOf(LINUX, 'deb'), '{"version":"6.4.0"}'],
      [{ ...channelOf('C:/x/Microsoft/WinGet/Packages/m/app', 'windows-zip') }, '[{"name":"6.3.0"},{"name":"6.4.0"},{"name":"6.10.0-rc1"}]'],
    ] as const;
    for (const [channel, body] of cases) {
      __clearStatusCache();
      const fetchFn = answer(body);
      expect(await getVersionStatus('6.3.0', { channel, fetchFn })).toMatchObject({ latest: '6.4.0', updateAvailable: true });
      expect((fetchFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0]).toBe(channel.latest.url);
    }
  });
  it('a package that is not in the winget catalog yet is a readable answer', async () => {
    __clearStatusCache();
    const channel = channelOf('C:/x/Microsoft/WinGet/Packages/m/app', 'windows-zip');
    expect(await getVersionStatus('6.3.0', { channel, fetchFn: answer('{}', 404) })).toMatchObject({ latest: null, error: 'winget does not list Mercury yet' });
  });

  const processInfo = { execPath: '/opt/homebrew/opt/node/bin/node', execArgv: [], argv: ['node', 'mercury', 'serve'], pid: 4242, cwd: '/Users/me' };
  const start = (install: ReturnType<typeof detectServerInstall>, platform: NodeJS.Platform) => {
    const spawnFn = vi.fn(() => ({ unref: vi.fn() })) as unknown as typeof import('node:child_process').spawn;
    const progress = startUpdate({
      dataDir: '/tmp/mercury-channel-none', repoDir: '/Users/me', tag: '6.4.0', mode: 'spawn', install, platform, processInfo, currentVersion: '6.3.0',
      writeFileFn: () => {}, existsFn: () => true, copyFileFn: () => {}, spawnFn, env: {} as NodeJS.ProcessEnv,
    });
    return { progress, call: (spawnFn as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] };
  };
  it('Homebrew: the button runs the update script in brew mode', () => {
    const install = detectServerInstall(`file://${CELLAR}/node_modules/@mercury/server/dist/self-update.js`, memFs({ [`${CELLAR}/package.json`]: npmPkg('6.3.0') }));
    expect(install).toMatchObject({ kind: 'package', root: CELLAR });
    const { progress, call } = start(install, 'darwin');
    expect(progress.phase).toBe('queued');
    expect((call![2] as { env: object }).env).toMatchObject({ MERCURY_UPDATE_KIND: 'brew', MERCURY_BREW_PREFIX: '/opt/homebrew', MERCURY_BREW_FORMULA: HOMEBREW_FORMULA });
  });
  it('the others: no script, the command in the panel instead of the button', () => {
    const { progress, call } = start({ kind: 'package', root: LINUX, channel: channelOf(LINUX, 'rpm') }, 'linux');
    expect(call).toBeUndefined();
    expect(progress).toMatchObject({ phase: 'error', message: expect.stringContaining('sudo dnf upgrade --refresh mercury-agent') });
    expect(updateByPackageManager({ packageManager: { label: 'dnf', command: 'sudo dnf upgrade', inPlace: false } })).toEqual({ label: 'dnf', command: 'sudo dnf upgrade' });
    expect(updateByPackageManager({ packageManager: { label: 'Homebrew', command: 'brew upgrade', inPlace: true } })).toBeNull();
    expect(updateByPackageManager({ latest: '6.4.0' })).toBeNull();
  });
});

describe('scripts/self-update.sh with Homebrew', () => {
  /** A prefix with a stub brew: `brew upgrade` installs `offered`. */
  function fixture(offered: string, upgradeCode = 0) {
    const base = tempDir();
    const pkg = join(base, 'opt/mercury-agent/libexec/lib/node_modules/mercury-agent-jev');
    const data = join(base, 'data');
    for (const d of [pkg, data, join(base, 'bin')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), '{\n  "name": "mercury-agent-jev",\n  "version": "6.3.0"\n}\n');
    writeFileSync(join(base, 'bin/brew'), `#!/bin/sh\necho "$*" >> "${base}/brew.log"\n[ "$1" = upgrade ] || exit 0\n[ ${upgradeCode} = 0 ] || exit ${upgradeCode}\nprintf '{\\n  "name": "mercury-agent-jev",\\n  "version": "${offered}"\\n}\\n' > "${pkg}/package.json"\n`, { mode: 0o755 });
    const r = spawnSync('/bin/bash', [join(root, 'scripts/self-update.sh')], {
      cwd: data, encoding: 'utf8', timeout: 60_000,
      env: {
        HOME: base, PATH: process.env.PATH ?? '/usr/bin:/bin', MERCURY_UPDATE_KIND: 'brew', MERCURY_BREW_PREFIX: base, MERCURY_REPO_DIR: pkg,
        MERCURY_DATA_DIR: data, MERCURY_UPDATE_TAG: '6.4.0', MERCURY_CURRENT_VERSION: '6.3.0', MERCURY_UPDATE_EXTRA_PATH: '', MERCURY_UPDATE_PLATFORM: 'Test',
      },
    });
    return { code: r.status, status: JSON.parse(readFileSync(join(data, 'update-status.json'), 'utf8')) as Record<string, unknown>, log: readFileSync(join(base, 'brew.log'), 'utf8') };
  }
  it('updates the list, upgrades and reports the version brew installed', () => {
    const { code, status, log } = fixture('6.4.0');
    expect(code).toBe(0);
    expect(log).toBe(`update\nupgrade ${HOMEBREW_FORMULA}\n`);
    expect(status).toMatchObject({ phase: 'done', done: true, tag: '6.4.0' });
  });
  it('explains a formula that is not updated yet, and a failed upgrade', () => {
    expect(fixture('6.3.0').status).toMatchObject({ phase: 'error', message: expect.stringContaining('does not offer a newer version than 6.3.0 yet') });
    expect(fixture('6.4.0', 1).status).toMatchObject({ phase: 'error', message: expect.stringContaining(`brew upgrade ${HOMEBREW_FORMULA}`) });
  });
});

describe('scripts/package-manifests.mjs', () => {
  const sha256 = 'a1'.repeat(32);
  it('changes only url and sha256 of the formula', () => {
    const before = text('Formula/mercury-agent.rb');
    const after: string = manifests.updateFormula(before, { version: '7.1.2', sha256 });
    const changed = after.split('\n').filter((l, i) => l !== before.split('\n')[i]);
    expect(changed).toEqual(['  url "https://registry.npmjs.org/mercury-agent-jev/-/mercury-agent-jev-7.1.2.tgz"', `  sha256 "${sha256}"`]);
    expect(() => manifests.updateFormula('class X\nend\n', { version: '7.1.2', sha256 })).toThrow('no url or sha256');
  });
  it('Scoop and winget get the same zip', () => {
    const scoop = JSON.parse(manifests.scoopManifest({ version: '7.1.2', sha256 }));
    expect(scoop).toMatchObject({ version: '7.1.2', bin: 'mercury.exe', architecture: { '64bit': { url: manifests.windowsZipUrl('7.1.2'), hash: sha256 } } });
    expect(scoop.autoupdate.architecture['64bit'].url.replaceAll('$version', '7.1.2')).toBe(manifests.windowsZipUrl('7.1.2'));
    const files: Record<string, string> = manifests.wingetManifests({ version: '7.1.2', sha256, releaseDate: '2027-01-02' });
    expect(Object.keys(files)).toEqual([`${WINGET_ID}.yaml`, `${WINGET_ID}.locale.en-US.yaml`, `${WINGET_ID}.installer.yaml`]);
    for (const f of Object.values(files)) expect(parseYaml(f)).toMatchObject({ PackageIdentifier: WINGET_ID, PackageVersion: '7.1.2' });
    const installer = parseYaml(files[`${WINGET_ID}.installer.yaml`]!);
    expect(installer.Installers[0]).toMatchObject({ Architecture: 'x64', InstallerUrl: manifests.windowsZipUrl('7.1.2'), InstallerSha256: sha256.toUpperCase() });
    expect(installer).toMatchObject({ NestedInstallerType: 'portable', ArchiveBinariesDependOnPath: true, UpgradeBehavior: 'uninstallPrevious' });
  });
  it('refuses a wrong version or checksum', () => {
    expect(() => manifests.scoopManifest({ version: 'v7', sha256 })).toThrow('not a release version');
    expect(() => manifests.wingetManifests({ version: '7.1.2', sha256: 'abc' })).toThrow('sha256');
    expect(() => manifests.scoopManifest({ version: '7.1.2', sha256, url: 'x y' })).toThrow('not an address');
  });
  it('writes the files it is asked for', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'p.zip'), 'zip');
    const written: string[] = await manifests.main(['7.1.2', '--only', 'scoop,winget', '--zip', join(dir, 'p.zip'), '--scoop', join(dir, 's.json'), '--winget', join(dir, 'w')]);
    expect(written).toHaveLength(4);
    expect(readFileSync(join(dir, 's.json'), 'utf8')).toContain(createHash('sha256').update('zip').digest('hex'));
    await expect(manifests.main([])).rejects.toThrow('usage');
    await expect(manifests.main(['7.1.2', '--what', 'x'])).rejects.toThrow('unknown option');
  });
});

describe('the package files agree with each other', () => {
  const page = text('packaging/site/index.html');
  it('one name, one formula, one winget id', () => {
    expect([manifests.PACKAGE_NAME, manifests.WINGET_ID]).toEqual([PACKAGE_NAME, WINGET_ID]);
    for (const c of [`brew install ${HOMEBREW_FORMULA}`, `winget install --id ${WINGET_ID}`, 'scoop install mercury/mercury-agent', 'sudo apt install mercury-agent', 'sudo dnf install mercury-agent', 'sudo zypper install mercury-agent']) expect(page).toContain(c);
  });
  it('Windows and Linux contain the same Node.js, and it is supported', () => {
    const linux = /^NODE_VERSION=(\S+)$/m.exec(text('packaging/linux/build.sh'))![1]!;
    expect(/^\$NodeVersion = '(\S+)'$/m.exec(text('packaging/windows/build.ps1'))![1]).toBe(linux);
    const ci = parseYaml(text('.github/workflows/ci.yml')) as { jobs: { 'build-test': { strategy: { matrix: { node: number[] } } } } };
    expect(ci.jobs['build-test'].strategy.matrix.node).toContain(Number(linux.split('.')[0]));
  });
  it('the builds write the markers the detection reads', () => {
    expect(text('packaging/linux/build.sh')).toContain(`{\\"channel\\":\\"$format\\"}" > "$WORK/stage/lib/app/${CHANNEL_FILE}"`);
    expect(text('packaging/windows/build.ps1')).toContain(`'${CHANNEL_FILE}'), '{"channel":"windows-zip"}')`);
  });
  it('the install page shows the fingerprint of the signing key', () => {
    const armor = text('packaging/site/mercury-agent.asc').split(/\r?\n\r?\n/)[1]!.split('\n=')[0]!;
    const key = Buffer.from(armor, 'base64');
    // First packet: the public key (old or new packet format); its fingerprint is SHA-1 of 0x99, length, body (RFC 4880, 12.2).
    const old = (key[0]! & 0x40) === 0;
    const length = old ? key.readUInt16BE(1) : ((key[1]! - 192) << 8) + key[2]! + 192;
    const body = key.subarray(3, 3 + length);
    const head = Buffer.from([0x99, length >> 8, length & 0xff]);
    const fingerprint = createHash('sha1').update(head).update(body).digest('hex').toUpperCase();
    expect(page.replace(/(?<=[0-9A-F]) (?=[0-9A-F])/g, '')).toContain(fingerprint);
    expect(text('packaging/site/mercury-agent.asc')).not.toContain('PRIVATE');
  });
  it('the workflow publishes only release tags, after all tests', () => {
    const wf = parseYaml(text('.github/workflows/packages.yml')) as { permissions: object; jobs: Record<string, { needs?: string | string[]; if?: string; permissions?: object }> };
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.jobs.release!.if).toBe("needs.npm-package.outputs.tag != ''");
    expect(wf.jobs.release!.needs).toEqual(['npm-package', 'homebrew', 'windows', 'linux', 'linux-test']);
    expect(wf.jobs.pages!.needs).toContain('release');
    expect(Object.entries(wf.jobs).filter(([, j]) => j.permissions).map(([n]) => n)).toEqual(['release', 'pages']);
  });
});
