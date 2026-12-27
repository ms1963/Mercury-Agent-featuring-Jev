/**
 * Deterministic search over the wiki pages, without a model. It serves the automatic context of an
 * answer and is the first step of `wiki_query`.
 *
 * Words are compared across scripts and spellings (umlauts, accents, inflections, German compounds).
 * A word that occurs on most pages counts little, and so do words such as "project" or "plan": they
 * say nothing about which page is meant.
 */
import { normLine, parseMarkdown, parseUnits, type MdDoc } from './markdown.js';

export interface SearchablePage {
  slug: string;
  title: string;
  body: string;
}

export interface WikiHit<P extends SearchablePage = SearchablePage> {
  page: P;
  score: number;
  /** Share of the question's words, by weight, that the page contains (0..1). */
  coverage: number;
  /** The page is about the question, not merely one that shares a word with it. */
  strong: boolean;
}

const STOP = new Set(
  (
    // English
    'a an the and or but if then else of in on at to for from by with without about into over under after before between is are was were be been being am do does did done doing has have had having ' +
    'i me my mine we us our ours you your yours he him his she her hers it its they them their theirs this that these those there here who whom whose which what when where why how ' +
    'can could will would shall should may might must as so than too very just also only any some all each every no not nor yes please ok okay hi hello hey thanks thank ' +
    's t re ve ll d m let lets s o ' +
    // German (after folding: ue, oe, ae, ss)
    'der die das den dem des ein eine einer eines einem einen und oder aber wenn dann sonst von vom im in ins an am auf zu zum zur fuer mit ohne ueber unter nach vor zwischen bei bis seit aus durch gegen um ' +
    'ist sind war waren sein bin bist wird werden wurde wurden worden hat haben hatte hatten habe hast ich mich mir mein meine meiner meinem meinen wir uns unser unsere unserer unserem unseren du dich dir dein deine ' +
    'er ihn ihm sie ihr ihre ihrer ihrem ihren es sich man dieser diese dieses diesem diesen jener jene jenes dort hier da wer wen wem wessen welche welcher welches welchem welchen was wann wo warum wieso weshalb wie ' +
    'kann koennen konnte koennte soll sollen sollte muss muessen darf duerfen mag moechte als so sehr nur auch noch schon mal doch denn etwas alle jeder jede jedes kein keine keiner keinem keinen nicht nein ja bitte danke hallo'
  ).split(/\s+/),
);

/** Words that turn a statement around. They are ordinary stop words for the search, never for a merge. */
export const NEGATIONS = new Set(['no', 'not', 'nor', 'never', 'without', 'kein', 'keine', 'keiner', 'keinem', 'keinen', 'nicht', 'nie', 'niemals', 'ohne', 'nein', 'none', 'cannot']);

const GENERIC = new Set(
  (
    'project projects plan plans planning note notes overview team teams company report reports office work working job task tasks thing things page pages wiki file files document documents info information detail details data list lists item items ' +
    'tell show give find get got know known say said ask need want help explain describe summarize summary write make made use used using see look think new old current latest first last next time day week month year today tomorrow yesterday now ' +
    'more most much many other another same different good best question questions answer answers topic topics name names number numbers people person status update updates start end ' +
    'projekt projekte plaene planung notiz notizen ueberblick uebersicht firma unternehmen bericht berichte buero arbeit aufgabe aufgaben sache sachen seite seiten datei dateien dokument dokumente informationen daten liste listen ' +
    'sag sage sagen zeig zeige zeigen gib geben finde finden weiss wissen kennst kennen brauche brauchen will wollen hilf hilfe erklaere erklaeren beschreibe zusammenfassung schreibe schreiben mach mache machen neu neue neuen alt alte aktuell aktuelle erste letzte naechste ' +
    'zeit tag woche monat jahr heute morgen gestern jetzt mehr viel viele andere gleich gut frage fragen antwort antworten thema themen name namen nummer leute stand gibt'
  ).split(/\s+/),
);

