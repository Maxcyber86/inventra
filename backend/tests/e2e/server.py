"""Startet Inventra mit einem frisch befüllten Beispielhaushalt für die Browsertests. Niemals gegen produktive Daten verwenden.

Aufruf: python -m tests.e2e.server [port] [leer]. Mit „leer“ beginnt die Instanz mit der Ersteinrichtung.
"""

import asyncio
import os
import random
import sys
import tempfile
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8010
EMPTY = "leer" in sys.argv
WEB = os.environ.get("E2E_WEB_URL", "http://localhost:4173")
URL = os.environ.get("INVENTRA_TEST_DATABASE_URL", "postgresql+psycopg://inventra:inventra@127.0.0.1:5433/inventra_e2e").rsplit("/", 1)[0] + ("/inventra_e2e_leer" if EMPTY else "/inventra_e2e")
for name in [k for k in os.environ if k.startswith("INVENTRA_")]:
    del os.environ[name]
os.environ |= {"INVENTRA_DATABASE_URL": URL, "INVENTRA_SECRET_KEY": "e2e-" + "x" * 40, "INVENTRA_DATA_DIR": tempfile.mkdtemp(prefix="inventra-e2e-"), "INVENTRA_ENV": "test", "INVENTRA_SETUP_TOKEN": "",
               "INVENTRA_PUBLIC_URL": WEB, "INVENTRA_MCP_PUBLIC_URL": "https://mcp.example.org"}

import httpx  # noqa: E402
import psycopg  # noqa: E402
import uvicorn  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

EMAIL, PASSWORD = "test@example.org", "Sehr-sicher-4711"
PLAIN = URL.replace("postgresql+psycopg://", "postgresql://")

