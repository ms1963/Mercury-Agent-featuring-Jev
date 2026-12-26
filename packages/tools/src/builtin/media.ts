/**
 * Media tools (toolset "media"): image generation, TTS, STT, image description (vision).
 * These require a real service to be configured (`tools.image.provider`, `voice.*`);
 * there is no offline fallback — calls fail explicitly when the service is unconfigured.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { defineTool, errorMessage, safeFetch, secretResolverFromConfig, defaultSecretRunner, type AnyTool, type MercuryConfig, type ToolContext, type ToolResult } from '@mercury/core';
import { bool, num, params, resolvePath, str, strEnum } from '../util.js';
import { webSearch } from './web.js';

/**
 * Rich-media playback (v4.0.0): tools that FIND existing media on the web and return a reference the
 * Web UI renders/plays inline. They are distinct from the generate/transcribe tools above.
 *
 * The browser renders a single fenced ```media block carrying one JSON media reference; the renderer
 * (packages/server/public/js/media-embed.js) whitelists the source. These tools therefore return that
 * exact block as their content so the model can include it verbatim, plus the structured `data`.
 *
 * Legality: audio/video of copyrighted works is NEVER streamed as raw bytes — the official track is
 * located and an embedded player (YouTube) is returned for the user to press play.
 */

/** A media reference the Web UI knows how to render. Mirrors media-embed.js's normalizeMediaRef. */
export interface MediaRef {
  kind: 'image' | 'animation' | 'audio' | 'video';
  /** Same-origin attachment URL (proxied image/audio) OR a direct whitelisted https image URL. */
  url?: string;
  /** Whitelisted player embed URL (youtube(-nocookie) /embed/<id>). */
  embedUrl?: string;
  title?: string;
  source?: string;
  caption?: string;
  thumbnail?: string;
}

/** Wrap a media reference as the ```media fenced block the Web UI renders, plus optional lead text. */
export function mediaBlock(ref: MediaRef, lead?: string): string {
  const fence = '```media\n' + JSON.stringify(ref) + '\n```';
  return (lead ? `${lead.trim()}\n\n` : '') + fence;
}

/** Extract a YouTube video id from a watch / youtu.be / embed / shorts URL. */
export function youtubeId(raw: string): string | null {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') return /^\/([A-Za-z0-9_-]{11})/.exec(u.pathname)?.[1] ?? null;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const m = /^\/(?:embed|shorts|v)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
      if (m) return m[1]!;
    }
    return null;
  } catch {
    return null;
  }
}

/** Build the privacy-preserving youtube-nocookie embed URL (optionally seeking to `startSec`). */
export function youtubeEmbedUrl(id: string, startSec?: number): string {
  const base = `https://www.youtube-nocookie.com/embed/${id}`;
  return startSec && startSec > 0 ? `${base}?start=${Math.floor(startSec)}` : base;
}

/** Resolve a free-text query to the first YouTube video via the configured web search. */
async function resolveYouTube(ctx: ToolContext, query: string): Promise<{ id: string; title: string; url: string } | null> {
  const hits = await webSearch(ctx, `${query} site:youtube.com`, 8);
  for (const h of hits) {
    const id = youtubeId(h.url);
    if (id) return { id, title: h.title || query, url: h.url };
  }
  // Second pass without the site: filter (some providers drop operators).
  for (const h of await webSearch(ctx, `${query} youtube`, 8)) {
    const id = youtubeId(h.url);
    if (id) return { id, title: h.title || query, url: h.url };
  }
  return null;
}

/** Fetch remote image bytes through safeFetch (SSRF-guarded) and save them as a same-origin attachment. */
async function proxyImage(ctx: ToolContext, url: string, name: string): Promise<{ attUrl: string; id: string }> {
  const res = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Mercury agent)' } });
  if (!res.ok) throw new Error(`image fetch failed (HTTP ${res.status})`);
  const mime = (res.headers.get('content-type') || 'image/png').split(';')[0]!.trim();
  if (!/^image\//.test(mime)) throw new Error(`not an image (content-type ${mime})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength === 0) throw new Error('image fetch returned no data');
  const att = await ctx.services.attachments.save(ctx.principal.userId, name, buf, mime);
  return { attUrl: `/api/attachments/${att.id}`, id: att.id };
}

