"""Nährwerte, Referenzwerte, Personenprofile, Bilanz und Wochenplan mit Ernährungsberatung."""

import json
from datetime import date, timedelta

import pytest

from inventra import foods, nutrients
from inventra.ai import nutritionist, vision
from inventra.services import nutrition

from .test_ai import ai, photo, smart  # noqa: F401
from .test_services import OFF, provider  # noqa: F401

ZWIEBEL = foods.search("Zwiebel")[0].code
TODAY = date.today()


def person(**kw):
    return {"name": "A", "birth_year": 1990, "birth_month": 1, "sex": "w", "activity": "medium"} | kw


# --- Daten und Rechenregeln ------------------------------------------------------------------------


def test_reference_table_is_complete():
    for n in nutrients.NUTRIENTS:
        if n.reference:
            assert [len(side) for side in n.reference] == [10, 10], n.key
    assert [len(v) for v in nutrients.ENERGY.values()] == [10, 10]
    woman, child = nutrients.daily(36, "w", "medium"), nutrients.daily(5, "m", "low")
    assert (woman["kcal"], woman["iron"], woman["calcium"], woman["folate"], woman["fiber"]) == (2100, 16, 1000, 300, 30)
    assert (child["kcal"], child["iron"], child["calcium"], child["protein"]) == (1400, 7, 750, 18)
    assert nutrients.daily(0, "m", "low") is None


@pytest.mark.parametrize(("age", "index"), [(1, 0), (3, 0), (4, 1), (14, 4), (18, 5), (19, 6), (50, 7), (51, 8), (64, 8), (65, 9), (99, 9)])
def test_age_groups(age, index):
    assert nutrients.group(age) == index


def test_age_needs_only_month_and_year():
    assert nutrients.age_on(2020, 12, date(2026, 11, 30)) == 5 and nutrients.age_on(2020, 12, date(2026, 12, 1)) == 6


def test_units_are_converted_and_never_guessed():
    assert nutrients.convert(0.12, "g", "calcium") == 120 and nutrients.convert(2.4e-7, "g", "vitamin_b12") == 0.24
    assert nutrients.convert(2.2, "mg", "iron") == 2.2 and nutrients.convert(418.4, "kJ", "kcal") == 100
    assert nutrients.convert(5, "% vol", "iron") is None and nutrients.convert(5, "IE", "vitamin_d") is None
    assert nutrients.clean({"fat": 130, "iron": 3, "quatsch": 1, "kcal": -2}) == {"iron": 3}


@pytest.mark.parametrize(("term", "start"), [
    ("Zwiebeln", "Speisezwiebel roh"), ("Eier", "Hühnerei roh"), ("Haferflocken", "Hafer Flocken"), ("Rinderhackfleisch", "Rind Hackfleisch, roh"), ("Champignons", "Champignon roh"), ("Brokkoli", "Broccoli roh"),
    ("Vollmilch 3,8 %", "Vollmilch frisch"), ("Basmatireis", "Reis poliert, roh"), ("Paprika rot", "Gemüsepaprika rot, roh"), ("Kartoffeln", "Kartoffel geschält, roh"), ("Olivenöl", "Olivenöl"), ("Lachsfilet", "Lachs roh")])
def test_food_search(term, start):
    assert foods.search(term)[0].name.startswith(start)


def test_food_data_is_plausible():
    assert len(foods._load()[1]) == 7140 and foods.source()["license"] == "CC BY 4.0"
    oats = foods.search("Haferflocken")[0].values
    assert 330 < oats["kcal"] < 400 and 3 < oats["iron"] < 8 and oats["vitamin_b6"] < 2  # B6 steht in der Quelle in µg
    assert foods.search("  ") == [] and foods.search("xyzqwertz") == []
    assert foods.get("ZZZ") is None


def test_balance_marks_gaps_instead_of_guessing():
    full, thin = nutrients.Totals.empty(), nutrients.Totals.empty()
    full.add(1000, {"kcal": 210, "iron": 1.0})
    thin.add(100, {"kcal": 2100, "iron": 1.0})
    thin.add(900, {})
    ref = {"kcal": 2100, "iron": 16}
    rows = {r["key"]: r for r in nutrients.balance(full, ref, 1.0, 1.0)}
    assert rows["kcal"]["status"] == "ok" and rows["iron"]["percent"] == 62 and rows["iron"]["status"] == "low"
    assert {r["key"]: r["status"] for r in nutrients.balance(thin, ref, 1.0, 1.0)}["iron"] == "unknown"
    assert nutrients.expected_days([(TODAY, "lunch"), (TODAY, "lunch"), (TODAY, "dinner")]) == pytest.approx(0.6)


