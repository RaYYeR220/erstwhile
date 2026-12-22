"""Render pages with PDFium to pick colours the way a forger's eyedropper would."""

from __future__ import annotations

from collections import Counter

import pypdfium2 as pdfium

SCALE = 4.0


class PageRaster:
    def __init__(self, data: bytes):
        self._document = pdfium.PdfDocument(data)
        self._cache: dict[int, object] = {}

    def image(self, page_index: int):
        if page_index not in self._cache:
            page = self._document[page_index]
            self._cache[page_index] = (page.render(scale=SCALE).to_pil().convert("RGB"), page.get_height())
        return self._cache[page_index]

    def background(self, page_index: int, bbox: tuple[float, float, float, float]) -> tuple[float, float, float]:
        """Dominant colour inside a user-space box: the paper or cell fill behind the text."""
        image, height = self.image(page_index)
        x0, y0, x1, y1 = bbox
        box = (int(x0 * SCALE), int((height - y1) * SCALE), int(x1 * SCALE) + 1, int((height - y0) * SCALE) + 1)
        crop = image.crop(box)
        colors = Counter(crop.getdata())
        (r, g, b), _ = colors.most_common(1)[0]
        return (r / 255.0, g / 255.0, b / 255.0)

    def close(self) -> None:
        self._cache.clear()
        self._document.close()