/** Brave image search → first usable image URL. Requires BRAVE_API_KEY. */
async function braveImage(query: string): Promise<{ url: string; title: string } | null> {
  const key = process.env.BRAVE_API_KEY;
  if (!key) throw new Error('image search needs a web search key: set BRAVE_API_KEY (Brave image search) and restart.');
  const res = await safeFetch(`https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=5&safesearch=strict`, {
    headers: { 'X-Subscription-Token': key, Accept: 'application/json' },
  });
  const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; properties?: { url?: string }; thumbnail?: { src?: string } }> };
  for (const r of data.results ?? []) {
    const url = r.properties?.url || r.thumbnail?.src;
    if (url && /^https:\/\//.test(url)) return { url, title: r.title || query };
  }
  return null;
}

async function generateImage(ctx: ToolContext, prompt: string, size: string): Promise<Buffer> {
  const cfg = ctx.services.config.tools.image;
  if (cfg.provider === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is not set');
    const res = await safeFetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, prompt, size, n: 1, response_format: 'b64_json' }),
    });
    const data = (await res.json()) as { data?: Array<{ b64_json?: string }>; error?: { message: string } };
    if (!res.ok || !data.data?.[0]?.b64_json) throw new Error(`image generation failed: ${data.error?.message ?? res.status}`);
    return Buffer.from(data.data[0].b64_json, 'base64');
  }
  throw new Error(`unknown image provider "${cfg.provider}"`);
}

export const imageGenerate = defineTool<{ prompt: string; size?: string }>({
  name: 'image_generate',
  description: 'Generate an image from a text prompt. The image is attached to the reply.',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ prompt: str('Image description'), size: strEnum(['1024x1024', '1792x1024', '1024x1792'], 'Size') }, ['prompt']),
  async execute(a, ctx) {
    const png = await generateImage(ctx, a.prompt, a.size ?? '1024x1024');
    const att = await ctx.services.attachments.save(ctx.principal.userId, 'image.png', png, 'image/png');
    return { content: `Generated image ${att.id}.`, attachments: [att] };
  },
});

/**
 * Native OpenAI `gpt-image-1` generation (v5.8.0). Distinct from the provider-pluggable
 * `image_generate` tool above: this one is a self-contained, always-available `generate_image`
 * tool that targets OpenAI's `gpt-image-1` model directly and reads its API key through the
 * project's `${SECRET:...}` resolution mechanism (secret name `openai_api_key`, default `env`
 * backend), so no plaintext key is ever written into the config. The result is saved to the
 * user's attachment store and returned as an inline image.
 */

/** Sizes accepted by OpenAI `gpt-image-1`. */
export const GPT_IMAGE_SIZES = ['1024x1024', '1536x1024', '1024x1536', 'auto'] as const;
export type GptImageSize = (typeof GPT_IMAGE_SIZES)[number];

/** The default `${SECRET:...}` reference used to resolve the OpenAI key for generate_image. */
export const OPENAI_IMAGE_KEY_REF = '${SECRET:openai_api_key}';

/** Build the JSON request body for an OpenAI `gpt-image-1` image generation. Pure (testable). */
export function gptImageRequestBody(prompt: string, size: GptImageSize, model = 'gpt-image-1'): Record<string, unknown> {
  return { model, prompt, size, n: 1 };
}

/**
 * Resolve the OpenAI API key for generate_image WITHOUT ever persisting/logging it:
 *   1. expand `${SECRET:openai_api_key}` through the configured secret backends (default `env`), then
 *   2. fall back to the conventional `OPENAI_API_KEY` env var.
 * Returns undefined when no key is available so the caller can fail with a clear, non-crashing error.
 */
