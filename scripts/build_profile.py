#!/usr/bin/env python3
"""Draws the link buttons and the toolbox card of this profile as SVG.

The fonts (Mona Sans and Anybody, SIL Open Font Licence) are embedded, subset to the glyphs
each drawing uses, so the cards look the same on every computer. What they say lives in
data/profile.json. The animated monitor at the top is recorded by scripts/record_monitor.py.

    pip install fonttools
    python scripts/build_profile.py
"""

from __future__ import annotations

import base64
import io
import json
from pathlib import Path
from xml.sax.saxutils import escape

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
DATA = ROOT / "data"
FONTS = ROOT / "docs" / "fonts"

# The palette of the portfolio: black stage, ivory ink, one colour per chapter.
INK = "#060304"
STAGE = "#0d0809"
IVORY = "#f8e9e0"
ACCENTS = {
    "heart": "#ff5964",
    "brain": "#a8c0ff",
    "papers": "#ffc48c",
    "pulse": "#9fdf2f",
    "biosim": "#ffb0a4",
    "credits": "#f3d9cb",
}
FALLBACK_FAMILY = "Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif"


class Face:
    """A typeface that measures text with its own advance widths and embeds only the glyphs used."""

    def __init__(self, family: str, file_name: str):
        self.family = family
        self.path = FONTS / file_name
        font = TTFont(self.path, recalcTimestamp=False)
        self.units = font["head"].unitsPerEm
        self.cmap = font.getBestCmap()
        self.advances = {name: metric[0] for name, metric in font["hmtx"].metrics.items()}
        self.missing = self.cmap[ord("?")]

    def width(self, value: str, size: float, spacing: float = 0.0) -> float:
        units = sum(self.advances[self.cmap.get(ord(char), self.missing)] for char in value)
        return units * size / self.units + spacing * len(value)

    def embed(self, characters: set[str]) -> str:
        options = subset.Options()
        options.flavor = "woff"
        options.hinting = False
        options.layout_features = ["kern", "liga", "calt"]
        font = TTFont(self.path, recalcTimestamp=False)
        subsetter = subset.Subsetter(options)
        subsetter.populate(text="".join(sorted(characters | {" "})))
        subsetter.subset(font)
        buffer = io.BytesIO()
        subset.save_font(font, buffer, options)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
        return f"@font-face{{font-family:'{self.family}';src:url(data:font/woff;base64,{encoded}) format('woff')}}"


FACES = {
    "regular": Face("MonaSansRegular", "MonaSans-Regular.ttf"),
    "medium": Face("MonaSansMedium", "MonaSans-Medium.ttf"),
    "semibold": Face("MonaSansSemiBold", "MonaSans-SemiBold.ttf"),
    "title": Face("AnybodyTitle", "Anybody-Title.ttf"),
}


def measure(value: str, face: str, size: float, spacing: float = 0.0) -> float:
    return FACES[face].width(value, size, spacing)


def number(value: float) -> str:
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


class Svg:
    def __init__(self, width: float, height: float, title: str, description: str):
        self.width = width
        self.height = height
        self.title = title
        self.description = description
        self.parts: list[str] = []
        self.glyphs: dict[str, set[str]] = {}

    def text(self, x, y, value, face="regular", size=16, fill=IVORY, opacity=1.0, anchor="start", spacing=0.0):
        self.glyphs.setdefault(face, set()).update(value)
        attributes = [
            f'x="{number(x)}"',
            f'y="{number(y)}"',
            f'font-family="{FACES[face].family},{FALLBACK_FAMILY}"',
            f'font-size="{number(size)}"',
            f'fill="{fill}"',
        ]
        if opacity < 1:
            attributes.append(f'fill-opacity="{number(opacity)}"')
        if anchor != "start":
            attributes.append(f'text-anchor="{anchor}"')
        if spacing:
            attributes.append(f'letter-spacing="{number(spacing)}"')
        self.parts.append(f"<text {' '.join(attributes)}>{escape(value)}</text>")

    def add(self, markup: str) -> None:
        self.parts.append(markup)

    def write(self, path: Path) -> None:
        fonts = "".join(FACES[face].embed(chars) for face, chars in sorted(self.glyphs.items()))
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            f'width="{number(self.width)}" height="{number(self.height)}" '
            f'viewBox="0 0 {number(self.width)} {number(self.height)}" role="img" aria-labelledby="title desc">'
            f'<title id="title">{escape(self.title)}</title>'
            f'<desc id="desc">{escape(self.description)}</desc>'
            f"<style>{fonts}</style><defs></defs>\n" + "\n".join(self.parts) + "\n</svg>\n"
        )
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(svg, encoding="utf-8", newline="\n")


