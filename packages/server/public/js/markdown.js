/**
 * Dependency-free, XSS-safe Markdown renderer.
 *
 * Extracted into its own DOM-free / localStorage-free module (no imports from core.js) so the
 * rendering logic — especially GitHub-style pipe tables and HTML-escaping — can be imported and
 * unit-tested directly under the plain Node test env. core.js re-exports `esc` and `markdown` from
 * here, so existing `import { markdown, esc } from './core.js'` call sites keep working unchanged.
 *
 * SECURITY: every piece of untrusted source text is passed through esc() BEFORE any markup is
 * inserted, so raw HTML in model/user content can never be injected. Only the fixed tag set this
 * module emits (p, br, h3, strong, em, code, pre, a, ul, ol, li, blockquote, hr, table, thead, tbody,
 * tr, th, td) ever reaches innerHTML, and link hrefs are restricted to http(s) and Mercury's own
 * attachments.
 *
 * The one apparent exception is the ```media fenced block (v4.0.0 rich-media playback): it is handed
 * to mediaFenceToHtml(), the dedicated, source-whitelisted media renderer in media-embed.js. That
 * module emits only a fixed, escaped set of media elements (figure/img/iframe/audio) from whitelisted
 * sources — no raw HTML from the model ever reaches innerHTML through it either.
 */
import { mediaFenceToHtml, isAllowedImageUrl } from './media-embed.js';

/** Escape the five HTML-significant characters. */
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Strip a bogus `sandbox:` / `file:` scheme that some models prepend to a real same-origin attachment
 * path (e.g. `sandbox:/api/attachments/att_123` → `/api/attachments/att_123`). ONLY a scheme that
 * directly precedes a `/api/attachments/` path is stripped; every other URL is returned unchanged, so
 * genuinely unsafe schemes (javascript:, data:, file: to arbitrary paths) are never rehabilitated.
 */
export function normalizeAttachmentUrl(url) {
  const s = String(url ?? '').trim();
  const m = /^(?:sandbox|file):(?:\/\/)?(\/api\/attachments\/[A-Za-z0-9_.-]+(?:\?[\w%=&.-]*)?)$/i.exec(s);
  return m ? m[1] : s;
}

/** The address of an attachment as a model writes it (`attachment:att_1`, `sandbox:/api/attachments/att_1`), or ''. */
function attachmentPath(url) {
  const s = normalizeAttachmentUrl(url).replace(/^attachment:(?:\/\/)?(?=[A-Za-z0-9_-]+$)/i, '/api/attachments/');
  return /^\/api\/attachments\/[A-Za-z0-9_-]+$/.test(s) ? s : '';
}

