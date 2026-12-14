/**
 * generate_pptx (feature b, v5.5.0): a robust PPTX generator built on python-pptx that VALIDATES
 * its own output (slide count + non-empty text) before returning. Always-run assertions cover
 * registration, the parameter schema and the parseSlides outline validation; a describe.skipIf
 * block does a real end-to-end generation guarded by python3 + python-pptx, reading the produced
 * deck back with python-pptx to assert the slide count and that the text we asked for is present.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_TOOLS, parseSlides } from '@mercury/tools';
import type { AnyTool, ToolContext, ToolResult } from '@mercury/core';

function asResult(r: string | ToolResult): ToolResult {
  return typeof r === 'string' ? { content: r } : r;
}

function have(bin: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
function hasPythonPptx(): boolean {
  if (!have('python3')) return false;
  try {
    execFileSync('python3', ['-c', 'import pptx'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const canGenerate = hasPythonPptx();

const pptxGen = BUILTIN_TOOLS.find((t) => t.name === 'generate_pptx') as AnyTool;

function fakeCtx(sink: Array<{ name: string; buf: Buffer; mime: string }>): ToolContext {
  return {
    principal: { userId: 'u1', role: 'user' },
    platform: 'test',
    workdir: tmpdir(),
    depth: 0,
    services: {
      attachments: {
        async save(_userId: string, name: string, buf: Buffer, mime: string) {
          sink.push({ name, buf, mime });
          return { id: `att_${name}`, name, mime, kind: 'document' };
        },
      },
    },
    emit() {},
    async requestApproval() {
      return true;
    },
  } as unknown as ToolContext;
}

describe('generate_pptx tool', () => {
  it('registers generate_pptx under the data toolset as a safe tool', () => {
    expect(pptxGen).toBeTruthy();
    expect(pptxGen.toolset).toBe('data');
    expect(pptxGen.risk).toBe('safe');
  });

  it('exposes a parameter schema with title + slides required', () => {
    const p = pptxGen.parameters as { type: string; properties: Record<string, { enum?: string[] }>; required: string[] };
    expect(p.type).toBe('object');
    expect(Object.keys(p.properties)).toEqual(expect.arrayContaining(['title', 'slides', 'subtitle', 'author', 'filename', 'theme']));
    expect(p.required).toEqual(expect.arrayContaining(['title', 'slides']));
    expect(p.properties.theme.enum).toEqual(expect.arrayContaining(['mercury', 'light', 'dark']));
  });

  it('parseSlides accepts a well-formed outline', () => {
    const slides = parseSlides(JSON.stringify([{ title: 'A', bullets: ['x', 'y'] }, { title: 'B', bullets: [], notes: 'n' }]));
    expect(slides).toHaveLength(2);
    expect(slides[0]!.title).toBe('A');
    expect(slides[0]!.bullets).toEqual(['x', 'y']);
    expect(slides[1]!.notes).toBe('n');
  });

  it('parseSlides rejects non-arrays, empty arrays and empty slides', () => {
    expect(() => parseSlides('{"not":"array"}')).toThrow(/array/i);
    expect(() => parseSlides('[]')).toThrow(/at least one/i);
    expect(() => parseSlides('[{"title":"","bullets":[]}]')).toThrow(/empty/i);
  });

  it('reports an error for a malformed slides outline', async () => {
    const r = asResult(await pptxGen.execute({ title: 'T', slides: 'not json' }, fakeCtx([])));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/invalid slides/i);
  });

  (canGenerate ? it.skip : it)('degrades with an install hint when python-pptx is missing', async () => {
    const r = asResult(await pptxGen.execute({ title: 'T', slides: JSON.stringify([{ title: 'S', bullets: ['a'] }]) }, fakeCtx([])));
    expect(r.isError).toBe(true);
    expect(String(r.content)).toMatch(/python-pptx|python3/i);
  });

  describe.skipIf(!canGenerate)('real PPTX generation (requires python3 + python-pptx)', () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'pptxgen-test-'));
    });
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('generates a validated, non-empty deck with the expected slide count and text', async () => {
      const sink: Array<{ name: string; buf: Buffer; mime: string }> = [];
      const slides = [
        { title: 'Highlights', bullets: ['Revenue up 20%', 'Two features shipped'], notes: 'speaker note' },
        { title: 'Roadmap', bullets: ['v5.5.0 release', 'Model config'] },
      ];
      const r = asResult(await pptxGen.execute({ title: 'Quarterly Review', subtitle: 'by Mercury', slides: JSON.stringify(slides), filename: 'deck' }, fakeCtx(sink)));
      expect(r.isError).toBeFalsy();
      expect(sink).toHaveLength(1);
      expect(sink[0]!.mime).toMatch(/presentationml\.presentation/);
      // Validation metadata: 1 title slide + 2 content slides.
      expect((r.data as { slideCount: number }).slideCount).toBe(3);
      expect((r.data as { textLen: number }).textLen).toBeGreaterThan(0);

      // Re-parse the actual bytes with python-pptx to assert slide count + text content independently.
      const f = join(dir, 'deck.pptx');
      writeFileSync(f, sink[0]!.buf);
      expect(sink[0]!.buf.subarray(0, 2).toString()).toBe('PK'); // valid zip/OOXML
      const py = `
import json, sys
from pptx import Presentation
p = Presentation(sys.argv[1])
texts = []
for sl in p.slides:
    for sh in sl.shapes:
        if sh.has_text_frame:
            texts.append(sh.text_frame.text)
print(json.dumps({"slides": len(list(p.slides)), "text": "\\n".join(texts)}))
`;
      const out = execFileSync('python3', ['-c', py, f], { encoding: 'utf8' });
      const parsed = JSON.parse(out.trim()) as { slides: number; text: string };
      expect(parsed.slides).toBe(3);
      expect(parsed.text).toContain('Quarterly Review');
      expect(parsed.text).toContain('Highlights');
      expect(parsed.text).toContain('Revenue up 20%');
      expect(parsed.text).toContain('Roadmap');
      expect(parsed.text).toContain('v5.5.0 release');
    });

    it('fails validation (not a silent empty file) when every slide is blank', async () => {
      // A slide with only whitespace is caught by parseSlides; feed a body-less deck via minTextLen.
      const sink: Array<{ name: string; buf: Buffer; mime: string }> = [];
      const r = asResult(await pptxGen.execute({ title: 'x', slides: JSON.stringify([{ title: 'only title', bullets: [] }]), minTextLen: 100000 }, fakeCtx(sink)));
      expect(r.isError).toBe(true);
      expect(String(r.content)).toMatch(/validation failed/i);
    });
  });
});
