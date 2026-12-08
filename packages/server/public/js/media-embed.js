/**
 * Rich-media embed renderer (v4.0.0 "rich media playback").
 *
 * The agent's media tools (`show_image`, `show_molecule`, `play_video`, `play_audio`) return a
 * fenced ```media block carrying a single JSON media reference. This module turns that reference
 * into a small, fixed set of safe HTML elements that the chat renderer injects inline.
 *
 * SECURITY — this is the ONLY place model/tool output becomes a media element, and it is strict:
 *   - No raw HTML from the reference ever reaches the output. Every value is escaped and only the
 *     fixed tags below (figure/img/iframe/audio/a/div/span/figcaption) are emitted.
 *   - Sources are WHITELISTED. Images must be same-origin attachments (/api/attachments/<id>) or a
 *     whitelisted https image host; players must be a youtube(-nocookie) /embed/ URL. Anything else
 *     is NOT embedded — it degrades to a plain, escaped http(s) link (or a "blocked source" note).
 *   - This module has no imports (DOM-free, dependency-free) so it is unit-testable under plain Node
 *     and cannot pull in anything with side effects.
 */

/** Escape the five HTML-significant characters (self-contained copy, no imports). */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Hosts whose /embed/ paths may be loaded in an <iframe> player (video + audio). */
export const MEDIA_EMBED_HOSTS = ['www.youtube-nocookie.com', 'youtube-nocookie.com', 'www.youtube.com', 'youtube.com'];

/** https image hosts allowed to be loaded directly in an <img> (beyond same-origin attachments). */
export const MEDIA_IMAGE_HOSTS = ['pubchem.ncbi.nlm.nih.gov'];

/** Media kinds the renderer understands. */
export const MEDIA_KINDS = ['image', 'animation', 'audio', 'video'];

/** True for a safe, same-origin attachment URL (how proxied images/audio are referenced). */
export function isSameOriginAttachment(url) {
  return typeof url === 'string' && /^\/api\/attachments\/[A-Za-z0-9_.-]+(?:\?[\w%=&.-]*)?$/.test(url);
}

/** True when `url` is a whitelisted player embed (youtube(-nocookie) /embed/<id>, https only). */
export function isAllowedEmbedUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && MEDIA_EMBED_HOSTS.includes(u.hostname.toLowerCase()) && u.pathname.startsWith('/embed/');
  } catch {
    return false;
  }
}

/** True when `url` is a renderable image source: a same-origin attachment or a whitelisted https host. */
export function isAllowedImageUrl(url) {
  if (isSameOriginAttachment(url)) return true;
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && MEDIA_IMAGE_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** True for a plain, linkable http(s) URL (used only for the safe degraded fallback). */
function isHttpUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Validate and normalise a parsed media reference. Returns a plain object with known fields only, or
 * `null` if the shape/kind is invalid. Unknown fields are dropped (never passed through to markup).
 */
export function normalizeMediaRef(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = String(raw.kind || '').toLowerCase();
  if (!MEDIA_KINDS.includes(kind)) return null;
  const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const ref = {
    kind,
    url: pick(raw.url),
    embedUrl: pick(raw.embedUrl),
    title: pick(raw.title),
    source: pick(raw.source),
    caption: pick(raw.caption),
    thumbnail: pick(raw.thumbnail),
  };
  if (!ref.url && !ref.embedUrl) return null;
  return ref;
}

/** Build the caption line (title · source, then an optional caption paragraph). All escaped. */
function captionHtml(ref) {
  const head = [ref.title, ref.source].filter(Boolean).map(esc);
  const line = head.length ? `<figcaption class="media-cap">${head.join(' · ')}</figcaption>` : '';
  const body = ref.caption ? `<figcaption class="media-desc">${esc(ref.caption)}</figcaption>` : '';
  return line + body;
}

/** Safe degraded fallback when a source is not whitelisted: an escaped link, or a blocked-source note. */
function fallbackHtml(ref) {
  const target = ref.embedUrl || ref.url;
  const label = esc(ref.title || ref.source || target || 'media');
  if (isHttpUrl(target)) {
    return `<div class="media-embed media-blocked"><a href="${esc(target)}" target="_blank" rel="noopener noreferrer">${label}</a>` +
      `<span class="media-note">media source not whitelisted — opens externally</span></div>`;
  }
  return `<div class="media-embed media-blocked"><span class="media-note">media source blocked</span></div>`;
}

/**
 * Render a validated media reference to a safe HTML string. Returns the fallback for any
 * non-whitelisted source. Never returns unescaped reference content.
 */
export function renderMediaEmbed(ref) {
  const r = normalizeMediaRef(ref);
  if (!r) return '';
  // Players (video, or audio resolved to a streaming embed): whitelisted /embed/ iframe only.
  if ((r.kind === 'video' || r.kind === 'audio') && r.embedUrl) {
    if (!isAllowedEmbedUrl(r.embedUrl)) return fallbackHtml(r);
    const cls = r.kind === 'audio' ? 'media-audio-embed' : 'media-video';
    const title = esc(r.title || (r.kind === 'audio' ? 'Audio player' : 'Video player'));
    return `<figure class="media-embed ${cls}"><div class="media-frame"><iframe src="${esc(r.embedUrl)}" title="${title}" ` +
      `loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; ` +
      `encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>${captionHtml(r)}</figure>`;
  }
  // Direct audio file (genuinely free/public source proxied to a same-origin attachment).
  if (r.kind === 'audio' && r.url) {
    if (!isSameOriginAttachment(r.url)) return fallbackHtml(r);
    return `<figure class="media-embed media-audio"><audio controls preload="none" src="${esc(r.url)}"></audio>${captionHtml(r)}</figure>`;
  }
  // Images and animations (GIF): same-origin attachment or whitelisted https host, <img> only.
  if ((r.kind === 'image' || r.kind === 'animation') && r.url) {
    if (!isAllowedImageUrl(r.url)) return fallbackHtml(r);
    const alt = esc(r.title || r.caption || 'image');
    return `<figure class="media-embed media-image"><img src="${esc(r.url)}" alt="${alt}" loading="lazy" ` +
      `referrerpolicy="strict-origin-when-cross-origin" />${captionHtml(r)}</figure>`;
  }
  return fallbackHtml(r);
}

/**
 * Turn the body of a ```media fenced block (the text after the `media` language line, up to the
 * closing fence) into safe HTML. Invalid JSON or an unrenderable reference degrades gracefully to an
 * escaped code block so the user still sees something and nothing unsafe is emitted.
 */
export function mediaFenceToHtml(body) {
  let ref;
  try {
    ref = JSON.parse(String(body).trim());
  } catch {
    return `<pre><code>${esc(String(body).trim())}</code></pre>`;
  }
  const html = renderMediaEmbed(ref);
  return html || `<pre><code>${esc(String(body).trim())}</code></pre>`;
}
