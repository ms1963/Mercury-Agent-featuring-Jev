/**
 * Presentation-generation tool (toolset "data"): turn a structured outline into a valid, non-empty
 * PowerPoint .pptx using python-pptx, then VALIDATE the result by parsing it back (slide count +
 * non-empty text per slide). This is the robust successor to the Markdown->pptx pandoc path in
 * documents.ts, which could silently emit an empty deck when the outline was malformed.
 *
 * python-pptx is invoked out-of-process via the host `python3`; the generator script is written to
 * a scratch dir, fed a JSON spec, and prints a JSON validation report to stdout. No npm dependency
 * is added. When python3 / python-pptx is unavailable the tool degrades with a clear install hint.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineTool, errorMessage, type AnyTool } from '@mercury/core';
import { runArgv } from '../terminal/backends.js';
import { num, params, str, strEnum } from '../util.js';

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** Brand themes: [slide background, title text, body text, accent bar]. ARGB hex without '#'. */
const THEMES: Record<string, { bg: string; title: string; body: string; accent: string }> = {
  // Mercury brand: deep navy canvas, silver text, steel-blue accents.
  mercury: { bg: '0A1733', title: 'E8EDF5', body: 'C9D2E3', accent: '5B7BB4' },
  light: { bg: 'F6F8FC', title: '0F1F44', body: '1C2740', accent: '5B7BB4' },
  dark: { bg: '0F1F44', title: 'FFFFFF', body: 'C9D2E3', accent: '7D6DFF' },
};

/**
 * Self-contained python-pptx generator. Reads a JSON spec (argv[1]), writes the .pptx (argv[2]),
 * then re-opens it and prints a JSON validation report. Builds slides by populating the title and
 * body placeholders of the standard layouts (title slide = layout 0, title+content = layout 1) and
 * applies the brand theme to the slide background, title and body text.
 */
const GEN_PY = String.raw`
import json, sys
try:
    from pptx import Presentation
    from pptx.util import Inches, Pt
    from pptx.dml.color import RGBColor
    from pptx.enum.text import PP_ALIGN
except Exception as e:  # python-pptx missing
    print(json.dumps({"ok": False, "error": "python-pptx-missing", "detail": str(e)}))
    sys.exit(3)

spec_path, out_path = sys.argv[1], sys.argv[2]
with open(spec_path, "r", encoding="utf-8") as fh:
    spec = json.load(fh)

theme = spec.get("theme") or {"bg": "0A1733", "title": "E8EDF5", "body": "C9D2E3", "accent": "5B7BB4"}
def rgb(h):
    return RGBColor.from_string(h)

prs = Presentation()
prs.slide_width = Inches(13.333)   # 16:9
prs.slide_height = Inches(7.5)

def paint_bg(slide):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = rgb(theme["bg"])

def accent_bar(slide):
    # Thin accent rule under the title area for brand polish.
    from pptx.enum.shapes import MSO_SHAPE
    bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.6), Inches(1.7), Inches(3.2), Pt(4))
    bar.fill.solid(); bar.fill.fore_color.rgb = rgb(theme["accent"])
    bar.line.fill.background()
    bar.shadow.inherit = False

def style_title(tf, size=40):
    for p in tf.paragraphs:
        for r in p.runs:
            r.font.size = Pt(size); r.font.bold = True; r.font.color.rgb = rgb(theme["title"])
        if not p.runs:
            p.font.size = Pt(size); p.font.bold = True; p.font.color.rgb = rgb(theme["title"])

def style_body(tf):
    for p in tf.paragraphs:
        for r in p.runs:
            r.font.size = Pt(20); r.font.color.rgb = rgb(theme["body"])
        if not p.runs:
            p.font.size = Pt(20); p.font.color.rgb = rgb(theme["body"])

# --- Title slide (layout 0) ---
title_slide = prs.slides.add_slide(prs.slide_layouts[0])
paint_bg(title_slide)
title_slide.shapes.title.text = spec.get("title") or "Presentation"
style_title(title_slide.shapes.title.text_frame, 48)
sub = spec.get("subtitle") or spec.get("author") or ""
if len(title_slide.placeholders) > 1:
    title_slide.placeholders[1].text = sub
    style_body(title_slide.placeholders[1].text_frame)

# --- Content slides (layout 1: title + body placeholder) ---
for s in spec.get("slides", []):
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    paint_bg(slide)
    slide.shapes.title.text = s.get("title") or "Slide"
    style_title(slide.shapes.title.text_frame, 34)
    accent_bar(slide)
    body = None
    for ph in slide.placeholders:
        if ph.placeholder_format.idx == 1:
            body = ph; break
    if body is None and len(slide.placeholders) > 1:
        body = slide.placeholders[1]
    bullets = s.get("bullets") or []
    if body is not None:
        tf = body.text_frame
        tf.clear()
        if bullets:
            for i, b in enumerate(bullets):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                p.text = str(b); p.level = 0
        else:
            tf.paragraphs[0].text = ""
        style_body(tf)
    notes = s.get("notes")
    if notes:
        slide.notes_slide.notes_text_frame.text = str(notes)

prs.save(out_path)

# --- Validate: re-open and measure ---
check = Presentation(out_path)
slides_report = []
total_text = 0
for sl in check.slides:
    txt = []
    for shp in sl.shapes:
        if shp.has_text_frame:
            txt.append(shp.text_frame.text)
    joined = "\n".join(t for t in txt if t)
    total_text += len(joined.strip())
    slides_report.append({"textLen": len(joined.strip()), "shapes": len(sl.shapes)})
report = {
    "ok": True,
    "slideCount": len(list(check.slides)),
    "textLen": total_text,
    "slides": slides_report,
}
print(json.dumps(report))
`;

