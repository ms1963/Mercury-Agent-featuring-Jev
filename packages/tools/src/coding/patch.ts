/**
 * Codex-style patch envelope parser + applier (dependency-free, Node strings only).
 *
 * Grammar (the format `apply_patch` consumes):
 *
 *   *** Begin Patch
 *   *** Update File: path/to/file.ts
 *   @@ optional hunk header
 *    unchanged context line
 *   -removed line
 *   +added line
 *   *** Add File: path/new.ts
 *   +first line of the new file
 *   +second line
 *   *** Delete File: path/old.ts
 *   *** Move File: old/path.ts -> new/path.ts
 *   @@
 *   -edit the moved file too (optional hunks)
 *   +...
 *   *** End Patch
 *
 * The parser is split from the applier so the whole patch can be validated BEFORE any file is
 * touched (all-or-nothing). Hunks are matched by context — there are no line numbers — so the
 * `@@` header (if present) is informational only. A hunk that does not match exactly is retried
 * with a whitespace-insensitive comparison (reported as a warning); anything beyond whitespace is a
 * hard failure with an expected-vs-actual diagnostic.
 */

export class PatchParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatchParseError';
  }
}

export class PatchApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatchApplyError';
  }
}

export interface HunkLine {
  type: ' ' | '-' | '+';
  text: string;
}

export interface Hunk {
  header?: string;
  lines: HunkLine[];
}

export type PatchOp =
  | { kind: 'update'; path: string; hunks: Hunk[] }
  | { kind: 'add'; path: string; content: string }
  | { kind: 'delete'; path: string }
  | { kind: 'move'; from: string; to: string; hunks: Hunk[] };

const BEGIN = '*** Begin Patch';
const END = '*** End Patch';

function isMarker(line: string): boolean {
  return line.startsWith('*** ');
}

/** Parse a patch envelope into operations. Throws {@link PatchParseError} on any malformed input. */
export function parsePatch(patch: string): PatchOp[] {
  const raw = patch.replace(/\r\n?/g, '\n').split('\n');
  // Trim leading/trailing blank lines around the envelope.
  let start = 0;
  while (start < raw.length && raw[start]!.trim() === '') start++;
  let end = raw.length - 1;
  while (end >= 0 && raw[end]!.trim() === '') end--;
  const lines = raw.slice(start, end + 1);

  if (lines[0] !== BEGIN) throw new PatchParseError(`patch must start with "${BEGIN}"`);
  if (lines[lines.length - 1] !== END) throw new PatchParseError(`patch must end with "${END}"`);

  const ops: PatchOp[] = [];
  let i = 1;

  const readHunks = (): Hunk[] => {
    const hunks: Hunk[] = [];
    let current: Hunk | undefined;
    while (i < lines.length && !isMarker(lines[i]!)) {
      const line = lines[i]!;
      if (line.startsWith('@@')) {
        current = { header: line.slice(2).trim() || undefined, lines: [] };
        hunks.push(current);
        i++;
        continue;
      }
      if (!current) {
        current = { lines: [] };
        hunks.push(current);
      }
      const c = line[0];
      if (c === '+') current.lines.push({ type: '+', text: line.slice(1) });
      else if (c === '-') current.lines.push({ type: '-', text: line.slice(1) });
      else if (c === ' ') current.lines.push({ type: ' ', text: line.slice(1) });
      else current.lines.push({ type: ' ', text: line }); // lenient: context line missing its leading space
      i++;
    }
    return hunks.filter((h) => h.lines.length > 0 || h.header !== undefined);
  };

  while (i < lines.length && lines[i] !== END) {
    const line = lines[i]!;
    const update = /^\*\*\* Update File: (.+)$/.exec(line);
    const add = /^\*\*\* Add File: (.+)$/.exec(line);
    const del = /^\*\*\* Delete File: (.+)$/.exec(line);
    const move = /^\*\*\* Move File: (.+?)\s*->\s*(.+)$/.exec(line);
    if (update) {
      i++;
      const hunks = readHunks();
      if (hunks.length === 0) throw new PatchParseError(`"Update File: ${update[1]!.trim()}" has no hunks`);
      ops.push({ kind: 'update', path: update[1]!.trim(), hunks });
    } else if (add) {
      i++;
      const body: string[] = [];
      while (i < lines.length && !isMarker(lines[i]!)) {
        const l = lines[i]!;
        body.push(l.startsWith('+') ? l.slice(1) : l);
        i++;
      }
      ops.push({ kind: 'add', path: add[1]!.trim(), content: body.join('\n') });
    } else if (del) {
      i++;
      ops.push({ kind: 'delete', path: del[1]!.trim() });
    } else if (move) {
      i++;
      const hunks = readHunks();
      ops.push({ kind: 'move', from: move[1]!.trim(), to: move[2]!.trim(), hunks });
    } else {
      throw new PatchParseError(`unexpected line in patch (expected a "*** Update/Add/Delete/Move File:" header): ${JSON.stringify(line)}`);
    }
  }

  if (ops.length === 0) throw new PatchParseError('patch contains no file operations');
  return ops;
}

export interface ApplyResult {
  content: string;
  added: number;
  removed: number;
  warnings: string[];
}

/** Find the contiguous block `want` in `lines` at index >= from. `fuzzy` trims each line first. */
function findBlock(lines: string[], want: string[], from: number, fuzzy: boolean): number {
  if (want.length === 0) return from;
  const norm = (s: string): string => (fuzzy ? s.trim() : s);
  const w = want.map(norm);
  for (let i = from; i + w.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < w.length; j++) {
      if (norm(lines[i + j]!) !== w[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

/**
 * Apply a sequence of context-matched hunks to `original`. Returns the new content, the number of
 * added/removed lines, and any warnings (e.g. a whitespace-insensitive match). Throws
 * {@link PatchApplyError} with an expected-vs-actual snippet when a hunk's context cannot be located.
 */
export function applyHunks(original: string, hunks: Hunk[], label = 'file'): ApplyResult {
  const origLines = original.split('\n');
  const out: string[] = [];
  const warnings: string[] = [];
  let cursor = 0;
  let added = 0;
  let removed = 0;

  for (const [idx, hunk] of hunks.entries()) {
    const before = hunk.lines.filter((l) => l.type === ' ' || l.type === '-').map((l) => l.text);
    const after = hunk.lines.filter((l) => l.type === ' ' || l.type === '+').map((l) => l.text);

    let at = findBlock(origLines, before, cursor, false);
    if (at === -1) {
      const fuzzyAt = findBlock(origLines, before, cursor, true);
      if (fuzzyAt !== -1) {
        at = fuzzyAt;
        warnings.push(`hunk #${idx + 1} of ${label} matched only after ignoring whitespace (near line ${at + 1}); verify indentation`);
      }
    }
    if (at === -1) {
      const expected = before.slice(0, 6).join('\n');
      const actual = origLines.slice(cursor, cursor + Math.max(before.length, 6)).join('\n');
      throw new PatchApplyError(
        `hunk #${idx + 1} of ${label} does not match the file.\n--- expected context ---\n${expected}\n--- actual (from line ${cursor + 1}) ---\n${actual}`,
      );
    }

    for (let k = cursor; k < at; k++) out.push(origLines[k]!);
    out.push(...after);
    for (const l of hunk.lines) {
      if (l.type === '+') added++;
      else if (l.type === '-') removed++;
    }
    cursor = at + before.length;
  }

  for (let k = cursor; k < origLines.length; k++) out.push(origLines[k]!);
  return { content: out.join('\n'), added, removed, warnings };
}
