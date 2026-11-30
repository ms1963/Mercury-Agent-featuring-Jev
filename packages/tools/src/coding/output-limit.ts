/**
 * Output limiter (coding backbone §0.3).
 *
 * Large tool outputs waste context and money. This caps output at a per-tool budget while keeping the
 * most useful parts: the HEAD (orientation) and the TAIL (errors usually land at the end), so on
 * overflow we keep ~first 40% and ~last 60% with a clear marker in between. It also strips ANSI escape
 * codes and collapses `\r` progress-bar spam (keeping only the final state of each rewritten line).
 *
 * Pure string helpers, no dependency.
 */

/** Default per-tool output cap in characters (~7-8k tokens). */
export const DEFAULT_OUTPUT_CAP = 30_000;

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Remove ANSI/VT100 escape sequences (colours, cursor moves). */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

/**
 * Collapse carriage-return progress bars: when a line contains `\r`, only the content after the last
 * `\r` (the final rendered state) is kept. A trailing `\r` is dropped. Newlines are preserved.
 */
export function collapseCarriageReturns(text: string): string {
  if (!text.includes('\r')) return text;
  return text
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const parts = line.split('\r');
      // last non-empty segment is the final rendered content; fall back to '' if all empty
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i] !== '') return parts[i]!;
      }
      return '';
    })
    .join('\n');
}

/**
 * Normalise (strip ANSI + collapse `\r`) then cap `text` at `max` characters, keeping head+tail with a
 * truncation marker. Returns the text unchanged (minus normalisation) when within budget.
 */
export function limitOutput(text: string, max = DEFAULT_OUTPUT_CAP): string {
  const clean = collapseCarriageReturns(stripAnsi(text));
  if (clean.length <= max) return clean;

  // Reserve room for the marker; split the remaining budget 40% head / 60% tail.
  const headLen = Math.max(0, Math.floor(max * 0.4));
  const tailLen = Math.max(0, max - headLen);
  const head = clean.slice(0, headLen);
  const tail = clean.slice(clean.length - tailLen);
  const omitted = clean.length - head.length - tail.length;
  const omittedLines = clean.slice(head.length, clean.length - tail.length).split('\n').length;
  const marker = `\n…[${omittedLines} lines / ${omitted} chars truncated – narrow your query or use offset]…\n`;
  return head + marker + tail;
}
