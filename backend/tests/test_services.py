import io
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest
import zxingcpp
from PIL import Image
from sqlalchemy import select

from inventra import barcodes, netguard
from inventra.errors import Invalid
from inventra.labels import printing
from inventra.models import Automation, AutomationRun, StockLot
from inventra.services import automations, notifications

TODAY = date.today()


def picture(size=(3000, 2000), color="orange") -> bytes:
    image, out = Image.new("RGB", size, color), io.BytesIO()
    exif = Image.Exif()
    exif[0x010F], exif[0x8825] = "Geheime Kamera", {1: "N", 2: (50.0, 0.0, 0.0)}
    image.save(out, "JPEG", exif=exif)
    return out.getvalue()


# --- Barcodes --------------------------------------------------------------------------------------


def test_barcodes():
    assert barcodes.normalize("012345678905") == barcodes.normalize("0012345678905")  # UPC-A = EAN-13
    info = barcodes.parse("]d2010400638133393117270115" + "10AB12\x1d21XYZ")
    assert (info.code, info.use_by, info.lot_number, info.serial) == ("4006381333931", date(2027, 1, 15), "AB12", "XYZ")
    assert barcodes.parse("(01)04006381333931(15)270200").best_before == date(2027, 2, 28)
    assert not barcodes.check_digit_ok("4006381333932")


# --- Dateien ---------------------------------------------------------------------------------------


async def test_upload_strips_metadata(api):
    done = await api.post("/files?purpose=product", files={"file": ("a.jpg", picture())})
    data = (await api.get(f"/files/{done['id']}")).content
    stored = Image.open(io.BytesIO(data))
    assert b"Geheime Kamera" not in data and not stored.getexif() and max(stored.size) <= 2400
    thumb = Image.open(io.BytesIO((await api.get(f"/files/{done['id']}?thumb=true")).content))
    assert max(thumb.size) <= 640


@pytest.mark.parametrize("content", [b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", b"MZ" + b"\0" * 50, b"", b"<html>"])
async def test_upload_rejects_other_types(api, content):
    await api.post("/files?purpose=document", files={"file": ("a.jpg", content)}, status=422)


# --- Etiketten -------------------------------------------------------------------------------------


async def test_label_codes_are_readable(api):
    p = await api.product("Rindergulasch nach Omas Rezept mit sehr langem Namen", tracking="unit", content_amount=450, content_unit="g")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": (TODAY + timedelta(30)).isoformat()}))["lots"][0]
    templates = (await api.get("/labels/templates"))["templates"]
    assert {(t["width_mm"], t["height_mm"]) for t in templates} >= {(40, 30), (50, 30), (60, 40), (62, 29)}
    for t in templates:
        job = await api.post("/labels/jobs", {"lot_ids": [lot["id"]], "template_id": t["id"]})
        image = Image.open(io.BytesIO((await api.get(f"/labels/jobs/{job['id']}/output?format=png")).content))
        texts = [r.text for r in zxingcpp.read_barcodes(image)]
        assert any(lot["number"] in x for x in texts), t["name"]
        pdf = (await api.get(f"/labels/jobs/{job['id']}/output?format=pdf")).content
        assert pdf.startswith(b"%PDF")
        assert "<svg" in (await api.get(f"/labels/jobs/{job['id']}/output?format=svg")).text
        if not t["sheet"]:
            assert (await api.get(f"/labels/jobs/{job['id']}/output?format=zpl")).text.startswith("^XA")
    assert len(await api.get("/labels/jobs")) == len(templates)
    again = await api.post(f"/labels/jobs/{job['id']}/reprint")
    assert again["id"] != job["id"]


async def test_date_is_on_every_label_of_a_dated_lot(api):
    """Auch eine Vorlage ohne Datumsfeld druckt das MHD, und ihr Code bleibt lesbar."""
    p = await api.product("Frischkäse")
    dated = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": (TODAY + timedelta(20)).isoformat(), "date_type": "use_by"}))["lots"][0]
    undated = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1}))["lots"][0]
    qr = {"type": "qr", "field": "code", "x": 33, "y": 14, "w": 15, "h": 15}
    name = {"type": "text", "field": "name", "x": 2, "y": 2, "w": 46, "h": 8, "size": 3.6}
    bare = {"name": "Ohne Datum", "width_mm": 50, "height_mm": 30, "sheet": None, "elements": [name, qr]}
    only_best_before = {**bare, "name": "Nur MHD", "elements": [name, qr, {**name, "field": "best_before", "y": 12, "h": 4, "w": 30}]}
    for template in (bare, only_best_before):
        t = await api.post("/labels/templates", template)
        job = await api.post("/labels/jobs", {"lot_ids": [dated["id"], undated["id"]], "template_id": t["id"]})
        assert "Zu verbrauchen bis" in (await api.get(f"/labels/jobs/{job['id']}/output?format=zpl")).text
        image = Image.open(io.BytesIO((await api.get(f"/labels/jobs/{job['id']}/output?format=png")).content))
        assert len(zxingcpp.read_barcodes(image)) == 1
        plain = await api.post("/labels/jobs", {"lot_ids": [undated["id"]], "template_id": t["id"]})
        assert "MHD" not in (await api.get(f"/labels/jobs/{plain['id']}/output?format=zpl")).text


