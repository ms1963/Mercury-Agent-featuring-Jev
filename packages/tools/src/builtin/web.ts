/**
 * Web tools (toolset "web"): search, fetch/extract, raw HTTP, RSS and weather.
 * Every request goes through `safeFetch` (SSRF protection); all output is untrusted.
 */
import { attribute, decodeEntities, defineTool, elements, firstElement, safeFetch, startTags, unwrapCdata, type AnyTool, type ToolContext, type ToolResult } from '@mercury/core';
import { renderPage } from '../browser/backends.js';
import { anyObj, arr, bool, extractLinks, extractMainContent, htmlToText, num, params, str, strEnum, truncate } from '../util.js';

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

const fetchOpts = (ctx: ToolContext) => ({ allowPrivate: ctx.services.config.tools.web.allowPrivateNetworks });

/**
 * True when a URL's host is a loopback address (localhost / 127.0.0.0-8 / ::1). A coding agent must be
 * able to hit the dev server it just started on localhost, so `http_request` allows loopback by DEFAULT
 * (non-GET still needs approval). This is NOT a general private-network opening: only LITERAL loopback
 * hostnames/IPs match — a DNS name that resolves to a private address still goes through the SSRF guard.
 */
export function isLoopbackUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
  } catch {
    return false;
  }
}

async function readCapped(res: Response, max: number): Promise<string> {
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.subarray(0, max).toString('utf8');
}

/** Decode a DuckDuckGo redirect href (/l/?uddg=...) to the real target URL. */
function ddgUrl(raw: string): string {
  const uddg = /uddg=([^&]+)/.exec(raw);
  return uddg ? decodeURIComponent(uddg[1]!) : raw;
}

const hasClass = (tag: string, name: string): boolean => (attribute(tag, 'class') ?? '').split(/\s/).includes(name);

/** Parse the main html.duckduckgo.com result page. */
function parseDdgHtml(html: string, n: number): SearchHit[] {
  const hits: SearchHit[] = [];
  let open: { title: string; url: string } | undefined;
  for (const a of elements(html, ['a'])) {
    if (hasClass(a.tag, 'result__a')) open = { title: htmlToText(a.inner), url: ddgUrl(decodeEntities(attribute(a.tag, 'href') ?? '')) };
    else if (open?.url && hasClass(a.tag, 'result__snippet')) {
      hits.push({ ...open, snippet: htmlToText(a.inner) });
      open = undefined;
      if (hits.length >= n) break;
    }
  }
  return hits;
}

/** Parse the lite.duckduckgo.com result page (table-based; separate infrastructure). */
function parseDdgLite(html: string, n: number): SearchHit[] {
  const links = [...elements(html, ['a'])].filter((a) => hasClass(a.tag, 'result-link') && attribute(a.tag, 'href'));
  const snippets = [...elements(html, ['td'])].filter((c) => hasClass(c.tag, 'result-snippet')).map((c) => htmlToText(c.inner));
  return links.slice(0, n).map((a, i) => ({ title: htmlToText(a.inner), url: ddgUrl(decodeEntities(attribute(a.tag, 'href')!)), snippet: snippets[i] ?? '' }));
}

/** Brave allows one request per second on its smallest plan, so one refusal for speed is repeated after this wait. */
const BRAVE_RETRY_MS = 1_200;

/**
 * One call to the Brave Search API. A refused key or an exhausted plan is an error with its reason,
 * never an empty result list: "no results" would read as "there is nothing about this".
 */
