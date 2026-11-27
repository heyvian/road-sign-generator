"""Extract the non-annotation paths from the January 2026 IA-101 source PDF."""

import json
import sys
from pathlib import Path

import fitz


def extract(drawing, origin, scale):
    def coordinates(point):
        return [round((point[0] - origin[0]) * scale, 4),
                round((point[1] - origin[1]) * scale, 4)]

    commands = []
    preceding = None
    for kind, *points in drawing["items"]:
        if kind == "re":
            rect, _ = points
            corners = [rect.tl, rect.tr, rect.br, rect.bl]
            commands.extend([[op, *coordinates(point)]
                             for op, point in zip("MLLL", corners)])
            commands.append(["Z"])
            preceding = None
            continue
        if kind not in ("l", "c"):
            raise ValueError(f"Unknown PDF drawing command: {kind}")
        start, *controls = points
        if preceding != start:
            if preceding is not None:
                commands.append(["Z"])
            commands.append(["M", *coordinates(start)])
        commands.append([kind.upper(), *(v for point in controls for v in coordinates(point))])
        preceding = controls[-1]
    if preceding is not None:
        commands.append(["Z"])
    return commands


def main():
    pdf = fitz.open(sys.argv[1])
    references = {
        "a1": (0, 0, 2438, {
            "destination": range(8, 16), "secondary": range(16, 25),
            "legend": range(27, 38), "prefix": range(27, 35),
        }),
        "a2": (1, 0, 1829, {
            "destination": range(72, 80), "direction": range(93, 98),
            "legend": range(80, 91), "prefix": range(80, 88),
        }),
        "a3": (2, 1, 1219, {
            "destination": range(92, 102), "legend": range(102, 114),
            "prefix": range(102, 110),
        }),
        "a3-compact": (2, 0, 914, {
            "destination": range(70, 80), "legend": range(80, 92),
            "prefix": range(80, 88),
        }),
    }
    result = {}
    for name, (page, panel, height, fields) in references.items():
        drawings = pdf[page].get_drawings()
        bounds = drawings[panel]["rect"]
        scale = height / bounds.height
        result[name] = {
            "width": round(bounds.width * scale),
            **{field: [extract(drawings[i], bounds.tl, scale) for i in indices]
               for field, indices in fields.items()},
        }
    drawings = pdf[0].get_drawings()
    shield = drawings[1]["rect"]
    result["shield"] = [extract(drawings[i], shield.tl, 1 / shield.height)
                        for i in (1, 2, 25, 26)]
    output = Path(__file__).resolve().parents[1] / "src" / "catalogue.json"
    output.write_text(json.dumps(result, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
