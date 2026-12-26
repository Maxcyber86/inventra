"""Mitgelieferte Etikettenvorlagen. Maße in Millimetern, Ursprung oben links."""

from decimal import Decimal
from typing import Any


def _t(field: str, x: float, y: float, w: float, h: float, size: float = 2.6, bold: bool = False, align: str = "left", **kw: Any) -> dict[str, Any]:
    return {"type": "text", "field": field, "x": x, "y": y, "w": w, "h": h, "size": size, "bold": bold, "align": align, **kw}


def _qr(x: float, y: float, s: float) -> dict[str, Any]:
    return {"type": "qr", "field": "code", "x": x, "y": y, "w": s, "h": s}


BUILTIN_TEMPLATES: list[dict[str, Any]] = [
    {"name": "Lebensmittel 50 × 30", "width_mm": Decimal(50), "height_mm": Decimal(30), "sheet": None, "elements": [
        _t("name", 2, 2, 46, 8, 3.6, True, lines=2), _qr(33, 13, 15),
        _t("date_line", 2, 12, 30, 4.4, 3.4, True), _t("frozen_line", 2, 17, 30, 3.4, 2.6),
        _t("quantity", 2, 20.6, 30, 3.4, 2.6), _t("number", 2, 24.8, 30, 3.4, 2.6, True)]},
    {"name": "Kompakt 40 × 30", "width_mm": Decimal(40), "height_mm": Decimal(30), "sheet": None, "elements": [
        _t("name", 2, 2, 36, 7, 3.1, True, lines=2), _qr(24, 14, 14),
        _t("date_line", 2, 11, 36, 3.8, 3, True), _t("frozen_line", 2, 16, 21, 3, 2.2), _t("number", 2, 24.6, 21, 3, 2.2, True)]},
    {"name": "Groß 60 × 40", "width_mm": Decimal(60), "height_mm": Decimal(40), "sheet": None, "elements": [
        _t("name", 3, 3, 54, 10, 4.4, True, lines=2), _qr(39, 18, 18), _t("date_line", 3, 16, 35, 5, 4, True),
        _t("frozen_line", 3, 22, 35, 4, 3), _t("quantity", 3, 26.4, 35, 4, 3), _t("location", 3, 30.8, 35, 4, 3),
        _t("number", 3, 35, 35, 4, 2.8, True)]},
    {"name": "Endlosband 62 × 29", "width_mm": Decimal(62), "height_mm": Decimal(29), "sheet": None, "elements": [
        _qr(2.5, 4.5, 20), _t("name", 25, 3, 35, 9, 3.6, True, lines=2), _t("date_line", 25, 13, 35, 4.4, 3.3, True),
        _t("frozen_line", 25, 18, 35, 3.4, 2.6), _t("number", 25, 22.4, 35, 3.6, 2.8, True)]},
    {"name": "Inventar mit Barcode 50 × 30", "width_mm": Decimal(50), "height_mm": Decimal(30), "sheet": None, "elements": [
        _t("household", 2, 2, 46, 3, 2.2), _t("name", 2, 5.4, 46, 4.6, 3.4, True),
        {"type": "code128", "field": "number", "x": 2, "y": 11.5, "w": 46, "h": 10.5}, _t("number", 2, 23.4, 46, 4, 3.2, True, "center")]},
    {"name": "A4-Bogen 3 × 8 (70 × 37)", "width_mm": Decimal(70), "height_mm": Decimal(37),
     "sheet": {"cols": 3, "rows": 8, "margin_x": 0, "margin_y": 0.5, "gap_x": 0, "gap_y": 0}, "elements": [
        _t("name", 5, 4, 60, 9, 3.8, True, lines=2), _qr(47, 15, 17), _t("date_line", 5, 15, 40, 4.4, 3.5, True),
        _t("frozen_line", 5, 20, 40, 3.6, 2.8), _t("quantity", 5, 24, 40, 3.6, 2.8), _t("number", 5, 28.4, 40, 3.8, 2.8, True)]},
]
FIELDS = {
    "name": "Name", "brand": "Marke", "number": "Inventarnummer", "code": "Scan-Code", "quantity": "Menge", "location": "Lagerort",
    "date_line": "MHD oder Verbrauchsdatum", "best_before": "MHD", "use_by": "Verbrauchsdatum", "frozen_line": "Eingefroren am",
    "opened_line": "Geöffnet am", "lot_number": "Chargennummer", "serial": "Seriennummer", "household": "Haushalt",
    "printed": "Druckdatum", "text": "Freier Text", "image": "Produktbild",
}
