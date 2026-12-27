/** Sources of the wiki as text: what can be read, and how a long one is cut into parts. */

/** A model reads one part at a time. */
export const PART_CHARS = 12_000;
/** A part is not cut into pieces smaller than this when a reply comes back incomplete. */
export const MIN_PART_CHARS = 1_500;
export const MAX_PARTS = 60;
/** End of the previous part that is shown again, so that a sentence or list keeps its context. */
export const OVERLAP_CHARS = 600;

/** True for files that are not text in UTF-8 (images, PDF, Office documents). */
export function looksBinary(text: string): boolean {
  if (text.includes('\0')) return true;
  const broken = text.match(/\uFFFD/g)?.length ?? 0;
  return broken > 3 && broken > text.length / 200;
}

/** Last match of `re` (global) in `text`, as the position after which to cut, or -1. */
function lastCut(text: string, re: RegExp, after: boolean): number {
  let at = -1;
  for (const m of text.matchAll(re)) at = m.index + (after ? m[0].length : 0);
  return at;
}

/** Cut a text into parts of at most `max` characters, nothing left out, at the best place near the end. */
export function splitSource(text: string, max = PART_CHARS): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const from = Math.floor(max * 0.4);
    const tail = head.slice(from);
    let cut = -1;
    for (const [re, after] of [
      [/(?<=\n)#{1,6}\s/g, false],
      [/\n[ \t]*\r?\n/g, true],
      [/\n/g, true],
      [/[.!?。！？](?:\s+|(?=[\p{Lo}]))/gu, true],
      [/\s+/g, true],
    ] as Array<[RegExp, boolean]>) {
      cut = lastCut(tail, re, after);
      if (cut > 0) break;
    }
    let at = cut > 0 ? from + cut : max;
    if (cut <= 0 && /[\uD800-\uDBFF]/.test(rest[at - 1]!)) at--;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest.trim() || !parts.length) parts.push(rest);
  return parts.filter((p, i) => p.trim() || i === 0);
}