# Name, Marke, Kategorie, Lagerort, Inhalt, Einheit, Menge, Tage bis Datum, Preis, Mindestbestand, Datumsart
FOOD: list[tuple] = [
    ("Vollmilch 3,8 %", "Berghof", "Milch & Eier", "Kühlschrank", 1, "l", 3, 4, 1.39, 2, "best_before"),
    ("Hähnchenbrustfilet", "Landgut", "Fleisch & Wurst", "Kühlschrank", 400, "g", 1, 1, 5.49, 0, "use_by"),
    ("Rinderhackfleisch", "Landgut", "Fleisch & Wurst", "Kühlschrank", 500, "g", 1, -1, 4.99, 0, "use_by"),
    ("Naturjoghurt", "Berghof", "Milch & Eier", "Kühlschrank", 500, "g", 2, -2, 0.99, 1, "best_before"),
    ("Eier, Freiland", "Hof Sonnleite", "Milch & Eier", "Kühlschrank", 10, "Stk", 1, 9, 2.99, 1, "best_before"),
    ("Gouda jung", "Käserei Nord", "Käse", "Kühlschrank", 400, "g", 1, 16, 3.79, 0, "best_before"),
    ("Butter", "Berghof", "Milch & Eier", "Kühlschrank", 250, "g", 2, 27, 2.19, 1, "best_before"),
    ("Spaghetti Nr. 5", "Molino", "Nudeln, Reis & Getreide", "Vorratsschrank", 500, "g", 6, 420, 1.29, 3, "best_before"),
    ("Basmatireis", "Himalaya", "Nudeln, Reis & Getreide", "Vorratsschrank", 1, "kg", 2, 510, 3.49, 1, "best_before"),
    ("Passierte Tomaten", "Pomodoro", "Konserven & Gläser", "Vorratsschrank", 500, "g", 5, 300, 0.89, 4, "best_before"),
    ("Kichererbsen", "Pomodoro", "Konserven & Gläser", "Vorratsschrank", 400, "g", 3, 640, 0.95, 2, "best_before"),
    ("Kokosmilch", "Lotus", "Konserven & Gläser", "Vorratsschrank", 400, "ml", 2, 380, 1.59, 2, "best_before"),
    ("Haferflocken, zart", "Mühle Karl", "Frühstück & Aufstriche", "Vorratsschrank", 500, "g", 1, 200, 0.79, 2, "best_before"),
    ("Kaffeebohnen Crema", "Rösterei Hafen", "Getränke", "Vorratsschrank", 1, "kg", 1, 150, 13.99, 1, "best_before"),
    ("Olivenöl nativ extra", "Kalamon", "Gewürze, Öle & Saucen", "Vorratsschrank", 750, "ml", 1, 330, 8.99, 1, "best_before"),
    ("Weizenmehl Type 405", "Mühle Karl", "Backen & Süßen", "Vorratsschrank", 1, "kg", 2, 240, 0.85, 1, "best_before"),
    ("Blattspinat", "Frostfeld", "Tiefkühl", "Gefrierschrank", 450, "g", 3, 290, 1.49, 1, "best_before"),
    ("Lachsfilet", "Nordfang", "Fisch", "Gefrierschrank", 250, "g", 4, 180, 5.99, 2, "best_before"),
    ("Erbsen, fein", "Frostfeld", "Tiefkühl", "Gefrierschrank", 750, "g", 1, 400, 1.79, 1, "best_before"),
    ("Mineralwasser medium", "Quellwald", "Getränke", "Getränke", 1, "l", 12, 260, 0.49, 6, "best_before"),
    ("Apfelsaft naturtrüb", "Streuobst", "Getränke", "Getränke", 1, "l", 4, 190, 1.89, 2, "best_before"),
    ("Zwiebeln", None, "Obst & Gemüse", "Vorratsraum", 1, "kg", 1, None, 1.29, 0, "none"),
]
HOUSEHOLD: list[tuple] = [
    ("Spülmaschinentabs", "Blank", "Reinigung", "Vorratsraum", 1, 2, 7.99), ("Küchenrolle", None, "Papier & Hygiene", "Vorratsraum", 6, 4, 0.75),
    ("Toilettenpapier", None, "Papier & Hygiene", "Vorratsraum", 14, 8, 0.45), ("AA-Batterien", "Volta", "Verbrauchsmaterial", "Keller", 8, 4, 0.6),
    ("Vollwaschmittel", "Blank", "Reinigung", "Vorratsraum", 1, 1, 12.49),
]
ITEMS: list[dict] = [
    {"name": "Notebook ThinkPad T14", "manufacturer": "Lenovo", "model": "T14 Gen 5", "serial": "PF-4K2X91", "category": "Elektronik", "location": "Küche", "price": 1489, "bought": 700, "warranty": 32, "condition": "good"},
    {"name": "Akkuschrauber", "manufacturer": "Bosch Professional", "model": "GSR 18V-55", "serial": "3601JH52", "category": "Werkzeug", "location": "Keller", "price": 189, "bought": 420, "warranty": 310, "condition": "good"},
    {"name": "Kaffeevollautomat", "manufacturer": "Jura", "model": "E8", "serial": "J8-22093", "category": "Küchengeräte", "location": "Küche", "price": 1049, "bought": 900, "warranty": -170, "maintenance_days": 90, "maintained": 95, "condition": "used"},
    {"name": "Bohrhammer", "manufacturer": "Makita", "model": "HR2630", "category": "Werkzeug", "location": "Keller", "price": 159, "bought": 1300, "status": "lent", "lent_to": "Nachbarn", "condition": "used"},
]


