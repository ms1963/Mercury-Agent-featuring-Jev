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
 * module emits (p, br, strong, em, code, pre, a, ul, li, table, thead, tbody, tr, th, td) ever
 * reaches innerHTML, and link hrefs are restricted to http(s).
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

/** Inline formatting applied to an ALREADY-ESCAPED string: images, code, bold, italics, links. */
function inline(escaped) {
  return escaped
    // Images FIRST (before links): `![alt](url)` whose url — after stripping a bogus sandbox:/file:
    // prefix — is a renderable image (same-origin /api/attachments/<id> or a whitelisted https image
    // host) becomes an <img>. The same-origin attachment itself is loaded by the authenticated blob
    // hydrator in chat.js (an <img> cannot send the bearer token). Any other image URL is left as the
    // original text so the link rule / escaping below handles it exactly as before (no img injected).
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, rawUrl) => {
      const url = normalizeAttachmentUrl(rawUrl);
      if (!isAllowedImageUrl(url)) return m;
      return `<img src="${url}" alt="${alt}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" />`;
    })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>')
    // Links: the href was escaped (so " → &quot;) which keeps it safe inside the attribute; the
    // scheme is constrained to http(s) by the pattern, blocking javascript:/data: URLs.
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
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

/** A single blank-line-delimited block → HTML. */
function renderBlock(block) {
  const lines = block.split('\n');
  // Table: first line has a pipe and the second line is a separator row.
  if (lines.length >= 2 && lines[0].includes('|') && isTableSeparator(lines[1])) {
    return renderTable(lines);
  }
  let html = inline(esc(block)).replace(/^#{1,6} (.*)$/gm, '<strong>$1</strong>');
  if (/^\s*[-*] /m.test(html)) {
    html = html.replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>').replace(/(<li>[\s\S]*<\/li>)/, '<ul>$1</ul>');
    return html;
  }
  return html.trim() ? `<p>${html.replace(/\n(?!<)/g, '<br>')}</p>` : '';
}

/**
 * Minimal, safe Markdown: fenced code blocks, inline code, bold, italics, links, headings (as bold),
 * unordered lists, GitHub-style pipe tables, and paragraphs. All untrusted text is HTML-escaped.
 */
export function markdown(src) {
  const parts = String(src ?? '').split(/```/);
  return parts
    .map((part, i) => {
      if (i % 2) {
        // A ```media fence carries a single JSON media reference → dedicated whitelisted renderer.
        const media = /^media[ \t]*\r?\n/.exec(part);
        if (media) return mediaFenceToHtml(part.slice(media[0].length));
        return `<pre><code>${esc(part.replace(/^\w*\n/, ''))}</code></pre>`;
      }
      return part.split(/\n{2,}/).map(renderBlock).join('');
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
