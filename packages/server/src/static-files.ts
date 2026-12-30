/**
 * Files of the web interface as they are sent to a browser.
 *
 * Three things here keep a browser from working with a mixture of an old and a new release:
 *
 *  - The ETag comes from the content. It used to come from the time stamp and the size, but npm gives every
 *    file of a package the same time stamp (26 October 1985), so a page that kept its size (6.0.0 and 6.1.0
 *    differ in one digit) was answered with "not modified", and the browser stayed with the old interface.
 *  - index.html names every file with a tag made from the content of all files (`app.js?v=6.4.0-1a2b3c4d`). A
 *    proxy or content network in front of Mercury can make browsers keep files for hours, whatever Mercury
 *    asks for; other content means other addresses.
 *  - A script passes the tag it was asked for with on to the scripts it imports (`./core.js`). It must not add a
 *    tag of its own: between the arrival of new files and the restart, the old process then wrote its own
 *    release into new scripts, browsers kept them, and after the restart half of the page used a second copy
 *    of core.js, one without texts ("emptyTitle" instead of "Start a conversation").
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MERCURY_VERSION } from '@mercury/core';

export interface StaticFile {
  body: Buffer;
  etag: string;
}

const cache = new Map<string, StaticFile & { stamp: string }>();

/** Add the tag to the scripts this script imports: `from './core.js'` becomes `from './core.js?v=<tag>'`. */
export function versionImports(source: string, tag: string): string {
  return source.replace(/^((?:import|export|\})[^'"\n]*)(['"])(\.\/[\w-]+\.js)\2/gm, (_m, before: string, quote: string, path: string) => `${before}${quote}${path}?v=${tag}${quote}`);
}

/** Read a file; kept in memory until it changes. The change time counts too: npm sets the other one to 1985. */
function read(file: string): StaticFile {
  const st = statSync(file);
  const stamp = `${st.mtimeMs}-${st.ctimeMs}-${st.size}`;
  const known = cache.get(file);
  if (known?.stamp === stamp) return known;
  const body = readFileSync(file);
  const entry = { stamp, body, etag: etagOf(body) };
  cache.set(file, entry);
  return entry;
}

const etagOf = (body: Buffer): string => `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`;

/** The tag of the files in this folder: the release and a short sum of all contents. */
export function buildTag(dir: string): string {
  const sum = createHash('sha256');
  const names = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  for (const name of names.sort()) sum.update(`${name.slice(dir.length)} ${read(name).etag}\n`);
  return `${MERCURY_VERSION}-${sum.digest('hex').slice(0, 8)}`;
}

/**
 * A file for the browser. `asked` is the tag in the address of the request. It ends up in a script, so
 * anything but letters, digits, dots and hyphens is ignored.
 */
export function staticFile(file: string, dir: string, asked?: unknown): StaticFile {
  const plain = read(file);
  const script = file.endsWith('.js');
  if (!script && !file.endsWith('.html')) return plain;
  const tag = script && typeof asked === 'string' && /^[\w.-]{1,64}$/.test(asked) ? asked : buildTag(dir);
  const text = plain.body.toString('utf8');
  const body = Buffer.from(script ? versionImports(text, tag) : text.replace(/\?v=[\w.-]+/g, `?v=${tag}`));
  return { body, etag: etagOf(body) };
}
