/**
 * WikiService — Karpathy's "LLM Wiki" pattern as a first-class Mercury feature.
 *
 * Instead of query-time RAG, the LLM synthesises knowledge into a human-readable,
 * cross-linked markdown wiki at INGESTION time. On-disk layout (under `dir`):
 *
 *   raw/        immutable original sources (read-only; read, never modified)
 *   wiki/       LLM-authored markdown pages with YAML frontmatter, cross-linked
 *   history/    previous versions of changed pages
 *   index.md    table of contents / entry points (maintained deterministically)
 *   log.md      append-only log of ingest/lint operations
 *   SCHEMA.md   page conventions / schema
 *   .wiki-state.json  small state file (last-lint marker)
 *
 * Operations: ingest, query, lint (with delta-lint), and contextFor, which finds the pages
 * that belong to a text without a model. All LLM work is injected as a `WikiLlm` so the
 * runtime wires the real LLMService (inheriting its circuit-breaker + retry) while tests
 * inject a deterministic implementation — no mock provider ever runs in production paths.
 *
 * The model proposes changes to pages; this service carries them out so that a page never
 * loses what it says (see merge.ts).
 */
import { createHash } from 'node:crypto';
import { constants as FS } from 'node:fs';
import { appendFile, chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { SingleFlight } from '../reliability/index.js';
import { errorMessage } from '../types/common.js';
import { WikiError, WikiFormatError } from './errors.js';
import { withWikiLock } from './lock.js';
import { applyEdit, cleanModelText, mergeAppend, mergeContent } from './merge.js';
import { WikiPages, exists, extractBodyLinks, renderIndex, slugFor, writeFileAtomic, type WikiPage } from './pages.js';
import { WikiSearch, excerptOf, fairShares, foldText, hasTopic, questionTerms, relevantHits, wikiTokens, type WikiHit, type WikiTerms } from './search.js';
import { MAX_PARTS, MIN_PART_CHARS, OVERLAP_CHARS, looksBinary, splitSource } from './source.js';

export { WikiError, WikiFormatError } from './errors.js';
export { extractBodyLinks, normalizeSlug, parseIndex, parsePage, type WikiPage } from './pages.js';

/** Input handed to the LLM to synthesise/update wiki pages for one new source. */
export interface WikiSynthesisInput {
  /** Path of the source relative to the wiki dir, e.g. "raw/notes.txt". */
  sourceRef: string;
  sourceText: string;
  /** Existing wiki pages, the most relevant ones first, so the model can extend them and add cross-links. */
  existingPages: WikiPageView[];
  /** Optional caller guidance. */
  instruction?: string;
  /** The rules the owner of the wiki wrote into SCHEMA.md. Unset while the file is the one Mercury created. */
  conventions?: string;
  /** Set when a long source is read in parts. `before` is the end of the previous part. */
  part?: { index: number; total: number; before: string };
}

/**
 * What the LLM wants to write to a page. For an existing page `append` adds text, `edits` change
 * statements, and `content` is a complete new version. For a new page `content` is its body
 * (markdown, no frontmatter).
 */
export interface WikiSynthesizedPage {
  slug: string;
  title?: string;
  content?: string;
  append?: string;
  edits?: Array<{ find: string; replace: string }>;
  /** Outgoing links (slugs of other pages). */
  links?: string[];
}

export interface WikiAnswerInput {
  question: string;
  pages: WikiPageView[];
}

export interface WikiContradictionInput {
  pages: WikiPageView[];
}

export interface WikiContradiction {
  /** Slugs of the pages that contradict each other. */
  pages: string[];
  detail: string;
}

/** LLM operations the wiki needs. Injected: real LLMService in runtime, fake in tests. */
export interface WikiLlm {
  synthesize(input: WikiSynthesisInput): Promise<WikiSynthesizedPage[]>;
  answer(input: WikiAnswerInput): Promise<string>;
  detectContradictions(input: WikiContradictionInput): Promise<WikiContradiction[]>;
  /** Slugs of the pages that could answer a question whose words do not lead to them, best first. */
  selectPages?(input: WikiAnswerInput): Promise<string[]>;
}

export interface WikiServiceOptions {
  /** Root directory of the wiki (raw/, wiki/, index.md, ...). */
  dir: string;
  /** Schema/convention file name under `dir` (default "SCHEMA.md"). */
  schemaFile?: string;
  /** Pages shorter than this (body chars) are flagged as stubs (default 200). */
  stubMinChars?: number;
  /** LLM backend. Optional: ingest/query require it; lint degrades without it. */
  llm?: WikiLlm;
  /** Injectable clock for deterministic tests. */
  clock?: () => Date;
}

/** A lighter view passed to the LLM (no fs metadata). */
export interface WikiPageView {
  slug: string;
  title: string;
  sources: string[];
  content: string;
}

export interface WikiIngestResult {
  source: string;
  pages: string[];
  created: string[];
  updated: string[];
  /** Parts of the source or changes to a page that could not be taken over. */
  warnings?: string[];
}

export interface WikiQueryResult {
  answer: string;
  /** Slugs of the wiki pages consulted. */
  pages: string[];
  /** Underlying raw source files cited. */
  sources: string[];
}

/** A page that belongs to a text, with the passages that belong to it. */
export interface WikiContextPage {
  slug: string;
  title: string;
  sources: string[];
  /** The whole page, or an excerpt with [...] for left-out text. */
  text: string;
  full: boolean;
  /** The whole page. */
  content: string;
}

export interface WikiContext {
  /** Number of pages in the wiki. */
  total: number;
  /** False when the text holds nothing to search for (a greeting, "go on"). */
  searched: boolean;
  pages: WikiContextPage[];
}

export type WikiIssueType = 'orphan' | 'broken-link' | 'stub' | 'stale' | 'contradiction';
export type WikiSeverity = 'error' | 'warning' | 'info';

export interface WikiLintIssue {
  type: WikiIssueType;
  severity: WikiSeverity;
  /** Slug of the page the issue is about (if page-scoped). */
  page?: string;
  detail: string;
  /** Other slugs/sources involved. */
  related?: string[];
}

export interface WikiLintReport {
  issues: WikiLintIssue[];
  checkedPages: number;
  totalPages: number;
  delta: boolean;
  /** Whether the LLM contradiction check actually ran. */
  llmUsed: boolean;
  ranAt: string;
  previousLintAt?: string;
}

export interface WikiStatus {
  dir: string;
  initialized: boolean;
  pages: number;
  sources: number;
  lastLintAt?: string;
  lastIngestAt?: string;
}

interface WikiState {
  lastLintAt?: string;
  lastIngestAt?: string;
  /** Where the sources that came from a file were read, by their name in raw/. */
  origins?: Record<string, WikiOrigin>;
}

/** The file a source was copied from, and what it contained then. */
interface WikiOrigin {
  path: string;
  sha256: string;
  at: string;
}

const STATE_FILE = '.wiki-state.json';
const NO_PAGES = 'The wiki has no pages yet; nothing to answer from.';
const DEFAULT_K = 6;
const MAX_K = 50;
/** Page text given to the model for one answer. */
const ANSWER_CHARS = 60_000;
/** Below this size an excerpt says too little to be worth its place. */
const MIN_EXCERPT_CHARS = 400;
/** Rules of the owner that are sent along with every source. */
const CONVENTIONS_CHARS = 8_000;
/** Pieces of a source that may fail before an ingest gives up. */
const MAX_FAILED_PARTS = 5;

/** What one ingest has done so far. */
interface IngestRun {
  ref: string;
  created: Set<string>;
  updated: Set<string>;
  /** Pages whose previous version is already kept. */
  kept: Set<string>;
  warnings: string[];
}

export class WikiService {
  readonly dir: string;
  private readonly rawDir: string;
  private readonly wikiDir: string;
  private readonly indexPath: string;
  private readonly logPath: string;
  private readonly schemaName: string;
  private readonly schemaPath: string;
  private readonly statePath: string;
  private readonly stubMinChars: number;
  private readonly llm?: WikiLlm;
  private readonly now: () => Date;
  private readonly files: WikiPages;
  private initialized = false;
  private search?: WikiSearch<WikiPage>;
  /** Coalesces identical concurrent queries. */
  private readonly queryFlight = new SingleFlight<string, WikiQueryResult>();

  constructor(options: WikiServiceOptions) {
    this.dir = options.dir;
    this.rawDir = join(this.dir, 'raw');
    this.wikiDir = join(this.dir, 'wiki');
    this.indexPath = join(this.dir, 'index.md');
    this.logPath = join(this.dir, 'log.md');
    this.schemaName = options.schemaFile ?? 'SCHEMA.md';
    this.schemaPath = join(this.dir, this.schemaName);
    this.statePath = join(this.dir, STATE_FILE);
    this.stubMinChars = options.stubMinChars ?? 200;
    this.llm = options.llm;
    this.now = options.clock ?? (() => new Date());
    this.files = new WikiPages(this.wikiDir, join(this.dir, 'history'));
  }

  /** Lazily create the directory structure and seed schema/index/log if absent. */
  async init(): Promise<void> {
    if (this.initialized && (await exists(this.wikiDir))) return;
    await mkdir(this.rawDir, { recursive: true });
    await mkdir(this.wikiDir, { recursive: true });
    await seed(this.schemaPath, DEFAULT_SCHEMA);
    await seed(this.indexPath, SEED_INDEX);
    await seed(this.logPath, SEED_LOG);
    this.initialized = true;
  }

  /**
   * Ingest a new source: copy/write it immutably into raw/, have the LLM say what is new in it,
   * add that to the wiki pages without removing anything from them, maintain cross-links +
   * index.md, and append to log.md. A long source is read in parts.
   *
   * @param sourcePathOrText a filesystem path, or (with opts.asText) the literal text.
   */
  async ingest(sourcePathOrText: string, opts: { asText?: boolean; name?: string; instruction?: string; signal?: AbortSignal } = {}): Promise<WikiIngestResult> {
    await this.init();
    if (!this.llm) throw new WikiError('ingest requires an LLM backend (no provider configured)');

    const { ref, text, origin } = await this.importSource(sourcePathOrText, opts);
    const run: IngestRun = { ref, created: new Set(), updated: new Set(), kept: new Set(), warnings: [] };
    const conventions = await this.conventions();
    if (conventions && conventions.length > CONVENTIONS_CHARS) run.warnings.push(`only the first ${CONVENTIONS_CHARS} characters of ${this.schemaName} were used`);
    const failure = await this.readSource(run, text, { ...opts, conventions: conventions?.slice(0, CONVENTIONS_CHARS) });
    const pages = [...run.created, ...run.updated];
    if (!pages.length) throw failure ?? new WikiError('synthesis produced no pages');

    await this.locked(async () => {
      await this.rebuildIndex();
      await this.appendLog('ingest', `source=${ref} pages=${pages.join(',')} created=${run.created.size} updated=${run.updated.size}`);
      const origins = origin ? { origins: { ...(await this.readState()).origins, [ref]: origin } } : {};
      await this.patchState({ lastIngestAt: this.nowIso(), ...origins });
    });
    if (failure) throw new WikiError(`${ref} was read only in part: ${errorMessage(failure)}. Already written: ${pages.join(', ')}. Ingest the source again to complete it.`);
    return { source: ref, pages, created: [...run.created], updated: [...run.updated], ...(run.warnings.length ? { warnings: run.warnings } : {}) };
  }

  /** Read the source part by part and write what each part adds. Returns the error that ended it early. */
  private async readSource(run: IngestRun, text: string, opts: { instruction?: string; conventions?: string; signal?: AbortSignal }): Promise<Error | undefined> {
    const work = splitSource(text).map((part) => ({ part, repeated: false }));
    const written = (): boolean => run.created.size + run.updated.size > 0;
    let before = '';
    let done = 0;
    let failed = 0;
    while (work.length) {
      if (opts.signal?.aborted) return new WikiError('the ingest was stopped');
      const piece = work.shift()!;
      const total = done + 1 + work.length;
      const label = `part ${done + 1} of ${total}`;
      try {
        const existingPages = await this.pagesFor(piece.part, run);
        const pages = await this.llm!.synthesize({
          sourceRef: run.ref,
          sourceText: piece.part,
          existingPages,
          instruction: opts.instruction,
          ...(opts.conventions ? { conventions: opts.conventions } : {}),
          ...(total > 1 ? { part: { index: done + 1, total, before } } : {}),
        });
        if (pages.length) await this.locked(() => this.writePages(run, pages));
        else if (total > 1) run.warnings.push(`${label} of the source added nothing to the wiki`);
      } catch (err) {
        if (!(err instanceof WikiFormatError)) return err instanceof Error ? err : new WikiError(errorMessage(err));
        // A shorter text needs a shorter reply.
        if (piece.part.length >= 2 * MIN_PART_CHARS) {
          work.unshift(...splitSource(piece.part, Math.ceil(piece.part.length * 0.6)).map((part) => ({ part, repeated: false })));
          continue;
        }
        if (!piece.repeated) {
          work.unshift({ ...piece, repeated: true });
          continue;
        }
        failed++;
        if (!written() || failed >= MAX_FAILED_PARTS) return new WikiError(written() ? errorMessage(err) : `synthesis produced no pages: ${errorMessage(err)}`);
        run.warnings.push(`${label} of the source is not in the wiki (${errorMessage(err)}). It begins with: ${piece.part.trim().replace(/\s+/g, ' ').slice(0, 80)}`);
      }
      before = piece.part.slice(-OVERLAP_CHARS);
      done++;
    }
    return undefined;
  }

  /** The wiki as shown to the model for a part of a source: the pages it probably belongs to come first. */
  private async pagesFor(part: string, run: IngestRun): Promise<WikiPageView[]> {
    const pages = await this.readPages();
    const score = new Map(this.searchOver(pages).search(part, { maxTerms: 200 }).map((h) => [h.page.slug, h.score]));
    const rank = (p: WikiPage): number => (score.get(p.slug) ?? 0) + (run.created.has(p.slug) || run.updated.has(p.slug) ? 0.5 : 0);
    return pages
      .map((p) => ({ p, r: rank(p) }))
      .sort((a, b) => b.r - a.r)
      .map(({ p }) => toView(p));
  }

  /** Carry out what the model proposed. The pages are read from disk again: they may have changed while it was working. */
  private async writePages(run: IngestRun, proposed: WikiSynthesizedPage[]): Promise<void> {
    for (const p of proposed) {
      const slug = slugFor(p.slug) || slugFor(p.title ?? '');
      if (!slug) throw new WikiError(`synthesised page has an invalid slug: ${JSON.stringify(p.slug)}`);
      const links = (p.links ?? []).map(slugFor).filter((l) => l && l !== slug);
      const title = p.title?.replace(/\s+/g, ' ').trim();
      const prior = await this.files.get(slug);
      if (!prior) {
        const body = [p.content, p.append, ...(p.edits ?? []).map((e) => e.replace)].map((t) => cleanModelText(t ?? '').trim()).filter(Boolean).join('\n\n');
        if (!body) {
          run.warnings.push(`the model named a new page "${slug}" without any text for it`);
          continue;
        }
        await this.files.write({ slug, title: title || slug, sources: [run.ref], synthesized: this.nowIso(), links: unique(links), body });
        run.created.add(slug);
        run.kept.add(slug);
        continue;
      }
      const titles = [prior.title, title ?? ''];
      let body = prior.body;
      if (p.content) body = mergeContent(body, p.content, titles).body;
      for (const e of p.edits ?? []) {
        const r = applyEdit(body, e.find, e.replace, titles);
        if (r.outcome === 'ignored' && !(e.replace.trim() && body.includes(e.replace.trim()))) run.warnings.push(`a change to "${slug}" was not carried out: ${snippet(e.find)} -> ${snippet(e.replace)}`);
        body = r.body;
      }
      if (p.append) body = mergeAppend(body, p.append, titles).body;
      if (body !== prior.body && !run.kept.has(slug)) {
        await this.files.keepVersion(prior, this.nowIso());
        run.kept.add(slug);
      }
      // A page carries every source that contributed to it: prior sources + this one.
      await this.files.write(
        { ...prior, title: betterTitle(prior, title), sources: unique([...prior.sources, run.ref]), synthesized: this.nowIso(), links: unique([...prior.links, ...links]), body },
        prior,
      );
      if (!run.created.has(slug)) run.updated.add(slug);
    }
  }

  /**
   * Answer a question grounded in the wiki: find the pages that belong to it, and have the LLM
   * answer from them citing the underlying raw sources. When the words of the question do not
   * lead to a page (another language, other terms), the LLM chooses from the list of pages.
   * Identical concurrent queries are coalesced via SingleFlight.
   */
  async query(question: string, opts: { k?: number } = {}): Promise<WikiQueryResult> {
    await this.init();
    if (!this.llm) throw new WikiError('query requires an LLM backend (no provider configured)');
    const q = question.trim();
    if (!q) throw new WikiError('query requires a non-empty question');
    const k = Math.min(MAX_K, Math.max(1, Number.isFinite(opts.k) ? Math.floor(opts.k!) : DEFAULT_K));
    return this.queryFlight.run(`${k}::${q}`, async () => {
      const all = await this.readPages();
      if (!all.length) return { answer: NO_PAGES, pages: [], sources: [] };
      const { pages, terms } = await this.choosePages(all, q, k);
      if (!pages.length) return { answer: `The wiki has no page on this (${all.length} pages searched).`, pages: [], sources: [] };
      const share = fairShares(pages.map((p) => p.body.length), ANSWER_CHARS);
      const views = pages.map((p, i) => ({ ...toView(p), content: excerptOf(p.body, terms, Math.max(MIN_EXCERPT_CHARS, share[i]!)).text }));
      const answer = (await this.llm!.answer({ question: q, pages: views })).trim();
      return { answer: answer || 'The model gave no answer from the pages found.', pages: pages.map((p) => p.slug), sources: unique(pages.flatMap((p) => p.sources)) };
    });
  }

  private async choosePages(all: WikiPage[], question: string, k: number): Promise<{ pages: WikiPage[]; terms: WikiTerms }> {
    const { hits, terms } = this.searchOver(all).rank(question, { maxTerms: 100 });
    // A small wiki is read as a whole: that also answers a question in another language.
    if (all.length <= k) return { pages: unique([...hits.map((h) => h.page), ...all]), terms };
    const strong = relevantHits(hits).map((h) => h.page);
    if (strong.length && relevantHits(hits)[0]!.coverage >= 0.6) return { pages: strong.slice(0, k), terms };
    const bySlug = new Map(all.map((p) => [p.slug, p]));
    const picked = this.llm!.selectPages
      ? (await this.llm!.selectPages({ question, pages: all.map(toView) }).catch(() => [])).map((s) => bySlug.get(slugFor(s))).filter((p): p is WikiPage => !!p)
      : [];
    const mixed: WikiPage[] = [];
    for (let i = 0; i < Math.max(picked.length, strong.length); i++) for (const p of [picked[i], strong[i]]) if (p) mixed.push(p);
    const pages = mixed.length ? unique(mixed) : hits.map((h: WikiHit<WikiPage>) => h.page);
    return { pages: pages.slice(0, k), terms };
  }

  /**
   * The pages that belong to a text, found without a model, with the passages that belong to it.
   * `previous` is the message before it: "And the deadline?" only makes sense together with it.
   * Reads the wiki, never creates or changes anything.
   */
  async contextFor(text: string, opts: { maxPages: number; maxChars: number; previous?: string }): Promise<WikiContext> {
    const all = await this.readPages();
    const max = Math.min(opts.maxPages, Math.floor(opts.maxChars / MIN_EXCERPT_CHARS));
    if (!all.length || max < 1) return { total: all.length, searched: false, pages: [] };
    const search = this.searchOver(all);
    const query = ends(text);
    let ranked = search.rank(query, { maxTerms: 60 });
    let found = relevantHits(ranked.hits);
    if (!found.length && opts.previous?.trim() && questionTerms(query).length) {
      ranked = search.rank(`${ends(opts.previous)}\n${query}`, { maxTerms: 60 });
      found = relevantHits(ranked.hits);
    }
    const chosen = found.slice(0, max).map((h) => h.page);
    const share = fairShares(chosen.map((p) => p.body.trim().length), opts.maxChars);
    const pages = chosen.map((p, i) => ({ slug: p.slug, title: p.title, sources: p.sources, ...excerptOf(p.body, ranked.terms, share[i]!), content: p.body.trim() }));
    return { total: all.length, searched: pages.length > 0 || hasTopic(query), pages };
  }

  /**
   * Quality checks over the wiki. The deterministic checks (orphans, broken links,
   * stubs, staleness) never call the LLM. Contradiction detection is LLM-assisted
   * and skipped when opts.noLlm is set or no provider is configured.
   *
   * delta mode only checks pages created/modified since the last recorded lint pass.
   */
  async lint(opts: { delta?: boolean; noLlm?: boolean } = {}): Promise<WikiLintReport> {
    await this.init();
    const ranAt = this.nowIso();
    const state = await this.readState();
    const previousLintAt = state.lastLintAt;
    const allPages = await this.readPages();

    const lastLintMs = opts.delta && previousLintAt ? Date.parse(previousLintAt) : undefined;
    const targetPages = lastLintMs !== undefined ? allPages.filter((p) => p.mtimeMs > lastLintMs) : allPages;

    const issues: WikiLintIssue[] = [];
    const knownSlugs = new Set(allPages.map((p) => p.slug));
    // Pages that link TO each slug. index.md does not count: it is generated and lists every page.
    const inbound = this.buildInboundLinks(allPages);
    const versions = await this.sourceVersions(state.origins ?? {}, targetPages);

    for (const page of targetPages) {
      // (a) Orphan: nothing links to it (and it is not the only page).
      if (allPages.length > 1 && (inbound.get(page.slug)?.size ?? 0) === 0) {
        issues.push({ type: 'orphan', severity: 'warning', page: page.slug, detail: `Page "${page.slug}" is not linked from any other page.` });
      }
      // (b) Broken internal links: declared/body links to non-existent pages.
      for (const target of this.outboundLinks(page)) {
        if (!knownSlugs.has(target)) issues.push({ type: 'broken-link', severity: 'error', page: page.slug, detail: `Link to "${target}" points to a page that does not exist.`, related: [target] });
      }
      // (c) Stub / gap pages: too short or placeholder markers.
      const stub = this.stubReason(page);
      if (stub) issues.push({ type: 'stub', severity: 'warning', page: page.slug, detail: stub });
      // (d) Stale claims: a source has changed since the page was written.
      for (const s of await this.staleSources(page, versions)) issues.push({ type: 'stale', severity: 'warning', page: page.slug, detail: s.detail, related: s.related });
    }

    // (e) Contradictions — LLM-assisted, skippable, never via a mock in runtime.
    let llmUsed = false;
    const canLlm = !opts.noLlm && !!this.llm && targetPages.length > 1;
    if (canLlm) {
      llmUsed = true;
      const found = await this.llm!.detectContradictions({ pages: targetPages.map(toView) });
      for (const c of found) issues.push({ type: 'contradiction', severity: 'error', page: c.pages[0], detail: c.detail, related: c.pages });
    }

    await this.locked(async () => {
      await this.appendLog('lint', `delta=${!!opts.delta} checked=${targetPages.length}/${allPages.length} issues=${issues.length} llm=${llmUsed}`);
      await this.patchState({ lastLintAt: ranAt });
    });
    return { issues, checkedPages: targetPages.length, totalPages: allPages.length, delta: !!opts.delta, llmUsed, ranAt, previousLintAt };
  }

  /** Lightweight status for the CLI. */
  async status(): Promise<WikiStatus> {
    const initialized = (await exists(this.indexPath)) && (await exists(this.wikiDir));
    if (!initialized) return { dir: this.dir, initialized: false, pages: 0, sources: 0 };
    const pages = await this.readPages();
    const sources = (await this.listRaw()).length;
    const state = await this.readState();
    return { dir: this.dir, initialized: true, pages: pages.length, sources, lastLintAt: state.lastLintAt, lastIngestAt: state.lastIngestAt };
  }

  // ---- internals -----------------------------------------------------------

  /** Read a source, check that it is text, and keep it in raw/ under a unique, immutable name. */
  private async importSource(sourcePathOrText: string, opts: { asText?: boolean; name?: string }): Promise<{ ref: string; text: string; origin?: WikiOrigin }> {
    let text = sourcePathOrText;
    if (!opts.asText) {
      const st = await stat(sourcePathOrText).catch(() => undefined);
      if (!st) throw new WikiError(`source file not found: ${sourcePathOrText}`);
      if (!st.isFile()) throw new WikiError(`the source is not a file: ${sourcePathOrText}`);
      text = await readFile(sourcePathOrText, 'utf8');
    }
    if (!text.trim()) throw new WikiError('the source is empty');
    if (looksBinary(text)) throw new WikiError('the source is not a text file in UTF-8; convert it to text first');
    const parts = splitSource(text).length;
    if (parts > MAX_PARTS) throw new WikiError(`the source is too long to be read at once (${text.length} characters); split it into ${Math.ceil(parts / MAX_PARTS)} files`);

    const desired = opts.name ?? (opts.asText ? 'note.md' : basename(sourcePathOrText));
    const safe = desired.normalize('NFC').replace(/[^\p{L}\p{N}\p{M}_.\- ]+/gu, '_').trim() || 'source';
    const ext = extname(safe).slice(0, 20);
    const stem = (ext ? safe.slice(0, -extname(safe).length) : safe).slice(0, 80);
    for (let i = 0; ; i++) {
      const name = `${stem}${i ? `-${i}` : ''}${ext}`;
      const dest = join(this.rawDir, name);
      try {
        // Creating the file decides who gets the name when two sources arrive at once.
        if (opts.asText) await writeFile(dest, text, { encoding: 'utf8', flag: 'wx' });
        else await copyFile(sourcePathOrText, dest, FS.COPYFILE_EXCL);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST' && i < 100_000) continue;
        throw err;
      }
      await chmod(dest, 0o444).catch(() => undefined);
      return { ref: `raw/${name}`, text, ...(opts.asText ? {} : { origin: { path: resolve(sourcePathOrText), sha256: sha256(text), at: this.nowIso() } }) };
    }
  }

  async readPage(slug: string): Promise<WikiPage | undefined> {
    return this.files.get(slug);
  }

  async readPages(): Promise<WikiPage[]> {
    return this.files.list();
  }

  private searchOver(pages: WikiPage[]): WikiSearch<WikiPage> {
    if (!this.search?.covers(pages)) this.search = new WikiSearch(pages);
    return this.search;
  }

  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    return withWikiLock(this.dir, fn);
  }

  private async listRaw(): Promise<string[]> {
    if (!(await exists(this.rawDir))) return [];
    return (await readdir(this.rawDir)).sort();
  }

  /** Regenerate index.md as a deterministic, parseable table of contents. */
  private async rebuildIndex(): Promise<void> {
    await writeFileAtomic(this.indexPath, renderIndex(await this.readPages()));
  }

  /** SCHEMA.md when its owner changed it; the file Mercury created says nothing the model is not told anyway. */
  private async conventions(): Promise<string | undefined> {
    const text = (await readFile(this.schemaPath, 'utf8').catch(() => '')).trim();
    return text && text !== DEFAULT_SCHEMA.trim() ? text : undefined;
  }

  /** Map slug -> set of the pages that link to it. */
  private buildInboundLinks(pages: WikiPage[]): Map<string, Set<string>> {
    const inbound = new Map<string, Set<string>>();
    const add = (target: string, from: string) => {
      const set = inbound.get(target) ?? new Set<string>();
      set.add(from);
      inbound.set(target, set);
    };
    for (const p of pages) for (const target of this.outboundLinks(p)) add(target, p.slug);
    return inbound;
  }

  /** Outgoing links of a page: frontmatter `links` plus links found in the body. */
  private outboundLinks(page: WikiPage): Set<string> {
    const out = new Set<string>();
    for (const l of page.links) if (l !== page.slug) out.add(l);
    for (const l of extractBodyLinks(page.body)) if (l !== page.slug) out.add(l);
    return out;
  }

  private stubReason(page: WikiPage): string | undefined {
    const body = page.body.trim();
    if (body.length < this.stubMinChars) return `Page "${page.slug}" is only ${body.length} chars (< ${this.stubMinChars}); looks like a stub.`;
    if (/\b(TODO|TBD|FIXME|WIP|placeholder|coming soon)\b/i.test(body)) return `Page "${page.slug}" contains a placeholder marker (TODO/TBD/…).`;
    return undefined;
  }

  /**
   * For every file that sources of these pages came from: the newest source read from it, and whether
   * the file says something else today. A file that is gone or cannot be read counts as unchanged.
   */
  private async sourceVersions(origins: Record<string, WikiOrigin>, pages: WikiPage[]): Promise<SourceVersions> {
    const newest = new Map<string, { ref: string; origin: WikiOrigin }>();
    for (const [ref, origin] of Object.entries(origins)) {
      const known = newest.get(origin.path);
      if (!known || origin.at >= known.origin.at) newest.set(origin.path, { ref, origin });
    }
    const changed = new Set<string>();
    const used = new Set(pages.flatMap((p) => p.sources.map((ref) => origins[ref]?.path)));
    for (const [path, { origin }] of newest) {
      if (!used.has(path)) continue;
      const now = await readFile(path, 'utf8').catch(() => undefined);
      if (now !== undefined && sha256(now) !== origin.sha256) changed.add(path);
    }
    return { origins, newest, changed };
  }

  private async staleSources(page: WikiPage, v: SourceVersions): Promise<Array<{ detail: string; related: string[] }>> {
    const stale: Array<{ detail: string; related: string[] }> = [];
    const reported = new Set<string>();
    const synthMs = Date.parse(page.synthesized);
    for (const ref of page.sources) {
      // Somebody edited the copy in raw/ by hand.
      const copy = await stat(join(this.dir, ref)).catch(() => undefined);
      if (copy && copy.mtimeMs > synthMs) stale.push({ detail: `Source "${ref}" was modified after the page was last synthesised (${page.synthesized}).`, related: [ref] });
      const path = v.origins[ref]?.path;
      if (!path || reported.has(path)) continue;
      reported.add(path);
      const last = v.newest.get(path)!;
      const name = basename(path);
      if (v.changed.has(path)) stale.push({ detail: `The file "${name}" has changed since it was read on ${last.origin.at.slice(0, 10)}. Ingest it again.`, related: [last.ref] });
      else if (!page.sources.includes(last.ref) && last.origin.sha256 !== v.origins[ref]!.sha256) {
        stale.push({ detail: `"${name}" was read again on ${last.origin.at.slice(0, 10)} with other content, but this page still rests on the older version.`, related: [ref, last.ref] });
      }
    }
    return stale;
  }

  private async appendLog(op: string, detail: string): Promise<void> {
    await seed(this.logPath, SEED_LOG);
    const text = await readFile(this.logPath, 'utf8');
    await appendFile(this.logPath, `${text && !text.endsWith('\n') ? '\n' : ''}- ${this.nowIso()} **${op}** ${detail}\n`, 'utf8');
  }

  private async readState(): Promise<WikiState> {
    if (!(await exists(this.statePath))) return {};
    try {
      return JSON.parse(await readFile(this.statePath, 'utf8')) as WikiState;
    } catch {
      return {};
    }
  }

  private async patchState(patch: Partial<WikiState>): Promise<void> {
    const next = { ...(await this.readState()), ...patch };
    await writeFileAtomic(this.statePath, JSON.stringify(next, null, 2));
  }

  private nowIso(): string {
    return this.now().toISOString();
  }
}

