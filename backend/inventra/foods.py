"""Allgemeine Nährstoffdaten aus dem Bundeslebensmittelschlüssel, vor allem für lose Ware ohne Barcode."""

import gzip
import json
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

DATA = Path(__file__).resolve().parent / "data" / "lebensmittel.json.gz"
SPLIT = re.compile(r"[^a-z0-9%]+")
# Füllwörter ohne Aussage über das Lebensmittel
STOP = {"und", "mit", "ohne", "in", "aus", "der", "die", "das", "von", "zum", "bio", "frisch", "frische", "frischer", "frisches", "klein", "gross", "grosse", "kleine", "ca", "etwas"}
# Alltagsnamen, die im Bundeslebensmittelschlüssel anders heißen
ALIAS = {
    **dict.fromkeys(("nudeln", "nudel", "spaghetti", "penne", "pasta", "fusilli", "makkaroni", "tagliatelle", "farfalle", "rigatoni"), "teigwaren"),
    **dict.fromkeys(("vollmilch", "frischmilch", "kuhmilch", "milch"), "vollmilch"),
    **dict.fromkeys(("moehre", "moehren"), "karotte"), **dict.fromkeys(("ei", "eier"), "huehnerei"), **dict.fromkeys(("brokkoli", "broccoli"), "broccoli"),
    **dict.fromkeys(("basmatireis", "jasminreis", "langkornreis", "risottoreis", "milchreis"), "reis poliert"), "reis": "reis poliert", "naturreis": "reis unpoliert", "vollkornreis": "reis unpoliert",
    "paprika": "gemuesepaprika", "spitzpaprika": "gemuesepaprika", "haferflocken": "hafer flocken", "mehl": "weizen mehl 405", "weizenmehl": "weizen mehl 405", "dinkelmehl": "dinkel mehl", "sahne": "schlagsahne", "lauch": "porree",
    "rinderhackfleisch": "rind hackfleisch", "rinderhack": "rind hackfleisch", "schweinehackfleisch": "schwein hackfleisch", "hackfleisch": "rind schwein hackfleisch gemischt", "lachsfilet": "lachs", "lachsfilets": "lachs",
    "haehnchenbrustfilet": "haehnchen brustfilet", "haehnchenbrust": "haehnchen brustfilet", "putenbrust": "pute brust", "putenschnitzel": "pute brust", "schweineschnitzel": "schwein schnitzel", "rindfleisch": "rind",
    "naturjoghurt": "joghurt mild", "jogurt": "joghurt", "quark": "speisequark", "magerquark": "speisequark magerstufe", "mager": "magerstufe", "schmand": "saure sahne", "walnuesse": "walnuss", "walnusskerne": "walnuss", "haselnuesse": "haselnuss",
    "erdnuesse": "erdnuss", "cashewkerne": "cashewnuss", "cashews": "cashewnuss", "mandeln": "mandel suess", "zucker": "zucker weiss", "salz": "speisesalz", "wasser": "trinkwasser", "linsen": "linse reif", "bohnen": "bohne", "petersilie": "petersilienblatt",
    "erbsen": "erbse gruen", "salatgurke": "gurke", "mais": "zuckermais", "tomatenmark": "tomatenmark", "schinken": "kochschinken", "zwiebeln": "speisezwiebel", "zwiebel": "speisezwiebel",
}
# Zubereitungen passen nur, wenn danach gefragt wird; Zutaten stehen im Rezept meist roh
PREPARED = {"gekocht", "gesäuert", "gebraten", "gebacken", "gedünstet", "gegrillt", "geschmort", "frittiert", "getrocknet", "pulver", "gesalzen", "paniert", "konserve", "tiefgefroren", "überbacken", "pochiert", "mariniert", "gegart", "geräuchert", "kuchen", "salat", "suppe", "sauce", "eintopf"}


@dataclass(frozen=True)
class Food:
    code: str
    name: str
    values: dict[str, float]
    words: tuple[str, ...]


def fold(text: str) -> str:
    text = text.lower().replace("ß", "ss").replace("ä", "ae").replace("ö", "oe").replace("ü", "ue")
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def _stem(word: str) -> str:
    """Einheitliche Grundform für Ein- und Mehrzahl, kein sprachlich korrekter Wortstamm."""
    for _ in range(2):
        for ending in ("en", "er", "e", "n", "s"):
            if len(word) - len(ending) >= 4 and word.endswith(ending):
                word = word[: -len(ending)]
                break
    return word


def _words(text: str) -> tuple[str, ...]:
    return tuple(_stem(w) for w in SPLIT.split(fold(text)) if w and w not in STOP)


@lru_cache(maxsize=1)
def _load() -> tuple[dict[str, Any], dict[str, Food]]:
    raw = json.loads(gzip.decompress(DATA.read_bytes()))
    keys = raw["keys"]
    foods = {code: Food(code, name, {k: v for k, v in zip(keys, values, strict=True) if v is not None}, _words(name)) for code, name, values in raw["foods"]}
    return raw["source"], foods


@lru_cache(maxsize=1)
def _rarity() -> dict[str, float]:
    """Seltene Wörter sagen mehr über das Lebensmittel aus als häufige wie „rot“ oder „Fett“."""
    foods = _load()[1].values()
    count = Counter(w for food in foods for w in set(food.words))
    return {w: math.log(len(foods) / n) for w, n in count.items()}


def source() -> dict[str, Any]:
    return _load()[0]


def get(code: str | None) -> Food | None:
    return _load()[1].get(code or "")


def search(term: str, limit: int = 12) -> list[Food]:
    """Sucht über Wortanfänge. Kurze, unverarbeitete Einträge stehen vor zusammengesetzten Gerichten."""
    plain = [w for w in SPLIT.split(fold(term)) if w and w not in STOP]
    wanted = [_words(ALIAS.get(w, w)) for w in plain]
    words = [w for group in wanted for w in group]
    if not words:
        return []
    rarity, prepared = _rarity(), {_stem(fold(w)) for w in PREPARED}
    asked = {w for w in words if w in prepared}
    ranked = []
    for food in _load()[1].values():
        score = 0.0
        for word in words:
            weight = rarity.get(word, 5.0)
            if word in food.words:
                score += weight * (1.5 if food.words[0] == word else 1.0)
            elif len(word) >= 4 and any(w.startswith(word) for w in food.words):
                score += weight * (0.8 if food.words[0].startswith(word) else 0.5)
            elif len(word) >= 6 and any(word in w or (len(w) >= 5 and w in word) for w in food.words):
                score += weight * 0.35
        if score:
            extra = sum(w in prepared for w in food.words if w not in asked)
            score -= 0.25 * len(food.words) + 1.5 * extra + (2.0 if food.code[0] in "XY" else 0) - (0.8 if "roh" in food.words else 0)
            ranked.append((score, food))
    ranked.sort(key=lambda x: (-x[0], len(x[1].name), x[1].name))
    return [food for _, food in ranked[:limit]]