async def seed() -> None:
    from inventra.main import app

    rnd = random.Random(7)
    today = date.today()
    async with app.router.lifespan_context(app), httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=WEB, headers={"X-Requested-With": "inventra", "Origin": WEB}, timeout=60) as http:

        async def call(method: str, path: str, body: object = None) -> dict:
            r = await http.request(method, f"/api/v1{path}", json=body)
            if r.status_code >= 400:
                raise RuntimeError(f"{method} {path}: {r.status_code} {r.text}")
            return r.json() if r.content else {}

        await call("POST", "/setup", {"name": "Alex Beispiel", "email": EMAIL, "password": PASSWORD, "household": "Zuhause", "timezone": "Europe/Berlin", "currency": "EUR", "locale": "de-DE", "token": ""})
        await call("PATCH", "/auth/me", {"prefs": {"onboarded": True}})
        meta = await call("GET", "/meta")
        place = {x["name"]: x["id"] for x in meta["locations"]}
        category = {x["name"]: x["id"] for x in meta["categories"]}
        ids: dict[str, str] = {}
        for index, (name, brand, cat, loc, amount, unit, count, days, price, minimum, kind) in enumerate(FOOD):
            product = await call("POST", "/products", {"name": name, "brand": brand, "category_id": category[cat], "default_location_id": place[loc], "content_amount": amount, "content_unit": unit, "min_stock": minimum,
                                                       "target_stock": minimum * 2 or None, "date_type": kind, "tracking": "unit" if loc == "Gefrierschrank" else "lot", "barcodes": [f"40{index:010d}"[:12] + str(_check(f"40{index:010d}"[:12]))]})
            ids[name] = product["id"]
            for week in range(12, 0, -1):  # Verlauf für Auswertungen: einkaufen und wieder verbrauchen
                if rnd.random() < 0.45:
                    n = rnd.randint(1, 3)
                    await call("POST", "/purchases", {"supplier": rnd.choice(["Rewe", "Edeka", "Aldi", "Wochenmarkt"]), "purchased_on": str(today - timedelta(weeks=week)),
                                                      "lines": [{"product_id": ids[name], "quantity": n, "total": round(n * price, 2), "location_id": place[loc], "printed_on": str(today + timedelta(days=30)) if days else None}]})
                    waste = rnd.random() < 0.08
                    await call("POST", "/stock/take", {"kind": "waste" if waste else "consume", "reason": "Verdorben" if waste else "", "lines": [{"product_id": ids[name], "quantity": n}]})
                    HISTORY.append(week)
            await call("POST", "/stock/intake", {"product_id": ids[name], "quantity": count, "location_id": place[loc], "printed_on": str(today + timedelta(days=days)) if days is not None else None, "unit_price": price,
                                                 "purchased_on": str(today - timedelta(days=rnd.randint(1, 9))), "supplier": "Rewe"})
        for name, brand, cat, loc, count, minimum, price in HOUSEHOLD:
            product = await call("POST", "/products", {"name": name, "brand": brand, "kind": "household", "category_id": category[cat], "default_location_id": place[loc], "min_stock": minimum, "date_type": "none"})
            ids[name] = product["id"]
            await call("POST", "/stock/intake", {"product_id": product["id"], "quantity": count, "location_id": place[loc], "unit_price": price})
        for item in ITEMS:
            await call("POST", "/items", {"name": item["name"], "manufacturer": item["manufacturer"], "model": item["model"], "serial": item.get("serial"), "category_id": category[item["category"]], "location_id": place[item["location"]],
                                          "price": item["price"], "purchased_on": str(today - timedelta(days=item["bought"])), "warranty_until": str(today + timedelta(days=item["warranty"])) if "warranty" in item else None,
                                          "maintenance_days": item.get("maintenance_days"), "maintained_on": str(today - timedelta(days=item["maintained"])) if "maintained" in item else None, "condition": item["condition"],
                                          "status": item.get("status", "active"), "lent_to": item.get("lent_to", ""), "supplier": "Fachhandel"})

        def line(name: str, quantity: float, unit: str, label: str | None = None) -> dict:
            return {"name": label or name, "quantity": quantity, "unit": unit, "product_id": ids.get(name)}

        pasta = await call("POST", "/recipes", {"title": "Spaghetti mit Spinat und Lachs", "servings": 2, "prep_minutes": 10, "cook_minutes": 20, "category": "Hauptgericht", "description": "Schnell, cremig und fast nur aus dem Vorrat.", "favorite": True,
                                                "ingredients": [line("Spaghetti Nr. 5", 250, "g", "Spaghetti"), line("Lachsfilet", 250, "g"), line("Blattspinat", 300, "g"), line("Zwiebeln", 100, "g", "Zwiebel"), line("Olivenöl nativ extra", 2, "EL", "Olivenöl"), {"name": "Sahne", "quantity": 150, "unit": "ml"}],
                                                "steps": ["Den Spinat auftauen lassen und gut ausdrücken. Zwiebel fein würfeln.", "Spaghetti in reichlich Salzwasser 9 Minuten bissfest kochen.", "Zwiebel in Olivenöl glasig dünsten, Lachs in Würfeln zugeben und 4 Minuten braten.", "Spinat und Sahne unterheben, 3 Minuten köcheln lassen, mit den Nudeln vermengen."]})
        curry = await call("POST", "/recipes", {"title": "Kichererbsen-Curry", "servings": 4, "prep_minutes": 15, "cook_minutes": 25, "category": "Hauptgericht", "ingredients": [line("Kichererbsen", 800, "g"), line("Kokosmilch", 400, "ml"), line("Passierte Tomaten", 500, "g"), line("Basmatireis", 300, "g"), {"name": "Currypaste", "quantity": 2, "unit": "EL"}, {"name": "Ingwer", "quantity": 20, "unit": "g"}],
                                                "steps": ["Reis waschen und garen.", "Currypaste und Ingwer anrösten.", "Tomaten, Kokosmilch und Kichererbsen zugeben, 20 Minuten köcheln lassen."]})
        porridge = await call("POST", "/recipes", {"title": "Porridge mit Apfel", "servings": 1, "prep_minutes": 3, "cook_minutes": 7, "category": "Frühstück", "ingredients": [line("Haferflocken, zart", 50, "g", "Haferflocken"), line("Vollmilch 3,8 %", 250, "ml", "Milch"), {"name": "Apfel", "quantity": 1, "unit": "Stk"}], "steps": ["Haferflocken mit Milch aufkochen.", "Apfel würfeln und unterheben."]})
        for offset, slot, recipe in ((0, "dinner", pasta), (1, "breakfast", porridge), (2, "dinner", curry), (4, "breakfast", porridge)):
            await call("POST", "/mealplan", {"day": str(today + timedelta(days=offset)), "slot": slot, "recipe_id": recipe["id"], "servings": 2})
        shopping = (await call("GET", "/shopping/lists"))[0]["id"]
        for entry in ({"product_id": ids["Haferflocken, zart"], "quantity": 2}, {"name": "Äpfel", "quantity": 6, "category_id": category["Obst & Gemüse"]}, {"name": "Sahne", "quantity": 150, "unit": "ml", "category_id": category["Milch & Eier"], "note": "für die Spaghetti"},
                      {"product_id": ids["Spülmaschinentabs"], "quantity": 1, "priority": True}, {"name": "Currypaste", "quantity": 1, "category_id": category["Gewürze, Öle & Saucen"]}):
            await call("POST", f"/shopping/lists/{shopping}/items", entry)