async def test_label_for_bulk_lot_resolves(api):
    p = await api.product("Lose Ware")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 4}))["lots"][0]
    job = await api.post("/labels/jobs", {"lot_ids": [lot["id"]]})
    image = Image.open(io.BytesIO((await api.get(f"/labels/jobs/{job['id']}/output?format=png")).content))
    code = zxingcpp.read_barcodes(image)[0].text
    assert (await api.post("/scan", {"code": code}))["lot"]["id"] == lot["id"]


async def test_printers_only_in_private_network(api):
    await api.post("/printers", {"name": "X", "kind": "zpl", "uri": "http://192.168.1.5"}, status=422)
    for host in ("127.0.0.1", "169.254.169.254", "8.8.8.8"):
        with pytest.raises(Invalid):
            await printing.resolve_private(host, 9100)
    assert await printing.resolve_private("192.168.1.50", 9100)


async def test_unreachable_printer_is_reported(home):
    from inventra import jobs

    api = home.api
    printer = await api.post("/printers", {"name": "Zebra", "kind": "zpl", "uri": "tcp://127.0.0.1:9100"})
    item = await api.post("/items", {"name": "Bohrer"})
    job = await api.post("/labels/jobs", {"item_ids": [item["id"]], "printer_id": printer["id"]})
    assert job["status"] == "queued"
    await jobs.print_job(job["id"], str(home.hid))
    row = (await api.get("/labels/jobs"))[0]
    assert row["status"] == "failed" and row["error"]


# --- Automatisierungen -----------------------------------------------------------------------------


async def run_all(home) -> int:
    async with home.ctx(source="system") as ctx:
        return sum([await automations.run(ctx, a) for a in await ctx.db.scalars(select(Automation).where(Automation.active))])


async def test_expiry_notification_once(home):
    api = home.api
    p = await api.product("Quark", min_stock=0)
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": (TODAY + timedelta(1)).isoformat()})
    assert await run_all(home) == 1
    assert await run_all(home) == 0
    inbox = await api.get("/notifications")
    assert inbox["unread"] == 1 and "Quark (morgen)" in inbox["items"][0]["body"]
    await api.post("/notifications/read", {}, status=204)
    assert (await api.get("/notifications"))["unread"] == 0


async def test_low_stock_fills_shopping_list_once(home):
    api = home.api
    await api.post("/automations", {"name": "Nachkaufen", "trigger": "stock_low", "action": "shopping_add"})
    p = await api.product("Zucker", min_stock=2)
    await run_all(home)
    await run_all(home)
    target = (await api.get("/shopping/lists"))[0]["id"]
    entries = await api.get(f"/shopping/lists/{target}/items")
    assert [(e["name"], e["quantity"]) for e in entries] == [("Zucker", 2)]
    assert p