export async function braveGet<T>(base: string, path: string, query: Record<string, string>): Promise<T> {
  const key = process.env.BRAVE_API_KEY;
  if (!key) throw new Error('Brave search needs a key: set BRAVE_API_KEY and restart the server');
  let root = base;
  while (root.endsWith('/')) root = root.slice(0, -1);
  const url = `${root}/res/v1/${path}?${new URLSearchParams(query)}`;
  for (let attempt = 1; ; attempt++) {
    // The address comes from the configuration, so a gateway in the own network is allowed. No redirects: the key goes only there.
    const res = await safeFetch(url, { headers: { 'X-Subscription-Token': key, Accept: 'application/json' } }, { allowPrivate: true, maxRedirects: 0 });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 429 && attempt === 1) {
      await new Promise((r) => setTimeout(r, BRAVE_RETRY_MS));
      continue;
    }
    const why = res.status === 401 || res.status === 403 || res.status === 422 ? 'the key was refused' : res.status === 429 ? 'too many searches for this key' : 'the search service failed';
    throw new Error(`Brave search: HTTP ${res.status}, ${why}`);
  }
}

/** Search providers. DuckDuckGo (HTML endpoint) needs no key; SearXNG/Brave require config. */
export async function webSearch(ctx: ToolContext, query: string, n: number): Promise<SearchHit[]> {
  const cfg = ctx.services.config.tools.web;
  if (cfg.searchProvider === 'searxng') {
    if (!cfg.searxngUrl) throw new Error('tools.web.searxngUrl is not configured');
    const res = await safeFetch(`${cfg.searxngUrl.replace(/\/$/, '')}/search?format=json&q=${encodeURIComponent(query)}`, {}, { allowPrivate: true });
    const data = (await res.json()) as { results?: Array<{ title: string; url: string; content?: string }> };
    return (data.results ?? []).slice(0, n).map((r) => ({ title: r.title, url: r.url, snippet: r.content ?? '' }));
  }
  if (cfg.searchProvider === 'brave') {
    const data = await braveGet<{ web?: { results?: Array<{ title: string; url: string; description?: string; age?: string }> } }>(cfg.braveUrl, 'web/search', { q: query, count: String(n) });
    return (data.web?.results ?? []).slice(0, n).map((r) => ({
      title: htmlToText(r.title),
      url: r.url,
      // Brave names the age of news ("2 days ago", "December 27, 2026"); a news look-up needs it to judge how fresh a hit is.
      snippet: [r.age ? `(${r.age})` : '', htmlToText(r.description ?? '')].filter(Boolean).join(' '),
    }));
  }
  // Keyless DuckDuckGo scraping. The main HTML endpoint aggressively rate-limits rapid or
  // automated queries (e.g. a scheduled roundup firing several searches at once), returning
  // a challenge/empty page the parser can't match. Fall back to the `lite` endpoint, which
  // runs on separate infrastructure and often answers when the main one is throttled.
  const headers = { 'User-Agent': 'Mozilla/5.0 (Mercury agent)' };
  const errors: string[] = [];
  try {
    const hits = parseDdgHtml(await (await safeFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers })).text(), n);
    if (hits.length) return hits;
  } catch (err) {
    errors.push(`html endpoint: ${err instanceof Error ? err.message : String(err)}`);
  }
  try {
    const hits = parseDdgLite(await (await safeFetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, { headers })).text(), n);
    if (hits.length) return hits;
  } catch (err) {
    errors.push(`lite endpoint: ${err instanceof Error ? err.message : String(err)}`);
  }
  // Both keyless endpoints returned nothing or failed — almost always rate-limiting/blocking,
  // not a genuinely empty result set. Surface an actionable error instead of a silent "No results".
  throw new Error(
    `web_search: DuckDuckGo returned no results for "${query}" — the keyless endpoints are likely rate-limiting this IP ` +
      `(common when several searches fire in quick succession). For reliable automated search, set tools.web.searchProvider ` +
      `to "brave" (with BRAVE_API_KEY) or "searxng" (with tools.web.searxngUrl), then restart the server.` +
      (errors.length ? ` [${errors.join('; ')}]` : ''),
  );
}

/** How many searches or pages one call may name, and how many of them run at the same time. */
export const MAX_BATCH = 10;
const SEARCHES_AT_ONCE = 3;
const PAGES_AT_ONCE = 5;

