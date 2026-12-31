/**
 * edit_file helpers (coding backbone — edit hardening).
 *
 * Pure string utilities used by edit_file (and later multi_edit):
 *  - stripLineNumberPrefixes: undo accidental "<n>| " / "<n>\t" prefixes a model may copy from
 *    read_file's numbered output into old_text.
 *  - findMatches: locate all occurrences of a substring with their 1-based line numbers.
 *  - diagnoseMiss: when old_text is not found verbatim, explain the likely cause (whitespace-only or
 *    per-line-trim differences) WITHOUT ever applying a fuzzy replacement.
 *  - unifiedDiffSnippet: a compact ±context unified diff of a single applied replacement.
 */

/**
 * If EVERY non-empty line of `text` begins with a line-number prefix — `<digits>|`, `<digits>| `,
 * `<digits>\t`, or `<digits>:` (as produced by read_file-style numbered output) — strip it. Returns
 * the text unchanged if the prefix is not consistently present (so real content is never mangled).
 */
export function stripLineNumberPrefixes(text: string): string {
  const lines = text.split('\n');
  const nonEmpty = lines.filter((l) => l.trim() !== '');
  if (nonEmpty.length === 0) return text;
  const re = /^\s*\d+\s*(\||\t|:)\s?/;
  if (!nonEmpty.every((l) => re.test(l))) return text;
  return lines.map((l) => (l.trim() === '' ? l : l.replace(re, ''))).join('\n');
}

export interface Match {
  index: number;
  line: number; // 1-based line of the match start
}

/** Find all (non-overlapping) occurrences of `needle` in `hay`, with 1-based start line numbers. */
export function findMatches(hay: string, needle: string): Match[] {
  const out: Match[] = [];
  if (needle === '') return out;
  let from = 0;
  for (;;) {
    const idx = hay.indexOf(needle, from);
    if (idx === -1) break;
    const line = hay.slice(0, idx).split('\n').length;
    out.push({ index: idx, line });
    from = idx + needle.length;
  }
  return out;
}

/**
 * Diagnose why `needle` was not found verbatim in `hay`. Returns a short, actionable hint. This is a
 * DIAGNOSIS ONLY — it never suggests the edit was applied. Checks, in order: whitespace-normalised
 * match (collapsed runs of spaces/tabs) and per-line-trimmed match (leading/trailing whitespace).
 */
export function diagnoseMiss(hay: string, needle: string): string {
  const normWs = (s: string): string => s.replace(/[ \t]+/g, ' ').replace(/ $/gm, '');
  if (normWs(hay).includes(normWs(needle))) {
    return 'a near-match exists but differs in whitespace (spaces vs tabs, or trailing spaces). Re-read the file and copy the exact bytes, or adjust old_text to match the file whitespace.';
  }
  const trimLines = (s: string): string =>
    s
      .split('\n')
      .map((l) => l.trim())
      .join('\n');
  if (trimLines(hay).includes(trimLines(needle))) {
    return 'a near-match exists but differs in leading/trailing indentation per line. Re-read the file and copy the exact indentation into old_text.';
  }
  return 'no close match found. Re-read the file (read_file) and copy the exact text to replace; it may have changed or be on different lines than expected.';
}

/**
 * Produce a compact unified-diff snippet (`context` lines around the change) for a single replacement
 * applied at character `index`, replacing `oldText` with `newText`. `before` is the full original text.
 * It shows whole lines, also when only a part of a line was replaced.
 */
export function unifiedDiffSnippet(before: string, index: number, oldText: string, newText: string, context = 3): string {
  const from = index && before.lastIndexOf('\n', index - 1) + 1;
  const end = index + oldText.length;
  const next = before.indexOf('\n', end);
  const tail = before.slice(end, next < 0 ? undefined : next);
  const oldLines = before.slice(from, end).concat(tail).split('\n');
  const newLines = before.slice(from, index).concat(newText, tail).split('\n');
  // Lines that the fragment only names to be unique did not change.
  let top = 0;
  while (top < Math.min(oldLines.length, newLines.length) - 1 && oldLines[top] === newLines[top]) top++;
  let bottom = 0;
  while (bottom < Math.min(oldLines.length, newLines.length) - top && oldLines.at(-1 - bottom) === newLines.at(-1 - bottom)) bottom++;
  const cut = (lines: string[]): string[] => lines.slice(top, lines.length - bottom);

  const all = before.split('\n');
  const start = before.slice(0, from).split('\n').length - 1 + top; // 0-based line where the change starts
  const stop = start + cut(oldLines).length;
  const first = Math.max(0, start - context);
  const last = Math.min(all.length, stop + context);
  const above = all.slice(first, start);
  const below = all.slice(stop, last);
  const count = (lines: string[]): number => above.length + cut(lines).length + below.length;
  return [
    `@@ -${first + 1},${count(oldLines)} +${first + 1},${count(newLines)} @@`,
    ...above.map((l) => ` ${l}`),
    ...cut(oldLines).map((l) => `-${l}`),
    ...cut(newLines).map((l) => `+${l}`),
    ...below.map((l) => ` ${l}`),
  ].join('\n');
}
