import asyncio
import json
from datetime import date, timedelta
from decimal import Decimal

from inventra import jobs
from inventra.db import utcnow
from inventra.models import Receipt, ShoppingItem
from inventra.services import purchasing, recipe_import, shopping

TODAY = date.today()


async def test_purchase_books_everything_or_nothing(api):
    a = await api.product("Tomaten")
    body = {"supplier": "Markt", "lines": [{"product_id": a["id"], "quantity": 3, "total": 4.5}, {"text": "Neu", "new_product": {"name": "Pesto", "content_amount": 190, "content_unit": "g"}, "total": 2.99, "barcode": "4006381333931"},
                                           {"kind": "deposit", "text": "Pfand", "total": 0.25}, {"kind": "discount", "text": "Rabatt", "total": -1}]}
    done = await api.post("/purchases", body)
    detail = await api.get(f"/purchases/{done['id']}")
    assert detail["total"] == 6.74 and detail["supplier"] == "Markt" and len(detail["lines"]) == 4
    assert (await api.get(f"/products/{a['id']}/lots"))[0]["unit_price"] == 1.5
    assert (await api.post("/scan", {"code": "4006381333931"}))["product"]["name"] == "Pesto"
    broken = {"lines": [{"product_id": a["id"], "total": 1}, {"text": "Unbekannt"}]}
    await api.post("/purchases", broken, status=422)
    assert (await api.get(f"/products/{a['id']}"))["quantity"] == 3
    await api.post(f"/purchases/{done['id']}/reverse", status=204)
    assert (await api.get(f"/products/{a['id']}"))["quantity"] == 0
    assert await api.get("/purchases") == []


async def _receipt(home, **kw) -> str:
    async with home.ctx() as ctx:
        row = Receipt(household_id=ctx.hid, status="ready", parsed={}, error="", created_by=ctx.uid, **kw)
        ctx.db.add(row)
        await ctx.db.flush()
        return str(row.id)


async def test_receipt_is_booked_once(home):
    api, p = home.api, await home.api.product("Brot")
    first = await _receipt(home, image_hash="a")
    body = {"supplier": "Bäcker", "purchased_on": TODAY.isoformat(), "total": 3.2, "lines": [{"product_id": p["id"], "text": "LANDBROT 750", "total": 3.2}]}
    answers = await asyncio.gather(*(api.http.post("/api/v1/purchases", json=body | {"receipt_id": first}) for _ in range(4)))
    assert sorted(a.status_code for a in answers) == [201, 409, 409, 409]
    again = await _receipt(home, image_hash="b")  # neues Foto desselben Bons
    assert (await api.post("/purchases", body | {"receipt_id": again}, status=409))["code"] == "receipt_duplicate"
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 1
    async with home.ctx() as ctx:  # Zuordnung gelernt, je Händler
        supplier = (await api.meta())["suppliers"][0]["id"]
        assert (await purchasing.match_line(ctx, "Landbrot 750", supplier))["confidence"] == 1.0


async def test_shopping_flow(home):
    api = home.api
    p = await api.product("Kaffee", min_stock=2, target_stock=4)
    assert (await api.get("/shopping/suggestions"))[0]["quantity"] == 4
    target = (await api.get("/shopping/lists"))[0]["id"]
    entry = await api.post(f"/shopping/lists/{target}/items", {"name": "kaffee", "quantity": 1})
    assert entry["product_id"] == p["id"]
    merged = await api.post(f"/shopping/lists/{target}/items", {"product_id": p["id"], "quantity": 2})
    assert merged["id"] == entry["id"] and merged["quantity"] == 3
    assert await api.get("/shopping/suggestions") == []
    loose = await api.post(f"/shopping/lists/{target}/items", {"name": "Blumen"})
    await asyncio.gather(*(api.patch(f"/shopping/items/{i}", {"checked": True}) for i in (entry["id"], loose["id"])))
    lines = [{"item_id": entry["id"], "total": 15}, {"item_id": loose["id"]}]
    await api.post(f"/shopping/lists/{target}/checkout", {"lines": lines}, status=422)
    lines[1]["skip"] = True
    done = await api.post(f"/shopping/lists/{target}/checkout", {"lines": lines, "supplier": "Rösterei"})
    assert done["booked"] == 1 and (await api.get(f"/products/{p['id']}"))["quantity"] == 3
    await api.post(f"/shopping/lists/{target}/checkout", {"lines": lines}, status=409)
    assert await api.get(f"/shopping/lists/{target}/items") == []