/**
 * The list a call names: the single value, the list, or both (without duplicates, order kept).
 * One call for several searches or pages replaces the loop agents otherwise write as a script.
 */
export function batchOf(single: unknown, many: unknown, tool: string, one: string, list: string): string[] {
  const all = [single, ...(Array.isArray(many) ? many : typeof many === 'string' ? [many] : [])]
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    .map((x) => x.trim());
  const unique = [...new Set(all)];
  if (!unique.length) throw new Error(`${tool} needs "${one}" (one) or "${list}" (up to ${MAX_BATCH})`);
  if (unique.length > MAX_BATCH) throw new Error(`${tool} takes at most ${MAX_BATCH} ${list} in one call (got ${unique.length}) — split them into several calls`);
  return unique;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: string };

/** Run `fn` for every item, at most `atOnce` at the same time; one failure never stops the others. */
export async function eachOf<T>(items: string[], atOnce: number, fn: (item: string) => Promise<T>): Promise<Array<Settled<T>>> {
  const out: Array<Settled<T>> = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { ok: true, value: await fn(items[i]!) };
      } catch (err) {
        out[i] = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
  return out;
}

/** The error of a call in which nothing worked: every distinct reason once. */
function allFailed(tool: string, results: Array<Settled<unknown>>): Error {
  const reasons = [...new Set(results.map((r) => (r.ok ? '' : r.error)).filter(Boolean))];
  return new Error(`${tool}: all ${results.length} failed — ${reasons.slice(0, 3).join(' | ')}`);
}

const hitList = (hits: SearchHit[]): string => hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join('\n') || 'No results.';

export const webSearchTool = defineTool<{ query?: string; queries?: string[]; max_results?: number }>({
  name: 'web_search',
  description:
    'Search the web. Returns titles, URLs and snippets. For several searches give them all as "queries" in ONE call ' +
    `(up to ${MAX_BATCH}, run side by side) instead of calling the tool again and again or looping in a script.`,
  toolset: 'web',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({
    query: str('Search query'),
    queries: arr({ type: 'string' }, `Several search queries at once (up to ${MAX_BATCH}); results come back per query`),
    max_results: num('Number of results per query (default 5)'),
  }),
  async execute(a, ctx) {
    const n = Math.min(a.max_results ?? 5, 10);
    const queries = batchOf(a.query, a.queries, 'web_search', 'query', 'queries');
    if (queries.length === 1) {
      const hits = await webSearch(ctx, queries[0]!, n);
      return { content: hitList(hits), data: hits };
    }
    const results = await eachOf(queries, SEARCHES_AT_ONCE, (q) => webSearch(ctx, q, n));
    if (results.every((r) => !r.ok)) throw allFailed('web_search', results);
    return {
      content: results.map((r, i) => `## ${queries[i]}\n${r.ok ? hitList(r.value) : `FAILED: ${r.error}`}`).join('\n\n'),
      data: results.map((r, i) => (r.ok ? { query: queries[i], hits: r.value } : { query: queries[i], error: r.error })),
    };
  },
});