async def test_frozen_goods_get_a_label(home):
    api = home.api
    await api.post("/automations", {"name": "Etikett", "trigger": "product_frozen", "action": "print_label"})
    p = await api.product("Suppe")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1}))["lots"][0]
    await api.post("/stock/state", {"lot_ids": [lot["id"]], "state": "freeze"})
    await run_all(home)
    assert [j["title"] for j in await api.get("/labels/jobs")] == ["Suppe"]


async def test_failed_rule_is_visible(home):
    api = home.api
    rule = await api.post("/automations", {"name": "KI", "trigger": "product_added", "action": "ai_analysis"})
    p = await api.product("Salz")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1})
    await run_all(home)
    runs = await api.get(f"/automations/{rule['id']}/runs")
    assert runs[0]["status"] == "failed" and "Schlüssel" in runs[0]["detail"]


async def test_webhook_rejects_private_target(home):
    rule = await home.api.post("/automations", {"name": "Hook", "trigger": "product_added", "action": "webhook", "config": {"url": "http://127.0.0.1/x"}})
    assert rule["webhook_secret"].startswith("whsec_")
    async with home.ctx() as ctx:
        with pytest.raises(Invalid):
            await automations.call_webhook(ctx, rule["id"], "k", [])


async def test_invalid_rules(api):
    for body in ({"trigger": "schedule", "action": "notify"}, {"trigger": "stock_low", "action": "print_label"}, {"trigger": "x", "action": "notify"}):
        await api.post("/automations", body, status=422)


def test_quiet_hours(monkeypatch):
    class Clock(datetime):
        hour_now = 23

        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 1, cls.hour_now, 30, tzinfo=tz)

    monkeypatch.setattr(notifications, "datetime", Clock)
    p = notifications.DEFAULT_PREFS
    results = []
    for hour in (23, 3, 7, 12):
        Clock.hour_now = hour
        results.append(notifications.in_quiet_hours(p, "Europe/Berlin"))
    assert results == [True, True, False, False]


async def test_deleted_notifications_stay_away(home):
    """Gelöschte Mitteilungen verschwinden samt Inhalt und entstehen durch dieselbe Meldung nicht neu."""
    async with home.ctx() as ctx:
        for n in range(3):
            await notifications.send(ctx, kind="expiry", title=f"Milch {n}", dedupe=f"m{n}")
    items = (await home.api.get("/notifications"))["items"]
    assert (await home.api.post("/notifications/delete", {"ids": [items[0]["id"]]}))["deleted"] == 1
    async with home.ctx() as ctx:
        assert sum([await notifications.send(ctx, kind="expiry", title="Milch", dedupe=f"m{n}") for n in range(3)]) == 0
    left = await home.api.get("/notifications")
    assert left["unread"] == 2 and items[0]["id"] not in {i["id"] for i in left["items"]}
    assert (await home.api.post("/notifications/delete", {}))["deleted"] == 2
    assert (await home.api.get("/notifications"))["items"] == []


async def test_push_test_reports_the_result(api, monkeypatch):
    assert "nicht angemeldet" in (await api.post("/push/test", {}))["problem"]
    endpoint = "https://web.push.apple.com/geraet"
    await api.post("/push/subscriptions", {"endpoint": endpoint, "keys": {"p256dh": "a", "auth": "b"}}, status=201)
    answer = {"status": 201}

    def service(*_a, **_kw):
        if answer["status"] >= 400:
            raise notifications.WebPushException("nein", response=SimpleNamespace(status_code=answer["status"], text="{}"))

    monkeypatch.setattr(notifications, "webpush", service)
    assert await api.post("/push/test", {"endpoint": endpoint}) == {"devices": 1, "sent": 1, "problem": None}
    answer["status"] = 403
    assert "abgelehnt" in (await api.post("/push/test", {}))["problem"]
    answer["status"] = 410
    assert (await api.post("/push/test", {}))["problem"] == notifications.GONE
    assert (await api.post("/push/test", {}))["devices"] == 0