async def test_recurring_entry_returns(home):
    api = home.api
    target = (await api.get("/shopping/lists"))[0]["id"]
    entry = await api.post(f"/shopping/lists/{target}/items", {"name": "Milch", "recur_days": 7})
    await api.patch(f"/shopping/items/{entry['id']}", {"checked": True})
    await api.post(f"/shopping/lists/{target}/clear")
    async with home.ctx() as ctx:
        assert await shopping.renew_recurring(ctx) == 0
        row = await ctx.db.get(ShoppingItem, entry["id"])
        row.checked_at = utcnow() - timedelta(days=8)
    async with home.ctx() as ctx:
        assert await shopping.renew_recurring(ctx) == 1
        assert await shopping.renew_recurring(ctx) == 0
    assert [i["name"] for i in await api.get(f"/shopping/lists/{target}/items")] == ["Milch"]


async def test_recipe_scaling_and_cooking(api):
    pasta = await api.product("Spaghetti", content_amount=500, content_unit="g", synonyms="Nudeln")
    sauce = await api.product("Passata", content_amount=700, content_unit="g", date_type="use_by")
    await api.post("/stock/intake", {"product_id": pasta["id"], "quantity": 1})
    await api.post("/stock/intake", {"product_id": sauce["id"], "quantity": 1, "printed_on": (TODAY - timedelta(1)).isoformat()})
    recipe = await api.post("/recipes", {"title": "Pasta", "servings": 2, "steps": ["Kochen"], "ingredients": [
        {"name": "Spaghetti", "quantity": 250, "unit": "g"}, {"name": "Passata", "quantity": 350, "unit": "g"}, {"name": "Safran", "quantity": 1, "unit": "g"}]})
    status = {i["name"]: i["status"] for i in recipe["ingredients"]}
    assert status == {"Spaghetti": "available", "Passata": "missing", "Safran": "unknown"}  # Verbrauchsdatum überschritten zählt nicht
    scaled = await api.get(f"/recipes/{recipe['id']}?servings=6")
    line = scaled["ingredients"][0]
    assert line["quantity"] == 750 and line["status"] == "partial" and line["missing_quantity"] == 250
    assert (await api.post(f"/recipes/{recipe['id']}/shop", {"servings": 6}))["added"] == 3
    meal = await api.post("/mealplan", {"day": TODAY.isoformat(), "recipe_id": recipe["id"], "servings": 2})
    await api.post("/recipes/cook", {"recipe_id": recipe["id"], "plan_id": meal["id"], "lines": [{"product_id": pasta["id"], "quantity": 250, "unit": "g"}]})
    assert (await api.get(f"/products/{pasta['id']}"))["quantity"] == 0.5
    plan = await api.get(f"/mealplan?start={TODAY.isoformat()}")
    assert plan[0]["cooked"]
    await api.post("/recipes/cook", {"recipe_id": recipe["id"], "plan_id": meal["id"], "lines": [{"product_id": pasta["id"], "quantity": 1}]}, status=409)


async def test_week_shopping(api):
    p = await api.product("Reis", content_amount=1000, content_unit="g")
    recipe = await api.post("/recipes", {"title": "Reispfanne", "servings": 1, "ingredients": [{"name": "Reis", "quantity": 600, "unit": "g", "product_id": p["id"]}]})
    for offset in (0, 1):
        await api.post("/mealplan", {"day": (TODAY + timedelta(offset)).isoformat(), "recipe_id": recipe["id"], "servings": 1})
    await api.post("/mealplan/shop", {"start": TODAY.isoformat()})
    target = (await api.get("/shopping/lists"))[0]["id"]
    entry = (await api.get(f"/shopping/lists/{target}/items"))[0]
    assert (entry["quantity"], entry["unit"]) == (2, "Stk")


