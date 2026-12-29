/**
 * Puts new knowledge into an existing wiki page without losing what the page already says.
 *
 * A model only proposes changes. What happens to the page is decided here, by three rules:
 *  - new text is inserted, all existing lines stay byte for byte what they were;
 *  - a changed line keeps its former value, either in the new wording or as "(formerly: …)";
 *  - a complete new version of a page is taken over only when it still contains every existing
 *    statement in its section, otherwise only the new parts of it are added.
 */
import { isTableRule, normLine, openFence, parseMarkdown, parseUnits, sectionExtent, type MdDoc, type MdSection, type MdUnit } from './markdown.js';
import { NEGATIONS, foldText } from './search.js';

export interface MergeResult {
  body: string;
  changed: boolean;
}

export interface EditResult extends MergeResult {
  /** applied: changed in place. added: put on the page as new text. ignored: nothing was done. */
  outcome: 'applied' | 'added' | 'ignored';
}

/** The title of a page, or its present and its new title. */
export type PageTitle = string | readonly string[];

const isTitle = (heading: string, title: PageTitle): boolean => (typeof title === 'string' ? [title] : title).some((t) => t.trim() && fold(t) === fold(heading));

const blank = (line: string | undefined): boolean => line === undefined || !line.trim();
const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;
const fold = (s: string): string => foldText(normLine(s)).trim();

/** The line without its first `columns` columns of white space. Tabs after them stay tabs. */
function dedent(line: string, columns: number): string {
  let i = 0;
  let c = 0;
  for (; c < columns && i < line.length && /\s/.test(line[i]!); i++) c += line[i] === '\t' ? 4 : 1;
  return ' '.repeat(Math.max(0, c - columns)) + line.slice(i);
}

