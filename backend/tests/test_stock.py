import asyncio
import itertools
import uuid
from datetime import date, timedelta

import pytest

from inventra.services import expiry

TODAY = date.today()


def day(offset: int) -> str:
    return (TODAY + timedelta(days=offset)).isoformat()


async def lots(api, product, **kw):
    return await api.get(f"/products/{product['id']}/lots", **kw)


async def test_intake_fefo_and_partial_use(api):
    p = await api.product("Joghurt", content_amount=500, content_unit="g")
    for offset in (20, 5, 10):
        await api.post("/stock/intake", {"product_id": p["id"], "quantity": 2, "printed_on": day(offset), "unit_price": 0.99})
    await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 3}]})
    rest = await lots(api, p)
    assert [(x["expires_on"], x["quantity"]) for x in rest] == [(day(10), 1), (day(20), 2)]
    await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 250, "unit": "g"}]})
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 2.5
    error = await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 10}]}, status=409)
    assert error["code"] == "insufficient_stock"


async def test_fifo_ignores_expiry(api):
    p = await api.product("Reis")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": day(50), "purchased_on": day(-10)})
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": day(5), "purchased_on": day(-1)})
    await api.post("/stock/take", {"strategy": "fifo", "lines": [{"product_id": p["id"], "quantity": 1}]})
    assert [x["expires_on"] for x in await lots(api, p)] == [day(5)]


async def test_opened_first(api):
    p = await api.product("Milch", days_after_open=3)
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": day(4)})
    late = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 2, "printed_on": day(60)}))["lots"][0]
    await api.post("/stock/state", {"lot_ids": [late["id"]], "state": "open", "quantity": 1})
    opened = next(x for x in await lots(api, p) if x["opened_on"])
    assert opened["expires_on"] == day(3) and opened["expires_basis"] == "opened" and opened["printed_on"] == day(60)
    await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 1}]})
    assert not [x for x in await lots(api, p) if x["opened_on"]]


async def test_use_by_is_never_consumed_silently(api):
    p = await api.product("Hackfleisch", date_type="use_by")
    old = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1, "printed_on": day(-1)}))["lots"][0]
    assert (await lots(api, p))[0]["expiry_status"] == "unsafe"
    assert (await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 1}]}, status=409))["code"] == "use_by_passed"
    await api.post("/stock/take", {"kind": "waste", "lines": [{"product_id": p["id"], "quantity": 1, "lot_id": old["id"]}]})
    b = await api.product("Nudeln")
    await api.post("/stock/intake", {"product_id": b["id"], "quantity": 1, "printed_on": day(-1)})
    assert (await lots(api, b))[0]["expiry_status"] == "expired"
    await api.post("/stock/take", {"lines": [{"product_id": b["id"], "quantity": 1}]})


async def test_freeze_thaw_transfer(api):
    p = await api.product("Lachs", date_type="use_by", days_after_freeze=90)
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 4, "printed_on": day(1), "location_id": await api.location("Kühlschrank")}))["lots"][0]
    done = await api.post("/stock/transfer", {"lot_ids": [lot["id"]], "location_id": await api.location("Gefrierschrank"), "quantity": 3})
    frozen = next(x for x in await lots(api, p) if x["frozen"])
    assert frozen["quantity"] == 3 and frozen["expires_on"] == day(90)
    await api.post("/stock/transfer", {"lot_ids": [frozen["id"]], "location_id": await api.location("Kühlschrank")})
    thawed = next(x for x in await lots(api, p) if x["id"] == frozen["id"])
    assert thawed["expires_on"] == day(1) and thawed["expires_basis"] == "thawed" and not thawed["frozen"]
    assert (await api.post(f"/stock/operations/{done['operation_id']}/reverse", status=409))["code"] == "conflict"


@pytest.mark.parametrize("step", [1, -1])
async def test_reversal_does_not_depend_on_id_order(api, monkeypatch, step):
    """Buchungen derselben Millisekunde können in beliebiger Reihenfolge nummeriert sein."""
    ids = itertools.count(1 << 40, step)
    base = uuid.uuid4().int >> 64 << 64
    monkeypatch.setattr("inventra.db.uuid7", lambda: uuid.UUID(int=base | next(ids)))
    p = await api.product("Lachs", date_type="use_by", days_after_freeze=90)
    fridge, freezer = await api.location("Kühlschrank"), await api.location("Gefrierschrank")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 4, "printed_on": day(1), "location_id": fridge}))["lots"][0]
    frozen = await api.post("/stock/transfer", {"lot_ids": [lot["id"]], "location_id": freezer, "quantity": 3})
    await api.post(f"/stock/operations/{frozen['operation_id']}/reverse")
    rows = await lots(api, p)
    assert len(rows) == 1 and rows[0]["quantity"] == 4 and not rows[0]["frozen"]
    frozen = await api.post("/stock/transfer", {"lot_ids": [lot["id"]], "location_id": freezer, "quantity": 3})
    part = next(x for x in await lots(api, p) if x["frozen"])
    await api.post("/stock/transfer", {"lot_ids": [part["id"]], "location_id": fridge})
    assert (await api.post(f"/stock/operations/{frozen['operation_id']}/reverse", status=409))["code"] == "conflict"


