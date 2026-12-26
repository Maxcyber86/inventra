"""Mandantentrennung: zwei Haushalte, die sich gegenseitig nichts ansehen oder ändern können."""

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.orm import aliased

from inventra.db import TenantViolation, session_scope
from inventra.models import Base, HouseholdScoped, Product, StockLot

from .conftest import Api, browser

GONE = {403, 404, 409, 422}


@pytest.fixture
async def filled(home):
    api = home.api
    product = await api.product("Geheime Schokolade", barcodes=["4006381333931"])
    lot = (await api.post("/stock/intake", {"product_id": product["id"], "quantity": 2, "individually": True}))["lots"][0]
    item = await api.post("/items", {"name": "Geheimer Tresor", "serial": "TRESOR-1"})
    recipe = await api.post("/recipes", {"title": "Geheimrezept", "ingredients": [{"name": "Schokolade"}]})
    lists = await api.get("/shopping/lists")
    entry = await api.post(f"/shopping/lists/{lists[0]['id']}/items", {"name": "Geheimzutat"})
    purchase = await api.post("/purchases", {"lines": [{"product_id": product["id"], "total": 3}], "supplier": "Geheimladen"})
    job = await api.post("/labels/jobs", {"lot_ids": [lot["id"]]})
    meal = await api.post("/mealplan", {"day": "2026-01-01", "title": "Geheimessen"})
    template = (await api.get("/labels/templates"))["templates"][0]
    rule = (await api.get("/automations"))["automations"][0]
    return {"product": product["id"], "lot": lot["id"], "number": lot["number"], "item": item["id"], "recipe": recipe["id"], "list": lists[0]["id"], "entry": entry["id"], "purchase": purchase["id"],
            "operation": purchase["operation_id"], "job": job["id"], "meal": meal["id"], "template": template["id"], "rule": rule["id"], "location": await api.location("Kühlschrank")}


async def test_foreign_ids_do_not_exist(filled, other):
    f, api = filled, other.api
    calls = [
        ("GET", f"/products/{f['product']}", None), ("PATCH", f"/products/{f['product']}", {"name": "X"}), ("GET", f"/products/{f['product']}/insights", None), ("GET", f"/stock/lots/{f['lot']}", None),
        ("POST", "/stock/intake", {"product_id": f["product"], "quantity": 1}), ("POST", "/stock/take", {"lines": [{"product_id": f["product"], "quantity": 1}]}),
        ("POST", "/stock/count", {"lines": [{"lot_id": f["lot"], "counted": 0}]}), ("POST", "/stock/state", {"lot_ids": [f["lot"]], "state": "open"}),
        ("POST", f"/stock/operations/{f['operation']}/reverse", {}), ("GET", f"/items/{f['item']}", None), ("PATCH", f"/items/{f['item']}", {"name": "X"}), ("GET", f"/recipes/{f['recipe']}", None),
        ("DELETE", f"/recipes/{f['recipe']}", None), ("GET", f"/shopping/lists/{f['list']}/items", None), ("PATCH", f"/shopping/items/{f['entry']}", {"checked": True}),
        ("GET", f"/purchases/{f['purchase']}", None), ("POST", f"/purchases/{f['purchase']}/reverse", {}), ("GET", f"/labels/jobs/{f['job']}/output", None), ("POST", "/labels/jobs", {"lot_ids": [f["lot"]]}),
        ("PATCH", f"/mealplan/{f['meal']}", {"title": "X"}), ("DELETE", f"/labels/templates/{f['template']}", None), ("PATCH", f"/automations/{f['rule']}", {"active": False}),
        ("PUT", f"/locations/{f['location']}", {"name": "X"}), ("POST", "/items", {"name": "X", "location_id": f["location"]}), ("POST", "/products", {"name": "X", "default_location_id": f["location"]}),
        ("POST", f"/shopping/lists/{f['list']}/items", {"name": "X"}), ("POST", "/recipes", {"title": "X", "ingredients": [{"name": "a", "product_id": f["product"]}]}),
    ]
    for method, path, body in calls:
        response = await api.http.request(method, f"/api/v1{path}", json=body)
        assert response.status_code in GONE, f"{method} {path} -> {response.status_code} {response.text}"
        assert "Geheim" not in response.text


