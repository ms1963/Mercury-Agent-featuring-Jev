/**
 * Which package manager installed this copy of Mercury (GAPS §2cn).
 *
 * Homebrew, apt, dnf, zypper, winget and Scoop keep their own record of the installed files, so Mercury
 * must never replace a copy they installed with `npm install`: the next upgrade would undo it or fail.
 * `mercury update`, the Settings panel and `mercury doctor` therefore ask here first and use the command
 * of that package manager.
 *
 * How a copy is recognised:
 *   - Homebrew: the package lies in `<prefix>/Cellar/mercury-agent/<version>/libexec/...`;
 *   - deb, rpm and the Windows zip: the build writes `install-channel.json` next to package.json;
 *   - winget and Scoop install that same zip, and are told apart by the folder they put it in.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The marker file the package builds write into the package root (packaging/). */
export const CHANNEL_FILE = 'install-channel.json';

/** The name of the package in every package manager (npm keeps its own name, mercury-agent-jev). */
export const PACKAGE_NAME = 'mercury-agent';
export const HOMEBREW_FORMULA = 'ms1963/mercury/mercury-agent';
export const WINGET_ID = 'ms1963.MercuryAgent';

/** The note Scoop writes beside the package: its name today, and the one Scoop used before. */
const SCOOP_FILES = ['scoop-install.json', 'install.json'];

const RAW = 'https://raw.githubusercontent.com/ms1963/Mercury-Agent-featuring-Jev/main';
const PAGES = 'https://ms1963.github.io/Mercury-Agent-featuring-Jev';
const DOWNLOADS = 'https://github.com/ms1963/Mercury-Agent-featuring-Jev/releases/latest';

export type PackageChannelName = 'homebrew' | 'deb' | 'rpm' | 'winget' | 'scoop' | 'windows-zip';

export interface PackageChannel {
  channel: PackageChannelName;
  /** The name to show: Homebrew, apt, dnf, zypper, winget, Scoop, Windows zip. */
  label: string;
  /** The command (or, for the plain zip, the address) that brings the newest version. */
  update: string;
  /** Can Mercury run the update itself? Only Homebrew: the others need administrator rights or a stopped Mercury. */
  inPlace: boolean;
  /** Where the newest version this package manager offers can be read, and how. */
  latest: { url: string; read(body: string): string | undefined };
  /** Homebrew only: its prefix (/opt/homebrew, /usr/local, /home/linuxbrew/.linuxbrew). */
  prefix?: string;
}

export interface ChannelFs {
  exists(path: string): boolean;
  read(path: string): string;
}

const realFs: ChannelFs = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') };

const jsonVersion = (body: string): string | undefined => {
  const v = (JSON.parse(body) as { version?: unknown }).version;
  return typeof v === 'string' ? v : undefined;
};

/** The highest version among the folders of a GitHub directory listing (the winget catalog). */
const newestFolder = (body: string): string | undefined =>
  (JSON.parse(body) as Array<{ name?: unknown }>)
    .map((e) => String(e?.name ?? ''))
    .filter((n) => /^\d+\.\d+\.\d+$/.test(n))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .pop();

const LATEST: Record<PackageChannelName, PackageChannel['latest']> = {
  homebrew: { url: `${RAW}/Formula/${PACKAGE_NAME}.rb`, read: (b) => /mercury-agent-jev-(\d+\.\d+\.\d+)\.tgz"/.exec(b)?.[1] },
  scoop: { url: `${RAW}/bucket/${PACKAGE_NAME}.json`, read: jsonVersion },
  deb: { url: `${PAGES}/latest.json`, read: jsonVersion },
  rpm: { url: `${PAGES}/latest.json`, read: jsonVersion },
  winget: { url: 'https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/m/ms1963/MercuryAgent', read: newestFolder },
  'windows-zip': { url: `${RAW}/bucket/${PACKAGE_NAME}.json`, read: jsonVersion },
};

/** The package manager that installed the copy at `root` (the folder of package.json), or undefined. */
export function detectPackageChannel(root: string, fs: ChannelFs = realFs): PackageChannel | undefined {
  const make = (channel: PackageChannelName, label: string, update: string, extra: Partial<PackageChannel> = {}): PackageChannel => ({
    channel, label, update, inPlace: false, latest: LATEST[channel], ...extra,
  });
  const unixRoot = root.replace(/\\/g, '/');

  const cellar = /^(.*)\/Cellar\/mercury-agent\/[^/]+\/libexec\//.exec(`${unixRoot}/`);
  if (cellar) return make('homebrew', 'Homebrew', `brew upgrade ${HOMEBREW_FORMULA}`, { inPlace: true, prefix: cellar[1] });

  let marker: unknown;
  try {
    marker = (JSON.parse(fs.read(join(root, CHANNEL_FILE))) as { channel?: unknown }).channel;
  } catch {
    return undefined; // no marker: a git checkout or an npm install
  }
  switch (marker) {
    case 'deb':
      return make('deb', 'apt', `sudo apt update && sudo apt install --only-upgrade ${PACKAGE_NAME}`);
    case 'rpm':
      return fs.exists('/usr/bin/zypper')
        ? make('rpm', 'zypper', `sudo zypper refresh && sudo zypper update ${PACKAGE_NAME}`)
        : make('rpm', 'dnf', `sudo dnf upgrade --refresh ${PACKAGE_NAME}`);
    case 'windows-zip':
      if (/\/WinGet\/Packages\//i.test(unixRoot)) return make('winget', 'winget', `winget upgrade --id ${WINGET_ID}`);
      if (/\/apps\/mercury-agent\//i.test(unixRoot) && SCOOP_FILES.some((f) => fs.exists(join(root, '..', f)))) return make('scoop', 'Scoop', `scoop update ${PACKAGE_NAME}`);
      return make('windows-zip', 'Windows zip', DOWNLOADS);
    default:
      return undefined;
  }
}
