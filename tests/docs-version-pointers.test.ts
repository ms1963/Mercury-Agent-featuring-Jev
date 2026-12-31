/** v5.12.0: explicit "current version" pointers in the docs must match the root package.json version. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const version = JSON.parse(read('package.json')).version as string;
const grab = (p: string, re: RegExp) => {
  const m = read(p).match(re);
  expect(m, `${p} lacks a current-version pointer matching ${re}`).not.toBeNull();
  return m![1];
};

describe('docs version pointers', () => {
  it('STATUS.md title is current', () => expect(grab('STATUS.md', /^# Mercury — Build Status \(honest snapshot, [^,]+, through v(\d+\.\d+\.\d+)\)/m)).toBe(version));
  it('README release badge is current', () => expect(grab('README.md', /badge\/release-v(\d+\.\d+\.\d+)-/)).toBe(version));
  it('docs/README.md has no stale explicit current-version pointer', () => {
    for (const m of read('docs/README.md').matchAll(/current (?:release|version)[^\n]*?v?(\d+\.\d+\.\d+)/gi)) expect(m[1]).toBe(version);
  });
});
