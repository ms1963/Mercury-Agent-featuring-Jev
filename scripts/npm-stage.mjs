#!/usr/bin/env node
/**
 * Build a publishable npm package for Mercury from this monorepo.
 *
 * The repository root stays `private` (it is a workspace root, not a package). This script stages a
 * self-contained package in `.npm-stage/`:
 *
 *   .npm-stage/
 *     package.json            name "mercury-agent-jev", bin "mercury", third-party deps only
 *     bin/mercury.js          tiny wrapper that runs the bundled CLI
 *     node_modules/@mercury/* the seven workspace packages (package.json + dist [+ server public])
 *     locales/ docs/help/ skills/ personalities/ workflows/ tools/ plugins/   bundled assets (found by assetsDir())
 *     scripts/self-update.sh  run by the Web UI self-update of an npm install (MERCURY_UPDATE_KIND=npm)
 *
 * The seven @mercury/* packages are listed in `bundleDependencies`, so they ship inside the tarball;
 * zod / yaml / fastify / the MCP SDK are ordinary dependencies of the top-level package that npm
 * installs (they are stripped from the bundled copies, see below). Nothing under
 * @mercury/* is ever published to the registry on its own.
 *
 * Usage:
 *   npm run build && node scripts/npm-stage.mjs            # stage + `npm pack --dry-run`
 *   node scripts/npm-stage.mjs --pack                      # stage + write the .tgz into the repo root
 *   node scripts/npm-stage.mjs --publish                   # stage + `npm publish` (needs npm auth)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const NPM_NAME = 'mercury-agent-jev';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = join(ROOT, '.npm-stage');
const WORKSPACES = ['core', 'tools', 'mcp', 'gateway', 'runtime', 'server', 'cli'];
const ASSETS = ['locales', 'docs/help', 'skills', 'personalities', 'workflows', 'tools', 'plugins'];
const TOP_FILES = ['README.md', 'LICENSE', 'CHANGELOG.md', 'mercury.example.yaml', '.env.example'];
export const SCRIPT_FILES = ['scripts/self-update.sh'];

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** Copy a dist tree, skipping build-info and source maps of the TypeScript build. */
function copyDist(from, to) {
  cpSync(from, to, { recursive: true, filter: (src) => !/\.tsbuildinfo$/.test(src) });
}