/** Lower case, umlauts written out, accents of Latin letters removed. */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC');
}

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
/** Scripts written without spaces between words: they are searched by pairs of characters. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー]+/gu;

/** All searchable words of a text, in order, with repetitions. */
export function wikiTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of foldText(text).matchAll(WORD)) {
    const run = m[0];
    let rest = '';
    let at = 0;
    for (const u of run.matchAll(UNSPACED)) {
      rest = run.slice(at, u.index);
      if (rest) out.push(rest);
      const chars = [...u[0]];
      if (chars.length === 1) out.push(chars[0]!);
      for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!);
      at = u.index + u[0].length;
    }
    rest = run.slice(at);
    if (rest) out.push(rest);
  }
  return out;
}

const isStop = (t: string): boolean => STOP.has(t) || (t.length === 1 && /[a-z]/.test(t));
const isGeneric = (t: string): boolean => GENERIC.has(t) || /^(?:19|20)\d\d$/.test(t);

const ENDINGS = new Set(['', 's', 'es', 'ed', 'ing', 'e', 'en', 'er', 'em', 'ern', 'n', 't', 'st', 'te', 'ten', 'et']);
const Y_ENDINGS = new Set(['y', 'ies', 'ie', 'ien', 'ied']);

/** How well two words match: 1 the same, 0.8 another form of it, 0.5 part of a compound, 0 not at all. */
export function wordMatch(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 3 || b.length < 3 || /\d/.test(a) || /\d/.test(b)) return 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short[0] !== long[0]) return short.length >= 6 && long.endsWith(short) ? 0.5 : 0;
  let p = 0;
  while (p < short.length && short[p] === long[p]) p++;
  const ra = short.slice(p);
  const rb = long.slice(p);
  if (p === 3 && ra === '' && (rb === 's' || rb === 'es')) return 0.8;
  if (p >= 4 && ENDINGS.has(ra) && ENDINGS.has(rb)) return 0.8;
  if (p >= 4 && Y_ENDINGS.has(ra) && Y_ENDINGS.has(rb)) return 0.8;
  if (ra === '' && p >= 6) return rb.length <= 3 ? 0.8 : 0.5;
  return short.length >= 6 && long.endsWith(short) ? 0.5 : 0;
}

interface PageWords {
  title: Set<string>;
  body: Map<string, number>;
}

const wordsOf = new WeakMap<object, PageWords>();

function pageWords(page: SearchablePage): PageWords {
  const known = wordsOf.get(page);
  if (known) return known;
  const body = new Map<string, number>();
  for (const t of wikiTokens(page.body)) body.set(t, (body.get(t) ?? 0) + 1);
  const words = { title: new Set(wikiTokens(`${page.title} ${page.slug}`)), body };
  wordsOf.set(page, words);
  return words;
}

/** The words of a question with their weights, prepared once and used for ranking and for excerpts. */
export interface WikiTerms {
  terms: string[];
  weight: Map<string, number>;
  generic: Set<string>;
}

/** Words of a question that can find a page. Empty when the text holds none (a greeting, "go on"). */
export function questionTerms(text: string): string[] {
  const all = [...new Set(wikiTokens(text))];
  return all.filter((t) => !isStop(t));
}

/** True when the text holds a word that says what it is about. */
export function hasTopic(text: string): boolean {
  return questionTerms(text).some((t) => !isGeneric(t));
}

export class WikiSearch<P extends SearchablePage> {
  private readonly docs: PageWords[];
  /** Word → pages (by position) that contain it in the title or the body. */
  private readonly postings = new Map<string, number[]>();

  constructor(readonly pages: P[]) {
    this.docs = pages.map(pageWords);
    this.docs.forEach((d, i) => {
      for (const t of new Set([...d.title, ...d.body.keys()])) {
        const list = this.postings.get(t);
        if (list) list.push(i);
        else this.postings.set(t, [i]);
      }
    });
  }

  /** True when this index was built from exactly these page objects. */
  covers(pages: P[]): boolean {
    return pages.length === this.pages.length && pages.every((p, i) => p === this.pages[i]);
  }

  /**
   * Pages that share words with the question, best first. A question that consists of nothing but
   * stop words is searched with them, so "What is it?" still finds a page titled "It".
   */
  search(question: string, opts: { maxTerms?: number } = {}): Array<WikiHit<P>> {
    return this.rank(question, opts).hits;
  }

