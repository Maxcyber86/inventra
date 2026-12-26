"""Nährstoffe, Referenzwerte und reine Rechenregeln ohne Datenbankzugriff.

Referenzwerte: Deutsche Gesellschaft für Ernährung (DGE), Referenzwerte für die Nährstoffzufuhr,
https://www.dge.de/wissenschaft/referenzwerte/ (abgerufen am 26.12.2026). Alle Werte gelten je Tag.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date

REFERENCE_SOURCE = {"label": "Deutsche Gesellschaft für Ernährung (DGE), Referenzwerte für die Nährstoffzufuhr", "url": "https://www.dge.de/wissenschaft/referenzwerte/", "retrieved": "2026-12-26"}

# Beginn der Altersgruppen in Jahren: 1–3, 4–6, 7–9, 10–12, 13–14, 15–18, 19–24, 25–50, 51–64, ab 65
AGES = (1, 4, 7, 10, 13, 15, 19, 25, 51, 65)
AGE_LABELS = ("1 bis 3 Jahre", "4 bis 6 Jahre", "7 bis 9 Jahre", "10 bis 12 Jahre", "13 bis 14 Jahre", "15 bis 18 Jahre", "19 bis 24 Jahre", "25 bis 50 Jahre", "51 bis 64 Jahre", "ab 65 Jahre")
Row = tuple[float, ...]


def _same(*values: float) -> tuple[Row, Row]:
    return values, values


@dataclass(frozen=True)
class Nutrient:
    key: str
    label: str
    unit: str
    group: str  # energy, macro, mineral, vitamin
    off: tuple[str, ...]  # Schlüssel bei Open Food Facts
    bls: str  # Kürzel im Bundeslebensmittelschlüssel
    reference: tuple[Row, Row] | None = None  # männlich, weiblich je Altersgruppe
    note: str = ""


NUTRIENTS: tuple[Nutrient, ...] = (
    Nutrient("kcal", "Energie", "kcal", "energy", ("energy-kcal",), "ENERCC"),
    Nutrient("fat", "Fett", "g", "macro", ("fat",), "FAT"),
    Nutrient("saturated_fat", "davon gesättigte Fettsäuren", "g", "macro", ("saturated-fat",), "FASAT"),
    Nutrient("carbohydrates", "Kohlenhydrate", "g", "macro", ("carbohydrates",), "CHO"),
    Nutrient("sugars", "davon Zucker", "g", "macro", ("sugars",), "SUGAR"),
    Nutrient("fiber", "Ballaststoffe", "g", "macro", ("fiber",), "FIBT", None, "Erwachsene mindestens 30 g am Tag, für Kinder 14,6 g je 1.000 kcal als Orientierung."),
    Nutrient("protein", "Eiweiß", "g", "macro", ("proteins",), "PROT625",
             ((14, 18, 26, 37, 50, 62, 57, 57, 55, 67), (14, 18, 26, 38, 49, 48, 48, 48, 47, 57))),
    Nutrient("salt", "Salz", "g", "macro", ("salt",), "NACL"),
    Nutrient("calcium", "Calcium", "mg", "mineral", ("calcium",), "CA", _same(600, 750, 900, 1100, 1200, 1200, 1000, 1000, 1000, 1000)),
    Nutrient("iron", "Eisen", "mg", "mineral", ("iron",), "FE",
             ((7, 7, 10, 14, 11, 11, 11, 11, 11, 11), (7, 7, 10, 14, 16, 16, 16, 16, 16, 14)), "Für Frauen bis 64 Jahre gilt der Wert vor den Wechseljahren, danach sind es 14 mg."),
    Nutrient("magnesium", "Magnesium", "mg", "mineral", ("magnesium",), "MG",
             ((170, 190, 240, 260, 280, 330, 350, 350, 350, 350), (170, 190, 240, 230, 240, 260, 300, 300, 300, 300))),
    Nutrient("zinc", "Zink", "mg", "mineral", ("zinc",), "ZN",
             ((3, 4, 6, 9, 12, 14, 14, 14, 14, 14), (3, 4, 6, 8, 10, 11, 8, 8, 8, 8)), "Für Erwachsene gilt der Wert bei mittlerer Phytatzufuhr."),
    Nutrient("iodine", "Jod", "µg", "mineral", ("iodine",), "ID", _same(90, 90, 120, 120, 150, 150, 150, 150, 150, 150), "Jodsalz zählt nur mit, wenn es als Zutat erfasst ist."),
    Nutrient("potassium", "Kalium", "mg", "mineral", ("potassium",), "K", _same(1100, 1300, 2000, 2900, 3600, 4000, 4000, 4000, 4000, 4000)),
    Nutrient("vitamin_a", "Vitamin A", "µg", "vitamin", ("vitamin-a",), "VITAA",
             ((300, 350, 450, 600, 800, 950, 850, 850, 850, 800), (300, 350, 450, 600, 700, 800, 700, 700, 700, 700))),
    Nutrient("vitamin_c", "Vitamin C", "mg", "vitamin", ("vitamin-c",), "VITC",
             ((20, 30, 45, 65, 85, 105, 110, 110, 110, 110), (20, 30, 45, 65, 85, 90, 95, 95, 95, 95))),
    Nutrient("vitamin_d", "Vitamin D", "µg", "vitamin", ("vitamin-d",), "VITD", _same(*[20.0] * 10),
             "Der Wert gilt ohne Eigenbildung durch Sonnenlicht. Über Lebensmittel allein wird er fast nie erreicht."),
    Nutrient("vitamin_e", "Vitamin E", "mg", "vitamin", ("vitamin-e",), "VITE", _same(*[8.0] * 10)),
    Nutrient("vitamin_b1", "Vitamin B1", "mg", "vitamin", ("vitamin-b1",), "THIA",
             ((0.6, 0.7, 0.9, 1.0, 1.2, 1.4, 1.3, 1.2, 1.2, 1.1), (0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.0, 1.0, 1.0, 1.0))),
    Nutrient("vitamin_b2", "Vitamin B2", "mg", "vitamin", ("vitamin-b2",), "RIBF",
             ((0.7, 0.8, 1.0, 1.1, 1.4, 1.6, 1.4, 1.4, 1.3, 1.3), (0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.1, 1.1, 1.0, 1.0))),
    Nutrient("vitamin_b6", "Vitamin B6", "mg", "vitamin", ("vitamin-b6",), "VITB6",
             ((0.6, 0.7, 1.0, 1.2, 1.5, 1.6, 1.6, 1.6, 1.6, 1.6), (0.6, 0.7, 1.0, 1.2, 1.4, 1.4, 1.4, 1.4, 1.4, 1.4))),
    Nutrient("folate", "Folat", "µg", "vitamin", ("folates", "vitamin-b9"), "FOL", _same(120, 140, 180, 240, 300, 300, 300, 300, 300, 300)),
    Nutrient("vitamin_b12", "Vitamin B12", "µg", "vitamin", ("vitamin-b12",), "VITB12", _same(1.5, 2.0, 2.5, 3.5, 4.0, 4.0, 4.0, 4.0, 4.0, 4.0)),
)
BY_KEY = {n.key: n for n in NUTRIENTS}
IN_GRAMS = {"g": 1.0, "mg": 1e-3, "µg": 1e-6, "μg": 1e-6, "ug": 1e-6, "mcg": 1e-6}

# Richtwerte für die Energiezufuhr in kcal je Tag für PAL 1,4 / 1,6 / 1,8; für 1 bis 3 Jahre gibt es keinen Wert bei 1,8
ENERGY: dict[str, tuple[tuple[int, int, int], ...]] = {
    "m": ((1200, 1300, 1300), (1400, 1600, 1800), (1700, 1900, 2100), (1900, 2200, 2400), (2300, 2600, 2900), (2600, 3000, 3400), (2400, 2800, 3100), (2300, 2700, 3000), (2200, 2500, 2800), (2100, 2500, 2800)),
    "w": ((1100, 1200, 1200), (1300, 1500, 1700), (1500, 1800, 2000), (1700, 2000, 2200), (1900, 2200, 2500), (2000, 2300, 2600), (1900, 2200, 2500), (1800, 2100, 2400), (1700, 2000, 2200), (1700, 1900, 2100)),
}
ACTIVITY = {"low": 0, "medium": 1, "high": 2}
# Übliche Aufteilung der Tagesenergie. Annahme von Inventra, kein Referenzwert.
SLOT_SHARE = {"breakfast": 0.25, "lunch": 0.30, "dinner": 0.30, "snack": 0.15}


def convert(value: float, unit: str, key: str) -> float | None:
    """Rechnet in die Einheit des Nährstoffs um; unbekannte Einheiten werden verworfen statt geraten."""
    target = BY_KEY[key].unit
    unit = unit.strip()
    if key == "kcal":
        factor = {"kcal": 1.0, "kJ": 1 / 4.184}.get(unit)
        return None if factor is None else round(value * factor, 1)
    if unit not in IN_GRAMS:
        return None
    return float(f"{value * IN_GRAMS[unit] / IN_GRAMS[target]:.6g}")


def clean(values: Mapping[str, float]) -> dict[str, float]:
    """Nur bekannte Nährstoffe mit möglichen Mengen je 100 g."""
    out = {}
    for key, value in values.items():
        if key not in BY_KEY or value is None or value != value or value < 0:
            continue
        unit = BY_KEY[key].unit
        if value <= (900 if key == "kcal" else 100 / IN_GRAMS[unit]):
            out[key] = float(value)
    return out


def warnings(values: Mapping[str, float]) -> list[str]:
    """Widersprüche innerhalb einer Nährwerttabelle."""
    v, out = values, []
    if "sugars" in v and "carbohydrates" in v and v["sugars"] > v["carbohydrates"] + 0.5:
        out.append("Zucker liegt über den Kohlenhydraten.")
    if "saturated_fat" in v and "fat" in v and v["saturated_fat"] > v["fat"] + 0.5:
        out.append("Gesättigte Fettsäuren liegen über dem Fett.")
    if sum(v.get(k, 0) for k in ("fat", "carbohydrates", "protein", "fiber", "salt")) > 102:
        out.append("Die Bestandteile ergeben zusammen mehr als 100 g.")
    if all(k in v for k in ("kcal", "fat", "carbohydrates", "protein")):
        low = 9 * v["fat"] + 4 * v["carbohydrates"] + 4 * v["protein"]
        # Alkohol, Polyole und Ballaststoffe verschieben den Wert, daher großzügig
        if abs(v["kcal"] - low - 2 * v.get("fiber", 0)) > max(30, 0.25 * low):
            out.append("Der Energiewert passt nicht zu Fett, Kohlenhydraten und Eiweiß.")
    return out


def age_on(year: int, month: int, today: date) -> int:
    return today.year - year - (today.month < month)


def group(age: int) -> int | None:
    """Index der Altersgruppe; für Säuglinge gelten eigene Regeln, hier gibt es keine Planung."""
    return None if age < AGES[0] else max(i for i, start in enumerate(AGES) if age >= start)


def daily(age: int, sex: str, activity: str) -> dict[str, float] | None:
    index = group(age)
    if index is None:
        return None
    side = 0 if sex == "m" else 1
    kcal = ENERGY[sex][index][ACTIVITY[activity]]
    out: dict[str, float] = {"kcal": kcal}
    for n in NUTRIENTS:
        if n.reference:
            out[n.key] = n.reference[side][index]
    out["fiber"] = 30 if age >= 19 else round(14.6 * kcal / 1000, 1)
    return out


@dataclass
class Totals:
    """Summe einer Mahlzeit. known zählt je Nährstoff, für wie viel Gramm überhaupt ein Wert vorlag."""

    amounts: dict[str, float]
    known: dict[str, float]
    grams: float = 0.0
    unmeasured: int = 0  # Zutaten ohne bestimmbares Gewicht
    lines: int = 0

    @classmethod
    def empty(cls) -> "Totals":
        return cls({}, {})

    def add(self, grams: float, per_100: Mapping[str, float]) -> None:
        self.grams += grams
        self.lines += 1
        for key, value in per_100.items():
            self.amounts[key] = self.amounts.get(key, 0) + value * grams / 100
            self.known[key] = self.known.get(key, 0) + grams

    def plus(self, other: "Totals", factor: float = 1.0) -> None:
        self.grams += other.grams * factor
        self.unmeasured += other.unmeasured
        self.lines += other.lines
        for key, value in other.amounts.items():
            self.amounts[key] = self.amounts.get(key, 0) + value * factor
        for key, value in other.known.items():
            self.known[key] = self.known.get(key, 0) + value * factor

    def share(self, key: str) -> float:
        """Anteil des Gewichts mit bekanntem Wert, 0 bis 1."""
        return min(self.known.get(key, 0) / self.grams, 1.0) if self.grams else 0.0

    def as_dict(self) -> dict[str, object]:
        return {"amounts": {k: rounded(v) for k, v in self.amounts.items()}, "known": {k: round(self.share(k), 2) for k in self.known},
                "grams": round(self.grams), "unmeasured": self.unmeasured}


def rounded(value: float) -> float:
    return round(value) if value >= 100 else round(value, 1) if value >= 10 else round(value, 2)


def balance(totals: Totals, references: Mapping[str, float], expected: float, share: float) -> list[dict[str, object]]:
    """Vergleicht den Anteil einer Person mit ihrem Referenzwert für die geplanten Mahlzeiten.

    expected: Summe der Tagesanteile aller geplanten Mahlzeiten, 7 volle Tage ergeben 7,0.
    share: Anteil der Person an der gemeinsamen Mahlzeit.
    """
    rows: list[dict[str, object]] = []
    for n in NUTRIENTS:
        target = references.get(n.key)
        if not target or not expected:
            continue
        known = totals.share(n.key)
        intake = totals.amounts.get(n.key, 0) * share / expected
        percent = round(100 * intake / target)
        # Fehlen Werte für einen größeren Teil, ist „zu wenig“ keine belastbare Aussage
        low, high = (90, 110) if n.key == "kcal" else (90, None)
        if percent >= low:
            status = "over" if high and percent > high else "ok"
        else:
            status = "unknown" if known < 0.8 or totals.unmeasured > 0.1 * totals.lines else "low"
        rows.append({"key": n.key, "label": n.label, "unit": n.unit, "group": n.group, "per_day": rounded(intake), "reference": target, "percent": percent,
                     "known": round(known, 2), "status": status, "note": n.note})
    return rows


def expected_days(slots: Iterable[tuple[date, str]]) -> float:
    """Doppelte Einträge derselben Mahlzeit zählen einmal."""
    return sum(SLOT_SHARE[slot] for _, slot in set(slots))
