"""A content-stream tokenizer that keeps byte offsets.

The editing techniques splice bytes inside existing content streams, so they
need to know exactly where each operator and its operands sit. pikepdf's
parser returns values but not positions; this tokenizer returns both.
"""

from __future__ import annotations

from dataclasses import dataclass, field

WHITESPACE = b" \t\r\n\x0c\x00"
DELIMITERS = b"()<>[]{}/%"


@dataclass(frozen=True)
class Name:
    value: str


@dataclass(frozen=True)
class PdfString:
    raw: bytes
    hex: bool


@dataclass
class Operation:
    operator: str
    operands: list
    start: int
    end: int
    operand_spans: list[tuple[int, int]] = field(default_factory=list)


class ContentSyntaxError(ValueError):
    pass


def _decode_literal(data: bytes, pos: int) -> tuple[bytes, int]:
    """Decode a literal string starting at the opening parenthesis."""
    out = bytearray()
    depth = 1
    i = pos + 1
    escapes = {ord("n"): 10, ord("r"): 13, ord("t"): 9, ord("b"): 8, ord("f"): 12}
    while i < len(data):
        c = data[i]
        if c == 0x5C:  # backslash
            i += 1
            if i >= len(data):
                break
            e = data[i]
            if e in escapes:
                out.append(escapes[e])
                i += 1
            elif 0x30 <= e <= 0x37:
                digits = bytes([e])
                i += 1
                while len(digits) < 3 and i < len(data) and 0x30 <= data[i] <= 0x37:
                    digits += bytes([data[i]])
                    i += 1
                out.append(int(digits, 8) & 0xFF)
            elif e in (0x0D, 0x0A):
                i += 1
                if e == 0x0D and i < len(data) and data[i] == 0x0A:
                    i += 1
            else:
                out.append(e)
                i += 1
        elif c == 0x28:
            depth += 1
            out.append(c)
            i += 1
        elif c == 0x29:
            depth -= 1
            if depth == 0:
                return bytes(out), i + 1
            out.append(c)
            i += 1
        else:
            out.append(c)
            i += 1
    raise ContentSyntaxError("unterminated literal string")


def encode_literal(raw: bytes) -> bytes:
    out = bytearray(b"(")
    for c in raw:
        if c in (0x28, 0x29, 0x5C):
            out += b"\\" + bytes([c])
        elif c < 0x20 or c > 0x7E:
            out += b"\\%03o" % c
        else:
            out.append(c)
    out += b")"
    return bytes(out)


def encode_string(raw: bytes, hex_form: bool) -> bytes:
    if hex_form:
        return b"<" + raw.hex().upper().encode("ascii") + b">"
    return encode_literal(raw)


class _Lexer:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def skip_space(self) -> None:
        data = self.data
        while self.pos < len(data):
            c = data[self.pos]
            if c in WHITESPACE:
                self.pos += 1
            elif c == 0x25:  # comment
                while self.pos < len(data) and data[self.pos] not in b"\r\n":
                    self.pos += 1
            else:
                break

    def read_object(self):
        """Read one operand-or-operator token. Returns (kind, value, start, end)."""
        self.skip_space()
        data = self.data
        if self.pos >= len(data):
            return None
        start = self.pos
        c = data[start]
        if c == 0x28:
            raw, end = _decode_literal(data, start)
            self.pos = end
            return "value", PdfString(raw, False), start, end
        if c == 0x3C:
            if data[start : start + 2] == b"<<":
                self.pos += 2
                return "dict_start", None, start, self.pos
            end = data.index(b">", start)
            hexdigits = bytes(b for b in data[start + 1 : end] if b not in WHITESPACE)
            if len(hexdigits) % 2:
                hexdigits += b"0"
            self.pos = end + 1
            return "value", PdfString(bytes.fromhex(hexdigits.decode("ascii")), True), start, self.pos
        if c == 0x3E and data[start : start + 2] == b">>":
            self.pos += 2
            return "dict_end", None, start, self.pos
        if c == 0x5B:
            self.pos += 1
            return "array_start", None, start, self.pos
        if c == 0x5D:
            self.pos += 1
            return "array_end", None, start, self.pos
        if c == 0x2F:
            end = start + 1
            while end < len(data) and data[end] not in WHITESPACE and data[end] not in DELIMITERS:
                end += 1
            self.pos = end
            return "value", Name(data[start + 1 : end].decode("latin-1")), start, end
        end = start
        while end < len(data) and data[end] not in WHITESPACE and data[end] not in DELIMITERS:
            end += 1
        if end == start:
            raise ContentSyntaxError(f"unexpected byte {data[start:start + 1]!r} at {start}")
        word = data[start:end].decode("latin-1")
        self.pos = end
        try:
            number = float(word) if any(ch in word for ch in ".eE") else int(word)
            return "value", number, start, end
        except ValueError:
            pass
        if word in ("true", "false"):
            return "value", word == "true", start, end
        if word == "null":
            return "value", None, start, end
        return "operator", word, start, end


def _read_composite(lexer: _Lexer, closing: str):
    items = []
    while True:
        token = lexer.read_object()
        if token is None:
            raise ContentSyntaxError("unterminated array or dictionary")
        kind, value, _, end = token
        if kind == closing:
            return items, end
        if kind == "array_start":
            value, _ = _read_composite(lexer, "array_end")
        elif kind == "dict_start":
            value, _ = _read_composite(lexer, "dict_end")
        elif kind == "operator":
            raise ContentSyntaxError(f"operator {value} inside composite")
        items.append(value)


def parse_operations(data: bytes) -> list[Operation]:
    lexer = _Lexer(data)
    operations: list[Operation] = []
    operands: list = []
    spans: list[tuple[int, int]] = []
    while True:
        token = lexer.read_object()
        if token is None:
            break
        kind, value, start, end = token
        if kind == "array_start":
            value, end = _read_composite(lexer, "array_end")
            operands.append(value)
            spans.append((start, end))
        elif kind == "dict_start":
            value, end = _read_composite(lexer, "dict_end")
            operands.append(value)
            spans.append((start, end))
        elif kind == "value":
            operands.append(value)
            spans.append((start, end))
        elif kind == "operator":
            if value == "BI":
                end = _skip_inline_image(data, end)
                value = "BI"
            first = spans[0][0] if spans else start
            operations.append(Operation(value, operands, first, end, spans))
            operands, spans = [], []
        else:
            raise ContentSyntaxError(f"stray {kind} at {start}")
    return operations


def _skip_inline_image(data: bytes, pos: int) -> int:
    marker = data.find(b"ID", pos)
    if marker < 0:
        raise ContentSyntaxError("inline image without ID")
    search = marker + 3
    while True:
        end = data.find(b"EI", search)
        if end < 0:
            raise ContentSyntaxError("inline image without EI")
        before = data[end - 1 : end]
        after = data[end + 2 : end + 3]
        if before in (b" ", b"\n", b"\r", b"\t") and (after == b"" or after in WHITESPACE):
            return end + 2
        search = end + 2
