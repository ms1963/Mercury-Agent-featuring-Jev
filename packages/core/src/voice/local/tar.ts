/** A small reader for npm archives (.tgz): plain files only, always below the target folder. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

const text = (b: Buffer, from: number, len: number): string => {
  const part = b.subarray(from, from + len);
  const end = part.indexOf(0);
  return part.subarray(0, end < 0 ? len : end).toString('utf8');
};

/** The `path` record of a pax header, which carries names longer than 100 characters. */
const paxPath = (data: Buffer): string | undefined => /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1];

/** Unpack `archive` into `target`; the first path part (npm's `package/`) is dropped. Returns the files written. */
export function unpackTgz(archive: Buffer, target: string): string[] {
  const tar = gunzipSync(archive);
  const written: string[] = [];
  let longName: string | undefined;
  for (let at = 0; at + 512 <= tar.length; ) {
    const name = text(tar, at, 100);
    if (!name) break; // the archive ends with empty blocks
    const size = parseInt(text(tar, at + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(tar[at + 156]!);
    const prefix = text(tar, at + 257, 5) === 'ustar' ? text(tar, at + 345, 155) : '';
    const data = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') longName = paxPath(data);
    else if (type === 'L') longName = data.toString('utf8').replace(/\0+$/, '');
    if (type === 'x' || type === 'L' || type === 'g') continue;
    const full = longName ?? (prefix ? `${prefix}/${name}` : name);
    longName = undefined;
    if (type !== '0' && type !== '\0') continue; // folders are made as needed; links are never followed
    const rel = normalize(full.split('/').slice(1).join('/'));
    if (!rel || rel === '.' || rel.startsWith('..') || rel.startsWith(sep) || /^[a-z]:/i.test(rel)) continue;
    const path = join(target, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    written.push(path);
  }
  return written;
}
