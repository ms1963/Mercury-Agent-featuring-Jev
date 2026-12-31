/**
 * Repository map — compact structural overview (coding backbone §3.2).
 *
 * A lightweight, dependency-free signature extractor: it line-scans source files with a few language
 * aware regexes (NO tree-sitter / no parser) to list each file's top-level definitions — classes,
 * functions, exported consts, interfaces/types/enums, and class methods. TypeScript/JavaScript and Python
 * have an extractor of their own; Go, Rust, Java, Kotlin, C#, C/C++, PHP, Ruby and Swift share a table of
 * patterns; every other language gets a filename-only entry.
 *
 * Pure string helpers so they can be unit-tested without a filesystem.
 */

export interface FileSignatures {
  /** Workspace-relative path. */
  path: string;
  /** Language label ('ts' | 'js' | 'py' | 'other'). */
  lang: string;
  /** Extracted signature lines (already trimmed, outermost first). Empty for filename-only entries. */
  signatures: string[];
}

/** Map a filename extension to a language label the extractor understands. */
export function languageOf(path: string): 'ts' | 'js' | 'py' | 'other' {
  const lower = path.toLowerCase();
  if (/\.(ts|tsx|mts|cts)$/.test(lower)) return 'ts';
  if (/\.(js|jsx|mjs|cjs)$/.test(lower)) return 'js';
  if (/\.py$/.test(lower)) return 'py';
  return 'other';
}

/** Count the leading-space indentation of a line (tabs count as one). */
function indentOf(line: string): number {
  const m = /^(\s*)/.exec(line);
  return m ? m[1]!.length : 0;
}

/** Longer lines are generated code (minified files) and hold no signature worth showing. */
const MAX_LINE = 1000;

// --- TypeScript / JavaScript -------------------------------------------------

