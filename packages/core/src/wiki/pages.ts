/**
 * Wiki pages as files: reading, writing, their names and their links.
 *
 * Pages are written by Mercury and by people. A file name or a frontmatter that Mercury would write
 * differently is therefore no reason to skip a page or to change more of it than necessary.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants as FS } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import YAML from 'yaml';
import { foldText } from './search.js';

/** A parsed wiki page. */
export interface WikiPage {
  slug: string;
  title: string;
  /** Source refs recorded in frontmatter, relative to the wiki dir. */
  sources: string[];
  /** ISO timestamp of the last synthesis. */
  synthesized: string;
  /** Declared outgoing links (slugs). */
  links: string[];
  /** Markdown body (frontmatter stripped). */
  body: string;
  /** Frontmatter keys Mercury does not know. They are kept. */
  extra?: Record<string, unknown>;
  /** Absolute path of the page file. */
  path: string;
  /** File mtime in ms (used by delta-lint). */
  mtimeMs: number;
}

export interface WikiIndexEntry {
  title: string;
  slug: string;
  /** Name of the page file. */
  file: string;
}

/** Previous versions kept per page. */
const HISTORY_MAX = 50;
const SLUG_MAX = 100;

const shortHash = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 8);

/** The last part of a path, without the ending .md. */
const baseOf = (name: string): string => foldText(String(name ?? '').trim()).replace(/^.*\//, '').replace(/\.md$/, '').trim();

export function normalizeSlug(slug: string): string {
  return baseOf(slug)
    .replace(/[^\w\- ]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * The slug of a page, link or file name. Letters outside a-z cannot be part of it; a short hash then
 * keeps two such names apart. Empty when the name holds no letter or digit at all.
 */
export function slugFor(name: string): string {
  const base = baseOf(name);
  const slug = normalizeSlug(name);
  const lost = /[\p{L}\p{N}]/u.test(base.replace(/\w+/g, ''));
  if (!lost && slug.length <= SLUG_MAX) return slug;
  const hash = shortHash(base.replace(/\s+/g, '-'));
  return `${slug.slice(0, SLUG_MAX - 10).replace(/-$/, '') || 'page'}-${hash}`;
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined).map(String) : typeof v === 'string' && v.trim() ? [v.trim()] : []);

/** Split a frontmatter+body markdown file into a WikiPage. */
export function parsePage(slug: string, raw: string, path: string, mtimeMs: number): WikiPage {
  let data: Record<string, unknown> = {};
  const text = raw.replace(/^\uFEFF/, '');
  let body = text;
  const m = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (m) {
    // Anything that is not a set of keys is text of the page (or a mistake in it) and stays visible.
    try {
      const parsed: unknown = m[1]?.trim() ? YAML.parse(m[1]) : {};
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
        body = text.slice(m[0].length);
      }
    } catch {
      // see above
    }
  }
  const { title, slug: _slug, sources, synthesized, links, ...extra } = data;
  const name = typeof title === 'string' || typeof title === 'number' || typeof title === 'boolean' ? String(title).trim() : '';
  const page: WikiPage = {
    slug,
    title: name || slug,
    sources: list(sources),
    synthesized: typeof synthesized === 'string' ? synthesized : '',
    links: list(links).map(slugFor).filter(Boolean),
    body: body.replace(/^(?:[ \t]*\r?\n)+/, ''),
    path,
    mtimeMs,
  };
  if (Object.keys(extra).length) page.extra = extra;
  return page;
}

export function renderPage(page: Pick<WikiPage, 'slug' | 'title' | 'sources' | 'synthesized' | 'links' | 'body' | 'extra'>): string {
  const eol = page.body.includes('\r\n') ? '\r\n' : '\n';
  const head = YAML.stringify({ title: page.title, slug: page.slug, sources: page.sources, synthesized: page.synthesized, links: page.links, ...page.extra }, { lineWidth: 0 }).trimEnd();
  return `---${eol}${head.replace(/\r?\n/g, eol)}${eol}---${eol}${eol}${page.body.replace(/\s+$/, '')}${eol}`;
}

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** `page.md "Title"` → `page.md`. */
function withoutTitle(target: string): string {
  const quote = target.at(-1);
  if (quote !== '"' && quote !== "'") return target;
  const open = target.lastIndexOf(quote, target.length - 2);
  return open > 0 && /\s/.test(target[open - 1]!) ? target.slice(0, open) : target;
}

/** File name of the page a markdown link leads to. Undefined for web addresses, anchors and raw sources. */
function pageFile(target: string): string | undefined {
  const t = target.trim();
  const href = (/^<([^<>]*)>/.exec(t)?.[1] ?? withoutTitle(t)).trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')) return undefined;
  const path = decode(href.split(/[?#]/, 1)[0]!);
  if (!/\.md$/i.test(path) || /(?:^|\/)raw\//.test(path)) return undefined;
  return path.slice(path.lastIndexOf('/') + 1);
}

const LINK = /\[((?:\\.|[^[\]\\])*)\]\((<[^<>]*>[^()]*|(?:[^()]|\([^()]*\))+)\)/g;

/** Parse the links of index.md to page files into entries. */
export function parseIndex(raw: string): WikiIndexEntry[] {
  const entries: WikiIndexEntry[] = [];
  const seen = new Set<string>();
  for (const m of raw.matchAll(LINK)) {
    const file = pageFile(m[2]!);
    const slug = file ? slugFor(file) : '';
    if (!file || !slug || seen.has(file)) continue;
    seen.add(file);
    entries.push({ title: m[1]!.replace(/\\([[\]\\])/g, '$1'), slug, file });
  }
  return entries;
}

export function renderIndex(pages: WikiPage[]): string {
  const lines = ['# Wiki Index', '', `_${pages.length} page${pages.length === 1 ? '' : 's'}. Maintained automatically on ingest._`, ''];
  for (const p of pages) {
    const file = encodeURIComponent(basename(p.path)).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
    lines.push(`- [${p.title.replace(/\s+/g, ' ').replace(/[[\]\\]/g, '\\$&')}](wiki/${file})`);
  }
  lines.push('');
  return lines.join('\n');
}

/** Extract internal links from a page body: `[t](slug.md)`, `[t](wiki/slug.md)` and `[[slug]]`. */
export function extractBodyLinks(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(LINK)) {
    const file = pageFile(m[2]!);
    if (file) out.add(slugFor(file));
  }
  for (const m of body.matchAll(/\[\[([^[\]]+)\]\]/g)) out.add(slugFor(m[1]!.split(/[|#]/, 1)[0]!));
  out.delete('');
  return [...out];
}

// ---- files -------------------------------------------------------------------

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;

/** Write a file so that a reader sees either the old or the new text, never a part of it. */
export async function writeFileAtomic(path: string, text: string): Promise<void> {
  const target = await realpath(path).catch(() => path);
  const mode = await stat(target).then(
    (s) => s.mode & 0o777,
    () => undefined,
  );
  const tmp = join(dirname(target), `.${basename(target).slice(0, 100)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, text, { encoding: 'utf8', flag: 'wx', ...(mode === undefined ? {} : { mode: mode | 0o200 }) });
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** The page files of one wiki. */
export class WikiPages {
  /** Parsed pages by path. The same file version always yields the same object. */
  private cache = new Map<string, { version: string; page: WikiPage }>();

  constructor(
    readonly dir: string,
    private readonly historyDir: string,
  ) {}

  /** All pages, by file name. */
  async list(): Promise<WikiPage[]> {
    let files: string[];
    try {
      files = (await readdir(this.dir)).filter((f) => /\.md$/i.test(f) && !f.startsWith('.')).sort();
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return [];
      throw err;
    }
    const slugs = new Map<string, string>();
    const taken = new Set<string>();
    for (const f of files) {
      const slug = slugFor(f);
      if (f !== `${slug}.md`) continue;
      slugs.set(f, slug);
      taken.add(slug);
    }
    for (const f of files) {
      if (slugs.has(f)) continue;
      let slug = slugFor(f);
      if (!slug || taken.has(slug)) slug = `${slug || 'page'}-${shortHash(f)}`;
      slugs.set(f, slug);
      taken.add(slug);
    }
    const next = new Map<string, { version: string; page: WikiPage }>();
    const pages: WikiPage[] = [];
    for (let i = 0; i < files.length; i += 64) {
      const read = await Promise.all(files.slice(i, i + 64).map((f) => this.load(join(this.dir, f), slugs.get(f)!)));
      for (const entry of read) {
        if (!entry) continue;
        next.set(entry.page.path, entry);
        pages.push(entry.page);
      }
    }
    this.cache = next;
    return pages;
  }

  private async load(path: string, slug: string): Promise<{ version: string; page: WikiPage } | undefined> {
    try {
      const st = await stat(path);
      if (!st.isFile()) return undefined;
      const version = `${slug}:${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
      const known = this.cache.get(path);
      if (known?.version === version) return known;
      return { version, page: parsePage(slug, await readFile(path, 'utf8'), path, st.mtimeMs) };
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return undefined;
      throw err;
    }
  }

  async get(slug: string): Promise<WikiPage | undefined> {
    const wanted = slugFor(slug);
    return (await this.list()).find((p) => p.slug === wanted);
  }

  /** Write a page, to the file it came from when there is one. */
  async write(page: Omit<WikiPage, 'path' | 'mtimeMs'>, prior?: WikiPage): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFileAtomic(prior?.path ?? join(this.dir, `${page.slug}.md`), renderPage(page));
  }

  /** Keep the present version of a page in history/<slug>/<time>.md. */
  async keepVersion(page: WikiPage, at: string): Promise<void> {
    const dir = join(this.historyDir, page.slug);
    await mkdir(dir, { recursive: true });
    const name = at.replace(/[:.]/g, '-');
    for (let i = 0; i < 1000; i++) {
      try {
        await copyFile(page.path, join(dir, `${name}${i ? `_${String(i).padStart(3, '0')}` : ''}.md`), FS.COPYFILE_EXCL);
        break;
      } catch (err) {
        if (errorCode(err) !== 'EEXIST') throw err;
      }
    }
    const old = (await readdir(dir)).filter((f) => f.endsWith('.md')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - HISTORY_MAX))) await rm(join(dir, f), { force: true });
  }
}