def label(svg: Svg, x: float, y: float, value: str, colour: str, size: float = 13) -> None:
    svg.text(x, y, value.upper(), "medium", size, colour, spacing=2.4)


def build_toolbox(profile: dict) -> Svg:
    icons = json.loads((DATA / "icons.json").read_text(encoding="utf-8"))
    width = 1200
    chip_height, row_gap, chip_gap = 38, 14, 10
    chips_left, chips_right = 300, 1152
    layout = []
    y = 40
    for group in profile["toolbox"]:
        x = chips_left
        row_y = y
        placed = []
        for name, icon in group["items"]:
            chip_width = 16 + (24 if icon else 14) + measure(name, "medium", 15) + 16
            if x + chip_width > chips_right:
                x = chips_left
                row_y += chip_height + chip_gap
            placed.append((x, row_y, chip_width, name, icon))
            x += chip_width + chip_gap
        layout.append((group, y, placed))
        y = row_y + chip_height + row_gap + 12
    height = y - 12 + 26
    svg = Svg(
        width,
        height,
        "Toolbox",
        "; ".join(f"{group['label']}: " + ", ".join(name for name, _ in group["items"]) for group in profile["toolbox"]),
    )
    svg.add(f'<rect width="{width}" height="{number(height)}" rx="28" fill="{INK}"/>')
    svg.add(
        f'<rect x="0.75" y="0.75" width="{width - 1.5}" height="{number(height - 1.5)}" rx="27.25" fill="none" '
        f'stroke="{IVORY}" stroke-opacity="0.16" stroke-width="1.5"/>'
    )
    for index, (group, group_y, placed) in enumerate(layout):
        colour = ACCENTS[group["accent"]]
        if index:
            svg.add(f'<path d="M48 {group_y - 13}H1152" stroke="{IVORY}" stroke-opacity="0.08"/>')
        svg.add(f'<circle cx="53" cy="{group_y + chip_height / 2}" r="5" fill="{colour}"/>')
        label(svg, 68, group_y + chip_height / 2 + 4.5, group["label"], colour, 12.5)
        for x, chip_y, chip_width, name, icon in placed:
            svg.add(
                f'<rect x="{number(x)}" y="{chip_y}" width="{number(chip_width)}" height="{chip_height}" rx="{chip_height / 2}" '
                f'fill="{STAGE}" stroke="{IVORY}" stroke-opacity="0.14"/>'
            )
            if icon and icon in icons:
                svg.add(
                    f'<path transform="translate({number(x + 15)} {number(chip_y + 11)}) scale(0.6667)" '
                    f'd="{icons[icon]}" fill="{IVORY}" fill-opacity="0.86"/>'
                )
                text_x = x + 15 + 24
            else:
                svg.add(f'<circle cx="{number(x + 19)}" cy="{chip_y + chip_height / 2}" r="3" fill="{colour}" fill-opacity="0.8"/>')
                text_x = x + 30
            svg.text(text_x, chip_y + 24.5, name, "medium", 15, IVORY, 0.88)
    return svg


def build_link(link: dict) -> Svg:
    height = 44
    text_width = measure(link["label"], "medium", 16)
    width = 38 + text_width + 16 + 11 + 20
    svg = Svg(width, height, link["label"], f"{link['label']}: {link['href']}")
    colour = ACCENTS[link["accent"]]
    svg.add(
        f'<rect x="0.75" y="0.75" width="{number(width - 1.5)}" height="{height - 1.5}" rx="{(height - 1.5) / 2}" '
        f'fill="{INK}" stroke="{IVORY}" stroke-opacity="0.22" stroke-width="1.5"/>'
    )
    svg.add(f'<circle cx="23" cy="22" r="5" fill="{colour}"/>')
    svg.text(38, 27.5, link["label"], "medium", 16, IVORY, 0.92)
    arrow_x = 38 + text_width + 14
    svg.add(
        f'<path d="M{number(arrow_x)} 27.5L{number(arrow_x + 9)} 18.5M{number(arrow_x + 2.5)} 18.5H{number(arrow_x + 9)}V25" '
        f'fill="none" stroke="{IVORY}" stroke-opacity="0.6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    )
    return svg


def main() -> None:
    profile = json.loads((DATA / "profile.json").read_text(encoding="utf-8"))
    build_toolbox(profile).write(ASSETS / "toolbox.svg")
    for link in profile["links"]:
        build_link(link).write(ASSETS / "links" / f"{link['id']}.svg")
    print(f"drew the toolbox and {len(profile['links'])} link buttons")


if __name__ == "__main__":
    main()