// ---- pure helpers ----------------------------------------------------------

function toView(p: WikiPage): WikiPageView {
  return { slug: p.slug, title: p.title, sources: p.sources, content: p.body };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

interface SourceVersions {
  origins: Record<string, WikiOrigin>;
  newest: Map<string, { ref: string; origin: WikiOrigin }>;
  changed: Set<string>;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

/** The beginning and the end of a long message: that is where it says what it wants. */
function ends(text: string): string {
  return text.length > 3_000 ? `${text.slice(0, 1_500)}\n${text.slice(-1_500)}` : text;
}

const snippet = (s: string): string => JSON.stringify(s.trim().length > 60 ? `${s.trim().slice(0, 57)}...` : s.trim());

/** The title of a page stays, unless the new one says the same and more ("Budget" -> "Budget 2026"). */
function betterTitle(prior: WikiPage, title: string | undefined): string {
  if (!title || foldText(title) === foldText(prior.title)) return prior.title;
  if (prior.title === prior.slug) return title;
  const words = new Set(wikiTokens(title));
  const old = wikiTokens(prior.title);
  return old.length && old.every((w) => words.has(w)) ? title : prior.title;
}

/** Create a file that does not exist yet. */
async function seed(path: string, text: string): Promise<void> {
  try {
    await writeFile(path, text, { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}

const DEFAULT_SCHEMA = `# Wiki Schema & Conventions

This directory is an **LLM Wiki** (Karpathy's ingestion-time synthesis pattern). The LLM
reads sources and writes human-readable, cross-linked knowledge pages.

## Layout
- \`raw/\`   — immutable original sources. Read, never modified.
- \`wiki/\`  — LLM-authored markdown pages (one topic per file, \`<slug>.md\`).
- \`history/\` — previous versions of changed pages (\`history/<slug>/<time>.md\`).
- \`index.md\` — table of contents (regenerated automatically on ingest).
- \`log.md\` — append-only record of ingest and lint operations.

## Page format
Every wiki page starts with YAML frontmatter:

\`\`\`yaml
---
title: Human readable title
slug: kebab-case-slug
sources:
  - raw/original-source.txt
synthesized: 2026-01-01T00:00:00.000Z
links:
  - another-slug
---
\`\`\`

Followed by markdown prose. Cross-link other pages with \`[Title](other-slug.md)\`
or \`[[other-slug]]\`. Keep each page focused; split large topics into linked pages.

## Conventions
- Prefer several focused pages over one sprawling page.
- Always cite which raw source a claim comes from.
- Keep pages above the stub threshold; a near-empty page is a gap to fill.
`;

const SEED_INDEX = `# Wiki Index

_No pages yet. Ingest a source to get started._
`;

const SEED_LOG = `# Wiki Log

Append-only log of ingest and lint operations.
`;
