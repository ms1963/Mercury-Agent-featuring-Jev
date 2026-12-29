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
import {
  markdown,
  normalizeAttachmentUrl,
  // @ts-expect-error — plain ES module imported by relative path.
} from '../packages/server/public/js/markdown.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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
    expect(markdown('```js\nconst x = 1;\n```')).toContain('<pre data-lang="js"><code>');
  });
});

describe('markdown image attachments — sandbox:/file: normalization (GAPS §2am)', () => {
  it('normalizeAttachmentUrl strips a bogus scheme only in front of /api/attachments', () => {
    expect(normalizeAttachmentUrl('sandbox:/api/attachments/att_abc')).toBe('/api/attachments/att_abc');
    expect(normalizeAttachmentUrl('file:/api/attachments/att_abc')).toBe('/api/attachments/att_abc');
    expect(normalizeAttachmentUrl('file:///api/attachments/att_abc')).toBe('/api/attachments/att_abc');
    expect(normalizeAttachmentUrl('/api/attachments/att_abc')).toBe('/api/attachments/att_abc');
    // Non-attachment or unsafe targets are returned unchanged (never rehabilitated).
    expect(normalizeAttachmentUrl('sandbox:/etc/passwd')).toBe('sandbox:/etc/passwd');
    expect(normalizeAttachmentUrl('javascript:alert(1)')).toBe('javascript:alert(1)');
    expect(normalizeAttachmentUrl('file:///home/ubuntu/secret')).toBe('file:///home/ubuntu/secret');
  });

  it('renders a model markdown image with a sandbox: attachment URL as a same-origin <img>', () => {
    const reply = '![Water (2D structure)](sandbox:/api/attachments/att_63cd59b9a78a48058219)';
    const html = markdown(reply);
    expect(html).toContain('<img');
    expect(html).toContain('src="/api/attachments/att_63cd59b9a78a48058219"');
    expect(html).not.toContain('sandbox:');
    expect(html).toContain('alt="Water (2D structure)"');
  });

  it('renders a plain /api/attachments markdown image and whitelisted https image host', () => {
    expect(markdown('![x](/api/attachments/att_1)')).toContain('src="/api/attachments/att_1"');
    expect(markdown('![c](https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/caffeine/PNG)')).toContain('<img');
  });

  it('does NOT turn a non-whitelisted or unsafe image URL into an <img>', () => {
    // A non-whitelisted https host → not an attachment image; must not emit <img> for it.
    expect(markdown('![e](https://evil.example.com/a.png)')).not.toContain('<img');
    // javascript: and bogus schemes on a non-attachment path stay inert: never an <img>, and never
    // placed into an href/src attribute (they remain plain escaped text inside the paragraph).
    const js = markdown('![e](javascript:alert(1))');
    expect(js).not.toContain('<img');
    expect(js).not.toContain('src="javascript:');
    expect(js).not.toContain('href="javascript:');
    expect(markdown('![e](sandbox:/etc/passwd)')).not.toContain('<img');
  });

  it('leaves ordinary links and escaping intact', () => {
    expect(markdown('[site](https://example.com)')).toContain('<a href="https://example.com"');
    expect(markdown('<script>alert(1)</script>')).not.toContain('<script>');
  });
});

describe('chat.js authenticated attachment blob loader (source guard)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const chatJs = readFileSync(join(here, '..', 'packages', 'server', 'public', 'js', 'chat.js'), 'utf8');

  it('defines a hydrateAttachments loader that fetches same-origin attachments with the bearer token', () => {
    expect(chatJs).toContain('function hydrateAttachments');
    expect(chatJs).toContain('isSameOriginAttachmentUrl');
    expect(chatJs).toContain('URL.createObjectURL');
    expect(chatJs).toContain('authorization: `Bearer ${state.token}`');
  });

  it('restricts the loader to same-origin /api/attachments URLs', () => {
    expect(chatJs).toContain('/^\\/api\\/attachments\\/[A-Za-z0-9_.-]+$/.test(u.pathname)');
    expect(chatJs).toContain('u.origin === location.origin');
  });

  it('calls the loader after every rendered message (stream delta, done, history)', () => {
    // hydrateAttachments must run on each innerHTML render so proxied media actually loads.
    expect(chatJs.match(/hydrateAttachments\(/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });
});