async def test_lists_and_search_stay_empty(filled, other):
    for path in ("/products", "/stock/lots", "/stock/movements", "/items", "/recipes", "/purchases", "/labels/jobs", "/search?q=geheim", "/dashboard", "/analytics", "/meta", "/mealplan?start=2026-01-01", "/shopping/suggestions",
                 f"/shopping/lists/{(await other.api.get('/shopping/lists'))[0]['id']}/items", "/export/stock", "/export/products", "/audit"):
        response = await other.api.http.get(f"/api/v1{path}")
        assert response.status_code == 200, path
        assert "eheim" not in response.text, path
    for code in (filled["number"], "TRESOR-1", "4006381333931"):
        assert (await other.api.post("/scan", {"code": code, "external": False}))["type"] == "unknown"


async def test_orm_guard(home, other, filled):
    async with session_scope(other.hid) as db:
        assert await db.get(Product, filled["product"]) is None
        assert await db.scalar(select(func.count()).select_from(Product)) == 0
        alias = aliased(Product)
        assert await db.scalar(select(func.count(alias.id))) == 0
        assert (await db.execute(update(StockLot).values(note="fremd"))).rowcount == 0
    with pytest.raises(TenantViolation):
        async with session_scope() as db:
            await db.scalar(select(Product.id))
    with pytest.raises(TenantViolation):
        async with session_scope(other.hid) as db:
            db.add(Product(household_id=home.hid, name="Eingeschleust"))


def test_every_household_table_is_scoped():
    """Neue Tabellen mit household_id müssen die Trennung erben."""
    exempt = {"membership", "login_session", "api_token", "oauth_grant"}
    for mapper in Base.registry.mappers:
        table = mapper.local_table
        if "household_id" in table.c and table.name not in exempt:
            assert issubclass(mapper.class_, HouseholdScoped), table.name


async def test_switching_requires_membership(home, other):
    await other.api.post(f"/auth/households/{home.hid}/select", status=404)


async def test_viewer_cannot_write(home, filled):
    viewer = await home.join("viewer")
    assert (await viewer.get("/products"))["total"] == 1
    for path, body in (("/stock/take", {"lines": [{"product_id": filled["product"], "quantity": 1}]}), ("/recipes", {"title": "X"}), ("/items", {"name": "X"}), ("/labels/jobs", {"lot_ids": [filled["lot"]]})):
        await viewer.post(path, body, status=403)
    await viewer.patch("/household", {"name": "X"}, status=403)
    member = await home.join("member")
    await member.patch("/household", {"name": "X"}, status=403)
    await member.get("/export/full", status=403)
    await member.post("/stock/take", {"lines": [{"product_id": filled["product"], "quantity": 1}]})


async def test_anonymous_gets_nothing():
    from inventra.main import app

    api = Api(browser())
    public = ("/api/v1/setup", "/api/v1/auth/", "/api/v1/openapi.json", "/api/health")
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        if path.startswith(public):
            continue
        url = path
        for name in ("product_id", "lot_id", "item_id"):
            url = url.replace("{" + name + "}", "00000000-0000-0000-0000-000000000000")
        import re

        url = re.sub(r"\{kind\}", "products", url)
        url = re.sub(r"\{\w+\}", "00000000-0000-0000-0000-000000000000", url)
        for method in methods:
            response = await api.http.request(method, url, json={})
            assert response.status_code in (401, 422), f"{method} {path}: {response.status_code}"
            if response.status_code == 422:
                assert "field" in response.text
            checked += 1
    assert checked > 100
