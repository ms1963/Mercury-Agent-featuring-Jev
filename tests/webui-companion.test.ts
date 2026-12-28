/** Companion cards: bare web addresses in an update become short links, and nothing else changes. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain browser module without type declarations
import { linkBareUrls, markdown } from '../packages/server/public/js/markdown.js';

describe('linkBareUrls', () => {
  it('names a bare address after its site and keeps the punctuation that follows it', () => {
    expect(linkBareUrls('Source: https://www.example.com/a/b?c=1.')).toBe('Source: [example.com](https://www.example.com/a/b?c=1).');
  });

  it('leaves an existing Markdown link alone', () => {
    const text = '[Source](https://example.com/a)';
    expect(linkBareUrls(text)).toBe(text);
  });

  it('renders as a safe link', () => {
    const html = markdown(linkBareUrls('<img src=x onerror=alert(1)> https://example.com/"onmouseover="x'));
    expect(html).not.toMatch(/<img|"onmouseover/);
    expect(html).toContain('rel="noopener">example.com</a>');
  });
});