interface SlideSpec {
  title?: string;
  bullets?: unknown[];
  notes?: string;
}

interface GenReport {
  ok: boolean;
  error?: string;
  detail?: string;
  slideCount?: number;
  textLen?: number;
  slides?: Array<{ textLen: number; shapes: number }>;
}

/** Parse + validate the `slides` JSON input into a clean SlideSpec[]. Throws on malformed input. */
export function parseSlides(raw: string): SlideSpec[] {
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) throw new Error('slides must be a JSON array of {title, bullets[], notes?}');
  if (parsed.length === 0) throw new Error('slides must contain at least one slide');
  return parsed.map((s, i) => {
    if (s === null || typeof s !== 'object' || Array.isArray(s)) throw new Error(`slide ${i + 1} must be an object with a title and bullets`);
    const o = s as Record<string, unknown>;
    const title = typeof o.title === 'string' ? o.title : '';
    const bullets = Array.isArray(o.bullets) ? o.bullets.map((b) => String(b)) : [];
    if (!title.trim() && bullets.length === 0) throw new Error(`slide ${i + 1} is empty: give it a title or bullets`);
    return { title: title || `Slide ${i + 1}`, bullets, notes: typeof o.notes === 'string' ? o.notes : undefined };
  });
}

export const generatePptx = defineTool<{
  title: string;
  slides: string;
  subtitle?: string;
  author?: string;
  filename?: string;
  theme?: string;
  minTextLen?: number;
}>({
  name: 'generate_pptx',
  description:
    'Generate a valid PowerPoint (.pptx) from a structured outline using python-pptx and attach it to the reply. Takes a title plus a JSON `slides` array ([{title, bullets:[...], notes?}]); populates the title + body placeholders, applies the Mercury brand theme, and VALIDATES the output by re-parsing it (slide count + non-empty text) before returning. Use this instead of document_generate(to="pptx") for reliable, non-empty decks.',
  toolset: 'data',
  risk: 'safe',
  timeoutMs: 300_000, // up to two conversions with 120 seconds each
  parameters: params(
    {
      title: str('Deck title (shown on the title slide)'),
      slides: str('JSON array of content slides: [{"title": "...", "bullets": ["...", "..."], "notes": "optional speaker notes"}]'),
      subtitle: str('Optional subtitle/author line for the title slide'),
      author: str('Optional author (used as the title-slide subtitle when subtitle is absent)'),
      filename: str('Base filename without extension (default "presentation")'),
      theme: strEnum(['mercury', 'light', 'dark'], 'Brand theme (default "mercury")'),
      minTextLen: num('Minimum total characters of slide text required for the deck to be considered valid (default 1)'),
    },
    ['title', 'slides'],
  ),
  async execute(a, ctx) {
    let slides: SlideSpec[];
    try {
      slides = parseSlides(a.slides);
    } catch (e) {
      return { content: `Invalid slides outline: ${errorMessage(e)}`, isError: true };
    }
    const base = (a.filename ?? 'presentation').replace(/[^\w.-]/g, '_') || 'presentation';
    const theme = THEMES[a.theme ?? 'mercury'] ?? THEMES.mercury;
    const dir = mkdtempSync(join(tmpdir(), 'mercury-pptx-'));
    try {
      const specPath = join(dir, 'spec.json');
      const genPath = join(dir, 'gen_pptx.py');
      const outPath = join(dir, `${base}.pptx`);
      writeFileSync(specPath, JSON.stringify({ title: a.title, subtitle: a.subtitle, author: a.author, theme, slides }));
      writeFileSync(genPath, GEN_PY);
      const r = await runArgv(['python3', genPath, specPath, outPath], { cwd: dir, timeoutMs: 120_000 });
      let report: GenReport | undefined;
      const line = r.stdout.trim().split('\n').pop() ?? '';
      try {
        report = JSON.parse(line) as GenReport;
      } catch {
        report = undefined;
      }
      if (report?.error === 'python-pptx-missing') {
        return { content: 'generate_pptx needs the python-pptx package: install it with `pip install python-pptx` (python3 must be on PATH).', isError: true };
      }
      if (r.exitCode !== 0 || !report?.ok) {
        const why = (r.stderr || r.stdout).trim() || `python3 exited ${r.exitCode}`;
        return { content: `Could not generate PPTX: ${why}`, isError: true };
      }
      // Validation gate: the deck must have the expected slide count (title + content) and real text.
      const expected = slides.length + 1;
      const minText = typeof a.minTextLen === 'number' && a.minTextLen >= 0 ? a.minTextLen : 1;
      if (report.slideCount !== expected) {
        return { content: `PPTX validation failed: expected ${expected} slides, got ${report.slideCount}.`, isError: true };
      }
      if ((report.textLen ?? 0) < minText) {
        return { content: `PPTX validation failed: generated deck has no text (textLen=${report.textLen ?? 0}).`, isError: true };
      }
      const buf = readFileSync(outPath);
      const att = await ctx.services.attachments.save(ctx.principal.userId, `${base}.pptx`, buf, PPTX_MIME);
      return {
        content: `Generated and validated PPTX ${att.id}: ${report.slideCount} slides, ${report.textLen} chars of text (${buf.length} bytes).`,
        attachments: [att],
        data: { slideCount: report.slideCount, textLen: report.textLen, theme: a.theme ?? 'mercury', slides: report.slides },
      };
    } catch (e) {
      return { content: `Could not generate PPTX: ${errorMessage(e)}`, isError: true };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

export const presentationTools: AnyTool[] = [generatePptx];