export const webFetch = defineTool<{ url?: string; urls?: string[]; format?: string; max_chars?: number }>({
  name: 'web_fetch',
  description:
    'Fetch a web page and return readable text (format=text), raw HTML (html) or the list of links (links). ' +
    `For several pages give them all as "urls" in ONE call (up to ${MAX_BATCH}, fetched side by side).`,
  toolset: 'web',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({
    url: str('URL'),
    urls: arr({ type: 'string' }, `Several URLs at once (up to ${MAX_BATCH})`),
    format: strEnum(['text', 'html', 'links'], 'Output format'),
    max_chars: num('Max characters of the whole answer (default 20000; shared by all pages)'),
  }),
  async execute(a, ctx) {
    const urls = batchOf(a.url, a.urls, 'web_fetch', 'url', 'urls');
    const cap = a.max_chars ?? 20_000;
    const one = async (url: string, max: number): Promise<string> => {
      const res = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Mercury agent)' } }, fetchOpts(ctx));
      const body = await readCapped(res, ctx.services.config.tools.web.maxBytes);
      const type = res.headers.get('content-type') ?? '';
      let out = body;
      if (a.format === 'links') out = extractLinks(body, url).map((l) => `- [${l.text}](${l.href})`).join('\n');
      else if (a.format !== 'html' && type.includes('html')) out = htmlToText(body);
      return truncate(`HTTP ${res.status} ${type}\n\n${out}`, max);
    };
    if (urls.length === 1) return one(urls[0]!, cap);
    const results = await eachOf(urls, PAGES_AT_ONCE, (u) => one(u, share(cap, urls.length)));
    if (results.every((r) => !r.ok)) throw allFailed('web_fetch', results);
    return results.map((r, i) => `## ${urls[i]}\n${r.ok ? r.value : `FAILED: ${r.error}`}`).join('\n\n');
  },
});

/** The part of a character limit each of `n` pages may use (never less than 500 characters). */
const share = (cap: number, n: number): number => Math.max(500, Math.floor(cap / n));

export const httpRequest = defineTool<{ url: string; method?: string; headers?: Record<string, string>; body?: string }>({
  name: 'http_request',
  description:
    'Make an HTTP request (GET/POST/PUT/PATCH/DELETE) to an API and return status, headers and body. ' +
    'Loopback hosts (localhost / 127.0.0.1 / ::1) are reachable by default — use this to test a dev server ' +
    'you started locally; other private-network hosts still require tools.web.allowPrivateNetworks. Any ' +
    'non-GET request requires approval.',
  toolset: 'web',
  risk: 'moderate',
  untrustedOutput: true,
  sensitive: true,
  needsApproval: (a) => (a.method && a.method.toUpperCase() !== 'GET' ? `${a.method} ${a.url}` : undefined),
  parameters: params({ url: str('URL'), method: strEnum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], 'HTTP method'), headers: anyObj('Request headers'), body: str('Request body') }, ['url']),
  async execute(a, ctx) {
    // Loopback is allowed by default so the agent can reach its own dev server; other hosts obey the
    // configured SSRF policy. Only literal loopback hostnames/IPs are exempted (see isLoopbackUrl).
    const opts = isLoopbackUrl(a.url) ? { allowPrivate: true } : fetchOpts(ctx);
    const res = await safeFetch(a.url, { method: a.method ?? 'GET', headers: a.headers, body: a.body }, opts);
    const body = await readCapped(res, ctx.services.config.tools.web.maxBytes);
    const lines: string[] = [];
    res.headers.forEach((v, k) => lines.push(`${k}: ${v}`));
    const headers = lines.slice(0, 20).join('\n');
    return { content: truncate(`HTTP ${res.status}\n${headers}\n\n${body}`), isError: res.status >= 400, data: { status: res.status } };
  },
});

/** Minimal RSS/Atom parser (title, link, date, summary). */
export function parseFeed(xml: string): Array<{ title: string; link: string; date?: string; summary?: string }> {
  const text = (item: string, name: string): string | undefined => {
    const inner = firstElement(item, name);
    return inner === undefined ? undefined : htmlToText(unwrapCdata(inner));
  };
  return [...elements(xml, ['item', 'entry'])].map(({ inner }) => ({
    title: text(inner, 'title') ?? '(untitled)',
    link: text(inner, 'link') || feedLink(inner),
    date: text(inner, 'pubdate') ?? text(inner, 'updated') ?? text(inner, 'published'),
    summary: (text(inner, 'description') ?? text(inner, 'summary'))?.slice(0, 300),
  }));
}

/** Atom keeps the address of an entry in an attribute: `<link href="...">`. */
function feedLink(item: string): string {
  for (const tag of startTags(item, 'link')) {
    const href = attribute(tag, 'href');
    if (href) return decodeEntities(href);
  }
  return '';
}

