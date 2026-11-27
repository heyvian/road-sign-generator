"""Extract clean arrow artwork from Alberta's Class IX scaled drawings archive."""

import json
import sys
from pathlib import Path
from zipfile import ZipFile

import fitz

from extract_catalogue import extract


def arrow(archive, filename, include_dashes=False, reflect=False):
    with fitz.open(stream=archive.read(filename), filetype="pdf") as doc:
        drawings = doc[0].get_drawings()
    outer = next(drawing for drawing in drawings if drawing["fill"] == (0, 0, 0))
    box = outer["rect"]
    paths = extract(outer, box.tl, 1 / box.height)
    if include_dashes:
        for drawing in drawings:
            if drawing["fill"] == (1, 1, 1) and box.contains(drawing["rect"]):
                paths.extend(extract(drawing, box.tl, 1 / box.height))
    ratio = box.width / box.height
    path = [[operator, *(value if i % 2 else round(1 - value / ratio if reflect else value / ratio, 5)
                        for i, value in enumerate(points))] for operator, *points in paths]
    return {"ratio": round(ratio, 5), "path": path}


def main():
    with ZipFile(sys.argv[1]) as archive:
        result = {
            "directions": {
                "left": arrow(archive, "IX-3_hor_12x8.pdf", reflect=True)["path"],
                "up": arrow(archive, "IX-3_vert_1-line_300.pdf")["path"],
                "right": arrow(archive, "IX-3_hor_12x8.pdf")["path"],
                "down": arrow(archive, "IX-2_26x18.pdf")["path"],
                "up-left": arrow(archive, "IX-1_45deg10x10.pdf", reflect=True)["path"],
                "up-right": arrow(archive, "IX-1_45deg10x10.pdf")["path"],
            },
            "diagrams": {
                "official-split": arrow(archive, "IX-20(A1).pdf", include_dashes=True),
                "official-right": arrow(archive, "IX-20(B1).pdf", include_dashes=True),
            },
        }
    output = Path(__file__).resolve().parents[1] / "src" / "scaled-arrows.json"
    output.write_text(json.dumps(result, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