export function resolveOpenAiImageKey(config: MercuryConfig, env: NodeJS.ProcessEnv = process.env): string | undefined {
  try {
    const resolver = secretResolverFromConfig(config.secrets, { runner: defaultSecretRunner, env });
    const { value, refs } = resolver.expand(OPENAI_IMAGE_KEY_REF);
    if (refs.every((r) => r.resolved) && value && value !== OPENAI_IMAGE_KEY_REF) return value;
  } catch {
    /* fall through to env fallback */
  }
  const fallback = env.OPENAI_API_KEY;
  return fallback && fallback.trim() ? fallback : undefined;
}

export const generateImageTool = defineTool<{ prompt: string; size?: GptImageSize; filename?: string }>({
  name: 'generate_image',
  description:
    'Generate an image from a text prompt using OpenAI gpt-image-1 and attach it to the reply. Requires an OpenAI API key, resolved via ${SECRET:openai_api_key} (or the OPENAI_API_KEY env var). Use this when the user asks you to CREATE/DRAW/RENDER a new image; use show_image to find an existing photo and show_molecule for chemical structures.',
  toolset: 'media',
  risk: 'safe',
  parameters: params(
    {
      prompt: str('What the image should depict (be specific about subject, style, composition)'),
      size: strEnum([...GPT_IMAGE_SIZES], 'Image size (default "1024x1024")'),
      filename: str('Base filename without extension (default "generated-image")'),
    },
    ['prompt'],
  ),
  async execute(a, ctx): Promise<ToolResult> {
    const prompt = (a.prompt ?? '').trim();
    if (!prompt) return { content: 'generate_image needs a non-empty prompt.', isError: true };
    const key = resolveOpenAiImageKey(ctx.services.config);
    if (!key) {
      return {
        content:
          'generate_image needs an OpenAI API key. Store it as the secret `openai_api_key` (e.g. set the OPENAI_API_KEY environment variable, referenced in config as ${SECRET:openai_api_key}).',
        isError: true,
      };
    }
    const size = (GPT_IMAGE_SIZES as readonly string[]).includes(a.size ?? '') ? (a.size as GptImageSize) : '1024x1024';
    try {
      const res = await safeFetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(gptImageRequestBody(prompt, size)),
        signal: ctx.signal,
      });
      const data = (await res.json()) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } };
      const b64 = data.data?.[0]?.b64_json;
      if (!res.ok || !b64) {
        return { content: `Image generation failed: ${data.error?.message ?? `HTTP ${res.status}`}`, isError: true };
      }
      const base = (a.filename ?? 'generated-image').replace(/[^\w.-]/g, '_') || 'generated-image';
      const png = Buffer.from(b64, 'base64');
      const att = await ctx.services.attachments.save(ctx.principal.userId, `${base}.png`, png, 'image/png');
      return {
        content: `Generated image ${att.id} with gpt-image-1 (${size}, ${png.length} bytes).`,
        attachments: [att],
        data: { model: 'gpt-image-1', size, bytes: png.length, attachmentId: att.id },
      };
    } catch (e) {
      return { content: `Could not generate image: ${errorMessage(e)}`, isError: true };
    }
  },
});

export const textToSpeech = defineTool<{ text: string; voice?: string }>({
  name: 'text_to_speech',
  description: 'Convert text to speech audio and attach it (voice reply).',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ text: str('Text to speak'), voice: str('Voice name') }, ['text']),
  async execute(a, ctx) {
    const r = await ctx.services.voice.speak(a.text, a.voice);
    const att = await ctx.services.attachments.save(ctx.principal.userId, r.mime === 'audio/wav' ? 'speech.wav' : 'speech.mp3', readFileSync(r.path), r.mime);
    return { content: `Audio ${att.id} (${ctx.services.voice.ttsProvider}).`, attachments: [att] };
  },
});