def label(**kw):
    base = {"found": True, "basis": "100g", "portion_grams": None, "prepared": False, "confidence": "high", "values": []}
    return vision.NutritionLabel(**(base | kw))


def value(nutrient, amount, unit, below=False):
    return {"nutrient": nutrient, "amount": amount, "unit": unit, "below": below}


def test_label_conversion():
    out, notes = vision.label_values(label(values=[value("energy", 1500, "kJ"), value("energy", 358, "kcal"), value("fat", 1.5, "g"), value("carbohydrates", 71, "g"), value("protein", 13, "g"), value("sodium", 0.4, "g"), value("iron", 2.1, "mg"), value("folate", 0.2, "mg")]))
    assert out == {"kcal": 358, "fat": 1.5, "carbohydrates": 71, "protein": 13, "salt": 1.0, "iron": 2.1, "folate": 200} and notes == []
    out, notes = vision.label_values(label(basis="portion", portion_grams=50, values=[value("energy", 418.4, "kJ")]))
    assert out == {"kcal": 200} and "Portion" in notes[0]
    assert vision.label_values(label(basis="portion", values=[value("fat", 1, "g")]))[0] == {}
    assert "Zucker" in vision.label_values(label(values=[value("carbohydrates", 5, "g"), value("sugars", 9, "g")]))[1][0]


# --- Produkte --------------------------------------------------------------------------------------


async def test_product_sources_per_nutrient(api):
    p = await api.product("Haferdrink", nutrition={"kcal": 46, "iron": 1.1}, nutrition_from_label=["iron"])
    assert {x["key"]: x["source"] for x in p["nutrients"]["values"]} == {"kcal": "manual", "iron": "label"}
    linked = await api.put(f"/products/{p['id']}/food", {"code": foods.search("Haferflocken")[0].code})
    by_key = {x["key"]: x for x in linked["values"]}
    assert by_key["iron"]["value"] == 1.1 and by_key["iron"]["source"] == "label" and by_key["magnesium"]["source"] == "bls"
    p = await api.patch(f"/products/{p['id']}", {"nutrition": {"kcal": 50, "iron": 1.1, "erfunden": 3}})
    assert p["nutrition"] == {"kcal": 50, "iron": 1.1} and p["field_sources"]["nutrition_values"] == {"kcal": "manual", "iron": "label"}
    await api.put(f"/products/{p['id']}/food", {"code": "gibtsnicht"}, status=404)
    assert (await api.put(f"/products/{p['id']}/food", {"code": None}))["food"] is None


async def test_open_food_facts_minerals(api, provider, monkeypatch):  # noqa: F811
    listed = {"energy-kcal": {"source": "packaging", "unit": "kcal", "value": 61}, "calcium": {"source": "packaging", "unit": "g", "value": 0.12}, "vitamin-b12": {"source": "packaging", "unit": "g", "value": 2.4e-07},
              "iron": {"source": "estimate", "unit": "g", "value": 0.0005}, "vitamin-d": {"source": "packaging", "unit": "IE", "value": 5}}
    monkeypatch.setitem(OFF, "nutrition", {"aggregated_set": {"nutrients": listed}})
    p = await api.post("/products", {"name": "Drink", "external_code": "5901234123457"})
    assert p["nutrition"] == {"kcal": 61, "calcium": 120, "vitamin_b12": 0.24}  # keine Schätzung, keine fremde Einheit
    assert {x["source"] for x in p["nutrients"]["values"]} == {"openfoodfacts"}
    await api.patch(f"/products/{p['id']}", {"nutrition": p["nutrition"] | {"calcium": 130, "iron": 2}, "nutrition_from_label": ["iron"]})
    listed["energy-kcal"]["value"], listed["calcium"]["value"], listed["zinc"] = 70, 0.2, {"source": "packaging", "unit": "g", "value": 0.002}
    await api.post(f"/products/{p['id']}/refresh")
    after = await api.get(f"/products/{p['id']}")
    assert after["nutrition"] == {"kcal": 70, "calcium": 130, "vitamin_b12": 0.24, "iron": 2, "zinc": 2}
    assert after["field_sources"]["nutrition_values"] == {"kcal": "openfoodfacts", "calcium": "manual", "vitamin_b12": "openfoodfacts", "iron": "label", "zinc": "openfoodfacts"}


