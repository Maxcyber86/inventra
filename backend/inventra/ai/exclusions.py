"""Gegenprobe zu Allergien und Unverträglichkeiten.

Die KI soll Ausschlüsse beachten, verlassen darf man sich darauf nicht. Deshalb prüft der Server jede Zutat noch einmal
nach festen Regeln und meldet Treffer. Lieber ein Hinweis zu viel: Entscheiden muss am Ende die Packung.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass

from ..services.catalog import fold


@dataclass(frozen=True)
class Group:
    keys: tuple[str, ...]  # Wortanfänge in der Angabe der Person
    parts: tuple[str, ...]  # Wortteile, die auf die Zutat hinweisen
    harmless: tuple[str, ...] = ()  # klingt danach, ist es aber nicht
    free: tuple[str, ...] = ()  # Zusätze auf der Zutat, die den Treffer aufheben
    whole: tuple[str, ...] = ()  # nur als ganzes Wort


_MILK = ("milch", "sahne", "rahm", "schmand", "creme fraiche", "butter", "joghurt", "jogurt", "quark", "skyr", "kefir", "molke", "kase", "feta", "mozzarella", "parmesan", "ricotta", "mascarpone", "gouda", "emmentaler", "camembert", "halloumi")
_PLANT_MILK = ("kokosmilch", "mandelmilch", "hafermilch", "sojamilch", "reismilch", "kakaobutter", "erdnussbutter", "nussbutter", "mandelbutter", "butternut", "butterbohne", "milchreis")
_NUTS = ("nuss", "mandel", "cashew", "pistazie", "pekan", "macadamia", "marzipan", "nougat")
_NO_NUTS = ("muskatnuss", "kokosnuss", "butternuss")
_SEAFOOD = ("garnele", "shrimp", "krabbe", "krebs", "hummer", "scampi")
_MOLLUSCS = ("muschel", "tintenfisch", "calamari", "auster", "schnecke")
_PORK = ("schwein", "speck", "schinken", "salami", "bacon", "gelatine")

GROUPS = (
    Group(("lakto",), _MILK, _PLANT_MILK, ("laktosefrei", "milchfrei", "vegan")),
    Group(("milch", "kuhmilch", "kase"), _MILK, _PLANT_MILK, ("milchfrei", "vegan")),
    Group(("glut", "zoliak", "weizen", "getreide"),
          ("weizen", "dinkel", "roggen", "gerste", "grunkern", "bulgur", "couscous", "griess", "nudel", "pasta", "spaghetti", "penne", "lasagne", "mehl", "brot", "toast", "semmel", "seitan", "hafer", "malz"),
          ("buchweizen", "reisnudel", "glasnudel", "maismehl", "reismehl", "mandelmehl", "kichererbsenmehl", "kartoffelmehl", "maisgriess"), ("glutenfrei",)),
    Group(("erdnuss",), ("erdnuss",), (), ("erdnussfrei",)),
    Group(("nuss",), _NUTS, _NO_NUTS, ("nussfrei",)),  # wer „Nüsse“ schreibt, meint oft auch Erdnüsse
    Group(("schalenfr",), _NUTS, (*_NO_NUTS, "erdnuss"), ("nussfrei",)),
    Group(("haselnuss",), ("haselnuss", "nougat")), Group(("walnuss",), ("walnuss",)), Group(("mandel",), ("mandel", "marzipan")), Group(("cashew",), ("cashew",)),
    Group(("ei", "eier", "huhnerei"), ("eigelb", "eiweiss", "mayonnaise", "eiernudel", "vollei"), (), ("eifrei", "vegan"), ("ei", "eier", "mayo")),
    Group(("soja",), ("soja", "tofu", "miso", "edamame", "tempeh")),
    Group(("fisch",), ("fisch", "lachs", "forelle", "hering", "makrele", "kabeljau", "dorsch", "sardine", "sardelle", "anchovi", "matjes", "zander", "scholle"), ("tintenfisch",)),
    Group(("krebstier", "krustentier"), _SEAFOOD), Group(("meeresfr",), (*_SEAFOOD, *_MOLLUSCS)), Group(("weichtier",), _MOLLUSCS),
    Group(("sellerie",), ("sellerie",)), Group(("senf",), ("senf",)), Group(("sesam",), ("sesam", "tahin", "hummus")), Group(("lupin",), ("lupin",)),
    Group(("schwein",), _PORK), Group(("fleisch", "vegetar", "vegan"), ("fleisch", "hack", "wurst", "hahnchen", "huhn", "pute", "rind", "lamm", *_PORK), ("fruchtfleisch", "rinde", "huhnerei"), ("vegan", "vegetarisch")),
)


def _plain(text: str) -> str:
    return fold(text).replace("nusse", "nuss")


def _found(group: Group, text: str) -> bool:
    if any(word in text for word in group.free):
        return False
    for word in group.harmless:
        text = text.replace(word, " ")
    return any(part in text for part in group.parts) or any(re.search(rf"\b{word}\b", text) for word in group.whole)


def _matches(wish: str, text: str) -> bool:
    words = re.findall(r"\w+", wish)
    groups = [g for g in GROUPS if any(w in g.keys if len(k) < 4 else w.startswith(k) for w in words for k in g.keys)]
    if groups:
        return any(_found(g, text) for g in groups)
    return any(w in text for w in words if len(w) > 3)


def conflicts(avoid: Iterable[str], ingredients: Iterable[tuple[str, Iterable[str]]]) -> list[str]:
    """avoid: Angaben der Personen; ingredients: Zutat und die Allergene des verknüpften Produkts."""
    rows = [(name, [_plain(name), *map(_plain, allergens)]) for name, allergens in ingredients]
    out = []
    for wish in dict.fromkeys(avoid):
        found = [name for name, texts in rows if any(_matches(_plain(wish), t) for t in texts)]
        if found:
            out.append(f"{wish}: {', '.join(dict.fromkeys(found))}")
    return out
