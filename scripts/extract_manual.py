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
    regional_markers = manual[46].get_drawings()
    pull_through = manual[87].get_drawings()
    sequence = manual[91].get_drawings()
    community = manual[95].get_drawings()
    supplemental = manual[96].get_drawings()
    exit_direction = manual[89].get_drawings()

    dest = {}
    glyph_row(dest, d1, "Viking", [8, [9, 10], 11, [12, 13], 14, 15], 357.14, 35.98)
    glyph_row(dest, d1, "Two Hills", [16, 17, 18, 19, [20, 21], 22, 23, 24], 421.89, 35.98)
    glyph_row(dest, d3, "Glenmore Tr", list(range(92, 102)), 231.95, 35.98)
    glyph_row(dest, examples, "Anthony", list(range(24, 31)), 164.79, 13.34)
    glyph_row(dest, examples, "Henday Dr", list(range(31, 39)), 188.20, 13.34)
    glyph_row(dest, examples, "Bragg Creek", list(range(107, 117)), 351.32, 13.58)
    glyph_row(dest, examples, "Stoney Trail", [*range(130, 139), [139, 140], 141], 351.32, 13.58)
    glyph_row(dest, examples_font, "Calgary", list(range(38, 45)), 476.66, 15.31)
    glyph_row(dest, pull_through, "Whitemud", [26, 27, [28, 29], 30, 31, 32, 33, 34], 125.84, 14.20)
    glyph_row(dest, pull_through, "Drive", [39, 40, [41, 42], 43, 44], 151.68, 14.35)
    glyph_row(dest, supplemental, "Elk Point", [27, 28, 29, 30, 31, [32, 33], 34, 35], 619.44, 13.91)
    glyph_row(dest, supplemental, "Cold Lake", list(range(36, 44)), 643.92, 13.99)
    glyph_row(dest, sequence, "Campbell Rd", list(range(170, 180)), 549.11, 12.75)
    glyph_row(dest, community, "Leduc", list(range(54, 59)), 475.58, 16.43)
    deerfoot = [*range(69, 80), [80, 81], 82]
    glyph_row(dest, pull_through, "Deerfoot Trail", deerfoot, 318.84, 14.35)
    glyph_row(dest, community, "Red Deer", list(range(23, 30)), 512.36, 17.25)
    deerfoot_paths = [extract(pull_through[i], (0, 318.84), 1 / 14.35) for i in range(69, 83)]

    small = {}
    glyph_row(small, d1, "JUNCTION 1 km", list(range(27, 38)), 486.60, 28.68)
    glyph_row(small, d3, "500m", list(range(110, 114)), 296.68, 28.68)
    glyph_row(small, d2, "SOUTH", list(range(93, 98)), 294.40, 28.68)
    glyph_row(small, examples, "WEST", list(range(65, 69)), 133.52, 10.90)
    glyph_row(small, examples, "NORTH", list(range(39, 44)), 133.52, 10.90)
    glyph_row(small, exit_tab, "EXIT", list(range(117, 121)), 458.52, 13.62)
    glyph_row(small, exit_tab, "482", list(range(121, 124)), 461.90, 20.43)
    glyph_row(small, exit_tab, "A", [127], 461.90, 20.43)
    glyph_row(small, exit_tab, "B", [130], 461.55, 20.69)
    glyph_row(small, supplemental, "FOLLOW", list(range(44, 50)), 673.26, 10.62)
    glyph_row(small, sequence, "6.6", [57, 58, 59], 193.31, 12.67)
    glyph_row(small, sequence, "5.9", [135, 136, 137], 394.68, 12.67)
    glyph_row(small, sequence, "3.8", [192, 193, 194], 523.76, 12.67)
    glyph_row(small, community, "517", [70, 71, 72], 581.15, 14.86)
    glyph_row(small, sequence, "km", [63, 64], 167.97, 12.65)

    routes = {}
    glyph_row(routes, shield, "2", [162], 358.28, 42.44)
    glyph_row(routes, shield, "43", [173, 174], 492.63, 42.44)
    glyph_row(routes, shield, "216", [186, 187, 188], 628.41, 42.44)
    glyph_row(routes, examples, "8", [121], 319.47, 10.96)
    glyph_row(routes, examples, "201", [127, 128, 129], 319.66, 10.96)
    glyph_row(routes, regional_markers, "592", [72, 73, 74], 165.30, 41.48)
    glyph_row(routes, exit_direction, "7", [48], 204.50, 10.77)

    arrows = {}
    for name, index in [("official-split", 72), ("official-right", 143)]:
        drawing = examples[index]
        rect = drawing["rect"]
        arrows[name] = {
            "ratio": rect.width / rect.height,
            "path": extract(drawing, rect.tl, 1 / rect.height),
        }

    directional_arrows = {}
    arrow_table = manual[19].get_drawings()
    for name, index in [("left", 129), ("up", 128), ("right", 127), ("down", 126),
                        ("up-left", 122), ("up-right", 124)]:
        drawing = arrow_table[index]
        rect = drawing["rect"]
        directional_arrows[name] = [[op, *(round(value * rect.height / rect.width, 4) if i % 2 == 0 else value
                                            for i, value in enumerate(points))]
                                    for op, *points in extract(drawing, rect.tl, 1 / rect.height)]

    markers = {}
    for name, drawings, indices, colors in [
        ("wide", shield, [184, 185], ["white", "black"]),
        ("oval", regional_markers, [70, 71], ["white", "black"]),
        ("crowsnest", regional_markers, [83, 85, 84, 86], ["white", "black", "black", "white"]),
        ("trans1", shield, [120, 121], ["white", "green"]),
        ("trans16", shield, [150, 151, 152], ["white", "green", "green"]),
    ]:
        rect = drawings[indices[0]]["rect"]
        markers[name] = {
            "ratio": rect.width / rect.height,
            "art": [[color, extract(drawings[i], rect.tl, 1 / rect.height)]
                    for color, i in zip(colors, indices)],
        }

    output = Path(__file__).resolve().parents[1] / "src" / "manual.json"
    output.write_text(json.dumps({"dest": dest, "small": small, "routes": routes, "arrows": arrows,
                                  "deerfoot": deerfoot_paths, "markers": markers,
                                  "directionalArrows": directional_arrows},
                                 separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
