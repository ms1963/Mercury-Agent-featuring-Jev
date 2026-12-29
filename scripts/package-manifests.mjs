#!/usr/bin/env node
/**
 * Point the package manager files at a published release (packaging/README.md, GAPS §2cn):
 *
 *   Formula/mercury-agent.rb      Homebrew, macOS and Linux (installs the npm package)
 *   bucket/mercury-agent.json     Scoop, Windows (installs the Windows zip of the GitHub release)
 *   packaging/winget/*.yaml       winget, Windows (the same zip; copied into microsoft/winget-pkgs)
 *
 *   node scripts/package-manifests.mjs 6.3.0
 *
 * downloads the npm package and the Windows zip of that release, checks both against the checksums npm and
 * GitHub publish, and writes the three files. Run it after the release and its zip are online.
 *
 * Tests use local files instead of the downloads:
 *   --tgz <file> --tgz-url <url>   --zip <file> --zip-url <url>
 *   --formula <file> --scoop <file> --winget <folder>   where to write (default: the paths above)
 *   --only formula,scoop,winget    write only these
 */
/* global fetch */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NPM_NAME = 'mercury-agent-jev';
export const PACKAGE_NAME = 'mercury-agent';
export const WINGET_ID = 'ms1963.MercuryAgent';
export const WINGET_SCHEMA = '1.28.0';
export const REPO = 'https://github.com/ms1963/Mercury-Agent-featuring-Jev';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const windowsZipName = (version) => `${PACKAGE_NAME}-v${version}-windows-x64.zip`;
export const npmTarballUrl = (version) => `https://registry.npmjs.org/${NPM_NAME}/-/${NPM_NAME}-${version}.tgz`;
export const windowsZipUrl = (version) => `${REPO}/releases/download/v${version}/${windowsZipName(version)}`;

function check({ version, sha256, url }) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`not a release version: ${version}`);
  if (!/^[0-9a-f]{64}$/.test(sha256 ?? '')) throw new Error('sha256 must be 64 lower-case hex characters');
  if (url !== undefined && !/^(https?|file):\/\/\S+$/.test(url)) throw new Error(`not an address: ${url}`);
}

/** The formula with a new url and sha256; everything else stays as it is in the repository. */
export function updateFormula(text, { version, sha256, url }) {
  check({ version, sha256, url });
  let out = text.replace(/^ {2}url ".*"$/m, `  url "${url ?? npmTarballUrl(version)}"`);
  out = out.replace(/^ {2}sha256 "[0-9a-f]{64}"$/m, `  sha256 "${sha256}"`);
  if (!out.includes(`sha256 "${sha256}"`) || !out.includes(url ?? npmTarballUrl(version))) throw new Error('the formula has no url or sha256 line');
  return out;
}

/** The Scoop manifest. `persist` is not needed: data and settings are in %USERPROFILE%\.mercury. */
export function scoopManifest({ version, sha256, url }) {
  check({ version, sha256, url });
  return `${JSON.stringify({
    version,
    description: 'Self-hosted AI agent with tool approvals, policies, budgets and run replay',
    homepage: REPO,
    license: 'MIT',
    notes: [
      'Create your administrator and choose a model: mercury setup',
      'Settings, keys and memory are kept in %USERPROFILE%\\.mercury, also after an uninstall.',
    ],
    architecture: { '64bit': { url: url ?? windowsZipUrl(version), hash: sha256 } },
    bin: 'mercury.exe',
    checkver: { github: REPO },
    autoupdate: { architecture: { '64bit': { url: `${REPO}/releases/download/v$version/${PACKAGE_NAME}-v$version-windows-x64.zip` } } },
  }, null, 4)}\n`;
}