export function stage() {
  const rootPkg = readJson(join(ROOT, 'package.json'));
  const version = rootPkg.version;
  for (const ws of WORKSPACES) {
    if (!existsSync(join(ROOT, 'packages', ws, 'dist'))) {
      throw new Error(`packages/${ws}/dist is missing; run \`npm run build\` first`);
    }
  }
  rmSync(STAGE, { recursive: true, force: true });
  mkdirSync(STAGE, { recursive: true });

  // 1. The workspace packages, as bundled dependencies.
  const external = {};
  for (const ws of WORKSPACES) {
    const src = join(ROOT, 'packages', ws);
    const dst = join(STAGE, 'node_modules', '@mercury', ws);
    const pkg = readJson(join(src, 'package.json'));
    if (pkg.version !== version) throw new Error(`packages/${ws} is ${pkg.version}, root is ${version}`);
    for (const [dep, range] of Object.entries(pkg.dependencies ?? {})) {
      if (dep.startsWith('@mercury/')) continue;
      if (external[dep] && external[dep] !== range) throw new Error(`conflicting ranges for ${dep}: ${external[dep]} vs ${range}`);
      external[dep] = range;
    }
    mkdirSync(dst, { recursive: true });
    // Only the sibling @mercury/* edges stay on the bundled copies. External deps are hoisted to the
    // top-level package: npm treats every dependency of a bundled package as part of the bundle and
    // would otherwise skip fetching them, leaving empty directories (zod, yaml, fastify, ...).
    const copy = { ...pkg, private: true };
    delete copy.devDependencies;
    delete copy.scripts;
    copy.dependencies = Object.fromEntries(Object.entries(pkg.dependencies ?? {}).filter(([d]) => d.startsWith('@mercury/')));
    writeFileSync(join(dst, 'package.json'), JSON.stringify(copy, null, 2) + '\n');
    copyDist(join(src, 'dist'), join(dst, 'dist'));
    if (ws === 'server') cpSync(join(src, 'public'), join(dst, 'public'), { recursive: true });
  }

  // 2. Bundled assets + top-level docs.
  for (const a of ASSETS) cpSync(join(ROOT, a), join(STAGE, a), { recursive: true, filter: (s) => !/__pycache__|\.DS_Store$/.test(s) });
  for (const f of TOP_FILES) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(STAGE, f));
  // The Web UI self-update of an npm install runs this script with MERCURY_UPDATE_KIND=npm (§2bw).
  for (const f of SCRIPT_FILES) {
    mkdirSync(dirname(join(STAGE, f)), { recursive: true });
    cpSync(join(ROOT, f), join(STAGE, f));
    chmodSync(join(STAGE, f), 0o755);
  }

  // 3. The bin wrapper (bin.js runs main() on import).
  mkdirSync(join(STAGE, 'bin'), { recursive: true });
  writeFileSync(join(STAGE, 'bin', 'mercury.js'), "#!/usr/bin/env node\nimport '../node_modules/@mercury/cli/dist/bin.js';\n");
  chmodSync(join(STAGE, 'bin', 'mercury.js'), 0o755);

  // 4. The published manifest.
  const bundled = WORKSPACES.map((w) => `@mercury/${w}`);
  const manifest = {
    name: NPM_NAME,
    version,
    description: 'Mercury - the self-hosted agent you can actually govern: tool approvals, rules as config, budgets and step-by-step run replay.',
    keywords: ['agentic-ai', 'ai-agent', 'llm', 'self-hosted', 'mcp', 'governance', 'typescript', 'openrouter', 'ollama'],
    homepage: 'https://github.com/ms1963/Mercury-Agent-featuring-Jev#readme',
    repository: { type: 'git', url: 'git+https://github.com/ms1963/Mercury-Agent-featuring-Jev.git' },
    bugs: { url: 'https://github.com/ms1963/Mercury-Agent-featuring-Jev/issues' },
    license: rootPkg.license ?? 'MIT',
    author: 'Michael Stal',
    type: 'module',
    engines: rootPkg.engines,
    bin: { mercury: 'bin/mercury.js' },
    files: ['bin/', ...ASSETS.map((a) => `${a}/`), ...TOP_FILES, ...SCRIPT_FILES],
    dependencies: Object.fromEntries([...bundled.map((b) => [b, version]), ...Object.entries(external).sort()]),
    bundleDependencies: bundled,
    publishConfig: { access: 'public' },
  };
  writeFileSync(join(STAGE, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { stageDir: STAGE, manifest };
}

/**
 * Run npm. On Windows npm is `npm.cmd`, which execFileSync cannot spawn without a shell (ENOENT, and
 * EINVAL since Node 18.20.2), so it goes through the shell there with arguments quoted.
 */
function npm(args, opts) {
  if (process.platform !== 'win32') return execFileSync('npm', args, opts);
  const quoted = args.map((a) => (/^[\w@.,/:\\=+-]+$/.test(a) ? a : `"${a}"`));
  return execFileSync('npm.cmd', quoted, { ...opts, shell: true });
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const { stageDir, manifest } = stage();
  console.log(`staged ${manifest.name}@${manifest.version} in ${stageDir}`);
  if (args.has('--publish')) {
    npm(['publish'], { cwd: stageDir, stdio: 'inherit' });
  } else if (args.has('--pack')) {
    npm(['pack', '--pack-destination', ROOT], { cwd: stageDir, stdio: 'inherit' });
    // The last line is the tarball of this version (older ones may still lie around in the root).
    console.log(`${NPM_NAME}-${manifest.version}.tgz`);
  } else {
    npm(['pack', '--dry-run'], { cwd: stageDir, stdio: 'inherit' });
  }
}