export const speechToText = defineTool<{ attachment_id: string }>({
  name: 'speech_to_text',
  description: 'Transcribe an uploaded audio attachment.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ attachment_id: str('Attachment id') }, ['attachment_id']),
  async execute(a, ctx) {
    const att = ctx.services.attachments.get(a.attachment_id);
    if (!att?.path || (ctx.services.attachments.owner(att.id) !== ctx.principal.userId && ctx.principal.role !== 'admin')) return { content: 'Attachment not found.', isError: true, untrusted: false };
    return ctx.services.voice.transcribe(att.path, att.mime);
  },
});

export const describeImage = defineTool<{ attachment_id: string; question?: string }>({
  name: 'describe_image',
  description: 'Ask a vision-capable model about an uploaded image attachment.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ attachment_id: str('Attachment id'), question: str('What to look for') }, ['attachment_id']),
  async execute(a, ctx) {
    const att = ctx.services.attachments.get(a.attachment_id);
    if (!att || (ctx.services.attachments.owner(att.id) !== ctx.principal.userId && ctx.principal.role !== 'admin')) return { content: 'Attachment not found.', isError: true, untrusted: false };
    const processed = await ctx.services.attachments.process(att);
    const res = await ctx.services.llm.chat({
      principal: ctx.principal,
      messages: [{ role: 'user', content: a.question ?? 'Describe this image in detail.', attachments: [processed] }],
      tags: ['vision'],
      runId: ctx.runId,
      kind: 'vision',
    });
    return res.content;
  },
});

// --- Rich-media playback tools (find existing media and render/play it inline) -------------------

const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';

/** PubChem PUG REST: name → 2D structure PNG URL. No key required. */
export function pubchemImageUrl(name: string, is3d = false): string {
  const n = encodeURIComponent(name.trim());
  return `${PUBCHEM}/compound/name/${n}/PNG${is3d ? '?record_type=3d' : ''}`;
}

/** PubChem PUG REST: name → CID lookup URL (used to confirm the compound exists). */
export function pubchemCidUrl(name: string): string {
  return `${PUBCHEM}/compound/name/${encodeURIComponent(name.trim())}/cids/JSON`;
}

/** PubChem PUG REST: name → compound description URL (short prose about the molecule). */
export function pubchemDescriptionUrl(name: string): string {
  return `${PUBCHEM}/compound/name/${encodeURIComponent(name.trim())}/description/JSON`;
}

async function pubchemDescription(name: string): Promise<string | undefined> {
  try {
    const res = await safeFetch(pubchemDescriptionUrl(name));
    if (!res.ok) return undefined;
    const data = (await res.json()) as { InformationList?: { Information?: Array<{ Description?: string }> } };
    for (const info of data.InformationList?.Information ?? []) if (info.Description) return info.Description;
  } catch {
    /* description is best-effort */
  }
  return undefined;
}

export const showMolecule = defineTool<{ name: string; dimension?: string }>({
  name: 'show_molecule',
  description:
    'Show the chemical structure of a molecule by name (e.g. "caffeine", "aspirin"). Fetches a real 2D (or 3D) ' +
    'structure image from PubChem and a short description. Use this when the user asks to SEE a molecule/compound. ' +
    'Include the returned ```media block verbatim in your reply so the structure renders inline.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ name: str('Compound name, e.g. "caffeine"'), dimension: strEnum(['2d', '3d'], 'Structure view (default 2d)') }, ['name']),
  async execute(a, ctx) {
    const name = a.name.trim();
    if (!name) return { content: 'No compound name given.', isError: true, untrusted: false };
    // Confirm the compound exists first (clear error for typos instead of a broken image).
    const cidRes = await safeFetch(pubchemCidUrl(name)).catch(() => null);
    if (!cidRes || !cidRes.ok) return { content: `PubChem has no compound named "${name}".`, isError: true, untrusted: false };
    const is3d = a.dimension === '3d';
    const { attUrl } = await proxyImage(ctx, pubchemImageUrl(name, is3d), `molecule-${name.replace(/[^a-z0-9]+/gi, '_')}.png`);
    const description = await pubchemDescription(name);
    const title = `${name} (${is3d ? '3D' : '2D'} structure)`;
    const ref: MediaRef = { kind: 'image', url: attUrl, title, source: 'PubChem', caption: description };
    const lead = description ? `**${name}** — ${description}` : `Structure of **${name}** (source: PubChem).`;
    return { content: mediaBlock(ref, lead), data: ref };
  },
});

