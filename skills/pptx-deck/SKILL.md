---
name: pptx-deck
description: Build a valid, non-empty PowerPoint (.pptx) deck from a structured outline, with the Mercury brand theme and automatic validation. Use when the user asks for a slide deck, presentation or .pptx.
metadata:
  version: 2
  author: mercury
  tags:
    - documents
    - presentation
    - pptx
  requires:
    - python3
    - python-pptx
---
# PPTX deck

Generate a real, validated PowerPoint instead of a fragile Markdown->pptx conversion (which can emit
an empty deck when the outline is malformed).

## Procedure

1. Turn the user's request into an outline: one deck title + one entry per content slide (title + bullets, optional notes).
2. Call the `generate_pptx` tool with that outline (preferred path below).
3. Confirm the returned validation report (non-empty, expected slide count) before presenting the file.
4. If the tool is unavailable, fall back to the standalone script.

## Preferred: the `generate_pptx` tool

Call the built-in `generate_pptx` tool (toolset `data`). It takes a structured outline, populates the
title + body placeholders, applies the Mercury brand theme, and VALIDATES the file by parsing it back
(slide count + non-empty text) before returning it as an attachment.

Arguments:
- `title` (required): deck title shown on the title slide.
- `slides` (required): a JSON array of content slides, e.g.
  `[{"title": "Highlights", "bullets": ["Revenue up 20%", "Two features shipped"], "notes": "speaker notes"}]`
- `subtitle` / `author` (optional): title-slide subtitle.
- `filename` (optional): base name, default `presentation`.
- `theme` (optional): `mercury` (default, deep navy + silver), `light`, or `dark`.

The deck always has one title slide plus one slide per `slides` entry. The tool returns an error
(rather than a broken file) if the slide count or text validation fails.

## Fallback: the standalone script

If the tool is unavailable, run the bundled generator directly:

```
python3 skills/pptx-deck/gen_pptx.py spec.json out.pptx
```

`spec.json` shape:

```json
{
  "title": "Deck title",
  "subtitle": "optional subtitle",
  "theme": {"bg": "0A1733", "title": "E8EDF5", "body": "C9D2E3", "accent": "5B7BB4"},
  "slides": [
    {"title": "Slide 1", "bullets": ["point a", "point b"], "notes": "optional notes"}
  ]
}
```

The script prints a JSON validation report (`{"ok": true, "slideCount": N, "textLen": ...}`) and exits
non-zero if python-pptx is missing.

## Dependency note

Needs `python3` with `python-pptx` (`pip install python-pptx`). An image update wipes pip-installed
packages, so reinstall it if `generate_pptx` reports the package missing.

## Gotchas

- Never present a deck you did not validate. Confirm `ok: true` and that the slide count equals one title slide plus one per `slides` entry.
- A malformed/empty outline yields an empty deck — give every slide a non-empty title and at least one bullet.
- If the tool errors with the package missing, reinstall python-pptx (see above) and retry; do not hand back a broken file.
- Keep bullets short (one idea each); put longer prose in `notes`, not in a single giant bullet.
