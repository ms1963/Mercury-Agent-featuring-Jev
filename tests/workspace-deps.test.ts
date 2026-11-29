/**
 * Workspace cross-dependency consistency (v3.0.1 CI fix).
 *
 * Every internal "@mercury/*" dependency range declared by a workspace package MUST be
 * satisfiable by the current monorepo version. If a release bumps the package `version`
 * fields but leaves the internal ranges pointing at an older major (e.g. "^2.1.0" while
 * the packages are 3.x), `npm ci` can no longer resolve the sibling packages from the
 * local workspaces and falls back to the public registry — where these private packages
 * do not exist — breaking CI and the Docker image build with a 404.
 *
 * This guard reproduces that failure class cheaply: it asserts the declared range for
 * each internal dependency accepts the current version of the sibling it points at.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKGS = join(ROOT, 'packages');

type Pkg = { name?: string; version?: string; [k: string]: unknown };
const DEP_SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

/**
 * Minimal, dependency-free range check covering the forms used for internal workspace deps:
 * "*" / "" (any), exact "x.y.z", caret "^x.y.z" and tilde "~x.y.z". The npm workspace
 * protocol ("workspace:*") always resolves locally, so it is accepted unconditionally.
 */
function rangeAccepts(version: string, range: string): boolean {
  const r = range.trim();
  if (r === '' || r === '*' || r === 'latest' || r.startsWith('workspace:')) return true;
  const v = version.split('.').map(Number);
  const op = r[0] === '^' || r[0] === '~' ? r[0] : '=';
  const b = (op === '=' ? r : r.slice(1)).split('.').map(Number);
  if (v.some(Number.isNaN) || b.some(Number.isNaN) || v.length < 3 || b.length < 3) return false;
  if (op === '=') return v[0] === b[0] && v[1] === b[1] && v[2] === b[2];
  if (op === '^') {
    if (v[0] !== b[0]) return false; // caret: locked to major (for major >= 1)
  } else {
    if (v[0] !== b[0] || v[1] !== b[1]) return false; // tilde: locked to major.minor
  }
  // version must be >= base within the allowed window
  if (v[1] !== b[1]) return v[1] > b[1];
  return v[2] >= b[2];
}

/** Read every workspace package.json (root + each packages/* dir). */
function workspaces(): { file: string; pkg: Pkg }[] {
  const out: { file: string; pkg: Pkg }[] = [];
  const rootFile = join(ROOT, 'package.json');
  out.push({ file: rootFile, pkg: JSON.parse(readFileSync(rootFile, 'utf8')) });
  for (const entry of readdirSync(PKGS)) {
    const file = join(PKGS, entry, 'package.json');
    if (existsSync(file) && statSync(join(PKGS, entry)).isDirectory()) {
      out.push({ file, pkg: JSON.parse(readFileSync(file, 'utf8')) });
    }
  }
  return out;
}

describe('workspace internal dependency ranges', () => {
  const all = workspaces();
  const versionByName = new Map<string, string>();
  for (const { pkg } of all) {
    if (pkg.name && pkg.version) versionByName.set(pkg.name, pkg.version);
  }

  it('discovers the @mercury/* workspace packages', () => {
    const names = [...versionByName.keys()].filter((n) => n.startsWith('@mercury/'));
    expect(names.length).toBeGreaterThanOrEqual(5);
  });

  it('every internal @mercury/* dependency range is satisfied by the sibling current version', () => {
    const problems: string[] = [];
    for (const { pkg } of all) {
      for (const section of DEP_SECTIONS) {
        const deps = (pkg[section] as Record<string, string> | undefined) ?? {};
        for (const [dep, range] of Object.entries(deps)) {
          if (!dep.startsWith('@mercury/')) continue;
          const current = versionByName.get(dep);
          // internal deps must point at a sibling workspace, not the registry
          expect(current, `${pkg.name} -> ${dep} is not a known workspace package`).toBeTruthy();
          if (current && !rangeAccepts(current, range)) {
            problems.push(`${pkg.name}: "${dep}": "${range}" does not accept current ${dep}@${current}`);
          }
        }
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
});
