"""Erzeugt inventra/data/lebensmittel.json.gz aus der amtlichen Datei des Bundeslebensmittelschlüssels.

Aufruf im Verzeichnis backend:
    uv run --with openpyxl python -m tools.build_foods BLS_4_0_Daten_2025_DE.xlsx

Quelle: https://www.openagrar.de/receive/openagrar_mods_00112643 (Lizenz CC BY 4.0)
"""

import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

from inventra.nutrients import IN_GRAMS, NUTRIENTS

SOURCE = {
    "label": "Bundeslebensmittelschlüssel (BLS) 4.0", "publisher": "Max Rubner-Institut", "license": "CC BY 4.0", "url": "https://blsdb.de",
    "citation": "Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0, Deutsche Nährstoffdatenbank, Karlsruhe. DOI: 10.25826/Data20251217-134202-0",
    "changes": "Auswahl von Nährstoffen, Umrechnung der Einheiten. Spuren und Werte unter der Nachweis- oder Bestimmungsgrenze sind als 0 geführt.",
}
TARGET = Path(__file__).resolve().parent.parent / "inventra" / "data" / "lebensmittel.json.gz"


def main(path: str) -> None:
    sheet = load_workbook(path, read_only=True).worksheets[0]
    rows = sheet.iter_rows(values_only=True)
    header = [str(x) for x in next(rows)]
    columns = []
    for n in NUTRIENTS:
        found = [(i, m[1]) for i, h in enumerate(header) if h.split(" ")[0] == n.bls and (m := re.search(r"\[([^/\]]+)/100\s?g\]", h))]
        if len(found) != 1:
            raise SystemExit(f"Spalte für {n.bls} nicht eindeutig: {found}")
        index, unit = found[0]
        factor = 1.0 if unit == n.unit else IN_GRAMS[unit] / IN_GRAMS[n.unit]
        columns.append((index, factor))
        print(f"{n.key:14} {header[index]}  x {factor:g}")
    foods, odd = [], set()
    for row in rows:
        values: list[float | None] = []
        for index, factor in columns:
            cell = row[index]
            if isinstance(cell, int | float):
                values.append(float(f"{cell * factor:.5g}"))
            elif str(cell).strip().upper() in ("TR", "<LOQ", "<LOD", "<LOD OR <LOQ"):
                values.append(0)
            else:
                values.append(None)
                odd.add(str(cell))
        foods.append([str(row[0]), " ".join(str(row[1]).split()), values])
    print(len(foods), "Lebensmittel, ohne Wert:", odd)
    digest = hashlib.sha256(Path(path).read_bytes()).hexdigest()
    data = {"source": SOURCE | {"sha256": digest}, "keys": [n.key for n in NUTRIENTS], "foods": foods}
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    TARGET.write_bytes(gzip.compress(raw, 9, mtime=0))
    print(TARGET, TARGET.stat().st_size, "Byte")


if __name__ == "__main__":
    main(sys.argv[1])
