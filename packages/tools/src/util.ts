/** Small helpers shared by built-in tools. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { attribute, decodeEntities, dropElements, elements, firstElement, stripTags, type JsonSchema, type ToolContext } from '@mercury/core';
import { CONTAINER_WORKSPACE } from './terminal/backends.js';
import { containedFolder } from './terminal/place.js';

/** Build an object JSON schema: `params({ path: str('File path') }, ['path'])`. */
export function params(properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const str = (description: string, extra: Record<string, unknown> = {}): JsonSchema => ({ type: 'string', description, ...extra });
export const num = (description: string, extra: Record<string, unknown> = {}): JsonSchema => ({ type: 'number', description, ...extra });
export const bool = (description: string): JsonSchema => ({ type: 'boolean', description });
export const strEnum = (values: string[], description: string): JsonSchema => ({ type: 'string', enum: values, description });
export const arr = (items: JsonSchema, description: string): JsonSchema => ({ type: 'array', items, description });
export const anyObj = (description: string): JsonSchema => ({ type: 'object', description, additionalProperties: true });

/** Resolve a user/model-provided path inside the path jail, relative to the run's workdir. */
export function resolvePath(ctx: ToolContext, p: string | undefined): string {
  return ctx.services.jail.check(p && p.length ? outsideOf(ctx, p) : '.', ctx.workdir);
}

/** Commands also see their folder as /workspace. A path one of them printed names the same file here. */
function outsideOf(ctx: ToolContext, p: string): string {
  if ((p !== CONTAINER_WORKSPACE && !p.startsWith(`${CONTAINER_WORKSPACE}/`)) || existsSync(CONTAINER_WORKSPACE)) return p;
  const root = ctx.folder?.dir ?? containedFolder(ctx, ctx.workdir)?.dir;
  return root ? join(root, p.slice(CONTAINER_WORKSPACE.length)) : p;
}

/** Snapshot a file before modifying it so `/rollback` can restore it. */
export function snapshot(ctx: ToolContext, path: string, label: string): void {
  if (!ctx.runId) return;
  ctx.services.checkpoints.snapshot(ctx.runId, path, label, ctx.sessionId, ctx.root);
}

export function truncate(text: string, max = 20_000): string {
  return text.length > max ? `${text.slice(0, max)}\n… [truncated ${text.length - max} chars]` : text;
}

/** Throws if the caller lacks admin role (used by system-level tools). */
export function requireAdmin(ctx: ToolContext, what: string): void {
  if (ctx.principal.role !== 'admin') throw new Error(`${what} requires an admin user`);
}

/** Strip HTML to readable text (good enough for web pages and emails). */
export function htmlToText(html: string): string {
  const text = stripTags(
    dropElements(html, ['script', 'style', 'noscript', 'svg', 'head']).replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n'),
    ' ',
  );
  return decodeEntities(text)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, (gap) => (gap.indexOf('\n', 1) < 0 ? gap : '\n\n'))
    .trim();
}

/**
 * Extract the readable MAIN content of an HTML page: the page title plus the text of the most
 * content-rich region (prefers <main>/<article>, else the <body>), with boilerplate (nav, header,
 * footer, aside, forms) removed. Returns plain text via {@link htmlToText}.
 */
export function extractMainContent(html: string): { title: string; text: string } {
  const title = (firstElement(html, 'title') ?? firstElement(html, 'h1') ?? '').trim();
  // Strip obvious boilerplate regions before picking the main region.
  const cleaned = dropElements(html, ['nav', 'header', 'footer', 'aside', 'form']);
  const region = firstElement(cleaned, 'main') ?? firstElement(cleaned, 'article') ?? firstElement(cleaned, 'body') ?? cleaned;
  return { title: htmlToText(title), text: htmlToText(region) };
}

/** Extract `[text](href)` style links from HTML. */
export function extractLinks(html: string, base: string): Array<{ text: string; href: string }> {
  const out: Array<{ text: string; href: string }> = [];
  for (const a of elements(html, ['a'])) {
    const target = attribute(a.tag, 'href');
    if (!target) continue;
    try {
      const href = new URL(decodeEntities(target), base).toString();
      const text = htmlToText(a.inner).slice(0, 80);
      if (href.startsWith('http')) out.push({ text: text || href, href });
    } catch {
      /* ignore malformed links */
    }
  }
  return out;
}
