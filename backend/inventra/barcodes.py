"""Barcode-Normalisierung und GS1-Auswertung."""

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

GS = "\x1d"


@dataclass
class ScanInfo:
    raw: str
    code: str  # normalisierte GTIN oder Rohwert
    is_gtin: bool = False
    best_before: date | None = None
    use_by: date | None = None
    produced_on: date | None = None
    lot_number: str | None = None
    serial: str | None = None
    weight_kg: Decimal | None = None
    embedded_price: Decimal | None = None


def check_digit_ok(code: str) -> bool:
    if not code.isdigit() or len(code) not in (8, 12, 13, 14):
        return False
    digits = [int(c) for c in code]
    total = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(digits[:-1])))
    return (10 - total % 10) % 10 == digits[-1]


def normalize(code: str) -> str:
    """UPC-A wird zu EAN-13, GTIN-14 mit führender Null ebenfalls. EAN-8 bleibt achtstellig."""
    code = code.strip().replace(" ", "")
    if not check_digit_ok(code):
        return code
    if len(code) == 12:
        return "0" + code
    if len(code) == 14 and code.startswith("0"):
        inner = code[1:]
        return inner.lstrip("0").zfill(8) if inner.startswith("00000") and check_digit_ok(inner[-8:]) else inner
    return code


def _gs1_date(value: str) -> date | None:
    if not re.fullmatch(r"\d{6}", value):
        return None
    yy, mm, dd = int(value[:2]), int(value[2:4]), int(value[4:])
    year = 2000 + yy if yy < 51 else 1900 + yy
    try:
        if dd == 0:  # GS1: Tag 00 = Monatsletzter
            import calendar

            dd = calendar.monthrange(year, mm)[1]
        return date(year, mm, dd)
    except ValueError:
        return None


_FIXED = {"00": 18, "01": 14, "02": 14, "11": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2}
_VAR = {"10", "21", "22", "30", "37", "240", "241", "400", "710"}


def parse(raw: str) -> ScanInfo:
    data = raw.strip()
    for prefix in ("]d2", "]C1", "]Q3", "]e0"):
        if data.startswith(prefix):
            data = data[len(prefix):]
    paren = re.match(r"^\((\d{2,4})\)", data)
    if paren:  # Klartextschreibweise (01)...(17)...
        ais = {m[1]: m[2] for m in re.finditer(r"\((\d{2,4})\)([^(]*)", data)}
        return _from_ais(raw, ais)
    if data.startswith("01") and len(data) > 16 and check_digit_ok(data[2:16]):
        split = _split_ais(data)
        if split:
            return _from_ais(raw, split)
    digital = re.search(r"/01/(\d{8,14})(?:/|\?|$)", data) if data.startswith("http") else None
    if digital:
        ais = {"01": digital[1].zfill(14)}
        ais.update({m[1]: m[2] for m in re.finditer(r"[/?&](10|21|15|17|11)[/=]([^/?&]+)", data)})
        return _from_ais(raw, ais)
    code = normalize(data)
    info = ScanInfo(raw=raw, code=code, is_gtin=check_digit_ok(code))
    # Deutsche Instore-Codes 28/29 für Waagenware tragen ein Gewicht, keine weltweit eindeutige GTIN.
    if info.is_gtin and len(code) == 13 and code[:2] in ("28", "29"):
        info.weight_kg = Decimal(code[7:12]) / 1000
        info.is_gtin = False
    return info


def _split_ais(data: str) -> dict[str, str] | None:
    out: dict[str, str] = {}
    i = 0
    while i < len(data):
        if data[i] == GS:
            i += 1
            continue
        ai2, ai3, ai4 = data[i : i + 2], data[i : i + 3], data[i : i + 4]
        if ai2 in _FIXED:
            n = _FIXED[ai2]
            value = data[i + 2 : i + 2 + n]
            if len(value) != n:
                return None
            out[ai2] = value
            i += 2 + n
        elif re.fullmatch(r"3[1-6]\d\d", ai4):
            out[ai4] = data[i + 4 : i + 10]
            i += 10
        else:
            ai = ai2 if ai2 in _VAR else ai3 if ai3 in _VAR else None
            if ai is None:
                return None
            end = data.find(GS, i)
            end = len(data) if end == -1 else end
            out[ai] = data[i + len(ai) : end]
            i = end
    return out


def _from_ais(raw: str, ais: dict[str, str]) -> ScanInfo:
    gtin = ais.get("01") or ais.get("02") or ""
    info = ScanInfo(raw=raw, code=normalize(gtin) if gtin else raw, is_gtin=check_digit_ok(gtin))
    info.best_before = _gs1_date(ais.get("15", ""))
    info.use_by = _gs1_date(ais.get("17", ""))
    info.produced_on = _gs1_date(ais.get("11", ""))
    info.lot_number = ais.get("10") or None
    info.serial = ais.get("21") or None
    for ai, value in ais.items():
        if ai.startswith("310") and value.isdigit():
            info.weight_kg = Decimal(value) / (10 ** int(ai[3]))
    return info
