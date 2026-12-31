/**
 * The language servers Mercury knows: which files they are for, how they are started and installed.
 * `tools.codeMode.languageServers.servers` adds others or replaces one of these.
 */
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, dirname, join, relative, sep } from 'node:path';

export interface LanguageServer {
  id: string;
  /** For people: the languages. */
  name: string;
  /** Extension without the dot → name of the language in the protocol. */
  files: Record<string, string>;
  /** Tried in this order. */
  commands: string[][];
  /** The server starts in the topmost folder of the project that has one of these files. */
  markers: string[];
  /** Files that change what the server answers, besides the ones with source code. */
  settingsFiles?: string[];
  /** Starting it runs programs of the project: build scripts, macros. */
  runsProject?: boolean;
  install: { npm?: string[]; command?: string[]; how: string };
  /** `initializationOptions`; `kit` is the folder with the servers Mercury installed. */
  options?: (at: { root: string; kit: string; inContainer: boolean }) => unknown;
  /** Answers to `workspace/configuration`, by the name of the section. */
  settings?: (root: string) => Record<string, unknown>;
}

/** Where the image for project folders has them. */
export const IMAGE_KIT = '/opt/mercury/language-servers';

/** Versions that were tested together. TypeScript 7 has no `tsserver`, which this server needs. */
export const NPM_SERVERS = { typescript: 'typescript@5.9.3', 'typescript-language-server': 'typescript-language-server@6.1.0', pyright: 'pyright@1.1.414' };

const TSSERVER = join('node_modules', 'typescript', 'lib', 'tsserver.js');

