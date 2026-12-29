/**
 * A small, lossless view of a markdown body for the wiki: sections (by heading) and the units inside
 * them (list item, table, code block, paragraph). The lines themselves are never changed here, so a
 * caller can insert text at a line number and every other line stays byte for byte what it was.
 */

export type MdUnitKind = 'item' | 'table' | 'code' | 'para';

export interface MdUnit {
  kind: MdUnitKind;
  /** First line (inclusive) and last line (exclusive). */
  start: number;
  end: number;
}

export interface MdSection {
  /** 0 for the text before the first heading, else 1..6. */
  level: number;
  /** Heading text without the # marks ('' for level 0). */
  title: string;
  /** Titles of the enclosing headings and of this one. */
  path: string[];
  /** Line of the heading (or 0). */
  start: number;
  /** First line after the text that belongs to this section itself, without its subsections. */
  end: number;
  units: MdUnit[];
}

export interface MdDoc {
  lines: string[];
  sections: MdSection[];
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^(\s*)(`{3,}|~{3,})/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const HR = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;

export function isTableRule(line: string): boolean {
  if (!line.includes('|') || /[^\s|:-]/.test(line)) return false;
  const cells = line.trim().split('|').map((c) => c.trim());
  if (!cells[0]) cells.shift();
  if (!cells[cells.length - 1]) cells.pop();
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

export function isRule(line: string): boolean {
  return HR.test(line);
}

const blank = (line: string | undefined): boolean => line === undefined || !line.trim();
const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;

/** Line after the code block that opens at `i`. An unclosed block runs to the end of the text. */
function fenceEnd(lines: string[], i: number): { end: number; closed: boolean } {
  const mark = FENCE.exec(lines[i]!)![2]!;
  const close = new RegExp(`^\\s*${mark[0] === '`' ? '`' : '~'}{${mark.length},}\\s*$`);
  for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j]!)) return { end: j + 1, closed: true };
  return { end: lines.length, closed: false };
}

/** True when the text ends inside a code block that was never closed. */
export function openFence(lines: string[]): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    if (!FENCE.test(lines[i]!)) continue;
    const { end, closed } = fenceEnd(lines, i);
    if (!closed) return FENCE.exec(lines[i]!)![2]!;
    i = end - 1;
  }
  return undefined;
}

export function parseMarkdown(body: string): MdDoc {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const sections: MdSection[] = [{ level: 0, title: '', path: [], start: 0, end: lines.length, units: [] }];
  const stack: Array<{ level: number; title: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i]!)) {
      i = fenceEnd(lines, i).end - 1;
      continue;
    }
    const h = HEADING.exec(lines[i]!);
    if (!h) continue;
    const level = h[1]!.length;
    const title = (h[2] ?? '').trim();
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    stack.push({ level, title });
    sections[sections.length - 1]!.end = i;
    sections.push({ level, title, path: stack.map((s) => s.title), start: i, end: lines.length, units: [] });
  }
  for (const s of sections) s.units = parseUnits(lines, s.level ? s.start + 1 : s.start, s.end);
  return { lines, sections };
}

/** Units between two line numbers. Blank lines and rules (---) belong to no unit. */
export function parseUnits(lines: string[], from: number, to: number): MdUnit[] {
  const units: MdUnit[] = [];
  let i = from;
  while (i < to) {
    const line = lines[i]!;
    if (blank(line) || isRule(line)) {
      i++;
      continue;
    }
    const start = i;
    if (FENCE.test(line)) {
      i = Math.min(to, fenceEnd(lines, i).end);
      units.push({ kind: 'code', start, end: i });
      continue;
    }
    if (line.includes('|') && i + 1 < to && isTableRule(lines[i + 1]!)) {
      i += 2;
      while (i < to && !blank(lines[i]) && lines[i]!.includes('|')) i++;
      units.push({ kind: 'table', start, end: i });
      continue;
    }
    if (ITEM.test(line)) {
      const own = indentOf(line);
      i++;
      while (i < to) {
        const l = lines[i]!;
        if (blank(l)) {
          // A blank line stays inside the item only when an indented line follows.
          let j = i;
          while (j < to && blank(lines[j])) j++;
          if (j < to && indentOf(lines[j]!) > own) {
            i = j;
            continue;
          }
          break;
        }
        if (indentOf(l) <= own && (ITEM.test(l) || FENCE.test(l) || isRule(l) || (l.includes('|') && i + 1 < to && isTableRule(lines[i + 1]!)))) break;
        if (FENCE.test(l)) {
          i = Math.min(to, fenceEnd(lines, i).end);
          continue;
        }
        i++;
      }
      units.push({ kind: 'item', start, end: i });
      continue;
    }
    i++;
    while (i < to && !blank(lines[i]) && !ITEM.test(lines[i]!) && !FENCE.test(lines[i]!) && !isRule(lines[i]!) && !(lines[i]!.includes('|') && i + 1 < to && isTableRule(lines[i + 1]!))) i++;
    units.push({ kind: 'para', start, end: i });
  }
  return units;
}

/** Last line (exclusive) of a section together with all of its subsections. */
export function sectionExtent(doc: MdDoc, index: number): number {
  const s = doc.sections[index]!;
  let end = s.end;
  for (let i = index + 1; i < doc.sections.length && doc.sections[i]!.level > s.level; i++) end = doc.sections[i]!.end;
  return end;
}

/**
 * One line in the form used to decide whether two lines say the same: bullets, heading marks, bold
 * marks, backticks and end punctuation do not count, everything else (case, numbers, words) does.
 */
export function normLine(line: string): string {
  if (isRule(line) || isTableRule(line)) return '';
  let s = line.normalize('NFKC').trim();
  s = s.replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d{1,3}[.)])\s+/, '').replace(/^#{1,6}\s+/, '');
  s = s.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ');
  if (s.startsWith('|') || s.endsWith('|')) s = s.replace(/^\|\s*|\s*\|$/g, '');
  return s.replace(/\s*\|\s*/g, '|').replace(/[.;,:\s]+$/, '').trim();
}
