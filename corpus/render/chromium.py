"""Print HTML to PDF with headless Chromium (Skia PDF backend) via Playwright."""

from __future__ import annotations

import io
import re
from datetime import datetime, timezone

import pikepdf
from playwright.sync_api import sync_playwright

from .fonts import bundled_postscript_names

_DATE = re.compile(rb"/(CreationDate|ModDate) \(D:(\d{14})([+\-Z][^)]*)\)")


class FontFallbackError(RuntimeError):
    """Chromium substituted a font that is not one of the bundled families."""


class ChromiumPrinter:
    def __init__(self):
        self._playwright = None
        self._browser = None
        self._page = None

    def __enter__(self) -> "ChromiumPrinter":
        self._playwright = sync_playwright().start()
        self._browser = self._playwright.chromium.launch()
        self._page = self._browser.new_page()
        return self

    def __exit__(self, *exc) -> None:
        if self._browser is not None:
            self._browser.close()
        if self._playwright is not None:
            self._playwright.stop()

    @property
    def version(self) -> str:
        return self._browser.version if self._browser else ""

    def print(self, html: str) -> tuple[bytes, list[str]]:
        page = self._page
        page.set_content(html, wait_until="load")
        page.evaluate("document.fonts.ready.then(() => true)")
        keys = page.eval_on_selector_all("[data-f]", "els => els.map(e => e.dataset.f)")
        data = page.pdf(prefer_css_page_size=True, print_background=True)
        check_fonts(data)
        return data, keys


def check_fonts(data: bytes) -> None:
    allowed = bundled_postscript_names()
    with pikepdf.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            fonts = page.obj.get("/Resources", {}).get("/Font", {})
            for font in fonts.values():
                name = str(font.get("/BaseFont", ""))[1:]
                bare = name.split("+", 1)[-1]
                if bare not in allowed:
                    raise FontFallbackError(f"unexpected font {name}")


def pin_dates(data: bytes, created: datetime, modified: datetime | None = None) -> bytes:
    """Rewrite Skia's wall-clock /CreationDate and /ModDate in place (same byte length)."""
    modified = modified or created

    def stamp(match: re.Match) -> bytes:
        moment = created if match.group(1) == b"CreationDate" else modified
        utc = moment.astimezone(timezone.utc).strftime("%Y%m%d%H%M%S").encode("ascii")
        return b"/" + match.group(1) + b" (D:" + utc + match.group(3) + b")"

    pinned = _DATE.sub(stamp, data)
    if len(pinned) != len(data):
        raise ValueError("date pinning changed the file length")
    return pinned