export const LANGUAGE_SERVERS: LanguageServer[] = [
  {
    id: 'typescript',
    name: 'TypeScript, JavaScript',
    files: { ts: 'typescript', tsx: 'typescriptreact', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascriptreact', mjs: 'javascript', cjs: 'javascript' },
    commands: [['typescript-language-server', '--stdio']],
    markers: [],
    settingsFiles: ['tsconfig.json', 'jsconfig.json', 'package.json'],
    install: { npm: [NPM_SERVERS['typescript-language-server'], NPM_SERVERS.typescript], how: 'mercury language-servers install typescript' },
    // On the user's machine the TypeScript of the project is not started: that would run a program out of a
    // folder that may come from somewhere else. In the container it may.
    options: ({ kit, inContainer }) => ({
      hostInfo: 'mercury',
      disableAutomaticTypingAcquisition: true,
      tsserver: inContainer ? { fallbackPath: `${kit}/node_modules/typescript/lib/tsserver.js` } : existsSync(join(kit, TSSERVER)) ? { path: join(kit, TSSERVER) } : {},
    }),
  },
  {
    id: 'python',
    name: 'Python',
    files: { py: 'python', pyi: 'python' },
    commands: [['pyright-langserver', '--stdio'], ['basedpyright-langserver', '--stdio'], ['pylsp']],
    markers: ['pyproject.toml', 'pyrightconfig.json', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile'],
    settingsFiles: ['pyproject.toml', 'pyrightconfig.json'],
    install: { npm: [NPM_SERVERS.pyright], how: 'mercury language-servers install python' },
    settings: (root) => {
      const analysis = { autoSearchPaths: true, diagnosticMode: 'openFilesOnly', useLibraryCodeForTypes: true, extraPaths: packagesOf(root) };
      return { python: { analysis }, basedpyright: { analysis } };
    },
  },
  {
    id: 'go',
    name: 'Go',
    files: { go: 'go' },
    commands: [['gopls']],
    markers: ['go.work', 'go.mod'],
    settingsFiles: ['go.mod', 'go.work', 'go.sum'],
    install: { command: ['go', 'install', 'golang.org/x/tools/gopls@latest'], how: 'mercury language-servers install go (needs Go)' },
  },
  {
    id: 'rust',
    name: 'Rust',
    files: { rs: 'rust' },
    commands: [['rust-analyzer']],
    markers: ['Cargo.toml'],
    settingsFiles: ['Cargo.toml', 'Cargo.lock'],
    runsProject: true,
    // Its own folder below target: a cargo of the project or of the user does not have to wait for it.
    options: () => ({ cargo: { targetDir: true } }),
    install: { command: ['rustup', 'component', 'add', 'rust-analyzer', 'rust-src'], how: 'mercury language-servers install rust (needs rustup)' },
  },
  {
    id: 'cpp',
    name: 'C, C++',
    files: { c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp' },
    commands: [['clangd', '--background-index=false', '--clang-tidy=false']],
    markers: ['compile_commands.json', 'CMakeLists.txt', 'Makefile', 'meson.build'],
    settingsFiles: ['compile_commands.json', 'compile_flags.txt', '.clangd'],
    install: { how: 'install clangd with the packages of your system, e.g. apt install clangd or brew install llvm' },
  },
  {
    id: 'java',
    name: 'Java',
    files: { java: 'java' },
    // Without the argument it leaves .project, .classpath and .settings in the project.
    commands: [['jdtls', '--jvm-arg=-Djava.import.generatesMetadataFilesAtProjectRoot=false']],
    markers: ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'],
    settingsFiles: ['pom.xml', 'build.gradle', 'build.gradle.kts'],
    runsProject: true,
    install: { how: 'install jdtls (Eclipse JDT Language Server) and a current Java, e.g. brew install jdtls' },
  },
];

export const extensionOf = (file: string): string => /\.([^./\\]+)$/.exec(file)?.[1]?.toLowerCase() ?? '';

/** Settings of the user for one server. */
export interface OwnServer {
  command?: string[];
  extensions?: string[];
  enabled?: boolean;
}

/** The known servers with the settings of the user. */
export function languageServers(own: Record<string, OwnServer> = {}): LanguageServer[] {
  const out: LanguageServer[] = [];
  for (const s of LANGUAGE_SERVERS) {
    const o = own[s.id];
    if (o?.enabled === false) continue;
    out.push(o ? { ...s, ...(o.command?.length ? { commands: [o.command] } : {}), ...(o.extensions?.length ? { files: filesOf(o.extensions, s.files) } : {}) } : s);
  }
  for (const [id, o] of Object.entries(own)) {
    if (o.enabled === false || LANGUAGE_SERVERS.some((s) => s.id === id) || !o.command?.length || !o.extensions?.length) continue;
    // A server that is named here comes before a known one for the same files.
    out.unshift({ id, name: id, files: filesOf(o.extensions, {}), commands: [o.command], markers: [], install: { how: `install ${o.command[0]}` } });
  }
  return out;
}

const filesOf = (extensions: string[], known: Record<string, string>): Record<string, string> =>
  Object.fromEntries(extensions.map((e) => e.replace(/^\./, '').toLowerCase()).map((e) => [e, known[e] ?? e]));

export const serverFor = (servers: LanguageServer[], file: string): LanguageServer | undefined => servers.find((s) => Object.hasOwn(s.files, extensionOf(file)));

/** Where a server for `file` starts: the topmost folder up to `top` with one of its files. */
export function rootFor(server: LanguageServer, file: string, top: string): string {
  let root = top;
  let found = false;
  const steps = relative(top, dirname(file)).split(sep).filter(Boolean);
  for (let i = 0, dir = top; ; dir = join(dir, steps[i++]!)) {
    if (!found && server.markers.some((m) => existsSync(join(dir, m)))) {
      root = dir;
      found = true;
    }
    if (i >= steps.length) return root;
  }
}

/** Installed packages of a virtual environment in the project. Its Python is not started for that. */
function packagesOf(root: string): string[] {
  for (const venv of ['.venv', 'venv', 'env']) {
    const lib = join(root, venv, 'lib');
    try {
      const python = readdirSync(lib).find((n) => n.startsWith('python'));
      if (python) return [join(lib, python, 'site-packages')];
    } catch {
      /* not there */
    }
    const windows = join(root, venv, 'Lib', 'site-packages');
    if (existsSync(windows)) return [windows];
  }
  return [];
}

/** Folders with programs that a service started by the system often has not in its PATH. */
function programFolders(home: string): string[] {
  return [join(home, 'go', 'bin'), join(home, '.cargo', 'bin'), join(home, '.local', 'bin'), '/usr/local/go/bin', '/usr/local/bin', '/opt/homebrew/bin', '/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm/bin'];
}

export function searchPath(home: string, path = process.env.PATH ?? ''): string {
  const all = path.split(delimiter).filter(Boolean);
  for (const d of programFolders(home)) if (!all.includes(d) && existsSync(d)) all.push(d);
  return all.join(delimiter);
}

/** A program in the folder of Mercury, then in PATH. */
export function findProgram(name: string, kit: string, path: string): string | undefined {
  if (name.includes('/') || name.includes('\\')) return existsSync(name) ? name : undefined;
  const ends = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const dir of [join(kit, 'node_modules', '.bin'), ...path.split(delimiter)]) for (const e of ends) if (dir && existsSync(join(dir, name + e))) return join(dir, name + e);
  return undefined;
}