/** Lines with which a model stands in for text it did not repeat. They are never page content. */
function isFiller(line: string): boolean {
  const s = foldText(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')).trim();
  if (!s || s.length > 90) return false;
  if (/^[([<!\-\s]*(?:\.{3,}|…)[)\]>\-\s]*$/.test(s)) return true;
  const says = /\b(?:unchanged|no changes?|omitted|unveraendert|as (?:is|before|above)|the same)\b/;
  if (/^(?:\(.*\)|\[.*\]|<!--.*-->)[.\s]*$/s.test(s)) return says.test(s) || /^[([<!\-\s]*(?:\.{3}|…)/.test(s);
  if (/^(?:unchanged|no changes?|unveraendert)[.!]?$/.test(s)) return true;
  return says.test(s) && /^(?:the )?(?:(?:rest|remainder) of (?:the |this )?|existing |previous |remaining |other |all other )(?:page|file|content|contents|text|section|sections|entries|items|article|document)\b[^,;:]{0,30}$/.test(s);
}

/** Text a model sends for a page: no frontmatter, no filler, no fence around the whole text. */
export function cleanModelText(text: string): string {
  let t = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const fenced = /^\s*```(?:markdown|md)\s*\n([\s\S]*)\n```\s*$/.exec(t);
  if (fenced) t = fenced[1]!;
  const fm = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t);
  if (fm && /^(?:title|slug|sources|links|synthesized)\s*:/m.test(fm[1]!)) t = t.slice(fm[0].length);
  const lines = t.split('\n');
  let code = false;
  const kept = lines.filter((l) => {
    if (/^\s*(?:`{3,}|~{3,})/.test(l)) code = !code;
    return code || !isFiller(l);
  });
  // A code block the model left open would swallow whatever is added after it.
  const open = openFence(kept);
  if (open) kept.push(open);
  return kept.join('\n').replace(/^\s*\n/, '').trimEnd();
}

// ---- what a piece of text says, line by line ---------------------------------

interface Entry {
  text: string;
  /** The list items or the table header the line belongs to. */
  under: string[];
  code?: boolean;
}

/** The text of a list item itself, without what is nested in it. */
function itemHead(lines: string[], u: MdUnit): { text: string; end: number } {
  const first = parseUnits(lines, u.start + 1, u.end)[0];
  const end = first?.kind === 'para' && first.start === u.start + 1 ? first.end : u.start + 1;
  return { text: normLine(lines.slice(u.start, end).map((l) => l.trim()).join(' ')), end };
}

function entriesOf(lines: string[], from: number, to: number, under: string[] = []): Entry[] {
  const out: Entry[] = [];
  const push = (text: string, u: string[], code?: boolean): void => {
    if (text) out.push(code ? { text, under: u, code } : { text, under: u });
  };
  for (const u of parseUnits(lines, from, to)) {
    if (u.kind === 'code') {
      const cut = indentOf(lines[u.start]!);
      for (let i = u.start; i < u.end; i++) push(dedent(lines[i]!, cut).trimEnd(), under, true);
    } else if (u.kind === 'table') {
      const head = normLine(lines[u.start]!);
      push(head, under);
      for (let i = u.start + 2; i < u.end; i++) push(normLine(lines[i]!), [...under, head]);
    } else if (u.kind === 'item') {
      const head = itemHead(lines, u);
      push(head.text, under);
      out.push(...entriesOf(lines, head.end, u.end, [...under, head.text]));
    } else {
      push(normLine(lines.slice(u.start, u.end).map((l) => l.trim()).join(' ')), under);
    }
  }
  return out;
}

/** True when `part` occurs in `all` as one uninterrupted run. */
function containsRun(all: Entry[], part: Entry[]): boolean {
  for (let i = 0; i + part.length <= all.length; i++) if (part.every((p, j) => all[i + j]!.text === p.text && !!all[i + j]!.code === !!p.code)) return true;
  return false;
}

const wordChar = (c: string | undefined): boolean => !!c && /[\p{L}\p{N}_]/u.test(c);

/** Position of `part` in `text` on word boundaries, from `from` on, or -1. */
function indexOfWords(text: string, part: string, from = 0): number {
  for (let i = text.indexOf(part, from); i >= 0; i = text.indexOf(part, i + 1)) {
    if (wordChar(text[i - 1]) && wordChar(part[0])) continue;
    if (wordChar(text[i + part.length]) && wordChar(part[part.length - 1])) continue;
    return i;
  }
  return -1;
}

const words = (s: string): number => s.split(/[\s|]+/).filter(Boolean).length;

/** Where `text` says `part`, from `at` on, or -1. A short statement counts only at the start, alone or with a remark after it. */
function saysAt(text: string, part: string, at: number): number {
  if (words(part) >= 4) return indexOfWords(text, part, at);
  return at === 0 && text.startsWith(part) && /^(?:$|\s*[(,;])/.test(text.slice(part.length)) ? 0 : -1;
}

/** True when every entry of `old` is still said by `next`, in the same order and in the same place. */
function keepsAll(old: Entry[], next: Entry[]): boolean {
  let i = 0;
  let at = 0;
  for (const o of old) {
    let found = false;
    for (; i < next.length; i++, at = 0) {
      const n = next[i]!;
      if (!!n.code !== !!o.code) continue;
      const pos = o.code ? (n.text === o.text ? 0 : -1) : saysAt(n.text, o.text, at);
      if (pos < 0) continue;
      const parent = o.under[o.under.length - 1];
      if (parent !== undefined && !n.under.some((u) => indexOfWords(u, parent) >= 0)) continue;
      at = pos + o.text.length;
      found = true;
      break;
    }
    if (!found) return false;
  }
  return true;
}

// ---- sections ------------------------------------------------------------------

/** The heading that stands for the whole page: the first heading, when it is the only one of level 1. */
function rootHeading(doc: MdDoc): MdSection | undefined {
  const first = doc.sections[1];
  if (!first || first.level !== 1) return undefined;
  return doc.sections.filter((s) => s.level === 1).length === 1 ? first : undefined;
}

const relPath = (s: MdSection, root: MdSection | undefined): string[] => (root && s.level > 0 && s.path[0] === root.title ? s.path.slice(1) : s.path).map(fold);
const samePath = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Positions of the sections whose path ends with this path. */
function sectionsEndingWith(doc: MdDoc, root: MdSection | undefined, path: string[]): number[] {
  return doc.sections.flatMap((s, i) => {
    const p = relPath(s, root);
    return p.length > path.length && samePath(p.slice(-path.length), path) ? [i] : [];
  });
}

/** Position of the section with this path: the exact path, else the only section whose path ends with it (sections inside that one do not count). */
function findSection(doc: MdDoc, root: MdSection | undefined, path: string[]): number {
  if (!path.length) return root ? doc.sections.indexOf(root) : 0;
  const rel = doc.sections.map((s) => relPath(s, root));
  const exact = rel.findIndex((p) => samePath(p, path));
  if (exact >= 0) return exact;
  const ends = sectionsEndingWith(doc, root, path);
  const outer = ends.filter((i) => !ends.some((j) => rel[j]!.length < rel[i]!.length && samePath(rel[i]!.slice(0, rel[j]!.length), rel[j]!)));
  return outer.length === 1 ? outer[0]! : -1;
}

/** Shift a block so that its first line is indented by `indent` columns. */
function reindent(block: string[], indent: number): string[] {
  const shift = indent - indentOf(block[0]!);
  return block.map((l) => (blank(l) ? '' : shift > 0 ? ' '.repeat(shift) + l : dedent(l, -shift)));
}

const ORDERED = /^(\s*)(\d{1,9})([.)])(\s+)/;

/**
 * Add the units of `add` to lines[from, to) unless they are already there. Existing lines are only
 * moved down. Returns by how many lines the range has grown.
 */
function mergeUnits(lines: string[], from: number, to: number, add: string[], units: MdUnit[], indent: number, nested: boolean): number {
  const before = to;
  for (const u of units) {
    const wanted = entriesOf(add, u.start, u.end);
    if (!wanted.length) continue;
    const own = parseUnits(lines, from, to);
    if (u.kind === 'table') {
      const head = normLine(add[u.start]!);
      const table = own.find((x) => x.kind === 'table' && normLine(lines[x.start]!) === head);
      if (table) {
        const have = new Set(lines.slice(table.start, table.end).map(normLine));
        const rows = add.slice(u.start + 2, u.end).filter((r) => {
          const n = normLine(r);
          if (!n || have.has(n)) return false;
          have.add(n);
          return true;
        });
        const pad = ' '.repeat(indentOf(lines[table.start]!));
        lines.splice(table.end, 0, ...rows.map((r) => pad + r.trim()));
        to += rows.length;
        continue;
      }
    }
    if (u.kind === 'item') {
      const head = itemHead(add, u);
      const same = own.find((x) => x.kind === 'item' && itemHead(lines, x).text === head.text);
      if (same) {
        const at = itemHead(lines, same).end;
        const children = parseUnits(lines, at, same.end);
        const childIndent = children.length ? indentOf(lines[children[0]!.start]!) : /^\s*(?:[-*+]|\d+[.)])\s*/.exec(lines[same.start]!)![0].replace(/\t/g, '    ').length;
        to += mergeUnits(lines, at, same.end, add, parseUnits(add, head.end, u.end), childIndent, true);
        continue;
      }
    }
    if (own.some((x) => containsRun(entriesOf(lines, x.start, x.end), wanted))) continue;

    let last = u.end;
    while (last > u.start && blank(add[last - 1])) last--;
    const block = reindent(add.slice(u.start, last), indent);
    let at = to;
    while (at > from && blank(lines[at - 1])) at--;
    const prev = own[own.length - 1];
    const joined = u.kind === 'item' && prev?.kind === 'item' && at > prev.start && at <= prev.end;
    if (joined) {
      const n = ORDERED.exec(lines[prev.start]!);
      if (n && ORDERED.test(block[0]!)) block[0] = block[0]!.replace(ORDERED, (_, w: string, _n, dot: string, gap: string) => `${w}${Number(n[2]) + 1}${dot}${gap}`);
    }
    // Without the empty line a paragraph would become part of the text of the list item above it.
    if (at > from ? !joined : nested ? u.kind === 'para' : from > 0 && !blank(lines[from - 1])) block.unshift('');
    if (!nested && at < lines.length && !blank(lines[at])) block.push('');
    lines.splice(at, 0, ...block);
    to += block.length;
  }
  return to - before;
}

/** Create the sections of `path` that the page does not have yet. Returns the line of the last heading. */
function createSection(lines: string[], path: string[], titles: string[], levelHint: number): number {
  let line = -1;
  for (let depth = 1; depth <= path.length; depth++) {
    const doc = parseMarkdown(lines.join('\n'));
    const root = rootHeading(doc);
    const there = findSection(doc, root, path.slice(0, depth));
    if (there >= 0) {
      line = doc.sections[there]!.start;
      continue;
    }
    const parentIndex = line >= 0 ? doc.sections.findIndex((s) => s.level > 0 && s.start === line) : findSection(doc, root, []);
    const parent = doc.sections[Math.max(0, parentIndex)]!;
    const siblings = doc.sections.slice(Math.max(0, parentIndex) + 1);
    const child = parent.level ? siblings.find((s, i) => s.level > parent.level && siblings.slice(0, i).every((x) => x.level > parent.level)) : siblings[0];
    const level = Math.min(6, child ? child.level : parent.level ? parent.level + 1 : Math.max(2, levelHint));
    let at = parent.level ? sectionExtent(doc, parentIndex) : lines.length;
    while (at > 0 && blank(lines[at - 1])) at--;
    const block = [`${'#'.repeat(level)} ${titles[depth - 1]!}`];
    if (at > 0) block.unshift('');
    if (at < lines.length && !blank(lines[at])) block.push('');
    lines.splice(at, 0, ...block);
    line = at + (at > 0 ? 1 : 0);
  }
  return line;
}

/**
 * Add the parts of `addition` that the page does not say yet, each in the section it belongs to.
 * `title` is the page title; a first heading that repeats it is not taken over a second time.
 */
export function mergeAppend(body: string, addition: string, title: PageTitle, opts: { anyRoot?: boolean } = {}): MergeResult {
  const crlf = body.includes('\r\n');
  const text = body.replace(/\r\n?/g, '\n');
  const add = parseMarkdown(cleanModelText(addition));
  if (!text.trim()) {
    const next = add.lines.join('\n').trim();
    return { body: next || body, changed: !!next };
  }
  const lines = text.split('\n');
  const fence = openFence(lines);
  let closed = false;
  let inserted = 0;

  const bodyRoot = rootHeading(parseMarkdown(text));
  const first = add.sections[1];
  const known = (t: string): boolean => isTitle(t, title) || (!!bodyRoot && fold(t) === fold(bodyRoot.title));
  const addRoot = first && first.level === 1 && (known(first.title) || (opts.anyRoot && rootHeading(add))) ? first : undefined;

  add.sections.forEach((s, i) => {
    const titles = addRoot && s.level > 0 && s.path[0] === addRoot.title ? s.path.slice(1) : s.path;
    const path = titles.map(fold);
    const next = add.sections[i + 1];
    const emptyHeading = !s.units.length && path.length > 0 && !(next && next.level > s.level);
    if (!s.units.length && !emptyHeading) return;
    if (fence && !closed) {
      closed = true;
      if (blank(lines[lines.length - 1])) lines.pop();
      lines.push(fence, '');
    }
    let doc = parseMarkdown(lines.join('\n'));
    let units = s.units;
    let at = findSection(doc, rootHeading(doc), path);
    // Text without a heading, or under a heading the page has several times: skip what is there already.
    const places = !path.length ? doc.sections : at < 0 ? sectionsEndingWith(doc, rootHeading(doc), path).map((j) => doc.sections[j]!) : [];
    if (places.length) {
      const all = places.flatMap((x) => x.units.map((u) => entriesOf(doc.lines, u.start, u.end)));
      units = units.filter((u) => {
        const wanted = entriesOf(add.lines, u.start, u.end);
        // The rows of a table may stand between other rows.
        const row = (e: Entry[], w: Entry): boolean => e.some((x) => x.text === w.text && !x.code);
        return wanted.length && !all.some((e) => containsRun(e, wanted) || (u.kind === 'table' && wanted.every((w) => row(e, w))));
      });
      if (!units.length) return;
    }
    if (at < 0) {
      const size = lines.length;
      const line = createSection(lines, path, titles, s.level);
      inserted += lines.length - size;
      doc = parseMarkdown(lines.join('\n'));
      at = doc.sections.findIndex((x) => x.level > 0 && x.start === line);
    }
    const target = doc.sections[at]!;
    inserted += mergeUnits(lines, target.level ? target.start + 1 : 0, target.end, add.lines, units, 0, false);
  });

  if (!inserted) return { body, changed: false };
  const out = lines.join(crlf ? '\r\n' : '\n');
  return { body: out, changed: out !== body };
}

/** Take over a complete new version of a page when it loses nothing, else add only its new parts. */
export function mergeContent(prior: string, content: string, title: PageTitle): MergeResult {
  const next = cleanModelText(content).trim();
  if (!next || next === prior.trim()) return { body: prior, changed: false };
  if (!prior.trim()) return { body: next, changed: true };
  const a = parseMarkdown(prior);
  const b = parseMarkdown(next);
  const rootA = rootHeading(a);
  const rootB = rootHeading(b);
  const headingKept = !rootA || isTitle(rootA.title, title) || (!!rootB && indexOfWords(fold(rootB.title), fold(rootA.title)) >= 0);
  const own = (doc: MdDoc, s: MdSection): Entry[] => entriesOf(doc.lines, s.level ? s.start + 1 : s.start, s.end);
  let ok = headingKept && !openFence(b.lines);
  if (ok && a.sections.length === 1) {
    ok = keepsAll(own(a, a.sections[0]!), b.sections.flatMap((s) => own(b, s)));
  } else if (ok) {
    // Sections with the same path count as one, on both sides.
    const key = (s: MdSection, root: MdSection | undefined): string => JSON.stringify(relPath(s, root));
    const inB = new Map<string, Entry[]>();
    for (const s of b.sections) inB.set(key(s, rootB), [...(inB.get(key(s, rootB)) ?? []), ...own(b, s)]);
    const inA = new Map<string, Entry[]>();
    for (const s of a.sections) inA.set(key(s, rootA), [...(inA.get(key(s, rootA)) ?? []), ...own(a, s)]);
    for (const [k, entries] of inA) if (!inB.has(k) || !keepsAll(entries, inB.get(k)!)) ok = false;
  }
  if (ok) return { body: next, changed: true };
  return mergeAppend(prior, next, title, { anyRoot: true });
}

// ---- edits -----------------------------------------------------------------------

/** Words that may change without the statement losing anything. */
const WEAK = new Set('a an the is are was were be been has have had der die das den dem des ein eine einen einem einer ist sind war waren wurde wird'.split(' '));
/** Words after which a former value is named. */
const FORMER =
  /^(?:formerly|previously|earlier|originally|initially|before|until|old|was|were|instead|replaces|replaced|replacing|superseded|supersedes|from|frueher|vorher|zuvor|bisher|ehemals|vormals|urspruenglich|war|waren|statt|anstatt|bis|alt|von|anciennement|auparavant|avant|antes|anteriormente|prima|precedentemente)$/;

function claimTokens(line: string): string[] {
  return foldText(normLine(line))
    .split(/[\s|]+/)
    .map((t) => t.replace(/^["'“”„‘’«»([{*_]+|["'“”‘’«»)\]}.,;:!?*_]+$/g, ''))
    .filter((t) => t && t !== '-' && t !== '–' && t !== '—');
}

const negations = (tokens: string[]): number => tokens.filter((t) => NEGATIONS.has(t) || /n['’]t$/.test(t)).length;

/** Does the new wording of a line still tell what the old one said? */
function keepsClaim(old: string, next: string): boolean {
  const a = normLine(old);
  const b = normLine(next);
  if (!a || (b && indexOfWords(b, a) >= 0)) return true;
  const x = claimTokens(old).filter((t) => !WEAK.has(t));
  const y = claimTokens(next);
  // Longest common subsequence: what remains of the old line is what the new one dropped.
  const n = x.length;
  const m = y.length;
  const len = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i]![j] = x[i] === y[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
  const dropped: string[] = [];
  for (let i = 0, j = 0; i < n; ) {
    if (j < m && x[i] === y[j]) {
      i++;
      j++;
    } else if (j < m && len[i]![j + 1]! >= len[i + 1]![j]!) j++;
    else dropped.push(x[i++]!);
  }
  if (!dropped.length) return negations(y) <= negations(x);
  const marker = y.findIndex((t) => FORMER.test(t));
  if (marker < 0) return false;
  let k = 0;
  for (const t of y.slice(marker + 1)) if (t === dropped[k]) k++;
  return k === dropped.length;
}

function withFormer(next: string, old: string, row: boolean): string {
  let was = old.trim().replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d{1,9}[.)]|#{1,6})\s+/, '').trim();
  if (row) was = was.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' / ').trim();
  const note = `(formerly: ${was})`;
  if (row) {
    const t = next.trimEnd();
    return t.endsWith('|') ? `${t.slice(0, -1).trimEnd()} ${note} |` : `${t} ${note}`;
  }
  return `${next.trimEnd()} ${note}`;
}

/** Lines of the code block around line `at`, or undefined. */
function codeAround(lines: string[], at: number): { start: number; end: number } | undefined {
  let open = -1;
  let mark = '';
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(lines[i]!);
    if (open < 0) {
      if (i > at) return undefined;
      if (f) {
        open = i;
        mark = f[1]!;
      }
    } else if (f && f[1]![0] === mark[0] && f[1]!.length >= mark.length && !f[2]!.trim()) {
      if (at >= open && at <= i) return { start: open, end: i + 1 };
      open = -1;
    }
  }
  return open >= 0 && at >= open ? { start: open, end: lines.length } : undefined;
}

/** The single place where `find` occurs, compared exactly first and then without regard to white space. */
function locate(text: string, find: string): { start: number; end: number } | undefined {
  const f = find.trim();
  if (!f) return undefined;
  const at = indexOfWords(text, f);
  if (at >= 0) return indexOfWords(text, f, at + 1) < 0 ? { start: at, end: at + f.length } : undefined;
  const re = new RegExp(f.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
  const hits = [...text.matchAll(re)].filter((m) => !(wordChar(text[m.index - 1]) && wordChar(f[0])) && !(wordChar(text[m.index + m[0].length]) && wordChar(f[f.length - 1])));
  return hits.length === 1 ? { start: hits[0]!.index, end: hits[0]!.index + hits[0]![0].length } : undefined;
}

/**
 * Replace a passage of the page. The former statement never disappears: it is part of the new
 * wording, or it is added to it. An edit that cannot be done this way is added as new text, and an
 * edit that would only delete something is ignored.
 */
export function applyEdit(body: string, find: string, replace: string, title: PageTitle): EditResult {
  const same: EditResult = { body, changed: false, outcome: 'ignored' };
  const fresh = cleanModelText(replace).replace(/^\n+|\n+$/g, '');
  if (!fresh.trim() || !find.trim()) return same;
  const crlf = body.includes('\r\n');
  const text = body.replace(/\r\n?/g, '\n');
  const done = (lines: string[]): EditResult => {
    const out = lines.join(crlf ? '\r\n' : '\n');
    return { body: out, changed: out !== body, outcome: out === body ? 'ignored' : 'applied' };
  };
  const added = (addition: string): EditResult => {
    const r = mergeAppend(body, addition, title);
    return { ...r, outcome: r.changed ? 'added' : 'ignored' };
  };

  const hit = locate(text, find.replace(/\r\n?/g, '\n'));
  // A few words without their sentence say nothing on their own.
  if (!hit) return words(normLine(fresh)) >= 3 ? added(fresh) : same;

  const lines = text.split('\n');
  const a = text.slice(0, hit.start).split('\n').length - 1;
  const b = text.slice(0, hit.end).split('\n').length - 1;
  const lineStart = text.lastIndexOf('\n', hit.start - 1) + 1;
  const lineEnd = text.indexOf('\n', hit.end) < 0 ? text.length : text.indexOf('\n', hit.end);
  const old = lines.slice(a, b + 1);
  // `find` may leave out the bullet or the heading mark that the replacement repeats.
  const lead = text.slice(lineStart, hit.start);
  const body0 = /^\s*(?:[-*+]|\d{1,9}[.)]|#{1,6}|>)\s+$/.test(lead) ? fresh.replace(/^\s*(?:[-*+]|\d{1,9}[.)]|#{1,6}|>)\s+/, '') : fresh;
  let next = (lead + body0 + text.slice(hit.end, lineEnd)).split('\n');

  const doc = parseMarkdown(text);
  const here = [...doc.sections].reverse().find((s) => s.start <= a)!;
  const asNew = (): EditResult => {
    const heads = doc.sections.filter((s) => s.level > 0 && s.start <= here.start && samePath(s.path, here.path.slice(0, s.path.length)));
    const chain = here.path.map((_, i) => [...heads].reverse().find((s) => s.path.length === i + 1)).filter((s): s is MdSection => !!s);
    return added(`${chain.map((s) => doc.lines[s.start]!).join('\n\n')}\n\n${next.join('\n')}`);
  };

  const code = codeAround(lines, a);
  if (code) {
    if (b >= code.end || next.some((l, i) => /^\s*(?:`{3,}|~{3,})/.test(l) && l !== old[i])) return added(fresh);
    const block = [...lines.slice(code.start, a), ...next, ...lines.slice(b + 1, code.end)];
    if (block.join('\n') === lines.slice(code.start, code.end).join('\n')) return same;
    const pad = ' '.repeat(indentOf(lines[code.start]!));
    return done([...lines.slice(0, code.end), '', `${pad}Newer version of the block above:`, '', ...block, ...lines.slice(code.end)]);
  }
  if (old.some((_, i) => codeAround(lines, a + i))) return asNew();

  const row = (i: number): boolean => doc.sections.some((s) => s.units.some((u) => u.kind === 'table' && i >= u.start && i < u.end));
  const heading = (i: number): boolean => doc.sections.some((s) => s.level > 0 && s.start === i);
  const header = (i: number): boolean => row(i) && (isTableRule(lines[i]!) || (i + 1 < lines.length && isTableRule(lines[i + 1]!)));

  const oldFull = old.flatMap((l, i) => (blank(l) ? [] : [{ l, i: a + i }]));
  const newFull = next.flatMap((l, i) => (blank(l) ? [] : [{ l, i }]));
  if (!oldFull.length) return asNew();
  if (oldFull.length === newFull.length) {
    for (const [k, o] of oldFull.entries()) {
      const n = newFull[k]!;
      if (row(o.i) && !n.l.includes('|')) return asNew();
      if (heading(o.i) !== /^ {0,3}#{1,6}\s/.test(n.l)) return asNew();
      if (keepsClaim(o.l, n.l)) continue;
      // A table header with another number of columns would break the table.
      if (header(o.i) && n.l.split('|').length !== o.l.split('|').length) return asNew();
      next[n.i] = withFormer(n.l, o.l, row(o.i));
    }
  } else if (oldFull.length === 1) {
    const o = oldFull[0]!;
    if (heading(o.i) || row(o.i)) {
      if (!newFull.some((n) => normLine(n.l) === normLine(o.l))) return asNew();
    } else if (!keepsClaim(o.l, newFull.map((n) => n.l.trim()).join(' '))) {
      next[newFull[0]!.i] = withFormer(newFull[0]!.l, o.l, false);
    }
  } else {
    // A different number of lines: every old line must have a line that still tells it, in order.
    let k = 0;
    for (const o of oldFull) {
      while (k < newFull.length && !(heading(o.i) || row(o.i) ? normLine(newFull[k]!.l) === normLine(o.l) : keepsClaim(o.l, newFull[k]!.l))) k++;
      if (k++ >= newFull.length) return asNew();
    }
  }
  next = [...lines.slice(0, a), ...next, ...lines.slice(b + 1)];
  return done(next);
}
