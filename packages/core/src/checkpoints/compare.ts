/** What a change of a file looks like for the person who has to allow it, or who looks at it afterwards. */
import type { ChangePreview } from '../tools/types.js';

const CONTEXT = 3;
/** Lines of one file that are shown. */
const MAX_LINES = 200;
/** Above this many changed lines the exact comparison is left out: old lines first, then the new ones. */
const MAX_COMPARE = 1_500;

type Line = [sign: '+' | '-' | ' ', text: string];

/** The changed part line by line, by the longest common subsequence. */
function compare(a: string[], b: string[]): Line[] {
  if (a.length > MAX_COMPARE || b.length > MAX_COMPARE) return [...a.map((t): Line => ['-', t]), ...b.map((t): Line => ['+', t])];
  const w = b.length + 1;
  const len = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  const out: Line[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push([' ', a[i]!]);
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) out.push(['-', a[i++]!]);
    else out.push(['+', b[j++]!]);
  }
  return out;
}

const linesOf = (text: string): string[] => {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines.map((l) => l.replace(/\r$/, ''));
};

const isBinary = (text: string | undefined): boolean => (text ?? '').slice(0, 8000).includes('\0');

/** Compare two versions of a file. `undefined` stands for a file that does not exist. */
export function previewChange(path: string, before: string | undefined, after: string | undefined): ChangePreview {
  if (isBinary(before) || isBinary(after)) return { path, lines: [], added: 0, removed: 0 };
  const a = linesOf(before ?? '');
  const b = linesOf(after ?? '');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const from = Math.max(0, head - CONTEXT);
  const all: Line[] = [
    ...a.slice(from, head).map((t): Line => [' ', t]),
    ...compare(a.slice(head, a.length - tail), b.slice(head, b.length - tail)),
    ...a.slice(a.length - tail, a.length - tail + CONTEXT).map((t): Line => [' ', t]),
  ];
  const lines: string[] = [];
  let at = from + 1; // line in the new file
  let gap = from > 0;
  for (let i = 0; i < all.length; i++) {
    const [sign, text] = all[i]!;
    const near = sign !== ' ' || all.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(([s]) => s !== ' ');
    if (near) {
      if (gap) lines.push(`@ ${at}`);
      gap = false;
      lines.push(`${sign}${text}`);
    } else gap = true;
    if (sign !== '-') at++;
  }
  const count = (sign: string): number => all.reduce((n, [s]) => (s === sign ? n + 1 : n), 0);
  return { path, lines: lines.slice(0, MAX_LINES), added: count('+'), removed: count('-'), ...(lines.length > MAX_LINES ? { more: lines.length - MAX_LINES } : {}) };
}
