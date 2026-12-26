"""Ein Layoutmodell, vier Ausgaben: PDF, PNG (aus dem PDF), SVG und ZPL.

Koordinaten in Millimetern vom linken oberen Rand. QR-Codes behalten die normgerechte Ruhezone.
"""

import base64
import html
import io
from decimal import Decimal
from functools import cache
from pathlib import Path
from typing import Any

import pypdfium2
import segno
from reportlab.graphics.barcode import code128
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from ..errors import Invalid
from .templates import FIELDS

FONT_DIR = Path(__file__).parent / "fonts"
REGULAR, BOLD = "Inventra", "Inventra-Bold"
_fonts_ready = False


def _fonts() -> None:
    global _fonts_ready
    if not _fonts_ready:
        pdfmetrics.registerFont(TTFont(REGULAR, str(FONT_DIR / "HankenGrotesk-Regular.ttf")))
        pdfmetrics.registerFont(TTFont(BOLD, str(FONT_DIR / "HankenGrotesk-Bold.ttf")))
        _fonts_ready = True


def validate(template: dict[str, Any]) -> None:
    width, height = float(template["width_mm"]), float(template["height_mm"])
    if not (10 <= width <= 210 and 8 <= height <= 297):
        raise Invalid("Etiketten müssen zwischen 10 × 8 und 210 × 297 mm groß sein.")
    elements = template.get("elements") or []
    if len(elements) > 40:
        raise Invalid("Eine Vorlage darf höchstens 40 Elemente enthalten.")
    for el in elements:
        if el.get("type") not in ("text", "qr", "code128", "image", "line"):
            raise Invalid("Unbekannter Elementtyp in der Vorlage.")
        if el["type"] in ("text", "qr", "code128") and el.get("field") not in FIELDS:
            raise Invalid("Unbekanntes Feld in der Vorlage.")
        x, y, w, h = (float(el.get(k, 0)) for k in ("x", "y", "w", "h"))
        if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > width + 0.05 or y + h > height + 0.05:
            raise Invalid(f"Das Element „{FIELDS.get(el.get('field', ''), el['type'])}“ ragt über den Rand hinaus.")
        if el["type"] == "qr" and min(w, h) < 9:
            raise Invalid("QR-Codes brauchen mindestens 9 mm Kantenlänge, damit sie sicher lesbar sind.")
    sheet = template.get("sheet")
    if sheet:
        total_w = 2 * float(sheet["margin_x"]) + sheet["cols"] * width + (sheet["cols"] - 1) * float(sheet["gap_x"])
        total_h = 2 * float(sheet["margin_y"]) + sheet["rows"] * height + (sheet["rows"] - 1) * float(sheet["gap_y"])
        if total_w > 210.5 or total_h > 297.5:
            raise Invalid("Der Etikettenbogen passt nicht auf A4.")


def _value(el: dict[str, Any], label: dict[str, Any]) -> str:
    raw = el.get("text", "") if el.get("field") == "text" else label.get(el.get("field", ""), "")
    return f"{el.get('prefix', '')}{raw}" if raw not in (None, "") else ""


def fit_text(text: str, font: str, size: float, width: float, lines: int) -> tuple[list[str], float]:
    """Verkleinert bis 65 % und kürzt erst danach mit Auslassungszeichen. Einheiten: Punkt."""
    current = size
    while True:
        parts = simpleSplit(text, font, current, width)
        if len(parts) <= lines and all(pdfmetrics.stringWidth(p, font, current) <= width for p in parts):
            return parts, current
        if current <= size * 0.65:
            break
        current -= size * 0.05
    parts = simpleSplit(text, font, current, width)[:lines] or [text]
    last = parts[-1]
    while last and pdfmetrics.stringWidth(last + "…", font, current) > width:
        last = last[:-1]
    parts[-1] = last.rstrip() + "…"
    return parts, current


def _qr_matrix(value: str) -> list[list[int]]:
    code = segno.make(value, error="m", micro=False)
    return [[int(bool(c)) for c in row] for row in code.matrix_iter(scale=1, border=2)]