/** Inline formatting applied to an ALREADY-ESCAPED string: images, code, bold, italics, links. */
function inline(escaped) {
  // Code first, and out of the way: nothing inside `...` is formatting.
  const codes = [];
  const text = escaped.replace(/`([^`]+)`/g, (_m, code) => `\uE000${codes.push(code) - 1}\uE001`);
  return text
    // Images before links: `![alt](url)` whose url — after stripping a bogus sandbox:/file:
    // prefix — is a renderable image (same-origin /api/attachments/<id> or a whitelisted https image
    // host) becomes an <img>. The same-origin attachment itself is loaded by the authenticated blob
    // hydrator in chat.js (an <img> cannot send the bearer token). Any other image URL is left as the
    // original text so the link rule / escaping below handles it exactly as before (no img injected).
    .replace(/!\[([^\]]{0,500})\]\(([^)\s]{1,2000})\)/g, (m, alt, rawUrl) => {
      const url = normalizeAttachmentUrl(rawUrl);
      if (!isAllowedImageUrl(url)) return m;
      return `<img src="${url}" alt="${alt}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" />`;
    })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>')
    // _word_ only with a boundary on both sides, so that names like read_file stay as they are.
    .replace(/(^|[\s(;>])_([^_\s](?:[^_\n]*[^_\s])?)_(?=$|[\s).,;:!?&<])/g, '$1<em>$2</em>')
    // Links: the href was escaped (so " → &quot;) which keeps it safe inside the attribute; the
    // scheme is constrained to http(s) by the pattern, blocking javascript:/data: URLs.
    .replace(/\[([^\]]{1,500})\]\((https?:[^)\s]{1,2000})\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    // Files Mercury offers for download. chat.js fetches them, because a plain link cannot sign in.
    .replace(/\[([^\]]{1,500})\]\(([^)\s]{1,2000})\)/g, (m, label, url) => {
      const path = attachmentPath(url);
      return path ? `<a href="${path}" class="attachment-link" download>${label}</a>` : m;
    })
    .replace(/\uE000(\d+)\uE001/g, (m, n) => (codes[Number(n)] === undefined ? m : `<code>${codes[Number(n)]}</code>`));
}

/** True when `sep` is a GitHub table separator row, e.g. `| --- | :--: |`. */
function isTableSeparator(sep) {
  return /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/.test(sep);
}

/** Split a pipe-table row into trimmed cells, tolerating optional leading/trailing pipes. */
function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  // Split on pipes that are not escaped with a backslash, then restore the literal pipe.
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

/** Column alignments from the separator row: 'left' | 'center' | 'right' | ''. */
function alignments(sep) {
  return splitRow(sep).map((c) => {
    const l = c.startsWith(':');
    const r = c.endsWith(':');
    if (l && r) return 'center';
    if (r) return 'right';
    if (l) return 'left';
    return '';
  });
}

/** Render a GitHub pipe table block (header line + separator + >=0 body rows) to safe HTML. */
function renderTable(lines) {
  const headers = splitRow(lines[0]);
  const aligns = alignments(lines[1]);
  const cell = (tag, text, i) => {
    const a = aligns[i];
    const style = a ? ` style="text-align:${a}"` : '';
    return `<${tag}${style}>${inline(esc(text))}</${tag}>`;
  };
  const head = `<thead><tr>${headers.map((c, i) => cell('th', c, i)).join('')}</tr></thead>`;
  const bodyRows = lines.slice(2).map((line) => {
    const cells = splitRow(line);
    // Pad/truncate to the header width so a short/long row never breaks the grid.
    const row = headers.map((_, i) => cell('td', cells[i] ?? '', i)).join('');
    return `<tr>${row}</tr>`;
  });
  const body = bodyRows.length ? `<tbody>${bodyRows.join('')}</tbody>` : '';
  // .table-wrap keeps wide tables scrollable on narrow screens (same container as core.table()).
  return `<div class="table-wrap"><table>${head}${body}</table></div>`;
}

const BULLET = /^\s*[-*+] +(.*)$/;
const NUMBER = /^\s*(\d{1,4})[.)] +(.*)$/;

const indent = (line) => line.length - line.trimStart().length;
const kindOf = (line) => (BULLET.test(line) ? 'ul' : NUMBER.test(line) ? 'ol' : /^\s{0,3}> ?/.test(line) ? 'quote' : 'text');

/** Lines of one list → HTML. Items further to the right form a list inside the item above them. */
function renderList(lines) {
  const kind = kindOf(lines[0]);
  const base = indent(lines[0]);
  const items = [];
  for (const line of lines) {
    const isItem = kindOf(line) === 'ul' || kindOf(line) === 'ol';
    const last = items[items.length - 1];
    if (last && isItem && indent(line) >= base + 2) last.inner.push(line);
    else if (isItem) items.push({ text: (BULLET.exec(line)?.[1] ?? NUMBER.exec(line)[2]).trim(), inner: [] });
    else if (last?.inner.length) last.inner.push(line);
    else last.text += `\n${line.trim()}`;
  }
  // A single "1. ..." stays a paragraph: the entries of a briefing are written that way.
  if (kind === 'ol' && items.length === 1 && !items[0].inner.length) return `<p>${withBreaks(lines)}</p>`;
  const start = kind === 'ol' ? ` start="${Number(NUMBER.exec(lines[0])[1])}"` : '';
  return `<${kind}${start}>${items.map((it) => `<li>${withBreaks([it.text])}${it.inner.length ? renderList(it.inner) : ''}</li>`).join('')}</${kind}>`;
}

/** Text lines → safe HTML with the line breaks kept. */
const withBreaks = (lines) => inline(esc(lines.join('\n'))).replace(/\n(?!<)/g, '<br>');

/** A single blank-line-delimited block → HTML. */
function renderBlock(block) {
  const lines = block.split('\n').filter((l) => l.trim());
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // Table: this line has a pipe and the next one is a separator row.
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      let end = i + 2;
      while (end < lines.length && lines[end].includes('|')) end++;
      out.push(renderTable(lines.slice(i, end)));
      i = end;
      continue;
    }
    const heading = /^\s{0,3}#{1,6} +(.*?)(?: +#+)?$/.exec(line);
    if (heading) {
      out.push(`<h3 class="md-h"><strong>${inline(esc(heading[1])).replace(/<\/?strong>/g, '')}</strong></h3>`);
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    // Everything up to the next heading or table belongs together; so do an item and what is indented below it.
    const kind = kindOf(line);
    const isList = kind === 'ul' || kind === 'ol';
    const base = indent(line);
    const belongs = (n) => {
      if (/^\s{0,3}#{1,6} /.test(lines[n]) || (lines[n].includes('|') && n + 1 < lines.length && isTableSeparator(lines[n + 1]))) return false;
      const other = kindOf(lines[n]);
      return other === kind || (isList && (other === 'text' || indent(lines[n]) >= base + 2));
    };
    let end = i + 1;
    while (end < lines.length && belongs(end)) end++;
    const part = lines.slice(i, end);
    i = end;
    if (isList) out.push(renderList(part));
    else if (kind === 'quote') out.push(`<blockquote>${withBreaks(part.map((l) => l.replace(/^\s{0,3}> ?/, '')))}</blockquote>`);
    else out.push(`<p>${withBreaks(part)}</p>`);
  }
  return out.join('');
}

/**
 * Minimal, safe Markdown: fenced code blocks (with the name of their language), inline code, bold,
 * italics, links, headings, lists, quotations, rules, GitHub-style pipe tables, and paragraphs. All
 * untrusted text is HTML-escaped.
 */
export function markdown(src) {
  const parts = String(src ?? '').split(/```/);
  return parts
    .map((part, i) => {
      if (i % 2) {
        // A ```media fence carries a single JSON media reference → dedicated whitelisted renderer.
        const media = /^media[ \t]*\r?\n/.exec(part);
        if (media) return mediaFenceToHtml(part.slice(media[0].length));
        const lang = /^([\w+#.-]*)[ \t]*\r?\n/.exec(part);
        const code = (lang ? part.slice(lang[0].length) : part).replace(/\n$/, '');
        return `<pre${lang?.[1] ? ` data-lang="${esc(lang[1])}"` : ''}><code>${esc(code)}</code></pre>`;
      }
      return part.split(/\n(?:[ \t]*\n)+/).map(renderBlock).join('');
    })
    .join('');
}

/** Show a bare web address as a link named after its site, so long addresses do not fill the card. */
export function linkBareUrls(text) {
  return String(text ?? '').replace(/(^|[\s>])(https?:\/\/[^\s<>()[\]]+)/g, (m, before, raw) => {
    const url = raw.replace(/[.,;:!?*]+$/, '');
    try {
      return `${before}[${new URL(url).hostname.replace(/^www\./, '')}](${url})${raw.slice(url.length)}`;
    } catch {
      return m;
    }
  });
}