  rank(question: string, opts: { maxTerms?: number } = {}): { hits: Array<WikiHit<P>>; terms: WikiTerms } {
    let list = questionTerms(question);
    if (!list.length) list = [...new Set(wikiTokens(question))];
    // A long text usually says at its beginning or at its end what it wants.
    if (opts.maxTerms && list.length > opts.maxTerms) list = [...list.slice(0, Math.ceil(opts.maxTerms / 2)), ...list.slice(-Math.floor(opts.maxTerms / 2))];
    const n = this.pages.length;
    const weight = new Map<string, number>();
    const generic = new Set<string>();
    const found = new Map<string, Map<number, number>>();
    for (const term of list) {
      // Best match quality of this word per page.
      const per = new Map<number, number>();
      for (const [word, where] of this.postings) {
        const q = wordMatch(term, word);
        if (q) for (const i of where) if ((per.get(i) ?? 0) < q) per.set(i, q);
      }
      found.set(term, per);
      const rarity = per.size ? Math.max(0.3, 1 - Math.log(per.size) / Math.log(n + 1)) : 1;
      const g = isGeneric(term);
      if (g) generic.add(term);
      weight.set(term, rarity * (g ? 0.25 : 1));
    }
    const total = [...weight.values()].reduce((a, b) => a + b, 0) || 1;
    const hits: Array<WikiHit<P>> = [];
    for (let i = 0; i < n; i++) {
      const doc = this.docs[i]!;
      let body = 0;
      let title = 0;
      let distinct = 0;
      let topical = 0;
      let titleTopical = 0;
      let titleHit = false;
      let often = 0;
      for (const term of list) {
        const q = found.get(term)!.get(i);
        if (!q) continue;
        const w = weight.get(term)!;
        distinct++;
        body += w * q;
        if (!generic.has(term)) topical = Math.max(topical, q);
        let tq = 0;
        for (const t of doc.title) tq = Math.max(tq, wordMatch(term, t));
        if (tq) {
          titleHit = true;
          title += w * tq;
          if (!generic.has(term)) titleTopical = Math.max(titleTopical, tq);
        }
        often += w * Math.min(1, Math.log2(1 + (doc.body.get(term) ?? 0)) / 4);
      }
      if (!distinct) continue;
      const coverage = body / total;
      const titleCoverage = title / total;
      const sure = topical >= 0.8 || (topical > 0 && distinct >= 2) || titleTopical > 0;
      const strong =
        sure &&
        ((coverage >= 0.34 && (titleHit || distinct >= 2 || list.length <= 2)) ||
          (titleCoverage >= 0.5 && coverage >= 0.2) ||
          (distinct >= 3 && titleTopical > 0));
      hits.push({ page: this.pages[i]!, coverage, strong, score: coverage + 0.5 * titleCoverage + (0.15 * often) / total });
    }
    hits.sort((a, b) => b.score - a.score || a.page.slug.localeCompare(b.page.slug));
    return { hits, terms: { terms: list, weight, generic } };
  }
}

/** Hits that are about the question and not far behind the best one. */
export function relevantHits<P extends SearchablePage>(hits: Array<WikiHit<P>>): Array<WikiHit<P>> {
  const strong = hits.filter((h) => h.strong);
  return strong.filter((h) => h.score >= 0.35 * strong[0]!.score);
}

/**
 * Divide `total` characters among texts of these sizes: short texts get all they need, the others
 * share the rest equally.
 */
export function fairShares(sizes: number[], total: number): number[] {
  const share = sizes.map(() => 0);
  let left = total;
  let open = sizes.map((_, i) => i);
  while (open.length) {
    const each = Math.floor(left / open.length);
    const small = open.filter((i) => sizes[i]! <= each);
    if (!small.length) {
      for (const i of open) share[i] = each;
      break;
    }
    for (const i of small) {
      share[i] = sizes[i]!;
      left -= sizes[i]!;
    }
    open = open.filter((i) => !small.includes(i));
  }
  return share;
}

// ---- excerpts --------------------------------------------------------------

interface Block {
  section: number;
  text: string;
  /** Header and rule of the table this row belongs to. */
  table?: string;
  score: number;
}

const GAP = '[…]';