export const rssRead = defineTool<{ url: string; max_items?: number }>({
  name: 'rss_read',
  description: 'Read an RSS or Atom feed and list the latest items.',
  toolset: 'web',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ url: str('Feed URL'), max_items: num('Max items (default 10)') }, ['url']),
  async execute(a, ctx) {
    const res = await safeFetch(a.url, {}, fetchOpts(ctx));
    const items = parseFeed(await readCapped(res, ctx.services.config.tools.web.maxBytes)).slice(0, a.max_items ?? 10);
    return { content: items.map((i) => `- ${i.title} (${i.date ?? 'no date'})\n  ${i.link}\n  ${i.summary ?? ''}`).join('\n') || 'Feed has no items.', data: items };
  },
});

export const weather = defineTool<{ location: string }>({
  name: 'weather',
  description: 'Current weather and 3-day forecast for a place (Open-Meteo, no API key).',
  toolset: 'web',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ location: str('City or place name') }, ['location']),
  async execute(a, _ctx) {
    const geo = (await (await safeFetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(a.location)}`)).json()) as { results?: Array<{ latitude: number; longitude: number; name: string; country?: string }> };
    const place = geo.results?.[0];
    if (!place) return { content: `Unknown location "${a.location}"`, isError: true, untrusted: false };
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=3&timezone=auto`;
    const w = (await (await safeFetch(url)).json()) as { current?: Record<string, number>; daily?: Record<string, Array<number | string>> };
    const days = (w.daily?.time ?? []).map((d, i) => `${d}: ${w.daily!.temperature_2m_min![i]}–${w.daily!.temperature_2m_max![i]}°C, rain ${w.daily!.precipitation_sum![i]}mm`);
    return `${place.name}${place.country ? `, ${place.country}` : ''}: now ${w.current?.temperature_2m}°C, wind ${w.current?.wind_speed_10m} km/h\n${days.join('\n')}`;
  },
});

/**
 * Gated web reader: fetches a page through the SSRF-guarded `safeFetch` and returns the readable
 * MAIN content (title + article text, boilerplate stripped), optionally with the page's links.
 *
 * Unlike `web_fetch` (risk=safe), this tool is risk-tagged `moderate`, marked `sensitive` and
 * ALWAYS requests approval before it runs — so visiting an arbitrary URL goes through Mercury's
 * existing approval/policy/audit path, exactly like other sensitive actions. Output is untrusted
 * (tainted) web content. This is the "gated web/browser fetch tool".
 *
 * Two backends share the SAME extraction pipeline ({@link extractMainContent}):
 *  - HTTP (default): one SSRF-guarded `safeFetch`, then extract from the raw HTML. No JS.
 *  - Headless browser (`render` arg, or `tools.web.render`): render the page through the
 *    configured `tools.browser.backend` (playwright/cdp) so client-rendered pages resolve
 *    first, then extract from the live DOM. Degrades to the HTTP path when no real browser
 *    backend is installed; the returned data reports which backend actually ran.
 */