export const showImage = defineTool<{ query: string; animated?: boolean }>({
  name: 'show_image',
  description:
    'Find a real image on the web and show it inline. Use this when the user explicitly asks to SEE a picture/photo ' +
    'of something (set animated=true for a GIF/animation). For chemical structures use show_molecule instead. ' +
    'The image is proxied and attached; include the returned ```media block verbatim in your reply.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ query: str('What to show, e.g. "red panda"'), animated: bool('Prefer an animated GIF') }, ['query']),
  async execute(a, ctx) {
    const query = a.query.trim();
    if (!query) return { content: 'No image query given.', isError: true, untrusted: false };
    const hit = await braveImage(a.animated ? `${query} animated gif` : query);
    if (!hit) return { content: `No image found for "${query}".`, isError: true, untrusted: false };
    const { attUrl } = await proxyImage(ctx, hit.url, `image-${query.replace(/[^a-z0-9]+/gi, '_').slice(0, 40)}`);
    const ref: MediaRef = { kind: a.animated ? 'animation' : 'image', url: attUrl, title: hit.title || query, source: 'Web image search' };
    return { content: mediaBlock(ref, `Here is an image of **${query}**.`), data: ref };
  },
});

export const playVideo = defineTool<{ query: string }>({
  name: 'play_video',
  description:
    'Find a video on the web (e.g. "latest Matthew Berman episode") and embed a YouTube player inline. Use this when ' +
    'the user explicitly asks to WATCH/play a video. Include the returned ```media block verbatim in your reply.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ query: str('What to play, e.g. "latest Matthew Berman video"') }, ['query']),
  async execute(a, ctx) {
    const query = a.query.trim();
    if (!query) return { content: 'No video query given.', isError: true, untrusted: false };
    const vid = await resolveYouTube(ctx, query);
    if (!vid) return { content: `No video found for "${query}".`, isError: true, untrusted: false };
    const ref: MediaRef = { kind: 'video', embedUrl: youtubeEmbedUrl(vid.id), title: vid.title, source: 'YouTube' };
    return { content: mediaBlock(ref, `Playing **${vid.title}**.`), data: ref };
  },
});

export const playAudio = defineTool<{ query: string; start_seconds?: number }>({
  name: 'play_audio',
  description:
    'Find a song/track or other audio (e.g. "Satisfaction by The Rolling Stones") and embed a playable player inline, ' +
    'optionally starting at start_seconds. Use this when the user asks to HEAR/play audio or music. Mercury never ' +
    'streams raw copyrighted audio — it locates the official track and returns an embedded player to press play. ' +
    'Include the returned ```media block verbatim in your reply.',
  toolset: 'media',
  risk: 'safe',
  untrustedOutput: true,
  parameters: params({ query: str('What to play, e.g. "Satisfaction Rolling Stones"'), start_seconds: num('Start offset in seconds') }, ['query']),
  async execute(a, ctx) {
    const query = a.query.trim();
    if (!query) return { content: 'No audio query given.', isError: true, untrusted: false };
    const vid = await resolveYouTube(ctx, `${query} official audio`);
    if (!vid) return { content: `No playable source found for "${query}".`, isError: true, untrusted: false };
    const ref: MediaRef = { kind: 'audio', embedUrl: youtubeEmbedUrl(vid.id, a.start_seconds), title: vid.title, source: 'YouTube' };
    const at = a.start_seconds && a.start_seconds > 0 ? ` (from ${Math.floor(a.start_seconds)}s)` : '';
    return { content: mediaBlock(ref, `Play **${vid.title}**${at}. Press play in the embedded player below.`), data: ref };
  },
});

// --- Local-file media tools (open/show a file from the workspace) --------------------------------