async def test_push_only_to_known_services(api):
    assert len((await api.get("/push/key"))["key"]) == 87
    await api.post("/push/subscriptions", {"endpoint": "https://intern.example/push", "keys": {"p256dh": "a", "auth": "b"}}, status=422)
    await api.post("/push/subscriptions", {"endpoint": "https://web.push.apple.com/abc", "keys": {"p256dh": "a", "auth": "b"}}, status=201)


# --- Ausgehende Abrufe -----------------------------------------------------------------------------


@pytest.mark.parametrize("url", ["http://127.0.0.1/", "http://localhost/", "http://[::1]/", "http://169.254.169.254/latest", "http://10.0.0.1/", "http://192.168.1.44/", "http://[::ffff:127.0.0.1]/", "http://0.0.0.0/",
                                 "ftp://example.org/", "file:///etc/passwd", "http://user:pw@example.org/", "http://93.184.216.34:22/", "http://2130706433/"])
async def test_ssrf(url):
    with pytest.raises(Invalid):
        await netguard.request("GET", url)


async def test_recipe_import_uses_guard(api):
    await api.post("/recipes/import-url", {"url": "http://192.168.1.44/"}, status=422)


# --- Gegenstände und Suche -------------------------------------------------------------------------


async def test_items(home):
    api = home.api
    item = await api.post("/items", {"name": "Bohrmaschine", "range_key": "tools", "serial": "BM-1", "warranty_until": (TODAY + timedelta(20)).isoformat(), "maintenance_days": 365, "maintained_on": (TODAY - timedelta(360)).isoformat()})
    assert item["number"] == "WZ-00000001"
    electronics = next(c["id"] for c in (await api.meta())["categories"] if c["name"] == "Elektronik")
    assert (await api.post("/items", {"name": "Router", "category_id": electronics}))["number"] == "IT-00000001"
    assert item["next_maintenance"] == (TODAY + timedelta(5)).isoformat()
    assert (await api.get("/items?due=warranty"))["total"] == 1 and (await api.get("/items?due=maintenance"))["total"] == 1
    done = await api.post(f"/items/{item['id']}/files?kind=photo", files={"file": ("a.jpg", picture((800, 600)))})
    assert done["image_id"] == done["assets"][0]["id"]
    await api.delete(f"/items/{item['id']}", status=409)
    await api.post("/items", {"name": "Zweite", "number": "wz-00000001"}, status=409)
    assert (await api.post("/scan", {"code": "http://testserver/s/WZ-00000001"}))["item"]["name"] == "Bohrmaschine"


async def test_search_tolerates_typos_and_synonyms(api):
    await api.product("Müsli mit Früchten", brand="Kölln")
    await api.product("Hackfleisch gemischt")
    for term, expected in (("muesli", "Müsli mit Früchten"), ("musli", "Müsli mit Früchten"), ("Koelln", "Müsli mit Früchten"), ("Faschiertes", "Hackfleisch gemischt"), ("hakfleisch", "Hackfleisch gemischt")):
        hits = await api.get("/search", params={"q": term})
        assert hits and hits[0]["title"] == expected, term
    assert await api.get("/search", params={"q": "xyzzy"}) == []


async def test_analytics_counts_waste_without_reversals(api):
    p = await api.product("Salami")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 4, "unit_price": 2})
    op = await api.post("/stock/take", {"kind": "waste", "lines": [{"product_id": p["id"], "quantity": 1}]})
    await api.post("/stock/take", {"kind": "waste", "lines": [{"product_id": p["id"], "quantity": 2}]})
    await api.post(f"/stock/operations/{op['operation_id']}/reverse")
    data = await api.get("/analytics")
    assert data["waste"]["count"] == 1 and data["waste"]["value"] == 4 and data["summary"]["value"] == 4
    insight = await api.get(f"/products/{p['id']}/insights")
    assert insight["history"][-1]["quantity"] == 2 and insight["prices"][0]["price"] == 2
    board = await api.get("/dashboard")
    assert board["consumption"][-1]["waste"] == 1


