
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