/** Extension → MIME for the local media formats we surface. */
const LOCAL_MEDIA_MIME: Record<string, string> = {
  // images
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  // audio
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac',
  // video
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
};

/**
 * Best-effort launch of the OS default handler for a local file (xdg-open / open). Returns true when a
 * desktop was available and the handler was spawned. Degrades silently to false when headless (no DISPLAY).
 */
function osOpen(path: string): boolean {
  const hasDisplay = process.platform === 'darwin' || process.platform === 'win32' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY;
  if (!hasDisplay) return false;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', path] : [path];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Shared implementation for the three local-media openers: jail-resolve, attach, render, best-effort OS open. */
async function openLocalMedia(ctx: ToolContext, kind: MediaRef['kind'], rawPath: string, verb: string): Promise<ToolResult> {
  const p = resolvePath(ctx, rawPath);
  if (!existsSync(p)) return { content: `No such file: ${rawPath}`, isError: true };
  const ext = extname(p).slice(1).toLowerCase();
  const mime = LOCAL_MEDIA_MIME[ext];
  const expectedPrefix = kind === 'image' ? 'image/' : kind === 'audio' ? 'audio/' : 'video/';
  if (!mime || !mime.startsWith(expectedPrefix)) return { content: `"${basename(p)}" is not a recognised ${kind} file (.${ext}).`, isError: true };
  let buf: Buffer;
  try {
    buf = readFileSync(p);
  } catch (e) {
    return { content: `Could not read ${rawPath}: ${errorMessage(e)}`, isError: true };
  }
  const att = await ctx.services.attachments.save(ctx.principal.userId, basename(p), buf, mime);
  const opened = osOpen(p);
  const ref: MediaRef = { kind, url: `/api/attachments/${att.id}`, title: basename(p), source: 'Local file' };
  const note = opened ? ` (also opened with the system ${kind} handler)` : '';
  return { content: mediaBlock(ref, `${verb} **${basename(p)}**${note}.`), data: { ...ref, opened, attachmentId: att.id }, attachments: [att] };
}

export const openImage = defineTool<{ path: string }>({
  name: 'open_image',
  description:
    'Show a LOCAL image file from the workspace inline (and open it with the OS image viewer when a desktop is available). ' +
    'Supports png, jpg, jpeg, gif, webp, bmp, svg. For images on the web use show_image instead. ' +
    'Include the returned ```media block verbatim in your reply so the image renders.',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ path: str('Path to a local image file inside the workspace') }, ['path']),
  async execute(a, ctx) {
    return openLocalMedia(ctx, 'image', a.path, 'Showing');
  },
});

export const openAudio = defineTool<{ path: string }>({
  name: 'open_audio',
  description:
    'Play a LOCAL audio file from the workspace inline (and open it with the OS audio player when a desktop is available). ' +
    'Supports mp3, wav, ogg, flac, m4a, aac. For music on the web use play_audio instead. ' +
    'Include the returned ```media block verbatim in your reply so the player renders.',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ path: str('Path to a local audio file inside the workspace') }, ['path']),
  async execute(a, ctx) {
    return openLocalMedia(ctx, 'audio', a.path, 'Playing');
  },
});

export const openVideo = defineTool<{ path: string }>({
  name: 'open_video',
  description:
    'Play a LOCAL video file from the workspace inline (and open it with the OS video player when a desktop is available). ' +
    'Supports mp4, webm, mov, mkv, ogv. For videos on the web use play_video instead. ' +
    'Include the returned ```media block verbatim in your reply so the player renders.',
  toolset: 'media',
  risk: 'safe',
  parameters: params({ path: str('Path to a local video file inside the workspace') }, ['path']),
  async execute(a, ctx) {
    return openLocalMedia(ctx, 'video', a.path, 'Playing');
  },
});

export const mediaTools: AnyTool[] = [imageGenerate, generateImageTool, textToSpeech, speechToText, describeImage, showMolecule, showImage, playVideo, playAudio, openImage, openAudio, openVideo];