HISTORY: list[int] = []


def _check(digits: str) -> int:
    return (10 - sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(digits)) % 10) % 10


def backdate() -> None:
    """Das Journal kennt nur die Gegenwart. Für Auswertungen werden die Verlaufsbuchungen hier auf vergangene Wochen gelegt."""
    now = datetime.now(UTC)
    with psycopg.connect(PLAIN) as db:
        takes = db.execute("SELECT operation_id FROM stock_movement WHERE kind IN ('consume', 'waste') GROUP BY 1 ORDER BY min(occurred_at)").fetchall()
        for (operation,), week in zip(takes, HISTORY, strict=True):
            db.execute("UPDATE stock_movement SET occurred_at = %s WHERE operation_id = %s", (now - timedelta(days=week * 7 - 4), operation))
        db.execute("UPDATE stock_movement m SET occurred_at = p.purchased_on + time '17:20' FROM purchase p WHERE p.operation_id = m.operation_id")


def fake_assistant() -> None:
    """Der Assistent antwortet ohne echten Schlüssel nach festem Drehbuch, siehe tests/fake_ai.py."""
    import anthropic
    import httpx2

    from inventra.ai import client
    from tests.fake_ai import scripted

    async def fake(ctx: object) -> anthropic.AsyncAnthropic:
        return anthropic.AsyncAnthropic(api_key="test", max_retries=0, http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(scripted)))

    client.client = fake


def main() -> None:
    base, name = PLAIN.rsplit("/", 1)
    with psycopg.connect(f"{base}/postgres", autocommit=True) as db:
        db.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        db.execute(f'CREATE DATABASE "{name}"')
    command.upgrade(Config(str(Path(__file__).parents[2] / "alembic.ini")), "head")
    if not EMPTY:
        asyncio.run(seed())
        backdate()
    fake_assistant()
    uvicorn.run("inventra.main:app", host="127.0.0.1", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()
