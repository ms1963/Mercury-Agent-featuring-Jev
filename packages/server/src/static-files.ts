/**
 * Files of the web interface as they are sent to a browser.
 *
 * Two things here keep a browser from working with a mixture of an old and a new release:
 *
 *  - The ETag comes from the content. It used to come from the time stamp and the size, but npm gives every
 *    file of a package the same time stamp (26 October 1985), so a page that kept its size (6.0.0 and 6.1.0
 *    differ in one digit) was answered with "not modified", and the browser stayed with the old interface.
 *  - Scripts import each other by plain names (`./core.js`). A proxy or content network in front of Mercury can
 *    make browsers keep those for hours, whatever Mercury asks for. So the release is added to every such name
 *    when the file is sent: a new release means new addresses.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { MERCURY_VERSION } from '@mercury/core';

export interface StaticFile {
  body: Buffer;
  etag: string;
}

const cache = new Map<string, StaticFile & { stamp: string }>();

/** Add the release to the scripts this script imports: `from './core.js'` becomes `from './core.js?v=6.3.0'`. */
export function versionImports(source: string, version: string = MERCURY_VERSION): string {
  return source.replace(/^((?:import|export|\})[^'"\n]*)(['"])(\.\/[\w-]+\.js)\2/gm, (_m, before: string, quote: string, path: string) => `${before}${quote}${path}?v=${version}${quote}`);
}

/** Read a file for the browser; kept in memory until the file changes. */
export function staticFile(file: string): StaticFile {
  const st = statSync(file);
  const stamp = `${st.mtimeMs}-${st.size}`;
  const known = cache.get(file);
  if (known?.stamp === stamp) return known;
  const raw = readFileSync(file);
  const body = file.endsWith('.js') ? Buffer.from(versionImports(raw.toString('utf8'))) : raw;
  const entry = { stamp, body, etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` };
  cache.set(file, entry);
  return entry;
}