def _draw(c: canvas.Canvas, template: dict[str, Any], label: dict[str, Any], ox: float, top: float) -> None:
    for el in template["elements"]:
        x, w, h = ox + float(el["x"]) * mm, float(el["w"]) * mm, float(el["h"]) * mm
        y = top - float(el["y"]) * mm - h
        if el["type"] == "line":
            c.setLineWidth(0.6)
            c.line(x, y + h / 2, x + w, y + h / 2)
            continue
        if el["type"] == "image":
            if label.get("_image"):
                c.drawImage(ImageReader(io.BytesIO(base64.b64decode(label["_image"]))), x, y, w, h, preserveAspectRatio=True, anchor="c", mask="auto")
            continue
        value = _value(el, label)
        if not value:
            continue
        if el["type"] == "text":
            font, count = BOLD if el.get("bold") else REGULAR, int(el.get("lines", 1))
            parts, size = fit_text(value, font, float(el.get("size", 2.6)) * mm, w, count)
            c.setFont(font, size)
            for i, part in enumerate(parts):
                base = y + h - size * 0.82 - i * size * 1.14
                if el.get("align") == "center":
                    c.drawCentredString(x + w / 2, base, part)
                elif el.get("align") == "right":
                    c.drawRightString(x + w, base, part)
                else:
                    c.drawString(x, base, part)
        elif el["type"] == "qr":
            matrix = _qr_matrix(value)
            cell = min(w, h) / len(matrix)
            path = c.beginPath()
            for r, row in enumerate(matrix):
                for k, bit in enumerate(row):
                    if bit:
                        path.rect(x + k * cell, y + h - (r + 1) * cell, cell, cell)
            c.drawPath(path, stroke=0, fill=1)
        else:
            probe = code128.Code128(value, barWidth=1, quiet=False)
            bar = code128.Code128(value, barWidth=min(w / (probe.width + 20), 0.5 * mm), barHeight=h, quiet=False)
            bar.drawOn(c, x + (w - bar.width) / 2, y)


def to_pdf(template: dict[str, Any], labels: list[dict[str, Any]], *, copies: int = 1, skip: int = 0, title: str = "Etiketten", author: str = "") -> bytes:
    _fonts()
    validate(template)
    out = io.BytesIO()
    width, height = float(template["width_mm"]) * mm, float(template["height_mm"]) * mm
    expanded = [x for x in labels for _ in range(copies)]
    sheet = template.get("sheet")
    page = (210 * mm, 297 * mm) if sheet else (width, height)
    c = canvas.Canvas(out, pagesize=page, pageCompression=1)
    c.setTitle(title)
    c.setAuthor(author)
    c.setCreator("Inventra")
    c.setProducer("Inventra")
    if sheet:
        per_page, slot = sheet["cols"] * sheet["rows"], skip
        for i, label in enumerate(expanded):
            index = (slot + i) % per_page
            if i and index == 0:
                c.showPage()
            col, row = index % sheet["cols"], index // sheet["cols"]
            _draw(c, template, label, (float(sheet["margin_x"]) + col * (float(template["width_mm"]) + float(sheet["gap_x"]))) * mm,
                  page[1] - (float(sheet["margin_y"]) + row * (float(template["height_mm"]) + float(sheet["gap_y"]))) * mm)
        c.showPage()
    else:
        for label in expanded:
            _draw(c, template, label, 0, height)
            c.showPage()
    c.save()
    return out.getvalue()


def to_png(template: dict[str, Any], label: dict[str, Any], dpi: int = 300) -> bytes:
    pdf = pypdfium2.PdfDocument(to_pdf(template | {"sheet": None}, [label]))
    try:
        image = pdf[0].render(scale=dpi / 72).to_pil()
        out = io.BytesIO()
        image.save(out, "PNG", dpi=(dpi, dpi))
        return out.getvalue()
    finally:
        pdf.close()


@cache
def _font_face(name: str) -> str:
    data = base64.b64encode((FONT_DIR / f"HankenGrotesk-{'Bold' if name == BOLD else 'Regular'}.ttf").read_bytes()).decode()
    return f"@font-face{{font-family:{REGULAR};font-weight:{700 if name == BOLD else 400};src:url(data:font/ttf;base64,{data})}}"


def _svg_fonts(template: dict[str, Any]) -> str:
    """Schriften einbetten, damit die Datei überall so aussieht wie im Druck."""
    return "".join(_font_face(name) for name in sorted({BOLD if el.get("bold") else REGULAR for el in template["elements"] if el["type"] == "text"}))


