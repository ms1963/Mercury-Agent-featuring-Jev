#!/usr/bin/env python3
"""Build the fonts of the web interface (packages/server/public/fonts).

Every operating system draws signs, emoji and text with fonts of its own, and some lack a sign altogether.
These small fonts give the interface the same look everywhere:

  mercury-signs.woff2   the one-colour signs of the buttons, from DejaVu Sans; three are drawn here
  mercury-emoji.woff2   the coloured signs of the buttons, from Twemoji (COLR version 0: every browser)
  mercury-text*.woff2   Inter, unchanged; Apple devices use their own, very similar font instead

Usage: python3 scripts/build-ui-fonts.py <DejaVuSans.ttf> <twemoji.woff2> <folder with the Inter files>
Needs: pip install fonttools brotli. Sources and licences: packages/server/public/fonts/LICENSES.txt
"""
import shutil
import sys
from pathlib import Path

from fontTools import subset
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

OUT = Path(__file__).resolve().parent.parent / 'packages/server/public/fonts'
SIGNS = '→↳↻▶▸▾◐☰⚙⚠✎✓✔✖✗✦⟳'
DRAWN = {'⧉': 'twosquares', '⏸': 'pause', '⏹': 'stop'}
EMOJI = '⚡⛔✋🎤👍👎💬📁📎📚📝📦🔇🔊🔎🔴🖐🗂🗑🗣🛡🤖🧑🧭'


def cut(source, chars, name):
    """The font reduced to `chars`, under its own name (the licences ask for that)."""
    options = subset.Options(flavor='woff2', layout_features=[], name_IDs=[1, 2, 4, 6, 0, 13, 14], notdef_outline=True, hinting=False)
    font = TTFont(source)
    cutter = subset.Subsetter(options)
    cutter.populate(text=chars)
    cutter.subset(font)
    for record in font['name'].names:
        if record.nameID in (1, 4, 6):
            record.string = name.replace(' ', '') if record.nameID == 6 else name
    return font


def box(pen, x0, y0, x1, y1, hole=False):
    points = [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]
    if hole:
        points.reverse()
    pen.moveTo(points[0])
    for point in points[1:]:
        pen.lineTo(point)
    pen.closePath()


def draw(font):
    """Two joined squares, pause and stop: DejaVu Sans does not have them. Units: 2048 per em."""
    width, line = 1717, 130
    shapes = {'twosquares': TTGlyphPen(None), 'pause': TTGlyphPen(None), 'stop': TTGlyphPen(None)}
    pen = shapes['twosquares']
    box(pen, 180, -120, 1090, 790)  # the front square, complete
    box(pen, 180 + line, -120 + line, 1090 - line, 790 - line, hole=True)
    for bar in ((560, 1170, 1530, 1300), (1400, 260, 1530, 1170), (560, 790, 690, 1170), (1090, 260, 1400, 390)):
        box(pen, *bar)  # the part of the back square that is not covered
    box(shapes['pause'], 380, 40, 680, 1240)
    box(shapes['pause'], 1040, 40, 1340, 1240)
    box(shapes['stop'], 300, 80, 1420, 1200)
    font.setGlyphOrder(font.getGlyphOrder() + list(shapes))
    for name, pen in shapes.items():
        font['glyf'][name] = pen.glyph()
        font['hmtx'][name] = (width, 180)
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap.update({ord(char): name for char, name in DRAWN.items()})


def lighten_microphone(font):
    """Its nearly black handle would vanish on the dark theme: draw it in a grey that suits both themes."""
    palette = font['CPAL'].palettes[0]
    palette.append(type(palette[0])(blue=0x9A, green=0x8C, red=0x7C, alpha=0xFF))
    font['CPAL'].numPaletteEntries = len(palette)
    for layer in font['COLR'].ColorLayers[font.getBestCmap()[ord('🎤')]]:
        colour = palette[layer.colorID]
        if max(colour.red, colour.green, colour.blue) < 0x40:
            layer.colorID = len(palette) - 1


def main(dejavu, twemoji, inter):
    OUT.mkdir(exist_ok=True)
    signs = cut(dejavu, SIGNS, 'Mercury Signs')
    draw(signs)
    emoji = cut(twemoji, EMOJI, 'Mercury Emoji')
    lighten_microphone(emoji)
    for font, chars, file in ((signs, SIGNS + ''.join(DRAWN), 'mercury-signs.woff2'), (emoji, EMOJI, 'mercury-emoji.woff2')):
        missing = [c for c in chars if ord(c) not in font.getBestCmap()]
        assert not missing, f'{file}: no picture for {missing}'
        font.flavor = 'woff2'
        font.save(OUT / file)
    for part, file in (('latin', 'mercury-text.woff2'), ('latin-ext', 'mercury-text-ext.woff2')):
        shutil.copyfile(Path(inter) / f'inter-{part}-wght-normal.woff2', OUT / file)
    for chars, family in ((SIGNS + ''.join(DRAWN), 'signs'), (EMOJI, 'emoji')):
        print(family, 'unicode-range:', ', '.join(f'U+{ord(c):X}' for c in sorted(chars)))
    for file in sorted(OUT.glob('*.woff2')):
        print(file.name, file.stat().st_size, 'bytes')


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