async def test_label_photo(smart, ai):  # noqa: F811
    ai.json(label(values=[value("energy", 250, "kcal"), value("iron", 4, "mg")]).model_dump())
    result = await smart.api.post("/ai/nutrition", files=photo(41))
    assert result["values"] == {"kcal": 250, "iron": 4} and result["per"] == "100g" and result["confidence"] == "high"
    ai.json(label(found=False).model_dump())
    assert (await smart.api.post("/ai/nutrition", files=photo(210), status=503))["code"] == "no_label"


# --- Personen --------------------------------------------------------------------------------------


async def test_profiles_stay_private(home):
    from .conftest import member

    saved = await home.api.put("/nutrition/persons", {"persons": [person(name="Geheimname", avoid=["Erdnüsse", " Erdnüsse "]), person(birth_year=TODAY.year, birth_month=1)]})
    first, baby = saved["persons"]
    assert first["avoid"] == ["Erdnüsse"] and first["facts"]["reference"]["kcal"] == 2100 and baby["facts"]["reference"] is None and "ärztlich" in baby["facts"]["notice"]
    assert "Geheimname" not in json.dumps(await home.api.get("/household"))
    _, viewer = await member(home.hid, "viewer")
    await viewer.get("/nutrition/persons", status=403)
    await viewer.get(f"/nutrition/balance?start={TODAY}", status=403)
    await home.api.patch("/household", {"settings": {"dashboard_days": 5}})  # andere Einstellungen lassen die Profile stehen
    assert len((await home.api.get("/nutrition/persons"))["persons"]) == 2
    await home.api.put("/nutrition/persons", {"persons": [person(birth_year=TODAY.year + 1)]}, status=422)


async def test_assistant_sees_no_names(home):
    from inventra import tools

    await home.api.put("/nutrition/persons", {"persons": [person(name="Geheimname", wishes="mag Pilze")]})
    async with home.ctx() as ctx:
        profile = await tools.call(ctx, "get_nutrition_profile", {})
        balance = await tools.call(ctx, "get_nutrition_balance", {})
    text = json.dumps([profile, balance], default=str)
    assert "Geheimname" not in text and "1990" not in text and "Pilze" in text and "25 bis 50 Jahre" in text


# --- Rezepte und Bilanz ----------------------------------------------------------------------------


async def test_recipe_and_week_balance(api):
    await api.put("/nutrition/persons", {"persons": [person(), person(sex="m"), person(birth_year=TODAY.year - 6, birth_month=1, sex="m")]})
    oats = await api.product("Haferflocken", unit="Stk", content_amount=500, content_unit="g", nutrition={"kcal": 370})
    await api.put(f"/products/{oats['id']}/food", {"code": foods.search("Haferflocken")[0].code})
    r = await api.post("/recipes", {"title": "Porridge", "servings": 2, "ingredients": [{"name": "Haferflocken", "quantity": 200, "unit": "g", "product_id": oats["id"]}, {"name": "Zwiebel", "quantity": 1, "unit": "Stk", "auto_link": False}, {"name": "Salz", "unit": ""}]})
    n = await api.get(f"/recipes/{r['id']}/nutrition")
    assert n["open"] == 1 and next(x for x in n["per_serving"] if x["key"] == "kcal")["value"] == 370
    n = await api.put(f"/recipes/{r['id']}/nutrition", {"links": {"Zwiebel": {"code": ZWIEBEL, "grams": 80, "unit": "Stk"}, "Fremd": {"code": ZWIEBEL, "unit": "g"}}})
    assert n["open"] == 0 and n["grams"] == 140
    await api.post("/mealplan", {"day": str(TODAY), "slot": "breakfast", "recipe_id": r["id"], "title": "Porridge", "servings": 3})
    await api.post("/mealplan", {"day": str(TODAY), "slot": "dinner", "title": "Essen gehen"})
    b = await api.get(f"/nutrition/balance?start={TODAY}&days=7")
    assert b["meals"] == 1 and b["skipped"] == ["Essen gehen"] and b["days"] == 0.25
    shares = [next(x for x in p["rows"] if x["key"] == "kcal")["percent"] for p in b["persons"]]
    assert len(set(shares)) == 1 and shares[0] == pytest.approx(100 * (3 * 370 + 1.5 * 0.8 * foods.get(ZWIEBEL).values["kcal"]) / 0.25 / (2100 + 2700 + 1600), abs=1)