async def test_merge_products(home):
    api = home.api
    a, b = await api.product("Cola", barcodes=["4006381333931"]), await api.product("Coca Cola")
    for p in (a, b):
        await api.post("/stock/intake", {"product_id": p["id"], "quantity": 2})
    merged = await api.post(f"/products/{b['id']}/merge", {"remove_id": a["id"]})
    assert merged["quantity"] == 4 and merged["barcodes"][0]["code"] == "4006381333931"
    async with home.ctx() as ctx:
        assert len((await ctx.db.scalars(select(StockLot))).all()) == 2
        assert not (await ctx.db.scalars(select(AutomationRun))).all()


async def test_nightly_and_tick(home):
    from inventra import jobs

    await jobs.tick(0)
    await jobs.nightly(0)
    assert (await home.api.get("/system"))["version"]


# --- Externe Produktdaten --------------------------------------------------------------------------

OFF = {"code": "8076800195057", "product_name_de": "Spaghetti  N°5", "brands": "Barilla, X", "quantity": "2 x 500 g", "categories_tags": ["en:plant-based-foods-and-beverages", "en:plant-based-foods", "en:pastas", "en:spaghetti"],
       "ingredients_text_de": "_Hartweizen_grieß", "allergens_tags": ["en:gluten"], "nutriscore_grade": "a", "image_front_url": "https://boese.example/x.jpg",
       "nutrition": {"aggregated_set": {"nutrients": {"energy-kcal": {"source": "packaging", "value": 359}, "salt": {"source": "estimate", "value": 9}}}}}


@pytest.fixture
def provider(monkeypatch):
    import httpx

    from inventra.services import productdata

    state = {"status": 200, "calls": 0}

    def handler(request):
        state["calls"] += 1
        known = "openfoodfacts" in request.url.host and state["status"] == 200
        return httpx.Response(200 if known else 404 if state["status"] == 200 else state["status"], json={"product": OFF} if known else {})

    monkeypatch.setattr(productdata, "_client", httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return state


async def test_unknown_barcode_uses_open_data(api, provider):
    scan = await api.post("/scan", {"code": "8076800195057"})
    data = scan["external"]
    assert (data["name"], data["brand"], data["category"], data["content_amount"], data["pack_count"]) == ("Spaghetti N°5", "Barilla", "Nudeln, Reis & Getreide", "500", 2)
    assert data["nutrition"] == {"kcal": 359} and data["ingredients"] == "Hartweizengrieß" and data["allergens"] == ["Gluten"] and data["image_url"] is None
    calls = provider["calls"]
    await api.post("/scan", {"code": "8076800195057"})
    assert provider["calls"] == calls  # Zwischenspeicher
    p = await api.post("/products", {"name": "Meine Nudeln", "external_code": "8076800195057"})
    assert p["name"] == "Meine Nudeln" and p["category"] == "Nudeln, Reis & Getreide" and p["field_sources"]["name"] == "manual"
    await api.post(f"/products/{p['id']}/refresh")
    assert (await api.get(f"/products/{p['id']}"))["name"] == "Meine Nudeln"  # eigene Angaben bleiben


async def test_provider_outage_does_not_block(api, provider):
    provider["status"] = 503
    scan = await api.post("/scan", {"code": "4006381333931"})
    assert scan["type"] == "unknown" and scan["external"] is None and scan["unavailable"]
    await api.product("Stift", barcodes=["4006381333931"])
    assert (await api.post("/scan", {"code": "4006381333931"}))["type"] == "product"
