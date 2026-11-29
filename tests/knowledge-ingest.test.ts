/**
 * Knowledge document ingestion (GAPS §2n): MemoryManager.addKnowledgeFile() size cap / MIME
 * allowlist / degradation guard / idempotency, plus the HTTP raw-body upload end-to-end.
 *
 * PDF/DOCX cases are gated on the host binaries (pdftotext / unzip) being present — on a host
 * without them the extractor degrades and the ingest MUST throw rather than store a placeholder.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasBinary } from '@mercury/core';
import { createServer } from '@mercury/server';
import { makeMercury } from './helpers.js';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'knowledge');
const fix = (f: string) => join(FIX, f);

async function errCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return '(no error thrown)';
  } catch (e) {
    return (e as { code?: string }).code ?? (e as Error).message;
  }
}

describe('knowledge document ingestion', () => {
  it('ingests a Markdown file: chunks, provenance (title/sourceId = filename) and recall', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      const r = await m.memory.addKnowledgeFile('u1', { path: fix('sample.md'), filename: 'sample.md' });
      expect(r.sourceId).toBe('sample.md');
      expect(r.title).toBe('sample.md');
      expect(r.chunks).toBeGreaterThan(0);
      expect(r.chars).toBeGreaterThan(0);
      const hits = await m.memory.searchKnowledge('u1', 'quokka marsupial Rottnest', 3);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.sourceId).toBe('sample.md');
      const sources = m.memory.knowledge.sources('u1');
      expect(sources.map((s) => s.sourceId)).toContain('sample.md');
    } finally {
      await close();
    }
  });

  it('ingests a plain-text file and honours an explicit title and uri (uri becomes sourceId)', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      const r = await m.memory.addKnowledgeFile('u1', { path: fix('sample.txt'), filename: 'sample.txt', title: 'Photosynthesis', uri: 'doc://photo' });
      expect(r.sourceId).toBe('doc://photo');
      expect(r.title).toBe('Photosynthesis');
      const hits = await m.memory.searchKnowledge('u1', 'photosynthesis chlorophyll glucose', 3);
      expect(hits.some((h) => h.sourceId === 'doc://photo')).toBe(true);
    } finally {
      await close();
    }
  });

  it('accepts inline bytes (data) and writes/cleans a temp file for extraction', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      const data = readFileSync(fix('sample.md'));
      const r = await m.memory.addKnowledgeFile('u1', { data, filename: 'inline.md' });
      expect(r.sourceId).toBe('inline.md');
      expect(r.chunks).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  it('rejects an oversized file via the maxIngestBytes cap (never reads it as knowledge)', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true, maxIngestBytes: 100 } } });
    try {
      expect(await errCode(m.memory.addKnowledgeFile('u1', { path: fix('sample.txt'), filename: 'sample.txt' }))).toBe('knowledge_too_large');
      // Byte path hits the cap too, before any extraction.
      const data = readFileSync(fix('sample.txt'));
      expect(await errCode(m.memory.addKnowledgeFile('u1', { data, filename: 'big.txt' }))).toBe('knowledge_too_large');
      expect(m.memory.knowledge.sources('u1').length).toBe(0);
    } finally {
      await close();
    }
  });

  it('rejects a non-document kind (PNG image) via the MIME allowlist', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      expect(await errCode(m.memory.addKnowledgeFile('u1', { path: fix('sample.png'), filename: 'sample.png' }))).toBe('knowledge_unsupported_type');
      expect(m.memory.knowledge.sources('u1').length).toBe(0);
    } finally {
      await close();
    }
  });

  it('is idempotent: re-ingesting the same file replaces chunks (one source, stable count)', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      const a = await m.memory.addKnowledgeFile('u1', { path: fix('sample.md'), filename: 'sample.md' });
      const b = await m.memory.addKnowledgeFile('u1', { path: fix('sample.md'), filename: 'sample.md' });
      expect(b.chunks).toBe(a.chunks);
      const sources = m.memory.knowledge.sources('u1').filter((s) => s.sourceId === 'sample.md');
      expect(sources.length).toBe(1);
      expect(sources[0]!.chunks).toBe(a.chunks);
    } finally {
      await close();
    }
  });

  it('extracts and ingests a real PDF (gated on pdftotext)', async () => {
    const present = await hasBinary('pdftotext');
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      if (present) {
        const r = await m.memory.addKnowledgeFile('u1', { path: fix('sample.pdf'), filename: 'sample.pdf' });
        expect(r.chunks).toBeGreaterThan(0);
        const hits = await m.memory.searchKnowledge('u1', 'platypus egg-laying mammal Australia', 3);
        expect(hits.some((h) => h.sourceId === 'sample.pdf')).toBe(true);
      } else {
        // No extractor binary → must fail cleanly, never ingest a degradation placeholder.
        expect(await errCode(m.memory.addKnowledgeFile('u1', { path: fix('sample.pdf'), filename: 'sample.pdf' }))).toBe('knowledge_extract_failed');
        expect(m.memory.knowledge.sources('u1').length).toBe(0);
      }
    } finally {
      await close();
    }
  });

  it('extracts and ingests a real DOCX (gated on unzip)', async () => {
    const present = await hasBinary('unzip');
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      if (present) {
        const r = await m.memory.addKnowledgeFile('u1', { path: fix('sample.docx'), filename: 'sample.docx' });
        expect(r.chunks).toBeGreaterThan(0);
        const hits = await m.memory.searchKnowledge('u1', 'narwhal toothed whale tusk', 3);
        expect(hits.some((h) => h.sourceId === 'sample.docx')).toBe(true);
      } else {
        expect(await errCode(m.memory.addKnowledgeFile('u1', { path: fix('sample.docx'), filename: 'sample.docx' }))).toBe('knowledge_extract_failed');
        expect(m.memory.knowledge.sources('u1').length).toBe(0);
      }
    } finally {
      await close();
    }
  });

  it('server-side path ingest is forbidden unless inside the configured ingestDir jail', async () => {
    const { m, close } = await makeMercury({ memory: { knowledge: { enabled: true } } });
    try {
      // No ingestDir configured → any server path is refused.
      expect(() => m.memory.resolveIngestPath(fix('sample.md'))).toThrow(/disabled/i);
    } finally {
      await close();
    }
  });
});

describe('knowledge ingest HTTP API', () => {
  let ctx: Awaited<ReturnType<typeof makeMercury>>;
  let app: FastifyInstance;
  let token = '';

  beforeAll(async () => {
    ctx = await makeMercury({ memory: { knowledge: { enabled: true } } });
    app = await createServer(ctx.m);
    token = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'root', password: 'correct-horse-battery' } })).json().token;
  });
  afterAll(async () => {
    await app.close();
    await ctx.close();
  });

  it('ingests a raw-body file upload and recalls it', async () => {
    const body = readFileSync(fix('sample.md'));
    const up = await app.inject({
      method: 'POST',
      url: '/api/memory/knowledge?ingest=file&name=upload.md&title=Uploaded',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      payload: body,
    });
    expect(up.statusCode).toBe(200);
    const r = up.json();
    expect(r.sourceId).toBe('upload.md');
    expect(r.chunks).toBeGreaterThan(0);

    const recall = await app.inject({
      method: 'GET',
      url: '/api/memory/knowledge?q=' + encodeURIComponent('quokka Rottnest marsupial'),
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recall.statusCode).toBe(200);
    const chunks = recall.json().chunks as Array<{ sourceId: string }>;
    expect(chunks.some((c) => c.sourceId === 'upload.md')).toBe(true);
  });

  it('ingests a base64 JSON upload variant', async () => {
    const base64 = readFileSync(fix('sample.txt')).toString('base64');
    const up = await app.inject({
      method: 'POST',
      url: '/api/memory/knowledge',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: { base64, filename: 'b64.txt', title: 'B64' },
    });
    expect(up.statusCode).toBe(200);
    expect(up.json().sourceId).toBe('b64.txt');
    expect(up.json().chunks).toBeGreaterThan(0);
  });

  it('rejects an empty upload', async () => {
    const up = await app.inject({
      method: 'POST',
      url: '/api/memory/knowledge?ingest=file&name=empty.md',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/markdown' },
      payload: '',
    });
    expect(up.statusCode).toBe(400);
  });
});