async def test_foreign_recipes_stay_foreign(home, other):
    r = await home.api.post("/recipes", {"title": "Privat", "ingredients": [{"name": "Salz"}]})
    await other.api.get(f"/recipes/{r['id']}/nutrition", status=404)
    await other.api.put(f"/recipes/{r['id']}/nutrition", {"links": {}}, status=404)


# --- Wochenplan ------------------------------------------------------------------------------------


def dish(quantity=150, product_id=None, name="Reis"):
    return {"description": "Einfach", "prep_minutes": 5, "cook_minutes": 20, "category": "Hauptgericht", "steps": ["Kochen."],
            "ingredients": [{"name": name, "quantity": quantity, "unit": "g", "grams_per_unit": None, "food": "Reis poliert roh", "product_id": product_id},
                            {"name": "Zwiebel", "quantity": 1, "unit": "Stk", "grams_per_unit": 10, "food": "Zwiebel roh", "product_id": "erfunden"}]}


def day(meals):
    return {"meals": [{"slot": s, "recipe_id": rid, "title": t, "dish": d, "reason": "Passt gut."} for s, rid, t, d in meals]}


async def test_plan_day_is_checked_and_scaled(smart, ai):  # noqa: F811
    api = smart.api
    saved = await api.put("/nutrition/persons", {"persons": [person(name="Geheimname", avoid=["Erdnüsse"]), person(birth_year=TODAY.year - 6, birth_month=1, sex="m", name="Kindname")]})
    ids = [p["id"] for p in saved["persons"]]
    rice = await api.product("Basmatireis", unit="g")
    await api.post("/stock/intake", {"product_id": rice["id"], "quantity": 400})
    ai.json(day([("dinner", "gibt-es-nicht", "Reispfanne", dish(product_id=rice["id"])), ("snack", None, "Ungefragt", dish())]))
    ai.json({"choices": [{"index": 0, "code": foods.search("Reis poliert roh")[0].code, "grams_per_unit": None}, {"index": 1, "code": "X999999", "grams_per_unit": None}]})
    body = {"day": str(TODAY), "start": str(TODAY), "end": str(TODAY + timedelta(days=6)), "slots": ["dinner"], "person_ids": ids}
    result = await api.post("/ai/nutrition-plan", body)
    assert [m["slot"] for m in result["meals"]] == ["dinner"]
    meal = result["meals"][0]
    rice_line, onion = meal["new_recipe"]["ingredients"]
    assert rice_line["product_id"] == rice["id"] and onion["product_id"] is None and onion["link"]["code"] is None  # erfundener Code und erfundene Kennung verworfen
    target = (2100 + 1600) * 0.3
    assert rice_line["quantity"] > 150 and rice_line["quantity"] % 5 == 0 and meal["kcal"] * 2 < target * 1.1
    sent = json.dumps(ai.requests, ensure_ascii=False)
    assert "Geheimname" not in sent and "Kindname" not in sent and "1990" not in sent and "Erdnüsse" in sent and "Ernährungsberatung" in sent

    previous = [{"day": str(TODAY), "slot": "dinner", "title": meal["title"], "servings": 2, "ingredients": [{**rice_line, "quantity": 400}]}]
    ai.json(day([("dinner", None, "Zwiebelsuppe", dish(name="Reisrest", product_id=rice["id"]))]))
    ai.json({"choices": []})
    result = await api.post("/ai/nutrition-plan", body | {"day": str(TODAY + timedelta(days=1)), "previous": previous})
    text = ai.requests[2]["messages"][0]["content"][1]["text"]
    assert "Reispfanne" in text and "bisher knapp" in text and rice["id"] not in text  # verplanter Reis ist nicht mehr im Bestand
    assert result["meals"][0]["new_recipe"]["ingredients"][0]["product_id"] is None and len(result["persons"]) == 2 and result["days"] == 0.6

    accepted = await api.post("/nutrition/plan", {"meals": [{k: meal[k] for k in ("day", "slot", "title", "servings", "recipe_id", "new_recipe")}]})
    assert len(accepted["entry_ids"]) == 1
    b = await api.get(f"/nutrition/balance?start={TODAY}")
    assert b["meals"] == 1 and next(x for x in b["persons"][0]["rows"] if x["key"] == "kcal")["percent"] > 60
    assert (await api.post("/ai/nutrition-plan", body))["meals"] == []  # Abend ist schon verplant


