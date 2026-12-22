"""Openly licensed font families bundled in corpus/fonts.

Only these files are ever embedded. Chromium output is checked after every
print so a missing glyph can never silently pull in a system font.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from fontTools.ttLib import TTFont as FTFont
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

FONT_DIR = Path(__file__).resolve().parent.parent / "fonts"


@dataclass(frozen=True)
class Family:
    key: str
    css_name: str
    regular: str
    bold: str
    bold_weight: int
    serif: bool = False
    mono: bool = False

    def path(self, bold: bool = False) -> Path:
        return FONT_DIR / (self.bold if bold else self.regular)

    def rl_name(self, bold: bool = False) -> str:
        return f"{self.key}-{'bold' if bold else 'regular'}"


FAMILIES: dict[str, Family] = {
    family.key: family
    for family in (
        Family("noto-sans", "Noto Sans", "NotoSans/NotoSans-Regular.ttf", "NotoSans/NotoSans-Bold.ttf", 700),
        Family("inter", "Inter", "Inter/Inter-Regular.ttf", "Inter/Inter-SemiBold.ttf", 600),
        Family("dejavu-sans", "DejaVu Sans", "DejaVuSans/DejaVuSans.ttf", "DejaVuSans/DejaVuSans-Bold.ttf", 700),
        Family("source-sans", "Source Sans 3", "SourceSans3/SourceSans3-Regular.ttf", "SourceSans3/SourceSans3-SemiBold.ttf", 600),
        Family("liberation-serif", "Liberation Serif", "LiberationSerif/LiberationSerif-Regular.ttf", "LiberationSerif/LiberationSerif-Bold.ttf", 700, serif=True),
        Family("noto-serif", "Noto Serif", "NotoSerif/NotoSerif-Regular.ttf", "NotoSerif/NotoSerif-Bold.ttf", 700, serif=True),
        Family("eb-garamond", "EB Garamond", "EBGaramond/EBGaramond-Regular.ttf", "EBGaramond/EBGaramond-SemiBold.ttf", 600, serif=True),
        Family("roboto-mono", "Roboto Mono", "RobotoMono/RobotoMono-Regular.ttf", "RobotoMono/RobotoMono-Bold.ttf", 700, mono=True),
    )
}

SANS = ("noto-sans", "inter", "dejavu-sans", "source-sans")
SERIF = ("liberation-serif", "noto-serif", "eb-garamond")


@lru_cache(maxsize=None)
def coverage(path: Path) -> frozenset[int]:
    return frozenset(FTFont(str(path), lazy=True).getBestCmap())


@lru_cache(maxsize=None)
def postscript_name(path: Path) -> str:
    return FTFont(str(path), lazy=True)["name"].getDebugName(6)


def bundled_postscript_names() -> frozenset[str]:
    names = set()
    for family in FAMILIES.values():
        names.add(postscript_name(family.path(False)))
        names.add(postscript_name(family.path(True)))
    return frozenset(names)


def supports(family_key: str, text: str) -> bool:
    family = FAMILIES[family_key]
    return all(ord(ch) in coverage(family.path(False)) and ord(ch) in coverage(family.path(True)) for ch in text)


_registered: set[str] = set()


def register_reportlab(family_key: str) -> Family:
    family = FAMILIES[family_key]
    for bold in (False, True):
        name = family.rl_name(bold)
        if name not in _registered:
            pdfmetrics.registerFont(TTFont(name, str(family.path(bold))))
            _registered.add(name)
    return family


@lru_cache(maxsize=None)
def data_uri(path: Path) -> str:
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:font/ttf;base64,{encoded}"


def font_face_css(family_keys: list[str]) -> str:
    rules = []
    for key in dict.fromkeys(family_keys):
        family = FAMILIES[key]
        rules.append(
            f"@font-face {{ font-family: '{family.css_name}'; font-weight: 400; "
            f"src: url('{data_uri(family.path(False))}') format('truetype'); }}"
        )
        rules.append(
            f"@font-face {{ font-family: '{family.css_name}'; font-weight: {family.bold_weight}; "
            f"src: url('{data_uri(family.path(True))}') format('truetype'); }}"
        )
    return "\n".join(rules)


def css_stack(family_key: str) -> str:
    return f"'{FAMILIES[family_key].css_name}'"
