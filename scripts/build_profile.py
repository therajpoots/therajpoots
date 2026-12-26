#!/usr/bin/env python3
"""Draws the cards of this GitHub profile and refreshes its list of papers.

Everything comes from public sources:

* Citations, h-index and the papers are read from the portfolio repository, whose own
  workflow asks Google Scholar and Crossref twice a day.
* Stars and release versions come from the GitHub API and PyPI.

When a source cannot be reached, the last numbers in data/metrics.json are kept, so a failed
request never breaks the profile. The output is deterministic: on the same numbers it writes
the same bytes, so the workflow only commits when something really changed.

    pip install fonttools
    python scripts/build_profile.py            # fetch the numbers, then draw
    python scripts/build_profile.py --offline  # draw from data/metrics.json only

What the cards say lives in data/profile.json.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
import re
import sys
import urllib.request
from pathlib import Path
from xml.sax.saxutils import escape

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
DATA = ROOT / "data"
README = ROOT / "README.md"

OWNER = "therajpoots"
PORTFOLIO_RAW = "https://raw.githubusercontent.com/therajpoots/PortfolioWebsite-Talha-khalid"

# The palette of the portfolio (src/styles/tokens.css): black stage, ivory ink, one colour per chapter.
INK = "#060304"
STAGE = "#0d0809"
IVORY = "#f8e9e0"
ACCENTS = {
    "heart": "#ff5964",
    "brain": "#a8c0ff",
    "papers": "#ffc48c",
    "pulse": "#9fdf2f",
    "biosim": "#ffb0a4",
    "workshop": "#ff8f73",
    "credits": "#f3d9cb",
}
LANGUAGE_COLOURS = {
    "Python": "#3572A5",
    "Rust": "#dea584",
    "Kotlin": "#A97BFF",
    "TypeScript": "#3178c6",
    "JavaScript": "#f1e05a",
}
FALLBACK_FAMILY = "Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif"


# --------------------------------------------------------------------------------------- fonts


class Face:
    """A typeface that measures text with its own advance widths and embeds only the glyphs used."""

    def __init__(self, family: str, file_name: str):
        self.family = family
        self.path = ASSETS / "fonts" / file_name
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
        return (
            f"@font-face{{font-family:'{self.family}';"
            f"src:url(data:font/woff;base64,{encoded}) format('woff')}}"
        )


FACES = {
    "regular": Face("MonaSansRegular", "MonaSans-Regular.ttf"),
    "medium": Face("MonaSansMedium", "MonaSans-Medium.ttf"),
    "semibold": Face("MonaSansSemiBold", "MonaSans-SemiBold.ttf"),
    "title": Face("AnybodyTitle", "Anybody-Title.ttf"),
}


def measure(value: str, face: str, size: float, spacing: float = 0.0) -> float:
    return FACES[face].width(value, size, spacing)


def wrap(value: str, face: str, size: float, width: float, max_lines: int) -> list[str]:
    lines: list[str] = []
    line = ""
    for word in value.split():
        candidate = f"{line} {word}".strip()
        if measure(candidate, face, size) <= width:
            line = candidate
        else:
            if line:
                lines.append(line)
            line = word
    if line:
        lines.append(line)
    if len(lines) > max_lines:
        raise ValueError(f"needs {len(lines)} lines where {max_lines} fit: {value!r}")
    return lines


def fit(value: str, face: str, size: float, width: float) -> str:
    """Shortens a line with an ellipsis until it fits."""
    if measure(value, face, size) <= width:
        return value
    while value and measure(value + "…", face, size) > width:
        value = value[:-1]
    return value.rstrip(" ,:;·-") + "…"


def largest_size(value: str, face: str, width: float, start: float, smallest: float) -> float:
    size = start
    while size > smallest and measure(value, face, size) > width:
        size -= 0.5
    return size


# ----------------------------------------------------------------------------------------- svg


def number(value: float) -> str:
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def path_data(points: list[tuple[float, float]]) -> str:
    first, *rest = points
    return f"M{number(first[0])} {number(first[1])}" + "".join(
        f"L{number(x)} {number(y)}" for x, y in rest
    )


class Svg:
    def __init__(self, width: float, height: float, title: str, description: str):
        self.width = width
        self.height = height
        self.title = title
        self.description = description
        self.defs: list[str] = []
        self.parts: list[str] = []
        self.glyphs: dict[str, set[str]] = {}

    def text(
        self,
        x: float,
        y: float,
        value: str,
        face: str = "regular",
        size: float = 16,
        fill: str = IVORY,
        opacity: float = 1.0,
        anchor: str = "start",
        spacing: float = 0.0,
        extra: str = "",
    ) -> None:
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
        if extra:
            attributes.append(extra)
        self.parts.append(f"<text {' '.join(attributes)}>{escape(value)}</text>")

    def add(self, markup: str) -> None:
        self.parts.append(markup)

    def define(self, markup: str) -> None:
        self.defs.append(markup)

    def render(self) -> str:
        fonts = "".join(FACES[face].embed(chars) for face, chars in sorted(self.glyphs.items()))
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            f'width="{number(self.width)}" height="{number(self.height)}" '
            f'viewBox="0 0 {number(self.width)} {number(self.height)}" role="img" aria-labelledby="title desc">'
            f'<title id="title">{escape(self.title)}</title>'
            f'<desc id="desc">{escape(self.description)}</desc>'
            f"<style>{fonts}</style>"
            f"<defs>{''.join(self.defs)}</defs>\n"
            + "\n".join(self.parts)
            + "\n</svg>\n"
        )

    def write(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(self.render(), encoding="utf-8", newline="\n")


def frame(svg: Svg, radius: float = 22) -> None:
    """The black stage with its hairline edge."""
    svg.add(f'<rect width="{number(svg.width)}" height="{number(svg.height)}" rx="{number(radius)}" fill="{INK}"/>')
    svg.add(
        f'<rect x="0.75" y="0.75" width="{number(svg.width - 1.5)}" height="{number(svg.height - 1.5)}" '
        f'rx="{number(radius - 0.75)}" fill="none" stroke="{IVORY}" stroke-opacity="0.16" stroke-width="1.5"/>'
    )


def label(svg: Svg, x: float, y: float, value: str, colour: str, size: float = 13, anchor: str = "start") -> None:
    svg.text(x, y, value.upper(), "medium", size, colour, anchor=anchor, spacing=2.4)


def heart_path(x: float, y: float, scale: float = 1.0) -> str:
    return (
        f'<path transform="translate({number(x)} {number(y)}) scale({number(scale)})" '
        'd="M8 14C8 14 0 9.2 0 4.3C0 1.9 1.9 0 4.2 0C5.8 0 7.2 0.9 8 2.2C8.8 0.9 10.2 0 11.8 0'
        'C14.1 0 16 1.9 16 4.3C16 9.2 8 14 8 14Z"'
    )


def star_points(cx: float, cy: float, outer: float, inner: float) -> str:
    points = []
    for index in range(10):
        radius = outer if index % 2 == 0 else inner
        angle = -math.pi / 2 + index * math.pi / 5
        points.append(f"{number(cx + radius * math.cos(angle))},{number(cy + radius * math.sin(angle))}")
    return " ".join(points)


# ----------------------------------------------------------------------------------- waveforms


def simplify(points: list[tuple[float, float]], tolerance: float) -> list[tuple[float, float]]:
    """Ramer-Douglas-Peucker: drops the points that lie within `tolerance` of a straight line."""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (x1, y1), (x2, y2) = points[first], points[last]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy) or 1.0
        worst, worst_index = 0.0, -1
        for index in range(first + 1, last):
            x0, y0 = points[index]
            distance = abs(dy * x0 - dx * y0 + x2 * y1 - y2 * x1) / norm
            if distance > worst:
                worst, worst_index = distance, index
        if worst_index > 0 and worst > tolerance:
            keep[worst_index] = True
            stack.append((first, worst_index))
            stack.append((worst_index, last))
    return [point for point, kept in zip(points, keep) if kept]


# Lead II as a sum of Gaussian waves, after McSharry et al. (2003):
# amplitude in mV, centre and width as fractions of one beat.
ECG_WAVES = [
    (0.13, 0.20, 0.030),  # P
    (-0.11, 0.352, 0.010),  # Q
    (1.00, 0.380, 0.012),  # R
    (-0.25, 0.408, 0.012),  # S
    (0.31, 0.640, 0.050),  # T
]


def ecg_value(phase: float) -> float:
    return sum(
        amplitude * math.exp(-((phase - centre) ** 2) / (2 * width**2))
        for amplitude, centre, width in ECG_WAVES
    )


def ecg_strip(x_start: float, periods: list[float], baseline: float, gain: float):
    """Points of a strip of beats, and the x of every R peak."""
    beats = []
    x = x_start
    for period in periods:
        beats.append((x, period))
        x += period
    x_end = x
    points = []
    steps = int((x_end - x_start) / 0.5)
    for step in range(steps + 1):
        px = x_start + step * 0.5
        value = 0.0
        for beat_x, period in beats:
            phase = (px - beat_x) / period
            if -0.3 < phase < 1.3:
                value += ecg_value(phase)
        points.append((px, baseline - gain * value))
    peaks = [beat_x + 0.38 * period for beat_x, period in beats]
    return simplify(points, 0.1), peaks, x_end


def ppg_value(phase: float) -> float:
    fraction = phase % 1.0
    return math.exp(-(((fraction - 0.22) / 0.10) ** 2)) + 0.38 * math.exp(-(((fraction - 0.52) / 0.11) ** 2))


def polyline(points, colour: str, opacity: float = 1.0, width: float = 1.6) -> str:
    return (
        f'<path d="{path_data(points)}" fill="none" stroke="{colour}" stroke-opacity="{number(opacity)}" '
        f'stroke-width="{number(width)}" stroke-linecap="round" stroke-linejoin="round"/>'
    )


# ------------------------------------------------------------------------------- project glyphs
# A small drawing in the top-right corner of each card. All of them are deterministic.


def glyph_signals(x: float, y: float, w: float, h: float, colour: str) -> str:
    """Biosim: the front line is clean, every line behind it is worse off."""
    parts = []
    for layer, (noise, opacity) in enumerate([(1.0, 0.32), (0.5, 0.58), (0.0, 1.0)]):
        lift = (2 - layer) * 13
        points = []
        for i in range(0, int(w) + 1, 2):
            phase = i / 30.0
            jitter = noise * (0.2 * math.sin(i * 1.9 + layer * 2.1) + 0.14 * math.sin(i * 0.53 + layer))
            drift = noise * 0.25 * math.sin(i / 21.0 + layer)
            value = ppg_value(phase) + jitter + drift
            points.append((x + i, y + h - 2 - lift - value * 11))
        parts.append(polyline(points, colour, opacity, 1.5))
    return "".join(parts)


def glyph_bars(x: float, y: float, w: float, h: float, colour: str) -> str:
    """Pulse: the load of a graphics card, second by second."""
    loads = [0.22, 0.3, 0.26, 0.48, 0.71, 0.9, 0.96, 0.93, 0.97, 0.88, 0.95, 0.99, 0.62, 0.4, 0.83, 0.97]
    bar = w / len(loads)
    parts = []
    for index, load in enumerate(loads):
        height = max(2.0, load * h)
        opacity = 1.0 if index == len(loads) - 1 else 0.35 + 0.5 * load
        parts.append(
            f'<rect x="{number(x + index * bar + 1)}" y="{number(y + h - height)}" width="{number(bar - 2.6)}" '
            f'height="{number(height)}" rx="1.2" fill="{colour}" fill-opacity="{number(opacity)}"/>'
        )
    return "".join(parts)


def glyph_heart_sounds(x: float, y: float, w: float, h: float, colour: str) -> str:
    """UPEC: one beat of ECG above the two heart sounds it causes."""
    points = []
    for i in range(0, int(w) * 2 + 1):
        px = i / 2
        points.append((x + px, y + h * 0.55 - ecg_value(px / w) * h * 0.5))
    parts = [polyline(simplify(points, 0.1), colour, 1.0, 1.6)]
    sounds = []
    for i in range(0, int(w) * 2 + 1):
        px = i / 2
        phase = px / w
        envelope = math.exp(-(((phase - 0.44) / 0.035) ** 2)) + 0.7 * math.exp(-(((phase - 0.74) / 0.03) ** 2))
        sounds.append((x + px, y + h - 4 - envelope * math.sin(px * 2.6) * 5))
    parts.append(polyline(simplify(sounds, 0.1), colour, 0.5, 1.1))
    return "".join(parts)


def glyph_eeg(x: float, y: float, w: float, h: float, colour: str) -> str:
    """Stroke rehabilitation: imagining a movement quiets the mu rhythm (desynchronisation)."""
    points = []
    for i in range(0, int(w) * 2 + 1):
        px = i / 2
        phase = px / w
        envelope = 1.0 - 0.78 * math.exp(-(((phase - 0.58) / 0.16) ** 2))
        value = envelope * (math.sin(px * 0.62) + 0.25 * math.sin(px * 1.7 + 0.6))
        points.append((x + px, y + h / 2 - value * h * 0.36))
    marker = x + 0.38 * w
    return (
        polyline(simplify(points, 0.1), colour, 1.0, 1.5)
        + f'<path d="M{number(marker)} {number(y)}V{number(y + h)}" stroke="{colour}" stroke-opacity="0.45" '
        'stroke-width="1" stroke-dasharray="2 3"/>'
    )


def glyph_debate(x: float, y: float, w: float, h: float, colour: str) -> str:
    """MedArgue: three agents argue, one ranked list survives."""
    agents = [(x + 8, y + 8), (x + 8, y + h / 2), (x + 8, y + h - 8)]
    hub = (x + 46, y + h / 2)
    parts = []
    for ax, ay in agents:
        parts.append(
            f'<path d="M{number(ax)} {number(ay)}L{number(hub[0])} {number(hub[1])}" stroke="{colour}" '
            'stroke-opacity="0.45" stroke-width="1.2"/>'
        )
    for ax, ay in agents:
        parts.append(f'<circle cx="{number(ax)}" cy="{number(ay)}" r="5" fill="{INK}" stroke="{colour}" stroke-width="1.5"/>')
    parts.append(f'<circle cx="{number(hub[0])}" cy="{number(hub[1])}" r="6.5" fill="{colour}"/>')
    for rank, share in enumerate([1.0, 0.68, 0.42]):
        bar_y = y + 6 + rank * (h - 12) / 2 - 3
        parts.append(
            f'<rect x="{number(x + 66)}" y="{number(bar_y)}" width="{number((w - 66) * share)}" height="6" rx="3" '
            f'fill="{colour}" fill-opacity="{number(1.0 - rank * 0.28)}"/>'
        )
    return "".join(parts)


def glyph_scan(x: float, y: float, w: float, h: float, colour: str) -> str:
    """Glioma MRI: an axial slice, the tumour outlined, and the crosshair on it."""
    cx, cy = x + w - h / 2 - 4, y + h / 2
    radius = h / 2 - 2
    tumour_x, tumour_y = cx + radius * 0.32, cy - radius * 0.22
    return (
        f'<ellipse cx="{number(cx)}" cy="{number(cy)}" rx="{number(radius * 0.86)}" ry="{number(radius)}" fill="none" '
        f'stroke="{colour}" stroke-opacity="0.55" stroke-width="1.4"/>'
        f'<ellipse cx="{number(cx)}" cy="{number(cy)}" rx="{number(radius * 0.62)}" ry="{number(radius * 0.76)}" fill="none" '
        f'stroke="{colour}" stroke-opacity="0.25" stroke-width="1.1"/>'
        f'<path d="M{number(cx)} {number(cy - radius * 0.76)}V{number(cy + radius * 0.76)}" stroke="{colour}" stroke-opacity="0.25" stroke-width="1"/>'
        f'<circle cx="{number(tumour_x)}" cy="{number(tumour_y)}" r="{number(radius * 0.2)}" fill="{colour}"/>'
        f'<circle cx="{number(tumour_x)}" cy="{number(tumour_y)}" r="{number(radius * 0.34)}" fill="none" stroke="{colour}" stroke-width="1.1" stroke-dasharray="2.2 2.2"/>'
        f'<path d="M{number(cx - radius - 30)} {number(tumour_y)}H{number(tumour_x - radius * 0.45)}" stroke="{colour}" stroke-opacity="0.6" stroke-width="1"/>'
        f'<circle cx="{number(cx - radius - 30)}" cy="{number(tumour_y)}" r="2" fill="{colour}" fill-opacity="0.6"/>'
    )


GLYPHS = {
    "signals": glyph_signals,
    "bars": glyph_bars,
    "heart-sounds": glyph_heart_sounds,
    "eeg": glyph_eeg,
    "debate": glyph_debate,
    "scan": glyph_scan,
}


# ------------------------------------------------------------------------------------- numbers


def fetch_json(url: str):
    headers = {"User-Agent": f"{OWNER}-profile", "Accept": "application/json"}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def gather(previous: dict, profile: dict) -> dict:
    """Fresh numbers where a source answers, the previous ones where it does not."""
    metrics = json.loads(json.dumps(previous))

    def attempt(name, action):
        try:
            action()
        except Exception as error:  # a source being down is not a reason to stop
            print(f"kept the previous {name}: {error}", file=sys.stderr)

    def scholar():
        try:
            data = fetch_json(f"{PORTFOLIO_RAW}/data/scholar.json")
        except Exception:
            data = fetch_json(f"{PORTFOLIO_RAW}/main/src/scholar.json")
        metrics["citations"] = int(data["citations"])
        metrics["h"] = int(data["h"])
        metrics["i10"] = int(data["i10"])
        metrics["years"] = {str(year): int(count) for year, count in sorted(data.get("years", {}).items())}
        metrics["scholarCited"] = {doi: int(count) for doi, count in sorted(data.get("cited", {}).items())}

    def papers():
        data = fetch_json(f"{PORTFOLIO_RAW}/main/src/papers.json")
        metrics["papers"] = [
            {
                "doi": paper["doi"],
                "title": paper["title"],
                "authors": paper.get("authors", []),
                "journal": paper.get("journal", ""),
                "year": int(paper.get("year") or 0),
                "proceedings": bool(paper.get("proceedings")),
                "cited": int(paper.get("cited") or 0),
            }
            for paper in data
        ]

    def journals():
        data = fetch_json(f"{PORTFOLIO_RAW}/main/src/journals.json")
        metrics["factorRelease"] = data.get("release", "")
        metrics["factors"] = dict(sorted(data.get("factors", {}).items()))

    def stars():
        counts = dict(metrics.get("stars", {}))
        for project in profile["projects"]:
            repository = project.get("repo")
            if repository and not project.get("private"):
                counts[repository] = int(fetch_json(f"https://api.github.com/repos/{OWNER}/{repository}")["stargazers_count"])
        metrics["stars"] = dict(sorted(counts.items()))

    def versions():
        found = dict(metrics.get("versions", {}))
        release = fetch_json(f"https://api.github.com/repos/{OWNER}/pulse-system-monitor/releases/latest")
        found["pulse"] = release["tag_name"].lstrip("v")
        found["biosim"] = fetch_json("https://pypi.org/pypi/biosignal-simulator/json")["info"]["version"]
        metrics["versions"] = dict(sorted(found.items()))

    for name, action in [
        ("Scholar numbers", scholar),
        ("papers", papers),
        ("impact factors", journals),
        ("stars", stars),
        ("versions", versions),
    ]:
        attempt(name, action)
    return metrics


def cited(metrics: dict, paper: dict) -> int:
    return int(metrics.get("scholarCited", {}).get(paper["doi"], paper.get("cited", 0)))


def fill_template(value: str, metrics: dict) -> str:
    return re.sub(r"\{(\w+)\}", lambda match: str(metrics.get("versions", {}).get(match.group(1), "")), value)


# -------------------------------------------------------------------------------------- header


def build_header(profile: dict, metrics: dict) -> Svg:
    width, height = 1200, 380
    papers = metrics.get("papers", [])
    first_year = min((paper["year"] for paper in papers if paper["year"]), default=None)
    svg = Svg(
        width,
        height,
        f"{profile['name']}, biomedical engineer",
        f"A patient monitor sweeps an ECG trace. Beside it: {metrics['citations']} citations, "
        f"an h-index of {metrics['h']} and {len(papers)} papers.",
    )
    heart, papers_colour, brain, pulse = (ACCENTS[key] for key in ("heart", "papers", "brain", "pulse"))

    svg.define(
        '<radialGradient id="glow" cx="0.32" cy="0.8" r="0.62">'
        f'<stop offset="0" stop-color="{heart}" stop-opacity="0.13"/>'
        f'<stop offset="1" stop-color="{heart}" stop-opacity="0"/></radialGradient>'
    )
    svg.add(f'<rect width="{width}" height="{height}" rx="28" fill="{INK}"/>')
    svg.add(f'<rect width="{width}" height="{height}" rx="28" fill="url(#glow)"/>')
    svg.add(
        f'<rect x="0.75" y="0.75" width="{width - 1.5}" height="{height - 1.5}" rx="27.25" fill="none" '
        f'stroke="{IVORY}" stroke-opacity="0.16" stroke-width="1.5"/>'
    )

    # The strip: one loop holds a whole number of beats, so the sweep runs on without a seam.
    strip_left, strip_top, strip_right, strip_bottom = 48, 206, 856, 352
    trace_start = 104
    periods = [150, 146, 152, 148, 148]
    heart_rate = 72
    trace, peaks, trace_end = ecg_strip(trace_start, periods, baseline=318, gain=80)
    length = trace_end - trace_start
    seconds_per_beat = 60 / heart_rate
    duration = len(periods) * seconds_per_beat
    tail = 300

    # Top bar
    svg.add(heart_path(48, 33) + f' fill="{heart}" fill-opacity="0.35">' + heart_blink(peaks, trace_start, length, duration) + "</path>")
    svg.text(74, 46, f"HR {heart_rate}", "semibold", 13, heart, spacing=2.4)
    label(svg, 74 + measure(f"HR {heart_rate}", "semibold", 13, 2.4) + 18, 46, "Lead II · 25 mm/s · 10 mm/mV", IVORY)
    svg.parts[-1] = svg.parts[-1].replace(f'fill="{IVORY}"', f'fill="{IVORY}" fill-opacity="0.55"', 1)
    label(svg, 1152, 46, profile["place"], IVORY, anchor="end")
    svg.parts[-1] = svg.parts[-1].replace(f'fill="{IVORY}"', f'fill="{IVORY}" fill-opacity="0.55"', 1)
    svg.add(f'<path d="M48 66H1152" stroke="{IVORY}" stroke-opacity="0.12"/>')

    # Name and line
    name_size = largest_size(profile["name"], "title", strip_right - strip_left, 64, 40)
    svg.text(46, 140, profile["name"], "title", name_size, IVORY)
    tagline_size = largest_size(profile["tagline"], "regular", strip_right - strip_left, 22, 16)
    svg.text(48, 180, profile["tagline"], "regular", tagline_size, IVORY, 0.72)

    # The strip itself: ECG paper, calibration pulse, the faint trace and the sweeping one.
    svg.define(
        '<pattern id="fine" width="10" height="10" patternUnits="userSpaceOnUse">'
        f'<path d="M10 0H0V10" fill="none" stroke="{heart}" stroke-opacity="0.07"/></pattern>'
        '<pattern id="coarse" width="50" height="50" patternUnits="userSpaceOnUse" x="4" y="18">'
        f'<path d="M50 0H0V50" fill="none" stroke="{heart}" stroke-opacity="0.16"/></pattern>'
        f'<clipPath id="strip"><rect x="{strip_left}" y="{strip_top}" width="{strip_right - strip_left}" '
        f'height="{strip_bottom - strip_top}" rx="14"/></clipPath>'
        f'<path id="ecg" d="{path_data(trace)}"/>'
        '<linearGradient id="tail"><stop offset="0" stop-color="#fff" stop-opacity="0"/>'
        '<stop offset="0.82" stop-color="#fff" stop-opacity="0.7"/><stop offset="1" stop-color="#fff"/></linearGradient>'
        '<filter id="bloom" x="-10%" y="-40%" width="120%" height="180%">'
        '<feGaussianBlur stdDeviation="3.2" result="blur"/>'
        '<feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'
        '<radialGradient id="spark"><stop offset="0" stop-color="#fff"/>'
        f'<stop offset="0.35" stop-color="{heart}" stop-opacity="0.9"/>'
        f'<stop offset="1" stop-color="{heart}" stop-opacity="0"/></radialGradient>'
    )
    svg.add(f'<g clip-path="url(#strip)">')
    svg.add(f'<rect x="{strip_left}" y="{strip_top}" width="{strip_right - strip_left}" height="{strip_bottom - strip_top}" fill="{STAGE}"/>')
    svg.add(f'<rect x="{strip_left}" y="{strip_top}" width="{strip_right - strip_left}" height="{strip_bottom - strip_top}" fill="url(#fine)"/>')
    svg.add(f'<rect x="{strip_left}" y="{strip_top}" width="{strip_right - strip_left}" height="{strip_bottom - strip_top}" fill="url(#coarse)"/>')
    svg.add("</g>")
    svg.add(
        f'<rect x="{strip_left + 0.5}" y="{strip_top + 0.5}" width="{strip_right - strip_left - 1}" '
        f'height="{strip_bottom - strip_top - 1}" rx="13.5" fill="none" stroke="{IVORY}" stroke-opacity="0.1"/>'
    )
    svg.text(62, strip_top + 24, "II", "semibold", 14, heart)
    svg.add(
        f'<path d="M{strip_left + 4} 318H64V238H89V318H{trace_start}" fill="none" stroke="{IVORY}" '
        'stroke-opacity="0.5" stroke-width="2" stroke-linejoin="round"/>'
    )
    svg.add(
        f'<use href="#ecg" xlink:href="#ecg" fill="none" stroke="{heart}" stroke-opacity="0.3" '
        'stroke-width="2" stroke-linejoin="round"/>'
    )
    mask_from = trace_start - tail
    svg.define(
        f'<mask id="sweep" maskUnits="userSpaceOnUse" x="{strip_left}" y="{strip_top - 20}" '
        f'width="{strip_right - strip_left + 20}" height="{strip_bottom - strip_top + 40}">'
        + "".join(
            f'<rect x="{number(mask_from + shift)}" y="{strip_top - 20}" width="{tail}" height="{strip_bottom - strip_top + 40}" fill="url(#tail)">'
            f'<animate attributeName="x" from="{number(mask_from + shift)}" to="{number(mask_from + shift + length)}" '
            f'dur="{number(duration)}s" repeatCount="indefinite"/></rect>'
            for shift in (0, length)
        )
        + "</mask>"
    )
    svg.add(
        f'<use href="#ecg" xlink:href="#ecg" fill="none" stroke="{heart}" stroke-width="2.6" '
        'stroke-linejoin="round" stroke-linecap="round" mask="url(#sweep)" filter="url(#bloom)"/>'
    )
    key_times, key_points = sweep_keys(trace, trace_start, length)
    svg.add(
        '<circle r="9" fill="url(#spark)">'
        f'<animateMotion dur="{number(duration)}s" repeatCount="indefinite" calcMode="linear" '
        f'keyTimes="{key_times}" keyPoints="{key_points}">'
        '<mpath href="#ecg" xlink:href="#ecg"/></animateMotion></circle>'
    )

    # The parameters, the way a monitor stacks them on the right.
    tile_left, tile_right = 884, 1152
    svg.add(f'<rect x="{tile_left}" y="84" width="{tile_right - tile_left}" height="122" rx="14" fill="{STAGE}" stroke="{IVORY}" stroke-opacity="0.1"/>')
    label(svg, tile_left + 20, 110, "Citations", papers_colour, 12.5)
    svg.text(tile_left + 18, 184, str(metrics["citations"]), "title", 66, papers_colour)
    years = list(metrics.get("years", {}).items())
    if years:
        year, count = years[-1]
        svg.text(tile_right - 20, 110, f"{count} in {year}", "medium", 12.5, IVORY, 0.55, anchor="end", spacing=0.6)

    half = (tile_right - tile_left - 12) / 2
    for index, (title, value, caption, colour) in enumerate(
        [
            ("h-index", str(metrics["h"]), f"i10 · {metrics['i10']}", brain),
            ("Papers", str(len(papers)), f"since {first_year}" if first_year else "", pulse),
        ]
    ):
        left = tile_left + index * (half + 12)
        svg.add(f'<rect x="{number(left)}" y="218" width="{number(half)}" height="134" rx="14" fill="{STAGE}" stroke="{IVORY}" stroke-opacity="0.1"/>')
        svg.text(left + 18, 244, title.upper() if title != "h-index" else "h-INDEX", "medium", 12.5, colour, spacing=2.4)
        svg.text(left + 16, 310, value, "title", 56, colour)
        svg.text(left + 18, 336, caption, "medium", 12.5, IVORY, 0.55, spacing=0.6)
    return svg


def heart_blink(peaks: list[float], start: float, length: float, duration: float) -> str:
    """The heart in the corner flashes when the sweep passes an R peak."""
    moments = [(0.0, 0.35)]
    for peak in peaks:
        at = (peak - start) / length
        moments += [(max(at - 0.004, 0.0), 0.35), (at, 1.0), (min(at + 0.3 / duration * 1.0, 0.999), 0.35)]
    moments.append((1.0, 0.35))
    cleaned = []
    for moment in sorted(moments):
        if cleaned and moment[0] <= cleaned[-1][0]:
            continue
        cleaned.append(moment)
    key_times = ";".join(f"{time:.4f}".rstrip("0").rstrip(".") or "0" for time, _ in cleaned)
    values = ";".join(number(value) for _, value in cleaned)
    return (
        f'<animate attributeName="fill-opacity" dur="{number(duration)}s" repeatCount="indefinite" '
        f'calcMode="linear" keyTimes="{key_times}" values="{values}"/>'
    )


def sweep_keys(points: list[tuple[float, float]], start: float, length: float) -> tuple[str, str]:
    """Key times and points that keep the spark on the trace at the same x as the sweep."""
    distances = [0.0]
    for (xa, ya), (xb, yb) in zip(points, points[1:]):
        distances.append(distances[-1] + math.hypot(xb - xa, yb - ya))
    total = distances[-1]
    times, fractions = [], []
    for (x, _), distance in zip(points, distances):
        time = round((x - start) / length, 5)
        if times and time <= times[-1]:
            continue
        times.append(time)
        fractions.append(round(distance / total, 5))
    times[0], fractions[0] = 0.0, 0.0
    times[-1], fractions[-1] = 1.0, 1.0
    return ";".join(number(t) if t else "0" for t in times), ";".join(number(f) if f else "0" for f in fractions)


# --------------------------------------------------------------------------------------- cards


def build_card(project: dict, metrics: dict) -> Svg:
    width, height = 600, 270
    colour = ACCENTS[project["accent"]]
    description = fill_template(project["text"], metrics)
    svg = Svg(width, height, f"{project['title']}: {project['kind']}", description)
    frame(svg)

    svg.add(f'<circle cx="41" cy="43" r="5" fill="{colour}"/>')
    label(svg, 56, 48, project["kind"], colour, 12)
    svg.add(GLYPHS[project["glyph"]](444, 26, 120, 44, colour))

    svg.text(34, 104, project["title"], "title", largest_size(project["title"], "title", 400, 30, 22), IVORY)
    for index, line in enumerate(wrap(description, "regular", 16.5, 532, 3)):
        svg.text(36, 140 + index * 24, line, "regular", 16.5, IVORY, 0.8)

    svg.add(f'<path d="M36 210H564" stroke="{IVORY}" stroke-opacity="0.1"/>')
    cursor = 36
    language = project.get("language")
    if language:
        svg.add(f'<circle cx="{cursor + 5}" cy="237" r="5" fill="{LANGUAGE_COLOURS.get(language, IVORY)}"/>')
        svg.text(cursor + 16, 242, language, "medium", 14, IVORY, 0.66)
        cursor += 16 + measure(language, "medium", 14) + 18

    right_text = ""
    stars = int(metrics.get("stars", {}).get(project.get("repo", ""), 0))
    if project.get("private"):
        right_text = project.get("note", "Private")
    chip = fill_template(project.get("chip", ""), metrics)
    if chip:
        chip_width = measure(chip, "medium", 13) + 26
        svg.add(
            f'<rect x="{number(cursor)}" y="224" width="{number(chip_width)}" height="26" rx="13" fill="{colour}" '
            f'fill-opacity="0.08" stroke="{colour}" stroke-opacity="0.45"/>'
        )
        svg.text(cursor + 13, 241.5, chip, "medium", 13, colour)
        cursor += chip_width + 12
    if right_text:
        svg.text(564, 242, right_text, "medium", 13.5, IVORY, 0.5, anchor="end")
    elif stars > 0:
        count = str(stars)
        count_width = measure(count, "semibold", 14)
        svg.add(f'<polygon points="{star_points(564 - count_width - 14, 237, 7, 3)}" fill="{colour}"/>')
        svg.text(564, 242, count, "semibold", 14, IVORY, 0.8, anchor="end")
    if cursor > 470 and (right_text or stars > 0):
        raise ValueError(f"the footer of {project['title']} is too crowded")
    return svg


# ------------------------------------------------------------------------------------ research


def build_research(profile: dict, metrics: dict) -> Svg:
    width = 1200
    papers = metrics.get("papers", [])
    ranked = sorted(papers, key=lambda paper: (-cited(metrics, paper), -paper["year"], paper["title"]))[:5]
    height = 172 + 5 * 56 + 74
    svg = Svg(
        width,
        height,
        "Research",
        f"{metrics['citations']} citations, h-index {metrics['h']}, i10-index {metrics['i10']}, {len(papers)} papers. "
        "Most cited: " + "; ".join(f"{paper['journal']} ({cited(metrics, paper)})" for paper in ranked),
    )
    frame(svg, 28)
    papers_colour = ACCENTS["papers"]
    label(svg, 48, 54, "Google Scholar", papers_colour)
    release = metrics.get("factorRelease", "")
    if release:
        label(svg, 1152, 54, f"Impact factors {release}", IVORY, 12, anchor="end")
        svg.parts[-1] = svg.parts[-1].replace(f'fill="{IVORY}"', f'fill="{IVORY}" fill-opacity="0.45"', 1)
    svg.text(46, 102, profile["research"]["headline"], "title", 32, IVORY)
    svg.text(48, 134, profile["research"]["line"], "regular", 17, IVORY, 0.62)

    # The four numbers
    cells = [
        (str(metrics["citations"]), "citations", papers_colour),
        (str(metrics["h"]), "h-index", ACCENTS["brain"]),
        (str(len(papers)), "papers", ACCENTS["pulse"]),
        (str(metrics["i10"]), "i10-index", ACCENTS["credits"]),
    ]
    for index, (value, caption, colour) in enumerate(cells):
        column, row = index % 2, index // 2
        x = 48 + column * 180
        y = 226 + row * 86
        svg.text(x - 2, y, value, "title", 60, colour)
        svg.text(x, y + 26, caption, "regular", 16, IVORY, 0.6)

    years = list(metrics.get("years", {}).items())[-6:]
    if years:
        tallest = max(count for _, count in years) or 1
        base = 432
        svg.text(48, 368, "Citations per year", "medium", 13, IVORY, 0.5, spacing=0.4)
        for index, (year, count) in enumerate(years):
            x = 48 + index * 58
            bar_height = max(3, 30 * count / tallest)
            svg.add(
                f'<rect x="{x}" y="{number(base - bar_height)}" width="40" height="{number(bar_height)}" rx="3" '
                f'fill="{papers_colour}" fill-opacity="{number(0.4 + 0.6 * (index == len(years) - 1))}"/>'
            )
            svg.text(x + 20, base - bar_height - 6, str(count), "semibold", 12.5, papers_colour, anchor="middle")
            svg.text(x + 20, base + 17, year, "medium", 12, IVORY, 0.5, anchor="middle")

    # The most cited papers
    left, right = 440, 1152
    most = max((cited(metrics, paper) for paper in ranked), default=1) or 1
    label(svg, left, 168, "Most cited", IVORY, 12)
    svg.parts[-1] = svg.parts[-1].replace(f'fill="{IVORY}"', f'fill="{IVORY}" fill-opacity="0.45"', 1)
    for index, paper in enumerate(ranked):
        top = 184 + index * 56
        count = cited(metrics, paper)
        factor = metrics.get("factors", {}).get(paper["journal"])
        details = f"{paper['year']}" + (f" · IF {factor:g}" if factor and not paper["proceedings"] else "")
        journal = fit(paper["journal"], "semibold", 16.5, right - left - 80 - measure(details, "regular", 14))
        svg.text(left, top + 18, journal, "semibold", 16.5, IVORY)
        svg.text(left + measure(journal, "semibold", 16.5) + 10, top + 18, details, "regular", 14, IVORY, 0.5)
        svg.text(right, top + 22, str(count), "title", 22, papers_colour, anchor="end")
        svg.text(left, top + 39, fit(paper["title"], "regular", 14, right - left - 70), "regular", 14, IVORY, 0.6)
        track = right - left - 70
        svg.add(f'<rect x="{left}" y="{top + 46}" width="{track}" height="3" rx="1.5" fill="{IVORY}" fill-opacity="0.08"/>')
        svg.add(
            f'<rect x="{left}" y="{top + 46}" width="{number(max(3, track * count / most))}" height="3" rx="1.5" '
            f'fill="{papers_colour}" fill-opacity="0.9"/>'
        )

    svg.add(f'<path d="M48 {height - 58}H1152" stroke="{IVORY}" stroke-opacity="0.1"/>')
    svg.text(48, height - 28, profile["research"]["colleagues"], "regular", 14.5, IVORY, 0.55)
    return svg


# ------------------------------------------------------------------------------------- toolbox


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
    frame(svg, 28)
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
            text_x = x + 16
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


# --------------------------------------------------------------------------------------- links


def build_link(link: dict) -> Svg:
    height = 44
    text_width = measure(link["label"], "medium", 16)
    width = 38 + text_width + 16 + 11 + 20
    svg = Svg(width, height, link["label"], f"{link['label']}: {link['href']}")
    colour = ACCENTS[link["accent"]]
    svg.add(f'<rect x="0.75" y="0.75" width="{number(width - 1.5)}" height="{height - 1.5}" rx="{(height - 1.5) / 2}" fill="{INK}" stroke="{IVORY}" stroke-opacity="0.22" stroke-width="1.5"/>')
    svg.add(f'<circle cx="23" cy="22" r="5" fill="{colour}"/>')
    svg.text(38, 27.5, link["label"], "medium", 16, IVORY, 0.92)
    arrow_x = 38 + text_width + 14
    svg.add(
        f'<path d="M{number(arrow_x)} 27.5L{number(arrow_x + 9)} 18.5M{number(arrow_x + 2.5)} 18.5H{number(arrow_x + 9)}V25" '
        f'fill="none" stroke="{IVORY}" stroke-opacity="0.6" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    )
    return svg


# ---------------------------------------------------------------------------------- the papers


def author_line(authors: list[str], me: str) -> str:
    mine = next((index for index, author in enumerate(authors) if re.fullmatch(me, author)), None)
    shown = max(3, (mine if mine is not None else 0) + 1)
    names = [f"**{author}**" if index == mine else author for index, author in enumerate(authors[:shown])]
    if len(authors) > shown:
        names.append("et al.")
    return ", ".join(names)


def markdown_escape(value: str) -> str:
    return re.sub(r"([\\`*_\[\]<>])", r"\\\1", value)


def paper_entry(paper: dict, metrics: dict, me: str) -> str:
    count = cited(metrics, paper)
    citations = f" · {count} citation{'s' if count != 1 else ''}" if count else ""
    return (
        f"1. **{markdown_escape(paper['title'])}**  \n"
        f"   {author_line(paper['authors'], me)} · *{markdown_escape(paper['journal'])}* ({paper['year']}) · "
        f"[doi:{paper['doi']}](https://doi.org/{paper['doi']}){citations}"
    )


def publications_block(profile: dict, metrics: dict) -> str:
    me = profile["research"]["authorPattern"]
    papers = metrics.get("papers", [])
    ranked = sorted(papers, key=lambda paper: (-cited(metrics, paper), -paper["year"], paper["title"]))
    newest = sorted(papers, key=lambda paper: (-paper["year"], -cited(metrics, paper), paper["title"]))
    lines = [
        "**Most cited** · updated daily from Google Scholar",
        "",
        *[paper_entry(paper, metrics, me) for paper in ranked[:5]],
        "",
        "<details>",
        f"<summary><b>All {len(papers)} papers</b>, newest first</summary>",
        "",
        *[paper_entry(paper, metrics, me) for paper in newest],
        "",
        "</details>",
    ]
    return "\n".join(lines)


def refresh_readme(profile: dict, metrics: dict) -> None:
    if not README.exists():
        return
    readme = README.read_text(encoding="utf-8")
    start, end = "<!-- PUBLICATIONS:START -->", "<!-- PUBLICATIONS:END -->"
    if start not in readme or end not in readme:
        return
    before, rest = readme.split(start, 1)
    _, after = rest.split(end, 1)
    updated = f"{before}{start}\n{publications_block(profile, metrics)}\n{end}{after}"
    if updated != readme:
        README.write_text(updated, encoding="utf-8", newline="\n")


# ---------------------------------------------------------------------------------------- main


def main() -> None:
    profile = json.loads((DATA / "profile.json").read_text(encoding="utf-8"))
    metrics_path = DATA / "metrics.json"
    previous = json.loads(metrics_path.read_text(encoding="utf-8")) if metrics_path.exists() else {}
    metrics = previous if "--offline" in sys.argv else gather(previous, profile)
    for required in ("citations", "h", "i10", "papers"):
        if required not in metrics:
            raise SystemExit(f"no {required} yet: run once with network access")
    metrics_path.write_text(json.dumps(metrics, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    build_header(profile, metrics).write(ASSETS / "header.svg")
    build_research(profile, metrics).write(ASSETS / "research.svg")
    build_toolbox(profile).write(ASSETS / "toolbox.svg")
    for project in profile["projects"]:
        build_card(project, metrics).write(ASSETS / "cards" / f"{project['id']}.svg")
    for link in profile["links"]:
        build_link(link).write(ASSETS / "links" / f"{link['id']}.svg")
    refresh_readme(profile, metrics)
    print(f"drew {len(profile['projects'])} cards, {len(profile['links'])} links, header, research and toolbox")


if __name__ == "__main__":
    main()
