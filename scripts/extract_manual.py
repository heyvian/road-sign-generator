"""Extract identified sign glyphs and IX-20 paths from the September 2026 manual."""

import json
import sys
from pathlib import Path

import fitz
from extract_catalogue import extract


def glyph_row(atlas, drawings, word, indices, baseline, cap):
    keys = word.replace(" ", "")
    if len(keys) != len(indices):
        raise ValueError(word)
    for char, group in zip(keys, indices):
        group = [group] if isinstance(group, int) else group
        origin = min(drawings[i]["rect"].x0 for i in group)
        right = max(drawings[i]["rect"].x1 for i in group)
        atlas[char] = {
            "width": round((right - origin) / cap, 4),
            "path": [cmd for i in group for cmd in extract(drawings[i], (origin, baseline), 1 / cap)],
        }


def main():
    manual = fitz.open(sys.argv[1])
    ia101 = fitz.open(sys.argv[2])
    d1, d2, d3 = [page.get_drawings() for page in ia101]
    examples = manual[93].get_drawings()
    examples_font = manual[14].get_drawings()
    exit_tab = manual[85].get_drawings()
    shield = manual[45].get_drawings()

    dest = {}
    glyph_row(dest, d1, "Viking", [8, [9, 10], 11, [12, 13], 14, 15], 357.14, 35.98)
    glyph_row(dest, d1, "Two Hills", [16, 17, 18, 19, [20, 21], 22, 23, 24], 421.89, 35.98)
    glyph_row(dest, d3, "Glenmore Tr", list(range(92, 102)), 231.95, 35.98)
    glyph_row(dest, examples, "Anthony", list(range(24, 31)), 164.79, 13.34)
    glyph_row(dest, examples, "Henday Dr", list(range(31, 39)), 188.20, 13.34)
    glyph_row(dest, examples, "Bragg Creek", list(range(107, 117)), 351.32, 13.58)
    glyph_row(dest, examples, "Stoney Trail", [*range(130, 139), [139, 140], 141], 351.32, 13.58)
    glyph_row(dest, examples_font, "Calgary", list(range(38, 45)), 476.66, 15.31)

    small = {}
    glyph_row(small, d1, "JUNCTION 1 km", list(range(27, 38)), 486.60, 28.68)
    glyph_row(small, d3, "500m", list(range(110, 114)), 296.68, 28.68)
    glyph_row(small, d2, "SOUTH", list(range(93, 98)), 294.40, 28.68)
    glyph_row(small, examples, "WEST", list(range(65, 69)), 133.52, 10.90)
    glyph_row(small, examples, "NORTH", list(range(39, 44)), 133.52, 10.90)
    glyph_row(small, exit_tab, "EXIT", list(range(117, 121)), 458.52, 13.62)
    glyph_row(small, exit_tab, "236", list(range(121, 124)), 461.90, 20.43)

    routes = {}
    glyph_row(routes, shield, "2", [162], 358.28, 42.44)
    glyph_row(routes, shield, "43", [173, 174], 492.63, 42.44)
    glyph_row(routes, shield, "216", [186, 187, 188], 628.41, 42.44)
    glyph_row(routes, examples, "8", [121], 319.47, 10.96)
    glyph_row(routes, examples, "201", [127, 128, 129], 319.66, 10.96)

    arrows = {}
    for name, index in [("official-split", 72), ("official-right", 143)]:
        drawing = examples[index]
        rect = drawing["rect"]
        arrows[name] = {
            "ratio": rect.width / rect.height,
            "path": extract(drawing, rect.tl, 1 / rect.height),
        }

    output = Path(__file__).resolve().parents[1] / "src" / "manual.json"
    output.write_text(json.dumps({"dest": dest, "small": small, "routes": routes, "arrows": arrows},
                                 separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
