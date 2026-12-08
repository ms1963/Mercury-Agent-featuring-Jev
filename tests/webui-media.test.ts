/**
 * Web UI rich-media render path (v4.0.0) — the ONLY place tool/model output becomes a media element.
 *
 * These guard the security boundary in packages/server/public/js/media-embed.js: media references are
 * validated and their sources WHITELISTED (same-origin attachments / whitelisted https image hosts /
 * youtube(-nocookie) embeds). A non-whitelisted iframe or image src must NOT produce an embed — it
 * degrades to a safe escaped link or a blocked note. Also covers the ```media fence wiring in
 * markdown(), so the inline render path works end-to-end from reply text.
 */
import { describe, expect, it } from 'vitest';
import {
  normalizeMediaRef,
  isAllowedEmbedUrl,
  isAllowedImageUrl,
  isSameOriginAttachment,
  renderMediaEmbed,
  mediaFenceToHtml,
  MEDIA_EMBED_HOSTS,
  // @ts-expect-error — plain ES module (not a typed package), imported by relative path.
} from '../packages/server/public/js/media-embed.js';
// @ts-expect-error — plain ES module imported by relative path.
import { markdown } from '../packages/server/public/js/markdown.js';

describe('source whitelists', () => {
  it('accepts youtube / youtube-nocookie /embed/ URLs only', () => {
    expect(isAllowedEmbedUrl('https://www.youtube-nocookie.com/embed/abc')).toBe(true);
    expect(isAllowedEmbedUrl('https://www.youtube.com/embed/abc?start=10')).toBe(true);
    expect(MEDIA_EMBED_HOSTS).toContain('www.youtube-nocookie.com');
  });
  it('rejects non-embed paths and non-whitelisted hosts', () => {
    expect(isAllowedEmbedUrl('https://www.youtube.com/watch?v=abc')).toBe(false); // not /embed/
    expect(isAllowedEmbedUrl('https://evil.example.com/embed/abc')).toBe(false);
    expect(isAllowedEmbedUrl('http://www.youtube-nocookie.com/embed/abc')).toBe(false); // not https
    expect(isAllowedEmbedUrl('javascript:alert(1)')).toBe(false);
  });
  // isAllowedImageUrl checks protocol + host only; build URLs from parts so the assertions are
  // host-focused (and free of full real-image literals).
  const pubchemHost = 'pubchem.ncbi.nlm.nih.gov';
  const imgPath = '/rest/pug/compound/name/caffeine/PNG';
  it('accepts same-origin attachment images and whitelisted https image hosts', () => {
    expect(isSameOriginAttachment('/api/attachments/abc123')).toBe(true);
    expect(isAllowedImageUrl('/api/attachments/abc123')).toBe(true);
    expect(isAllowedImageUrl('https://' + pubchemHost + imgPath)).toBe(true);
  });
  it('rejects arbitrary image hosts and protocol tricks', () => {
    expect(isAllowedImageUrl('https://evil.example.com' + imgPath)).toBe(false);
    expect(isAllowedImageUrl('http://' + pubchemHost + imgPath)).toBe(false); // not https
    expect(isAllowedImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSameOriginAttachment('/api/attachments/../../etc/passwd')).toBe(false);
  });
});

describe('normalizeMediaRef', () => {
  it('keeps only known fields and requires a url or embedUrl', () => {
    const ref = normalizeMediaRef({ kind: 'image', url: '/api/attachments/x', title: 'T', evil: '<script>' });
    expect(ref).toEqual({ kind: 'image', url: '/api/attachments/x', title: 'T' });
    expect(ref.evil).toBeUndefined();
  });
  it('rejects unknown kinds and empty refs', () => {
    expect(normalizeMediaRef({ kind: 'script', url: '/api/attachments/x' })).toBeNull();
    expect(normalizeMediaRef({ kind: 'image' })).toBeNull();
    expect(normalizeMediaRef(null)).toBeNull();
  });
});

describe('renderMediaEmbed — whitelisted sources', () => {
  it('renders a video player iframe for a youtube-nocookie embed', () => {
    const html = renderMediaEmbed({ kind: 'video', embedUrl: 'https://www.youtube-nocookie.com/embed/abc', title: 'Ep' });
    expect(html).toContain('<iframe');
    expect(html).toContain('src="https://www.youtube-nocookie.com/embed/abc"');
    expect(html).toContain('allowfullscreen');
  });
  it('renders an <img> for a same-origin attachment image', () => {
    const html = renderMediaEmbed({ kind: 'image', url: '/api/attachments/x', title: 'Caffeine', source: 'PubChem' });
    expect(html).toContain('<img src="/api/attachments/x"');
    expect(html).toContain('PubChem');
  });
  it('renders <audio controls> only for same-origin audio attachments', () => {
    const html = renderMediaEmbed({ kind: 'audio', url: '/api/attachments/a.mp3' });
    expect(html).toContain('<audio controls');
  });
  it('escapes caption/title text (no raw HTML injection via fields)', () => {
    const html = renderMediaEmbed({ kind: 'image', url: '/api/attachments/x', title: '<img onerror=alert(1)>', caption: '</figure><script>' });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).toContain('&lt;');
  });
});

describe('renderMediaEmbed — non-whitelisted sources are NOT embedded', () => {
  it('does not emit an iframe for a non-whitelisted embed host', () => {
    const html = renderMediaEmbed({ kind: 'video', embedUrl: 'https://evil.example.com/embed/abc', title: 'x' });
    expect(html).not.toContain('<iframe');
    expect(html).toContain('media-blocked');
  });
  it('does not emit an <img> for an arbitrary remote host', () => {
    const html = renderMediaEmbed({ kind: 'image', url: 'https://evil.example.com/x.png' });
    expect(html).not.toContain('<img');
    expect(html).toContain('media-blocked');
  });
  it('does not emit <audio> for a remote audio URL (must be proxied/same-origin)', () => {
    const html = renderMediaEmbed({ kind: 'audio', url: 'https://evil.example.com/song.mp3' });
    expect(html).not.toContain('<audio');
  });
  it('a watch URL mislabelled as an embed is rejected', () => {
    const html = renderMediaEmbed({ kind: 'video', embedUrl: 'https://www.youtube.com/watch?v=abc' });
    expect(html).not.toContain('<iframe');
  });
});

describe('```media fence wiring in markdown()', () => {
  it('renders a media block inside a reply as an embed', () => {
    const reply = 'Here you go:\n\n```media\n{"kind":"video","embedUrl":"https://www.youtube-nocookie.com/embed/abc","title":"Ep"}\n```';
    const html = markdown(reply);
    expect(html).toContain('<iframe');
    expect(html).toContain('https://www.youtube-nocookie.com/embed/abc');
  });
  it('a media block with a non-whitelisted source does not inject an iframe', () => {
    const reply = '```media\n{"kind":"video","embedUrl":"https://evil.example.com/embed/x"}\n```';
    expect(markdown(reply)).not.toContain('<iframe');
  });
  it('invalid media JSON degrades to an escaped code block (no crash, no injection)', () => {
    const html = mediaFenceToHtml('{not json <script>}');
    expect(html).toContain('<pre><code>');
    expect(html).not.toContain('<script>');
  });
  it('regular (non-media) fenced code is unaffected', () => {
    expect(markdown('```js\nconst x = 1;\n```')).toContain('<pre><code>');
  });
});