const TS_TOP = [
  // exported or plain declarations; capture the whole signature head up to a brace / = / newline.
  /^export\s+(?:default\s+)?(?:abstract\s+)?class\s+[\w$]+[^{]*/,
  /^(?:abstract\s+)?class\s+[\w$]+[^{]*/,
  /^export\s+(?:async\s+)?function\s*\*?\s*[\w$]+\s*\([^)]*\)[^{]*/,
  /^(?:async\s+)?function\s*\*?\s*[\w$]+\s*\([^)]*\)[^{]*/,
  /^export\s+interface\s+[\w$]+[^{]*/,
  /^export\s+type\s+[\w$]+\s*=?[^;{]*/,
  /^export\s+enum\s+[\w$]+/,
  /^export\s+(?:const|let|var)\s+[\w$]+[^=]*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/, // exported arrow fn
  /^export\s+(?:const|let|var)\s+[\w$]+/, // other exported bindings
];

// A class method line: `name(args) {` / `async name(args) {` / `get name()` — indented inside a class.
const TS_METHOD = /^(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|get\s+|set\s+|\*\s*)*[\w$]+\s*(?:<[^>]*>)?\s*\([^)]*\)[^{;]*/;
const TS_METHOD_SKIP = /^(if|for|while|switch|catch|return|function|constructor\s*\()\b/;

function extractTsJs(lines: string[]): string[] {
  const out: string[] = [];
  let inClass = false;
  let classIndent = -1;
  for (const raw of lines) {
    if (raw.length > MAX_LINE) continue;
    const comment = raw.indexOf('//');
    const line = (comment < 0 ? raw : raw.slice(0, comment)).trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;
    const indent = indentOf(line);

    // Leaving a class block (a line at or below the class's own indent that isn't a member).
    if (inClass && indent <= classIndent && !/^[})]/.test(trimmed)) inClass = false;

    let matchedTop = false;
    if (indent === 0) {
      for (const re of TS_TOP) {
        const m = re.exec(trimmed);
        if (m) {
          out.push(sig(m[0]));
          if (/^export\s+(?:default\s+)?(?:abstract\s+)?class\s|^(?:abstract\s+)?class\s/.test(trimmed)) {
            inClass = true;
            classIndent = indent;
          }
          matchedTop = true;
          break;
        }
      }
    }
    if (matchedTop) continue;

    // Methods inside a class body (indented, not a nested control-flow line).
    if (inClass && indent > classIndent) {
      if (!TS_METHOD_SKIP.test(trimmed) && TS_METHOD.test(trimmed) && !trimmed.startsWith('.')) {
        const m = TS_METHOD.exec(trimmed);
        if (m) out.push(`  ${sig(m[0])}`);
      }
    }
  }
  return out;
}

// --- Python ------------------------------------------------------------------

function extractPython(lines: string[]): string[] {
  const out: string[] = [];
  let classIndent = -1; // indent of the enclosing top-level class, or -1 when not inside one
  for (const raw of lines) {
    if (raw.length > MAX_LINE) continue;
    const line = raw.trimEnd();
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = indentOf(line);

    // Any non-indented statement closes the current class scope.
    if (indent === 0) classIndent = -1;

    const classM = /^class\s+[\w$]+\s*(\([^)]*\))?\s*:/.exec(trimmed);
    if (classM && indent === 0) {
      out.push(sig(trimmed.replace(/:\s*$/, '')));
      classIndent = indent;
      continue;
    }
    const defM = /^(async\s+)?def\s+[\w$]+\s*\([^)]*\)\s*(->[^:]+)?:/.exec(trimmed);
    if (defM) {
      const head = sig(trimmed.replace(/:\s*$/, ''));
      if (indent === 0) out.push(head);
      else if (classIndent >= 0 && indent > classIndent) out.push(`  ${head}`);
      continue;
    }
    // Module-level constant (UPPER_CASE or typed) at indent 0.
    if (indent === 0) {
      const constM = /^([A-Z][A-Z0-9_]*)\s*[:=]/.exec(trimmed);
      if (constM) out.push(`${constM[1]}`);
    }
  }
  return out;
}

/** Normalise a captured signature head: collapse whitespace, strip a trailing `{`, cap length. */
function sig(text: string): string {
  const s = text.replace(/\s+/g, ' ').replace(/ ?\{? ?$/, '').trim();
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
}

/**
 * Extract the signature lines for a single source file's content. Returns [] for languages without a
 * dedicated extractor (the caller renders those as filename-only entries).
 */
export function extractSignatures(path: string, content: string): string[] {
  const lang = languageOf(path);
  const lines = content.split('\n');
  if (lang === 'ts' || lang === 'js') return extractTsJs(lines);
  if (lang === 'py') return extractPython(lines);
  const patterns = OTHERS.find(([ext]) => ext.test(path))?.[1];
  return patterns ? extractBy(patterns, lines) : [];
}

const JVM = [
  /^(?:(?:public|protected|private|internal|abstract|final|sealed|static|open|data|partial|readonly)\s+)*(?:class|interface|enum(?:\s+class)?|record|object|struct|namespace)\s+[\w.]+[^{;]*/,
  /^(?:(?:public|protected|internal|static|final|abstract|override|virtual|async|synchronized|default)\s+)+(?:<[^>]+>\s+)?[\w<>[\],.? ]+\s+\w+\s*\([^)]*\)?/,
];
/** Lines that define something, by file name. Members are found by their words, not by their place. */
const OTHERS: Array<[RegExp, RegExp[]]> = [
  [/\.go$/i, [/^func\s+(?:\([^)]*\)\s*)?\w+(?:\[[^\]]*\])?\s*\([^{]*/, /^type\s+\w+(?:\[[^\]]*\])?\s+[^{]*/]],
  [/\.rs$/i, [/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+|unsafe\s+|const\s+)*(?:fn|struct|enum|trait|mod|type|union)\s+\w+[^{;]*/, /^impl\b[^{]*/]],
  [/\.(?:java|cs)$/i, JVM],
  [/\.kts?$/i, [JVM[0]!, /^(?:(?:public|internal|override|suspend|inline|open|abstract|operator)\s+)*fun\s+[^{=]*/]],
  [/\.(?:c|h|cc|cpp|cxx|hpp|hh)$/i, [/^(?:class|struct|enum(?:\s+class)?|union|namespace)\s+\w+[^{;]*(?=\{|$)/, /^(?!return\b|else\b|typedef\b|using\b|case\b|throw\b|delete\b|new\b)(?:[\w:<>,*&]+\s+)+[*&]?[\w:~]+\s*\([^;={]*\)(?:\s*(?:const|noexcept|override))*(?=\s*(?:\{|$))/]],
  [/\.php$/i, [/^(?:(?:abstract|final|readonly)\s+)*(?:class|interface|trait|enum)\s+\w+[^{]*/, /^(?:(?:public|protected|static|abstract|final)\s+)*function\s+&?\w+\s*\([^{;]*/]],
  [/\.rb$/i, [/^(?:class|module)\s+[\w:]+.*/, /^def\s+[\w.?!=]+.*/]],
  [/\.swift$/i, [/^(?:(?:public|open|internal|final|static|override|mutating|indirect)\s+)*(?:class|struct|enum|protocol|extension|actor|func)\s+[^{]*/]],
];

function extractBy(patterns: RegExp[], lines: string[]): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    if (raw.length > MAX_LINE) continue;
    const line = raw.trim();
    const found = patterns.map((re) => re.exec(line)?.[0]).find(Boolean);
    if (found) out.push(`${indentOf(raw) ? '  ' : ''}${sig(found)}`);
  }
  return out;
}

/**
 * Render a list of per-file signatures into a compact text map, stopping once the character budget
 * (`maxChars`, an approximation of a token budget) is reached and summarising the remainder.
 */
export function renderRepoMap(files: FileSignatures[], maxChars: number): string {
  const out: string[] = [];
  let used = 0;
  let rendered = 0;
  for (const f of files) {
    const header = f.signatures.length ? `${f.path}` : `${f.path}  (no signatures extracted)`;
    const block = [header, ...f.signatures.map((s) => `  ${s}`)].join('\n');
    if (used + block.length > maxChars && rendered > 0) break;
    out.push(block);
    used += block.length + 1;
    rendered++;
  }
  const remaining = files.length - rendered;
  if (remaining > 0) {
    const defs = files.slice(rendered).reduce((n, f) => n + f.signatures.length, 0);
    out.push(`\n...[${remaining} more file(s) with ~${defs} definition(s) omitted — raise max_tokens or narrow "focus"/"paths"]`);
  }
  return out.join('\n\n');
}
