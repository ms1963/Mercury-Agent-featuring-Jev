/**
 * HTML and XML from outside, turned into text. Every function here takes time in proportion to the
 * length of its input: patterns such as `<svg[\s\S]*?</svg>` search to the end of the text for every
 * unclosed `<svg` again, so a page of 2 MB made only of these would block the server for minutes.
 */

/** Lower case for A to Z only, so that every position stays the same as in the original. */
const lowerAscii = (text: string): string => text.replace(/[A-Z]+/g, (s) => s.toLowerCase());
const isNameChar = (c: string | undefined): boolean => c !== undefined && /[\w:-]/.test(c);

/** Start and end of the end tag `</name ...>` at or after `from`. `lower` is the lower-cased text. */
function endTag(lower: string, name: string, from: number): { start: number; end: number } | undefined {
  const mark = `</${name}`;
  for (let i = lower.indexOf(mark, from); i >= 0; i = lower.indexOf(mark, i + mark.length)) {
    if (isNameChar(lower[i + mark.length])) continue;
    const close = lower.indexOf('>', i);
    return { start: i, end: close < 0 ? lower.length : close + 1 };
  }
  return undefined;
}

export interface MarkupElement {
  name: string;
  /** The start tag with its attributes. */
  tag: string;
  inner: string;
  start: number;
  end: number;
}

/**
 * The elements with one of these names, in order, each up to its next end tag. Elements without an end
 * tag are skipped, and so is an element inside one that was already found. Names in lower case.
 */
export function* elements(markup: string, names: readonly string[]): Generator<MarkupElement> {
  const lower = lowerAscii(markup);
  const open = new RegExp(`<(${names.join('|')})(?![\\w:-])`, 'g');
  const unclosed = new Set<string>();
  let at = 0;
  for (const m of lower.matchAll(open)) {
    const name = m[1]!;
    if (m.index < at || unclosed.has(name)) continue;
    const tagEnd = lower.indexOf('>', m.index);
    if (tagEnd < 0) return;
    const close = endTag(lower, name, tagEnd + 1);
    if (!close) {
      unclosed.add(name);
      continue;
    }
    yield { name, tag: markup.slice(m.index, tagEnd + 1), inner: markup.slice(tagEnd + 1, close.start), start: m.index, end: close.end };
    at = close.end;
  }
}

/** The text inside the first element with this name. */
export function firstElement(markup: string, name: string): string | undefined {
  for (const e of elements(markup, [name])) return e.inner;
  return undefined;
}

/** The start tags with this name, also of elements that have no end tag (`<link ...>`). */
export function* startTags(markup: string, name: string): Generator<string> {
  const lower = lowerAscii(markup);
  let end = 0;
  for (const m of lower.matchAll(new RegExp(`<${name}(?![\\w:-])`, 'g'))) {
    if (m.index < end) continue;
    end = lower.indexOf('>', m.index) + 1;
    if (!end) return;
    yield markup.slice(m.index, end);
  }
}

/** The quoted value of an attribute in a start tag. */
export function attribute(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s?=\\s?(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m?.[1] ?? m?.[2];
}

/** Remove whole elements with their content. */
export function dropElements(markup: string, names: readonly string[], by = ' '): string {
  let out = '';
  let at = 0;
  for (const e of elements(markup, names)) {
    out += markup.slice(at, e.start) + by;
    at = e.end;
  }
  return out + markup.slice(at);
}

/** Remove the tags and keep the text between them. A `<` without a `>` behind it stays. */
export function stripTags(markup: string, by = ''): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = markup.indexOf('<', at);
    const close = open < 0 ? -1 : markup.indexOf('>', open + 1);
    if (close < 0) return out + markup.slice(at);
    out += close === open + 1 ? markup.slice(at, close + 1) : markup.slice(at, open) + by;
    at = close + 1;
  }
}

/** `<![CDATA[text]]>` → `text`. */
export function unwrapCdata(xml: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = xml.indexOf('<![CDATA[', at);
    const close = open < 0 ? -1 : xml.indexOf(']]>', open + 9);
    if (close < 0) return out + xml.slice(at);
    out += xml.slice(at, open) + xml.slice(open + 9, close);
    at = close + 3;
  }
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Named and numbered characters → text, each exactly once: `&amp;lt;` is the text `&lt;`, not `<`. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:(nbsp|amp|lt|gt|quot|apos)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g, (all, name?: string, dec?: string, hex?: string) => {
    if (name) return ENTITIES[name]!;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });
}

/** Remove these characters at the end of a text. */
export function trimEndOf(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** Remove these characters at both ends of a text. */
export function trimOf(text: string, chars: string): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start]!)) start++;
  return trimEndOf(text.slice(start), chars);
}
