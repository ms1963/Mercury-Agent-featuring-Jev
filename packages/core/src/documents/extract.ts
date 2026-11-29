/**
 * Neutral document-extraction module. Holds the PURE, dependency-free document helpers
 * (MIME sniffing, kind classification, binary-availability probe and plain-text extraction)
 * so that both the attachment store and the knowledge-ingest path can use them without a
 * memory→attachments dependency.
 *
 * `extractText(path, mime)` is kept for back-compat: it returns a string, degrading to a
 * human-readable placeholder (e.g. "PDF received (install poppler-utils/pdftotext …).")
 * when a binary is missing or a container is malformed. `extractDocument(path, mime?)`
 * wraps the same logic but returns a discriminated result that distinguishes real extracted
 * text from a degradation placeholder — the knowledge-ingest path uses it so a placeholder
 * is NEVER ingested as knowledge.
 *
 * PDFs use `pdftotext`; Office OOXML (.docx/.xlsx/.pptx) use `unzip` + XML parsing — exactly
 * the same host-binary approach the attachment store has always used.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { promisify } from 'node:util';
import type { AttachmentKind } from '../types/messages.js';

const run = promisify(execFile);

/** Hard cap on extracted characters (large PDFs are truncated here). */
export const EXTRACT_CHAR_CAP = 100_000;

export const EXT_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.m4a': 'audio/mp4', '.webm': 'video/webm',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.csv': 'text/csv', '.html': 'text/html', '.yaml': 'text/yaml', '.yml': 'text/yaml',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** OOXML (Office Open XML) container MIME types we can extract text from. */
export const OOXML_MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;

/** Detect MIME from magic bytes, falling back to the file extension. */
export function sniffMime(buf: Buffer, name: string): string {
  const hex = buf.subarray(0, 12).toString('hex');
  if (hex.startsWith('89504e47')) return 'image/png';
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex.startsWith('47494638')) return 'image/gif';
  if (hex.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (hex.startsWith('52494646') && buf.subarray(8, 12).toString() === 'WAVE') return 'audio/wav';
  if (hex.startsWith('25504446')) return 'application/pdf';
  if (hex.startsWith('4f676753')) return 'audio/ogg';
  if (hex.startsWith('494433') || hex.startsWith('fffb')) return 'audio/mpeg';
  if (hex.startsWith('1a45dfa3')) return name.match(/\.(weba|oga)$/) ? 'audio/webm' : 'video/webm';
  if (buf.subarray(4, 8).toString() === 'ftyp') return /\.m4a$/i.test(name) ? 'audio/mp4' : 'video/mp4';
  return EXT_MIME[extname(name).toLowerCase()] ?? 'application/octet-stream';
}

export function kindOf(mime: string): AttachmentKind {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('text/') || mime === 'application/pdf' || mime === 'application/json') return 'document';
  if (mime.startsWith('application/vnd.openxmlformats-officedocument.')) return 'document';
  return 'other';
}

export async function hasBinary(bin: string): Promise<boolean> {
  try {
    await run(bin, ['-version'], { timeout: 5000 });
    return true;
  } catch (err) {
    // Some binaries (pdftotext) print version to stderr and exit non-zero.
    return (err as { code?: unknown }).code !== 'ENOENT';
  }
}

/** Discriminated extraction result: real text vs a graceful-degradation reason. */
export type ExtractResult = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Extract document text as a discriminated result. Unlike {@link extractText}, a missing
 * binary, a malformed container, an unsupported type or an empty/no-text extraction is
 * reported as `{ ok: false, reason }` rather than returned as placeholder prose — so callers
 * (knowledge ingest) can fail cleanly instead of ingesting a placeholder as a chunk.
 */
export async function extractDocument(path: string, mime?: string): Promise<ExtractResult> {
  const resolvedMime = mime ?? sniffMime(readFileSync(path).subarray(0, 64), path);
  if (kindOf(resolvedMime) !== 'document') {
    return { ok: false, reason: `Unsupported type "${resolvedMime}" (not a text document).` };
  }
  if (resolvedMime === 'application/pdf') {
    try {
      const { stdout } = await run('pdftotext', ['-layout', path, '-'], { timeout: 60_000, maxBuffer: 20 * 1024 * 1024 });
      const text = stdout.slice(0, EXTRACT_CHAR_CAP).trim();
      if (!text) return { ok: false, reason: 'No extractable text in PDF (it may be scanned/image-only or encrypted).' };
      return { ok: true, text };
    } catch {
      return { ok: false, reason: 'PDF text extraction failed (install poppler-utils/pdftotext).' };
    }
  }
  if (resolvedMime === OOXML_MIME.docx || resolvedMime === OOXML_MIME.xlsx || resolvedMime === OOXML_MIME.pptx) {
    const label = resolvedMime === OOXML_MIME.docx ? 'Word document' : resolvedMime === OOXML_MIME.xlsx ? 'Excel spreadsheet' : 'PowerPoint presentation';
    const parse = resolvedMime === OOXML_MIME.docx ? extractDocx : resolvedMime === OOXML_MIME.xlsx ? extractXlsx : extractPptx;
    try {
      const entries = await zipEntries(path);
      const text = (await parse(path, entries)).trim().slice(0, EXTRACT_CHAR_CAP);
      if (!text) return { ok: false, reason: `No extractable text found in ${label}.` };
      return { ok: true, text };
    } catch {
      return { ok: false, reason: `${label} text extraction failed (install unzip).` };
    }
  }
  if (resolvedMime.startsWith('application/vnd.openxmlformats-officedocument.')) {
    return { ok: false, reason: 'Unsupported OOXML subtype — no text extracted.' };
  }
  try {
    const text = readFileSync(path, 'utf8').slice(0, EXTRACT_CHAR_CAP).trim();
    if (!text) return { ok: false, reason: 'File is empty — no text to ingest.' };
    return { ok: true, text };
  } catch {
    return { ok: false, reason: 'Could not read file as UTF-8 text.' };
  }
}

