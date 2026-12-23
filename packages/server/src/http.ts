/**
 * HTTP server (Fastify): body parsing (raw bodies kept for webhook signatures),
 * authentication, error mapping, static web UI and route registration.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { RateLimiter, type Action, type Principal } from '@mercury/core';
import type { Mercury } from '@mercury/runtime';
import { registerCoreRoutes } from './routes/core.js';
import { registerManageRoutes } from './routes/manage.js';
import { registerIntegrationRoutes } from './routes/integration.js';
import { registerAutonomyRoutes } from './routes/autonomy.js';
import { registerLlmRoutes } from './routes/llm.js';
import { registerTelegramRoutes } from './routes/telegram.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
    principal?: Principal;
  }
}

export const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

/** Helpers shared by route modules. */
export interface Ctx {
  m: Mercury;
  /** Require an authenticated principal allowed to perform `action` (403/401 otherwise). */
  auth(req: FastifyRequest, action?: Action): Principal;
  /** Start a Server-Sent Events response; returns a writer and an "on close" registration. */
  sse(req: FastifyRequest, reply: FastifyReply): { send(event: string, data: unknown): void; onClose(fn: () => void): void; end(): void };
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/**
 * Message that is safe to show a client for `err`: domain errors (status < 500, e.g. HttpError /
 * MercuryError) keep their message; anything else (internal failures, provider/library errors,
 * file paths, stack-ish detail) is replaced by a generic text and should be logged server-side.
 */
export function publicError(err: unknown, fallback = 'internal error; see server logs'): string {
  const status = (err as { status?: unknown })?.status;
  return typeof status === 'number' && status < 500 && err instanceof Error ? err.message : fallback;
}

/** Content-Security-Policy for the bundled single-page app (no inline scripts, same-origin only). */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // Rich-media playback (v4.0.0): allow embedding whitelisted YouTube player iframes (video/audio).
  // Images and direct audio are proxied to same-origin attachments, so img-src/media-src stay 'self'.
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com",
  "frame-ancestors 'none'",
].join('; ');

export async function createServer(m: Mercury): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: m.config.server.maxBodyBytes, trustProxy: m.config.server.trustProxy as boolean });
  const limiter = new RateLimiter(m.db, m.config.server.rateLimit.max, m.config.server.rateLimit.windowMs);

  // Keep raw text for JSON/form bodies (webhook signatures); binary uploads arrive as Buffers.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch {
      done(new HttpError(400, 'invalid JSON body'), undefined);
    }
  });
  app.addContentTypeParser(['application/x-www-form-urlencoded', 'text/plain', 'text/xml'], { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    done(null, body);
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') && !limiter.hit(req.ip)) return reply.code(429).send({ error: 'rate limit exceeded' });
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', CSP);
    reply.header('cross-origin-opener-policy', 'same-origin');
    // API responses carry user data and tokens → never cache them.
    if (/^\/(api\/|mcp|metrics|webhooks?\/)/.test(req.url)) reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err: Error & { status?: number; statusCode?: number; code?: string; helpTopic?: string }, _req, reply) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) {
      // Internal detail (paths, SQL, provider responses) stays in the server log.
      m.logger.warn('request failed', { error: err.message });
      return void reply.code(status).send({ error: 'internal error; see server logs', code: 'internal' });
    }
    void reply.code(status).send({ error: err.message, code: err.code, help: err.helpTopic });
  });

  const ctx: Ctx = {
    m,
    auth(req, action) {
      // `?token=` is only honoured for the SSE event stream (EventSource cannot send headers);
      // everywhere else it would leak credentials into logs, history and Referer headers.
      const isEventStream = req.method === 'GET' && req.url.split('?')[0] === '/api/events';
      const header = req.headers.authorization ?? (isEventStream ? (req.query as Record<string, string>).token : undefined);
      const p = req.principal ?? m.users.authenticate(header);
      if (!p) throw new HttpError(401, 'authentication required');
      req.principal = p;
      if (action) m.policy.assert(p, action);
      return p;
    },
    sse(req, reply) {
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      const closers: Array<() => void> = [];
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      // Note: listen on the response — the request emits 'close' as soon as its body is consumed.
      res.on('close', () => {
        clearInterval(ping);
        closers.forEach((f) => f());
      });
      return {
        send: (event, data) => {
          if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        },
        onClose: (fn) => closers.push(fn),
        end: () => {
          clearInterval(ping);
          res.end();
        },
      };
    },
  };

  registerCoreRoutes(app, ctx);
  registerManageRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);
  registerAutonomyRoutes(app, ctx);
  registerLlmRoutes(app, ctx);
  registerTelegramRoutes(app, ctx);

  // Static single-page app (no build step).
  //
  // Cache freshness (§2am): the SPA's ES modules import each other WITHOUT a ?v= query, so if the
  // browser were allowed to cache them heuristically it would serve a mixed stale/fresh set after a
  // Mercury update — which left the image-render path (chat.js/markdown.js/media-embed.js) broken.
  // We therefore make every served static file revalidate on each load: `Cache-Control: no-cache`
  // (store is fine, but MUST revalidate before use), a strong `ETag` + `Last-Modified` validator
  // derived cheaply from the file stat (mtimeMs + size, no read/hash of large files), and a `304 Not
  // Modified` short-circuit for conditional requests. This guarantees the browser gets fresh bytes
  // when a file changed and a cheap 304 when it did not — no per-import version query needed.
  app.get('/*', async (req, reply) => {
    const rel = normalize(decodeURIComponent(req.url.split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
    let file = join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(PUBLIC_DIR, 'index.html');
    if (!existsSync(file)) return reply.code(404).send({ error: 'web UI not found' });
    const st = statSync(file);
    const etag = `"${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`;
    const lastModified = new Date(st.mtimeMs).toUTCString();
    reply.header('cache-control', 'no-cache').header('etag', etag).header('last-modified', lastModified);
    const inm = req.headers['if-none-match'];
    const ims = req.headers['if-modified-since'];
    const notModified =
      (typeof inm === 'string' && inm.split(',').some((t) => t.trim() === etag)) ||
      (!inm && typeof ims === 'string' && !Number.isNaN(Date.parse(ims)) && Math.floor(st.mtimeMs / 1000) <= Math.floor(Date.parse(ims) / 1000));
    if (notModified) return reply.code(304).send();
    return reply.type(MIME[extname(file)] ?? 'application/octet-stream').send(readFileSync(file));
  });
  return app;
}

export async function startServer(m: Mercury, opts: { host?: string; port?: number } = {}): Promise<FastifyInstance> {
  const app = await createServer(m);
  await app.listen({ host: opts.host ?? m.config.server.host, port: opts.port ?? m.config.server.port });
  return app;
}