def test_schema_org_recipe():
    data = {"@type": "Recipe", "name": "Pfannkuchen", "recipeYield": "4 Portionen", "prepTime": "PT10M", "recipeIngredient": ["250 g Mehl", "1/2 l Milch", "3 Eier", "Salz"],
            "recipeInstructions": [{"@type": "HowToStep", "text": "Verrühren."}, {"@type": "HowToStep", "text": "Backen."}]}
    result = recipe_import.from_schema(data)
    assert result["servings"] == 4 and result["prep_minutes"] == 10 and result["steps"] == ["Verrühren.", "Backen."]
    rows = [(i["name"], Decimal(str(i["quantity"])) if i["quantity"] is not None else None, i["unit"]) for i in result["ingredients"]]
    assert rows == [("Mehl", 250, "g"), ("Milch", Decimal("0.5"), "l"), ("Eier", 3, ""), ("Salz", None, "")]


async def test_import_grocy_homebox_and_csv(api):
    grocy = json.dumps([{"product": {"id": 1, "name": "Linsen", "min_stock_amount": 2}, "amount": 3, "best_before_date": "2999-12-31"}, {"product": {"id": 2, "name": "Käse"}, "amount": 1, "best_before_date": "2027-02-01"}])
    files = {"file": ("stock.json", grocy.encode())}
    check = await api.post("/import/stock/preview", files=files)
    assert check["format"] == "grocy" and check["valid"] == 2
    assert (await api.get("/products"))["total"] == 0  # Vorschau speichert nichts
    assert (await api.post("/import/stock", files=files))["booked"] == 2
    homebox = "HB.name,HB.location,HB.tags,HB.serial_number,HB.purchase_price,HB.field.Farbe,HB.warranty_expires\nBohrer,Haus / Werkstatt,Werkzeug,B-77,129.90,blau,0001-01-01\n"
    check = await api.post("/import/items/preview", files={"file": ("hb.csv", homebox.encode())})
    assert check["format"] == "homebox" and check["new_locations"] == ["Werkstatt"]
    await api.post("/import/items", files={"file": ("hb.csv", homebox.encode())})
    item = (await api.get("/items"))["items"][0]
    assert item["serial"] == "B-77" and item["custom"] == {"Farbe": "blau"} and item["location"] == "Werkstatt" and item["price"] == 129.9
    bad = "Name;Menge;MHD\nApfel;5;01.02.2027\nBirne;viele;\n;3;\n"
    check = await api.post("/import/stock/preview", files={"file": ("b.csv", bad.encode("cp1252"))})
    assert (check["valid"], check["errors"]) == (1, 2)
    await api.post("/import/stock", files={"file": ("b.csv", bad.encode())}, status=422)
    assert (await api.post("/import/stock?skip_errors=true", files={"file": ("b.csv", bad.encode())}))["booked"] == 1


async def test_export_roundtrip(home, other):
    api = home.api
    p = await api.product("Öl & Essig", content_amount=750, content_unit="ml")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 2.5, "printed_on": "2027-05-01", "unit_price": 1.29})
    await api.product("=HYPERLINK(1)")
    csv = (await api.get("/export/stock")).content
    assert csv.startswith(b"\xef\xbb\xbf")
    assert "'=HYPERLINK" in (await api.get("/export/products")).text
    await other.api.post("/import/stock", files={"file": ("x.csv", csv)})
    copy = (await other.api.get("/products"))["items"][0]
    assert (copy["name"], copy["quantity"], copy["next_expiry"]) == ("Öl & Essig", 2.5, "2027-05-01")
    import io
    import zipfile

    archive = zipfile.ZipFile(io.BytesIO((await api.get("/export/full")).content))
    tables = json.loads(archive.read("inventra.json"))["tables"]
    assert len(tables["product"]) == 2 and "household_secret" not in tables


async def test_receipt_without_ai_is_explained(api):
    error = await api.post("/receipts", files={"file": ("bon.jpg", b"x")}, status=503)
    assert error["code"] == "ai_not_configured"
    assert jobs.read_receipt.name == "read_receipt"