export const webRead = defineTool<{ url?: string; urls?: string[]; include_links?: boolean; max_chars?: number; render?: boolean }>({
  name: 'web_read',
  description:
    'Open a web page (gated, requires approval) and return its readable main content — title and article text, boilerplate removed. ' +
    `For several pages give them all as "urls" in ONE call (up to ${MAX_BATCH}, read side by side, one approval for the list). ` +
    'Set render=true to run a headless browser (executes JavaScript) for JS-heavy pages, otherwise plain HTTP is used. Optionally includes the page links.',
  toolset: 'web',
  risk: 'moderate',
  untrustedOutput: true,
  sensitive: true,
  // Every address the call would open stands in the question, so nobody approves a page unseen.
  needsApproval: (a) => {
    const urls = [a.url, ...(Array.isArray(a.urls) ? a.urls : a.urls ? [a.urls] : [])].filter(Boolean);
    return urls.length > 1 ? `read ${urls.length} web pages: ${urls.join(' , ')}` : `read web page ${urls[0] ?? ''}`;
  },
  parameters: params({
    url: str('Page URL to read'),
    urls: arr({ type: 'string' }, `Several page URLs at once (up to ${MAX_BATCH})`),
    include_links: { type: 'boolean', description: 'Also list the page links' },
    max_chars: num('Max characters of the whole answer (default 20000; shared by all pages)'),
    render: bool('Render with a headless browser (executes JavaScript) before extracting — for JS-heavy pages. Defaults to tools.web.render.'),
  }),
  async execute(a, ctx) {
    const urls = batchOf(a.url, a.urls, 'web_read', 'url', 'urls');
    const cap = a.max_chars ?? 20_000;
    if (urls.length === 1) return readPage(urls[0]!, a, ctx, cap);
    const rendered = a.render ?? ctx.services.config.tools.web.render;
    const results = await eachOf(urls, rendered ? 1 : PAGES_AT_ONCE, async (u) => {
      const r = await readPage(u, a, ctx, share(cap, urls.length));
      if (r.isError) throw new Error(r.content.slice(0, 200));
      return r;
    });
    if (results.every((r) => !r.ok)) return { content: results.map((r, i) => `## ${urls[i]}\nFAILED: ${r.ok ? '' : r.error}`).join('\n\n'), isError: true };
    return {
      content: results.map((r, i) => (r.ok ? r.value.content : `# ${urls[i]}\nFAILED: ${r.error}`)).join('\n\n---\n\n'),
      data: results.map((r, i) => (r.ok ? r.value.data : { url: urls[i], error: r.error })),
    };
  },
});

/** Read one page: through the headless browser when asked for (or configured), otherwise plain HTTP. */
async function readPage(url: string, a: { include_links?: boolean; render?: boolean }, ctx: ToolContext, cap: number): Promise<ToolResult> {
  const web = ctx.services.config.tools.web;
  // Headless-browser backend: render the live DOM, then run the same extraction pipeline.
  if (a.render ?? web.render) {
    const browser = ctx.services.config.tools.browser;
    const r = await renderPage(url, { backend: browser.backend, cdpUrl: browser.cdpUrl, allowPrivate: web.allowPrivateNetworks });
    const { title, text } = extractMainContent(r.html);
    const links = a.include_links ? extractLinks(r.html, r.url).slice(0, 50) : [];
    const linkBlock = links.length ? `\n\n## Links\n${links.map((l) => `- [${l.text}](${l.href})`).join('\n')}` : '';
    const content = truncate(`# ${title || r.url}\n(source: ${r.url} — rendered via ${r.backend})\n\n${text}${linkBlock}`, cap);
    return { content, data: { title, url: r.url, backend: r.backend, links } };
  }
  // Default HTTP backend (no JavaScript).
  const res = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Mercury agent)' } }, fetchOpts(ctx));
  const body = await readCapped(res, web.maxBytes);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('html')) {
    return { content: truncate(`HTTP ${res.status} ${type}\n\n${htmlToText(body)}`, cap), isError: res.status >= 400, data: { url, status: res.status, backend: 'http' } };
  }
  const { title, text } = extractMainContent(body);
  const links = a.include_links ? extractLinks(body, url).slice(0, 50) : [];
  const linkBlock = links.length ? `\n\n## Links\n${links.map((l) => `- [${l.text}](${l.href})`).join('\n')}` : '';
  const content = truncate(`# ${title || url}\n(source: ${url} — HTTP ${res.status})\n\n${text}${linkBlock}`, cap);
  return { content, isError: res.status >= 400, data: { title, url, status: res.status, backend: 'http', links } };
}

export const webTools: AnyTool[] = [webSearchTool, webFetch, httpRequest, rssRead, weather, webRead];