async def test_accept_is_all_or_nothing(api):
    new = {"title": "Neu", "servings": 2, "steps": ["x"], "ingredients": [{"name": "Reis", "quantity": 100, "unit": "g"}]}
    meals = [{"day": str(TODAY), "slot": "lunch", "title": "Neu", "servings": 2, "new_recipe": new}, {"day": str(TODAY), "slot": "dinner", "title": "Ohne", "servings": 2}]
    await api.post("/nutrition/plan", {"meals": meals}, status=422)
    assert await api.get("/recipes") == [] and await api.get(f"/mealplan?start={TODAY}&days=1") == []


async def test_plan_survives_failed_matching(smart, ai):  # noqa: F811
    ai.json(day([("lunch", None, "Reis", dish())]))
    ai.queue.append(500)
    result = await smart.api.post("/ai/nutrition-plan", {"day": str(TODAY), "start": str(TODAY), "end": str(TODAY), "slots": ["lunch"], "servings": 3})
    assert result["meals"][0]["servings"] == 3 and result["meals"][0]["kcal"] is None and result["persons"] == []


async def test_recipe_matching(smart, ai):  # noqa: F811
    r = await smart.api.post("/recipes", {"title": "Suppe", "servings": 2, "ingredients": [{"name": "Zwiebeln", "quantity": 200, "unit": "g"}]})
    ai.json({"choices": [{"index": 0, "code": ZWIEBEL, "grams_per_unit": None}, {"index": 7, "code": ZWIEBEL, "grams_per_unit": None}]})
    assert (await smart.api.post(f"/recipes/{r['id']}/nutrition/match"))["lines"][0]["food"]["code"] == ZWIEBEL


def test_quantities_stay_practical():
    assert [nutritionist._tidy(v, u) for v, u in ((7.4, "g"), (152, "g"), (1.26, "Stk"), (0.1, "TL"), (0.333, "kg"))] == [7, 150, 1.5, 0.5, 0.33]
    assert nutrition.grams(2, "EL", None, None) == 30 and nutrition.grams(1, "Stk", None, None) is None and nutrition.grams(None, "g", None, None) is None




@pytest.mark.parametrize(("avoid", "name", "allergens", "hit"), [
    ("Laktose", "Schlagsahne 30 %", [], True), ("Laktose", "Laktosefreie Milch", [], False), ("Milch", "Laktosefreie Milch", [], True), ("Milcheiweiß", "Bergkäse", [], True), ("Laktose", "Kokosmilch", [], False),
    ("Erdnüsse", "Satay-Soße", ["Erdnüsse"], True), ("Nüsse", "gemahlene Haselnüsse", [], True), ("Nüsse", "Muskatnuss", [], False), ("Schalenfrüchte", "Erdnussmus", [], False),
    ("Ei", "Eier", [], True), ("Ei", "Reis", [], False), ("Eier", "Weizenmehl", [], False), ("Gluten", "Spaghetti", [], True), ("Zöliakie", "Glutenfreie Penne", [], False), ("Gluten", "Buchweizen", [], False),
    ("Fisch", "Lachsfilet", [], True), ("Koriander", "frischer Koriander", [], True), ("vegetarisch", "Hähnchenbrust", [], True), ("Käse", "Feta", [], True),
])
def test_exclusions_are_checked_again(avoid, name, allergens, hit):
    from inventra.ai.exclusions import conflicts

    assert bool(conflicts([avoid], [(name, allergens)])) is hit
