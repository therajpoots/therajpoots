#!/usr/bin/env python3
"""Films the three.js project cards in docs/cards.html and writes their text underneath.

Each card is one loop of its scene, recorded by record_scene.py, with the label, title,
description and star count drawn over the bottom of every frame. What the cards say lives
in data/profile.json under "projects".

    pip install pillow
    python scripts/build_cards.py              # every card
    python scripts/build_cards.py pulse upec   # only these
"""

from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import record_scene  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
FONTS = ROOT / "docs" / "fonts"
OUT = ROOT / "assets" / "cards"
WIDTH, HEIGHT = 720, 480
FPS, FRAMES = 12, 48  # one four-second loop
INK = (6, 3, 4)
IVORY = (248, 233, 224)


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(FONTS / name), size)


TITLE = font("Anybody-Title.ttf", 35)
BODY = font("MonaSans-Regular.ttf", 20)
LABEL = font("MonaSans-Medium.ttf", 15)
CHIP = font("MonaSans-Medium.ttf", 15)
STARS = font("MonaSans-SemiBold.ttf", 17)


def hex_colour(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def spaced(draw: ImageDraw.ImageDraw, xy, text: str, face, fill, spacing: float) -> float:
    x, y = xy
    for char in text:
        draw.text((x, y), char, font=face, fill=fill, anchor="ls")
        x += face.getlength(char) + spacing
    return x


def wrap(text: str, face, width: float, lines: int) -> list[str]:
    result, line = [], ""
    for word in text.split():
        candidate = f"{line} {word}".strip()
        if face.getlength(candidate) <= width:
            line = candidate
        else:
            result.append(line)
            line = word
    result.append(line)
    if len(result) > lines:
        raise SystemExit(f"too long for {lines} lines: {text}")
    return result


def stars(repository: str | None) -> int | None:
    if not repository:
        return None
    request = urllib.request.Request(
        f"https://api.github.com/repos/therajpoots/{repository}",
        headers={"User-Agent": "therajpoots-profile", **({"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}"} if os.environ.get("GITHUB_TOKEN") else {})},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return int(json.load(response)["stargazers_count"])
    except Exception:
        return None


def overlay(project: dict) -> tuple[Image.Image, Image.Image]:
    """The text layer drawn over every frame, and the mask that rounds the corners."""
    accent = hex_colour(project["accent"])
    layer = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    pixels = layer.load()
    for y in range(HEIGHT):
        alpha = 0 if y < 250 else min(246, int(246 * ((y - 250) / 80) ** 1.4)) if y < 330 else 246
        for x in range(WIDTH):
            pixels[x, y] = (*INK, alpha)
    marks = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(marks)

    draw.ellipse((30, 342, 40, 352), fill=accent)
    spaced(draw, (50, 352), project["kind"].upper(), LABEL, accent, 2.2)
    chip = project.get("chip")
    if chip:
        chip_width = CHIP.getlength(chip) + 26
        left = WIDTH - 30 - chip_width
        draw.rounded_rectangle((left, 333, WIDTH - 30, 359), radius=13, fill=(*accent, 26), outline=(*accent, 140), width=1)
        draw.text((left + 13, 351), chip, font=CHIP, fill=accent, anchor="ls")

    draw.text((28, 396), project["title"], font=TITLE, fill=IVORY, anchor="ls")
    count = stars(project.get("repo")) if not project.get("private") else None
    if project.get("private"):
        draw.text((WIDTH - 30, 394), project.get("note", "private"), font=CHIP, fill=(*IVORY, 130), anchor="rs")
    elif count:
        text = str(count)
        right = WIDTH - 30
        draw.text((right, 394), text, font=STARS, fill=(*IVORY, 210), anchor="rs")
        cx = right - STARS.getlength(text) - 14
        import math

        points = []
        for k in range(10):
            radius = 8 if k % 2 == 0 else 3.4
            angle = -math.pi / 2 + k * math.pi / 5
            points.append((cx + radius * math.cos(angle), 388 + radius * math.sin(angle)))
        draw.polygon(points, fill=accent)

    for index, line in enumerate(wrap(project["text"], BODY, WIDTH - 60, 2)):
        draw.text((30, 428 + index * 25), line, font=BODY, fill=(*IVORY, 205), anchor="ls")

    draw.rounded_rectangle((0.5, 0.5, WIDTH - 1.5, HEIGHT - 1.5), radius=22, outline=(*IVORY, 40), width=2)
    # Drawing replaces pixels; compositing keeps the dark band under the text and chips.
    layer = Image.alpha_composite(layer, marks)
    mask = Image.new("L", (WIDTH, HEIGHT), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, WIDTH - 1, HEIGHT - 1), radius=22, fill=255)
    return layer, mask


def build(project: dict) -> Path:
    frames = record_scene.render(FRAMES, FPS, 0.0, WIDTH, HEIGHT, 400, f"&card={project['id']}", "cards.html")
    layer, mask = overlay(project)
    cards = []
    for frame in frames:
        card = frame.convert("RGBA")
        card.alpha_composite(layer)
        card.putalpha(mask)
        cards.append(card)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{project['id']}.webp"
    cards[0].save(path, save_all=True, append_images=cards[1:], duration=round(1000 / FPS), loop=0, quality=70, method=4)
    return path


def main() -> None:
    profile = json.loads((ROOT / "data" / "profile.json").read_text(encoding="utf-8"))
    wanted = set(sys.argv[1:])
    for project in profile["projects"]:
        if wanted and project["id"] not in wanted:
            continue
        path = build(project)
        print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