def to_svg(template: dict[str, Any], label: dict[str, Any]) -> str:
    _fonts()
    validate(template)
    width, height = float(template["width_mm"]), float(template["height_mm"])
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}mm" height="{height}mm" viewBox="0 0 {width} {height}">',
             f"<style>{_svg_fonts(template)}</style>", f'<rect width="{width}" height="{height}" fill="#fff"/>']
    for el in template["elements"]:
        x, y, w, h = (float(el[k]) for k in ("x", "y", "w", "h"))
        if el["type"] == "line":
            parts.append(f'<line x1="{x}" y1="{y + h / 2}" x2="{x + w}" y2="{y + h / 2}" stroke="#000" stroke-width=".2"/>')
            continue
        if el["type"] == "image":
            if label.get("_image"):
                parts.append(f'<image x="{x}" y="{y}" width="{w}" height="{h}" href="data:image/png;base64,{label["_image"]}"/>')
            continue
        value = _value(el, label)
        if not value:
            continue
        if el["type"] == "text":
            font = BOLD if el.get("bold") else REGULAR
            lines, size = fit_text(value, font, float(el.get("size", 2.6)) * mm, w * mm, int(el.get("lines", 1)))
            size /= mm
            anchor, ax = {"center": ("middle", x + w / 2), "right": ("end", x + w)}.get(el.get("align", "left"), ("start", x))
            for i, line in enumerate(lines):
                parts.append(f'<text x="{ax:.2f}" y="{y + size * 0.82 + i * size * 1.14:.2f}" font-family="{REGULAR},Arial,sans-serif" '
                             f'font-size="{size:.2f}" font-weight="{700 if el.get("bold") else 400}" text-anchor="{anchor}">{html.escape(line)}</text>')
        elif el["type"] == "qr":
            matrix = _qr_matrix(value)
            cell = min(w, h) / len(matrix)
            d = "".join(f"M{x + c * cell:.3f} {y + r * cell:.3f}h{cell:.3f}v{cell:.3f}h-{cell:.3f}z" for r, row in enumerate(matrix) for c, bit in enumerate(row) if bit)
            parts.append(f'<path d="{d}" shape-rendering="crispEdges"/>')
        else:
            bars = _code128_bars(value)
            total = sum(bars) + 20
            unit, pos, d = min(w / total, 0.5), 0.0, ""
            pos = x + (w - (total - 20) * unit) / 2
            for i, n in enumerate(bars):
                if i % 2 == 0:
                    d += f"M{pos:.3f} {y}h{n * unit:.3f}v{h}h-{n * unit:.3f}z"
                pos += n * unit
            parts.append(f'<path d="{d}" shape-rendering="crispEdges"/>')
    return "".join(parts) + "</svg>"


def _code128_bars(value: str) -> list[int]:
    code = code128.Code128(value, barWidth=1, quiet=False)
    code.validate()
    code.encode()
    code.decompose()
    return [ord(ch.lower()) - 96 if ch.isalpha() else int(ch) for ch in code.decomposed]


def _zpl_text(value: str) -> str:
    return "".join(ch if ch.isascii() and ch.isprintable() and ch not in "^~_\\" else "".join(f"_{b:02X}" for b in ch.encode()) for ch in value)


def to_zpl(template: dict[str, Any], labels: list[dict[str, Any]], *, copies: int = 1, dpi: int = 203) -> str:
    _fonts()
    validate(template)
    dots = dpi / 25.4
    out = []
    for label in labels:
        z = [f"^XA^CI28^PW{round(float(template['width_mm']) * dots)}^LL{round(float(template['height_mm']) * dots)}^LH0,0"]
        for el in template["elements"]:
            x, y, w, h = (round(float(el[k]) * dots) for k in ("x", "y", "w", "h"))
            if el["type"] == "line":
                z.append(f"^FO{x},{y + h // 2}^GB{w},2,2^FS")
                continue
            value = _value(el, label)
            if el["type"] == "image" or not value:
                continue
            if el["type"] == "text":
                lines, size = fit_text(value, BOLD if el.get("bold") else REGULAR, float(el.get("size", 2.6)) * mm, float(el["w"]) * mm, int(el.get("lines", 1)))
                height = max(round(size / mm * dots), 10)
                align = {"center": "C", "right": "R"}.get(el.get("align", "left"), "L")
                for i, line in enumerate(lines):
                    z.append(f"^FO{x},{y + round(i * height * 1.14)}^A0N,{height},{round(height * 0.9)}^FB{w},1,0,{align}^FH_^FD{_zpl_text(line)}^FS")
            elif el["type"] == "qr":
                size_modules = segno.make(value, error="m", micro=False).symbol_size(border=0)[0]
                z.append(f"^FO{x},{y}^BQN,2,{max(2, min(10, min(w, h) // (size_modules + 2)))}^FH_^FDMA,{_zpl_text(value)}^FS")
            else:
                module = max(1, min(4, w // (sum(_code128_bars(value)) + 20)))
                z.append(f"^FO{x},{y}^BY{module}^BCN,{h},N,N,N,A^FH_^FD{_zpl_text(value)}^FS")
        z.append(f"^PQ{copies}^XZ")
        out.append("".join(z))
    return "\n".join(out)


def json_template(row: Any) -> dict[str, Any]:
    return {"name": row.name, "width_mm": str(Decimal(row.width_mm).normalize()), "height_mm": str(Decimal(row.height_mm).normalize()), "sheet": row.sheet, "elements": row.elements}