/** The three winget manifests: file name -> text. */
export function wingetManifests({ version, sha256, url, releaseDate }) {
  check({ version, sha256, url });
  if (releaseDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(releaseDate)) throw new Error('release date must be YYYY-MM-DD');
  const file = (type, body) =>
    `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${WINGET_SCHEMA}.schema.json\n\n` +
    `PackageIdentifier: ${WINGET_ID}\nPackageVersion: ${version}\n${body}ManifestType: ${type}\nManifestVersion: ${WINGET_SCHEMA}\n`;
  return {
    [`${WINGET_ID}.yaml`]: file('version', 'DefaultLocale: en-US\n'),
    [`${WINGET_ID}.locale.en-US.yaml`]: file('defaultLocale', `PackageLocale: en-US
Publisher: Michael Stal
PublisherUrl: https://github.com/ms1963
PublisherSupportUrl: ${REPO}/issues
Author: Michael Stal
PackageName: Mercury Agent
PackageUrl: ${REPO}
License: MIT
LicenseUrl: ${REPO}/blob/main/LICENSE
Copyright: Copyright (c) Michael Stal
ShortDescription: Self-hosted AI agent with tool approvals, policies, budgets and run replay.
Description: |-
  Mercury Agent runs on your own computer and works with the model provider of your choice (OpenRouter, OpenAI, Anthropic, Gemini,
  Ollama and others). It offers a web interface and a command line, asks before risky actions, keeps budgets and an audit log, and can
  use tools, MCP servers, scheduled tasks, teams of agents and a long-term memory.
  This package contains its own copy of Node.js. Settings and data are stored in %USERPROFILE%\\.mercury.
Tags:
- agent
- ai
- ai-agent
- automation
- chatbot
- llm
- mcp
- ollama
- self-hosted
ReleaseNotesUrl: ${REPO}/releases/tag/v${version}
InstallationNotes: "Create your administrator and choose a model: mercury setup"
Documentations:
- DocumentLabel: Installation guide
  DocumentUrl: ${REPO}/blob/main/docs/INSTALL_GUIDE.md
`),
    [`${WINGET_ID}.installer.yaml`]: file('installer', `Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.17763.0
InstallerType: zip
NestedInstallerType: portable
NestedInstallerFiles:
- RelativeFilePath: mercury.exe
ArchiveBinariesDependOnPath: true
UpgradeBehavior: uninstallPrevious
Commands:
- mercury
${releaseDate ? `ReleaseDate: ${releaseDate}\n` : ''}Installers:
- Architecture: x64
  InstallerUrl: ${url ?? windowsZipUrl(version)}
  InstallerSha256: ${sha256.toUpperCase()}
`),
  };
}

const hash = (buf, algorithm = 'sha256', encoding = 'hex') => createHash(algorithm).update(buf).digest(encoding);

async function download(url, accept) {
  const res = await fetch(url, accept ? { headers: { accept } } : {});
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The npm package, checked against the sha512 the registry publishes. */
async function publishedTarball(version) {
  const meta = JSON.parse(await download(`https://registry.npmjs.org/${NPM_NAME}/${version}`));
  const buf = await download(meta.dist.tarball);
  if (`sha512-${hash(buf, 'sha512', 'base64')}` !== meta.dist.integrity) throw new Error('the npm package does not match the checksum of the registry');
  return hash(buf);
}

/** The Windows zip of the GitHub release, checked against the sha256 GitHub publishes. */
async function publishedZip(version) {
  const release = JSON.parse(await download(`https://api.github.com/repos/${REPO.slice('https://github.com/'.length)}/releases/tags/v${version}`));
  const asset = release.assets.find((a) => a.name === windowsZipName(version));
  if (!asset) throw new Error(`release v${version} has no file ${windowsZipName(version)} yet (workflow "Packages")`);
  const sha256 = hash(await download(asset.browser_download_url));
  if (asset.digest !== `sha256:${sha256}`) throw new Error('the Windows zip does not match the checksum of GitHub');
  return { sha256, releaseDate: String(release.published_at).slice(0, 10) };
}

export async function main(argv) {
  const [version, ...rest] = argv;
  const o = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!/^--(tgz|tgz-url|zip|zip-url|formula|scoop|winget|only)$/.test(rest[i]) || rest[i + 1] === undefined) throw new Error(`unknown option: ${rest[i]}`);
    o[rest[i].slice(2)] = rest[i + 1];
  }
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('usage: node scripts/package-manifests.mjs <version> (see the head of this file)');
  const only = (o.only ?? 'formula,scoop,winget').split(',');
  const written = [];
  const write = (path, text) => {
    mkdirSync(dirname(resolve(path)), { recursive: true });
    writeFileSync(path, text);
    written.push(path);
  };
  if (only.includes('formula')) {
    const path = o.formula ?? join(ROOT, 'Formula', `${PACKAGE_NAME}.rb`);
    const sha256 = o.tgz ? hash(readFileSync(o.tgz)) : await publishedTarball(version);
    write(path, updateFormula(readFileSync(path, 'utf8'), { version, sha256, url: o['tgz-url'] }));
  }
  if (only.includes('scoop') || only.includes('winget')) {
    const zip = o.zip ? { sha256: hash(readFileSync(o.zip)) } : await publishedZip(version);
    if (only.includes('scoop')) write(o.scoop ?? join(ROOT, 'bucket', `${PACKAGE_NAME}.json`), scoopManifest({ version, sha256: zip.sha256, url: o['zip-url'] }));
    if (only.includes('winget')) {
      const dir = o.winget ?? join(ROOT, 'packaging', 'winget');
      for (const [name, text] of Object.entries(wingetManifests({ version, ...zip, url: o['zip-url'] }))) write(join(dir, name), text);
    }
  }
  return written;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (files) => console.log(`written:\n${files.map((f) => `  ${f}`).join('\n')}`),
    (err) => { console.error(`package-manifests: ${err.message}`); process.exit(1); },
  );
}
