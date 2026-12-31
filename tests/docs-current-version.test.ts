/**
 * Every document describes the current release. Only the changelogs may name older ones, so a reader of
 * SECURITY.md, the README or a help topic never meets a version that is no longer the latest.
 *
 * The released versions come from the headings of CHANGELOG.md. A document fails when it names one of them
 * that is not the version in package.json, as a full number (v5.2.1), as a short one (v5.2) or after a word
 * such as "since". Version numbers of other products are not affected unless Mercury once had the same
 * number; those few are listed in OTHER_PRODUCTS.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(`${root}/${p}`, 'utf8');
const current = JSON.parse(read('package.json')).version as string;
const minorOf = (v: string) => v.split('.').slice(0, 2).join('.');

/** The two files whose purpose is the history. */
const HISTORY = new Set(['CHANGELOG.md', 'docs/CHANGELOG_DETAILS.md']);

/** Lines that name another product whose version number Mercury also had at some time. */
const OTHER_PRODUCTS = [
  /semver\.org\/spec/,
  /^\s*version: '?\d/, // the own version of a plug-in or add-in in a code example
  /mem0ai \d/,
  /greenmail\/standalone:/,
  /@fontsource-variable\/inter \d/, // the text font of the web interface
  /ACP Client \d/, // an extension of VS Code
];

const released = new Set([...read('CHANGELOG.md').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]!));
const releasedMinors = new Set([...released].map(minorOf));

/** A released version other than the current one, or any other number of the 5.x series or of the current major version. */
const isOld = (v: string, now: string) =>
  v !== now && v !== minorOf(now) && (released.has(v) || releasedMinors.has(v) || ['5', now.split('.')[0]].includes(v.split('.')[0]!));

const isDocument = (p: string) =>
  !HISTORY.has(p) &&
  (/\.(md|html|txt)$/.test(p) || /^\.github\/ISSUE_TEMPLATE\//.test(p) || /^Dockerfile/.test(p) ||
    /(^|\/)[^/]*example[^/]*\.ya?ml$/.test(p) || p === 'docker-compose.yml') &&
  !p.startsWith('tests/');

/** Every outdated Mercury version in a text, as "line: match". Embedded pictures are not text. */
export function outdated(text: string, now = current): string[] {
  const hits: string[] = [];
  text.replace(/base64,[A-Za-z0-9+/=]+/g, '').split('\n').forEach((raw, i) => {
    if (OTHER_PRODUCTS.some((re) => re.test(raw))) return;
    const line = raw.replace(/^#+\s+\d+(\.\d+)*\.?\s/, '').replace(/(§|\bsections?\s|\bAbschnitte?\s)\d+(\.\d+)*/gi, ''); // chapter numbers
    const add = (m: string) => hits.push(`${i + 1}: ${m.trim()}`);
    for (const m of line.matchAll(/(?<![\w.-])v?(\d+\.\d+\.\d+)(?![\w-]|\.\d)/g)) if (isOld(m[1]!, now)) add(m[0]);
    for (const m of line.matchAll(/(?<![\w.-])v(\d+\.\d+)(?![\w-]|\.\d)/g)) if (isOld(m[1]!, now)) add(m[0]);
    for (const m of line.matchAll(/\b(?:since|new in|as of|introduced in|added in|seit|neu in|ab)\s+(?:version\s+)?(\d+\.\d+)(?![\w-]|\.\d)/gi)) if (isOld(m[1]!, now)) add(m[0]);
    for (const m of line.matchAll(/\bMercury(?:[ -]Agent)?(?:\*\*)?,?\s+(?:version\s+)?(\d+\.\d+)(?![\w-]|\.\d)/gi)) if (m[1] !== minorOf(now)) add(m[0]);
  });
  return [...new Set(hits)];
}

describe('documents name only the current version', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((p) => p && isDocument(p));

  it('covers the documents a reader opens first', () => {
    for (const p of ['README.md', 'SECURITY.md', 'STATUS.md', 'docs/README.md', 'docs/USER_GUIDE.md', 'docs/GAPS.md', 'docs/help/voice.md', 'docs/help/de/voice.md', 'docs/Mercury_CLI_Cheatsheet.html']) expect(files).toContain(p);
  });

  it('finds an old version in each form and accepts the current one', () => {
    expect(released.has(current)).toBe(true);
    for (const old of ['Security fixes land in v2.0.0.', 'New in v5.20', 'since 5.19 the panel', 'Mercury 4.1 is supported', 'seit v5.18.0', 'prints `mercury 5.8.0`']) expect(outdated(old), old).toHaveLength(1);
    expect(outdated(`Mercury ${current}, v${minorOf(current)}, prints \`mercury ${current}\``)).toEqual([]);
    expect(outdated('Node.js >= 22.5.0, jev-1.13, 127.0.0.1, section 5.9.1, Semantic Versioning https://semver.org/spec/v2.0.0.html')).toEqual([]);
  });

  it.each(files)('%s', (p) => {
    expect(outdated(read(p)), `${p} names an older Mercury version; describe the current state, or move the history to docs/CHANGELOG_DETAILS.md`).toEqual([]);
  });

  it('no tracked picture carries an old version in its file name', () => {
    const pictures = execFileSync('git', ['ls-files', '*.png', '*.jpg', '*.svg', '*.gif', '*.pdf'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(pictures.filter((p) => /v?\d+\.\d+\.\d+/.test(p) && !p.includes(current))).toEqual([]);
  });
});