/** Plain-text extraction for documents. PDFs use `pdftotext`; Office OOXML uses `unzip`. */
export async function extractText(path: string, mime: string): Promise<string> {
  if (mime === 'application/pdf') {
    try {
      const { stdout } = await run('pdftotext', ['-layout', path, '-'], { timeout: 60_000, maxBuffer: 20 * 1024 * 1024 });
      return stdout.slice(0, EXTRACT_CHAR_CAP);
    } catch {
      return 'PDF received (install poppler-utils/pdftotext for text extraction).';
    }
  }
  if (mime === OOXML_MIME.docx) return extractOoxml(path, 'Word document', extractDocx);
  if (mime === OOXML_MIME.xlsx) return extractOoxml(path, 'Excel spreadsheet', extractXlsx);
  if (mime === OOXML_MIME.pptx) return extractOoxml(path, 'PowerPoint presentation', extractPptx);
  // Never fall through to a raw UTF-8 read for a binary container.
  if (mime.startsWith('application/vnd.openxmlformats-officedocument.')) {
    return 'Office document received (unsupported OOXML subtype — no text extracted).';
  }
  return readFileSync(path, 'utf8').slice(0, EXTRACT_CHAR_CAP);
}

/** Minimal XML entity decode for the handful of entities OOXML uses in text runs. */
function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}

/** List the entries inside a zip/OOXML container via `unzip -Z1`. */
async function zipEntries(path: string): Promise<string[]> {
  const { stdout } = await run('unzip', ['-Z1', path], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  return stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

/** Read a single entry's bytes from a zip/OOXML container via `unzip -p`. */
async function zipEntry(path: string, entry: string): Promise<string> {
  const { stdout } = await run('unzip', ['-p', path, entry], { timeout: 60_000, maxBuffer: 50 * 1024 * 1024 });
  return stdout;
}

/**
 * Extract text from an OOXML container. Uses the host `unzip` binary (matching the
 * `pdftotext` pattern) and degrades gracefully when it is missing or the file is malformed.
 */
async function extractOoxml(
  path: string,
  label: string,
  parse: (path: string, entries: string[]) => Promise<string>,
): Promise<string> {
  try {
    const entries = await zipEntries(path);
    const text = (await parse(path, entries)).trim();
    return text ? text.slice(0, EXTRACT_CHAR_CAP) : `${label} received (no extractable text found).`;
  } catch {
    return `${label} received (install unzip for text extraction).`;
  }
}

/** Pull the decoded text of every `<tag>…</tag>` run, joined. Used where only run text is safe. */
function textRuns(xml: string, tag: string, joiner = ''): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  const out: string[] = [];
  for (const m of xml.matchAll(re)) out.push(decodeXml(m[1]!));
  return out.join(joiner);
}

/** Drop every remaining tag (keeping text nodes) and decode entities. Decode AFTER stripping. */
function stripTags(xml: string): string {
  return decodeXml(xml.replace(/<[^>]+>/g, ''));
}

/** Collapse runs of 3+ newlines and trailing spaces for readable output. */
function tidy(text: string): string {
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Word: text from word/document.xml. Tabs/breaks/paragraphs become whitespace, then strip tags. */
async function extractDocx(path: string, _entries: string[]): Promise<string> {
  let xml = await zipEntry(path, 'word/document.xml');
  xml = xml
    .replace(/<w:tab\b[^>]*\/?>/g, '\t')
    .replace(/<w:br\b[^>]*\/?>/g, '\n')
    .replace(/<\/w:p>/g, '\n');
  return tidy(stripTags(xml));
}

/** PowerPoint: text per slide (ppt/slides/slideN.xml) in numeric order; strip tags per slide. */
async function extractPptx(path: string, entries: string[]): Promise<string> {
  const slides = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e))
    .sort((a, b) => Number(a.match(/(\d+)/)![1]) - Number(b.match(/(\d+)/)![1]));
  const out: string[] = [];
  for (const s of slides) {
    const xml = (await zipEntry(path, s)).replace(/<a:br\b[^>]*\/?>/g, '\n').replace(/<\/a:p>/g, '\n');
    const text = tidy(stripTags(xml));
    if (text) out.push(text);
  }
  return out.join('\n\n');
}

/**
 * Excel: shared strings (the text table) plus inline strings in the sheets. Worksheets are NOT
 * tag-stripped — their `<v>` cells hold numbers and shared-string *indices*, not text — so only
 * `<t>` run text is taken from them.
 */
async function extractXlsx(path: string, entries: string[]): Promise<string> {
  const parts: string[] = [];
  if (entries.includes('xl/sharedStrings.xml')) {
    const xml = await zipEntry(path, 'xl/sharedStrings.xml');
    // Each <si> is one cell string (possibly several runs); one shared string per line.
    for (const m of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
      const text = textRuns(m[1]!, 't', '').trim();
      if (text) parts.push(text);
    }
  }
  for (const e of entries.filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))) {
    const inline = textRuns(await zipEntry(path, e), 't', ' ').trim();
    if (inline) parts.push(inline);
  }
  return parts.join('\n');
}
