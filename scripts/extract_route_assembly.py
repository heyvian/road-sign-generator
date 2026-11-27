"""Extract the standard-size Class IB sign faces from the scaled drawings ZIP."""

import json
import sys
from pathlib import Path
from zipfile import ZipFile

import fitz

from extract_catalogue import extract


def plaque(archive, code, suffix="STANDARD-SIZE", omit=(), reflect=False):
    with fitz.open(stream=archive.read(f"PDF/{code}-{suffix}.pdf"), filetype="pdf") as pdf:
        page = pdf[0]
        box = page.rect
        drawings = page.get_drawings()
    cut = next(drawing for drawing in drawings if drawing["type"] == "s")
    ratio = box.width / box.height

    def normalize(drawing):
        return [[op, *(value if i % 2 else round(1 - value / ratio if reflect else value / ratio, 5)
                       for i, value in enumerate(points))]
                for op, *points in extract(drawing, box.tl, 1 / box.height)]

    layers = []
    for index, drawing in enumerate(drawings):
        fill = drawing["fill"]
        if fill is None or index in omit:
            continue
        if fill == (1, 1, 1) and drawing["rect"].width > box.width * .995:
            continue
        material = {(0, 0, 0): "black", (1, 1, 1): "white"}.get(fill, "green")
        layers.append([material, normalize(drawing)])
    return {
        "code": code,
        "width": round(box.width * 25.4 / 72),
        "height": round(box.height * 25.4 / 72),
        "outline": normalize(cut),
        "layers": layers,
    }


def main():
    with ZipFile(sys.argv[1]) as archive:
        markers = {
            "trans1": plaque(archive, "IB-1(A1)"),
            "trans16": plaque(archive, "IB-1(A2)"),
            "oval": plaque(archive, "IB-100(A)", omit=(6, 7, 8)),
            "shield": plaque(archive, "IB-2(A)", "STANDARD-SIZE-1or2char", omit=(6,)),
            "wide": plaque(archive, "IB-2(A)", "STANDARD-SIZE-3char", omit=(2, 3, 4)),
            "crowsnest": plaque(archive, "IB-105(A)"),
        }
        directions = {
            "white": {name: plaque(archive, f"IB-50-T({variant})") for name, variant in
                      zip(("NORTH", "SOUTH", "EAST", "WEST"), "ABCD")},
            "green": {name: plaque(archive, f"IB-50-T({variant})") for name, variant in
                      zip(("EAST", "WEST"), "EF")},
        }
        arrows = {
            color: {name: plaque(archive, f"IB-60-T({variant})", reflect=name == "left")
                    for name, variant in zip(("up", "left", "right", "up-left", "up-right"), variants)}
            for color, variants in (("white", ("A", "B-C", "B-C", "D", "E")),
                                    ("green", ("J", "K-L", "K-L", "M", "N")))
        }
    result = {"markers": markers, "directions": directions, "arrows": arrows}
    output = Path(__file__).resolve().parents[1] / "src" / "route-assembly.json"
    output.write_text(json.dumps(result, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