/** Cut a long text into pieces of at most `max` characters, at line ends, sentences or spaces. */
function pieces(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('. ') + 1);
    const cut = at > max / 3 ? at : head.lastIndexOf(' ') > max / 3 ? head.lastIndexOf(' ') : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function blocksOf(doc: MdDoc, pieceChars: number): Block[] {
  const blocks: Block[] = [];
  doc.sections.forEach((s, section) => {
    for (const u of parseUnits(doc.lines, s.level ? s.start + 1 : s.start, s.end)) {
      if (u.kind === 'table') {
        const table = doc.lines.slice(u.start, u.start + 2).join('\n');
        for (let i = u.start + 2; i < u.end; i++) blocks.push({ section, text: doc.lines[i]!, table, score: 0 });
        continue;
      }
      const text = doc.lines.slice(u.start, u.end).join('\n').trimEnd();
      for (const piece of text.length > pieceChars ? pieces(text, pieceChars) : [text]) blocks.push({ section, text: piece, score: 0 });
    }
  });
  return blocks;
}

/**
 * The parts of a page that belong to a question, in their original order, under their headings and
 * within `maxChars`. Left-out text is marked with […]. A page that fits is returned whole.
 */
export function excerptOf(body: string, terms: WikiTerms, maxChars: number): { text: string; full: boolean } {
  const whole = body.trim();
  if (whole.length <= maxChars) return { text: whole, full: true };
  const doc = parseMarkdown(whole);
  const blocks = blocksOf(doc, Math.max(200, Math.min(800, Math.floor(maxChars / 2))));
  const score = (text: string): number => {
    const words = new Set(wikiTokens(text));
    let sum = 0;
    for (const t of terms.terms) {
      let best = 0;
      for (const w of words) {
        const q = wordMatch(t, w);
        if (q > best) best = q;
        if (best === 1) break;
      }
      sum += best * (terms.weight.get(t) ?? 1);
    }
    return sum;
  };
  const headingScore = doc.sections.map((s) => score(s.path.join(' ')));
  for (const b of blocks) b.score = score(b.text) + 0.6 * headingScore[b.section]!;
  const near = blocks.map((b, i) => b.score + 0.15 * Math.max(i ? blocks[i - 1]!.score : 0, i + 1 < blocks.length ? blocks[i + 1]!.score : 0));
  const order = blocks.map((_, i) => i).sort((a, b) => near[b]! - near[a]! || a - b);

  const chosen = new Set<number>();
  let text = '';
  for (const i of order) {
    // Without any match (the title alone matched) the page is read from its beginning.
    if (near[i]! <= 0 && chosen.size && blocks.some((b) => b.score > 0)) break;
    chosen.add(i);
    const next = render(doc, blocks, chosen);
    if (next.length > maxChars) chosen.delete(i);
    else text = next;
    if (text.length > maxChars * 0.97) break;
  }
  if (!text) text = `${pieces(blocks[order[0] ?? 0]?.text ?? whole, Math.max(40, maxChars - 8))[0]}\n${GAP}`;
  return { text, full: false };
}

function render(doc: MdDoc, blocks: Block[], chosen: Set<number>): string {
  const out: string[] = [];
  const shown = new Set<number>();
  let last = -1;
  let table: string | undefined;
  let lastSection = -1;
  blocks.forEach((b, i) => {
    if (!chosen.has(i)) return;
    const gap = i !== last + 1;
    if (gap && !(b.table && b.table === table)) out.push(GAP);
    if (b.section !== lastSection) {
      // The headings above the text, each of them once.
      const path: number[] = [];
      let level = Infinity;
      for (let s = b.section; s > 0 && level > 1; s--) {
        if (doc.sections[s]!.level >= level) continue;
        level = doc.sections[s]!.level;
        path.unshift(s);
      }
      for (const s of path) {
        if (shown.has(s)) continue;
        shown.add(s);
        out.push(doc.lines[doc.sections[s]!.start]!);
      }
      lastSection = b.section;
      table = undefined;
    }
    if (b.table !== table) {
      table = b.table;
      if (b.table) out.push(b.table);
    }
    out.push(b.text);
    last = i;
  });
  if (last !== blocks.length - 1) out.push(GAP);
  return out.join('\n');
}

/** First line of a page that says something, for a list of pages. */
export function firstLine(body: string, max = 140): string {
  for (const line of body.split('\n')) {
    if (/^\s*#/.test(line)) continue;
    const s = normLine(line);
    if (s) return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
  }
  return '';
}