async def test_reversal(api):
    p = await api.product("Butter")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 5, "printed_on": day(9)}))["lots"][0]
    split = await api.post("/stock/transfer", {"lot_ids": [lot["id"]], "location_id": await api.location("Gefrierschrank"), "quantity": 2})
    await api.post(f"/stock/operations/{split['operation_id']}/reverse")
    rows = await lots(api, p)
    assert len(rows) == 1 and rows[0]["quantity"] == 5 and not rows[0]["frozen"]
    taken = await api.post("/stock/take", {"lines": [{"product_id": p["id"], "quantity": 2}]})
    await api.post(f"/stock/operations/{taken['operation_id']}/reverse")
    assert (await api.post(f"/stock/operations/{taken['operation_id']}/reverse", status=409))["code"] == "already_reversed"
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 5
    await api.post(f"/stock/operations/{uuid.uuid4()}/reverse", status=404)
    journal = await api.get(f"/stock/movements?product_id={p['id']}")
    assert {"intake", "freeze", "consume", "reversal"} <= {m["kind"] for m in journal}


async def test_count(api):
    p = await api.product("Mehl")
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 5}))["lots"][0]
    assert (await api.post("/stock/count", {"lines": [{"lot_id": lot["id"], "counted": 3}]}))["changed"] == 1
    assert (await api.post("/stock/count", {"lines": [{"lot_id": lot["id"], "counted": 3}]}))["changed"] == 0
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 3


async def test_parallel_takes_never_go_negative(api):
    p = await api.product("Eier")
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 10})
    answers = await asyncio.gather(*(api.http.post("/api/v1/stock/take", json={"lines": [{"product_id": p["id"], "quantity": 1}]}) for _ in range(16)))
    assert sorted(a.status_code for a in answers) == [201] * 10 + [409] * 6
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 0


async def test_idempotency(api):
    p = await api.product("Hafer")
    body, key = {"product_id": p["id"], "quantity": 1}, {"Idempotency-Key": "abc"}
    answers = await asyncio.gather(*(api.http.post("/api/v1/stock/intake", json=body, headers=key) for _ in range(5)))
    assert {a.status_code for a in answers} == {201} and len({a.json()["operation_id"] for a in answers}) == 1
    assert (await api.get(f"/products/{p['id']}"))["quantity"] == 1
    assert (await api.post("/stock/intake", body | {"quantity": 2}, headers=key, status=409))["code"] == "idempotency_mismatch"


async def test_failed_batch_changes_nothing(api):
    a, b = await api.product("A-Ware"), await api.product("B-Ware")
    await api.post("/stock/intake", {"product_id": a["id"], "quantity": 1})
    await api.post("/stock/take", {"lines": [{"product_id": a["id"], "quantity": 1}, {"product_id": b["id"], "quantity": 1}]}, status=409)
    assert (await api.get(f"/products/{a['id']}"))["quantity"] == 1


async def test_units_and_serials(api):
    p = await api.product("Steak", tracking="unit")
    op = await api.post("/stock/intake", {"product_id": p["id"], "quantity": 3})
    assert [x["number"] for x in op["lots"]] == ["LM-00000001", "LM-00000002", "LM-00000003"]
    found = await api.post("/scan", {"code": f"http://testserver/s/{op['lots'][1]['number']}"})
    assert found["type"] == "lot" and found["lot"]["id"] == op["lots"][1]["id"]
    await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1.5}, status=422)
    s = await api.product("Akku", tracking="serial", kind="household")
    await api.post("/stock/intake", {"product_id": s["id"], "quantity": 2, "serials": ["A1"]}, status=422)
    op = await api.post("/stock/intake", {"product_id": s["id"], "quantity": 2, "serials": ["SER-1", "SER-2"]})
    assert op["lots"][0]["number"].startswith("HH-")
    assert (await api.post("/scan", {"code": "SER-2"}))["lot"]["serial"] == "SER-2"


async def test_parallel_numbers_are_unique(api):
    p = await api.product("Dose", tracking="unit")
    answers = await asyncio.gather(*(api.post("/stock/intake", {"product_id": p["id"], "quantity": 5}) for _ in range(6)))
    numbers = [x["number"] for a in answers for x in a["lots"]]
    assert len(set(numbers)) == 30


async def test_shelf_rule_is_marked(api):
    p = await api.product("Salat", default_shelf_days=4)
    lot = (await api.post("/stock/intake", {"product_id": p["id"], "quantity": 1}))["lots"][0]
    assert (await api.get(f"/stock/lots/{lot['id']}"))["expires_basis"] == "rule"
    await api.patch(f"/stock/lots/{lot['id']}", {"printed_on": day(7)})
    detail = await api.get(f"/stock/lots/{lot['id']}")
    assert detail["expires_basis"] == "printed" and detail["expires_on"] == day(7) and detail["movements"][0]["kind"] == "edit"


def test_expiry_status_rules():
    assert expiry.status(TODAY, "use_by", "printed", TODAY, 2) == "soon"  # am Tag selbst noch verwendbar
    assert expiry.status(TODAY - timedelta(1), "use_by", "printed", TODAY, 2) == "unsafe"
    assert expiry.status(TODAY - timedelta(1), "best_before", "printed", TODAY, 2) == "expired"
    assert expiry.status(None, "best_before", "printed", TODAY, 2) == "none"


async def test_idempotency_upload(api):
    """Uploads kommen mit Idempotency-Key; bei einer Wiederholung wählt der Browser eine neue Trennmarke."""
    def form(boundary: str, name: str = "Reis") -> dict:
        text = f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="b.csv"\r\nContent-Type: text/csv\r\n\r\nName;Menge\n{name};2\n\r\n--{boundary}--\r\n'
        return {"content": text.encode(), "headers": {"Idempotency-Key": "up", "Content-Type": f"multipart/form-data; boundary={boundary}"}}
    await api("POST", "/import/stock", **form("aaa111"))
    await api("POST", "/import/stock", **form("bbb222"))
    assert [p["quantity"] for p in (await api.get("/products"))["items"]] == [2]
    await api("POST", "/import/stock", **form("ccc333", "Mehl"), status=409)
