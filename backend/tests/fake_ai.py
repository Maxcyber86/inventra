"""Nachgebildete Anthropic-Schnittstelle für Tests: Das offizielle SDK spricht damit wie mit der echten."""

import json
import re
from typing import Any

import httpx2 as httpx

USAGE = {"input_tokens": 1000, "output_tokens": 200, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}


def use(name: str, args: dict[str, Any], ident: str = "toolu_1") -> dict[str, Any]:
    return {"type": "tool_use", "id": ident, "name": name, "input": args}


def respond(body: dict[str, Any], blocks: list[dict[str, Any]], stop: str = "end_turn") -> httpx.Response:
    message = {"id": "msg_1", "type": "message", "role": "assistant", "model": body["model"], "content": blocks, "stop_reason": stop, "stop_sequence": None, "usage": USAGE}
    if not body.get("stream"):
        return httpx.Response(200, json=message)
    events: list[dict[str, Any]] = [{"type": "message_start", "message": message | {"content": [], "stop_reason": None}}]
    for i, block in enumerate(blocks):
        if block["type"] == "text":
            start, delta = {"type": "text", "text": ""}, {"type": "text_delta", "text": block["text"]}
        else:
            start, delta = block | {"input": {}}, {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
        events += [{"type": "content_block_start", "index": i, "content_block": start}, {"type": "content_block_delta", "index": i, "delta": delta}, {"type": "content_block_stop", "index": i}]
    events += [{"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 200}}, {"type": "message_stop"}]
    return httpx.Response(200, text="".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events), headers={"content-type": "text/event-stream"})


# Vorgeschlagene Fragen im Assistenten und die Werkzeuge, die eine Antwort darauf typischerweise nutzt
ANSWERS: dict[str, list[tuple[str, dict[str, Any]]]] = {
    "aufbrauchen": [("list_expiring", {"days": 7}), ("search_recipes", {"cookable": True})],
    "kochen": [("search_recipes", {"cookable": True}), ("search_stock", {"state": "in_stock"})],
    "Wocheneinkauf": [("get_shopping_list", {}), ("get_meal_plan", {}), ("search_stock", {"state": "low"})],
    "ausgegeben": [("get_analytics", {"topic": "spending"})],
}


# Zutat, Menge für drei Personen, Einheit, Gramm je Einheit, Suchwort der Nährstoffdatenbank
DISHES: dict[str, list[tuple[str, list[tuple[str, float, str, float | None, str]]]]] = {
    "breakfast": [("Haferflocken mit Joghurt und Beeren", [("Haferflocken", 150, "g", None, "Haferflocken"), ("Naturjoghurt", 450, "g", None, "Joghurt 3,5 % Fett"), ("Heidelbeeren", 200, "g", None, "Heidelbeere roh"), ("Walnüsse, gemahlen", 40, "g", None, "Walnuss")]),
                  ("Vollkornbrot mit Ei und Paprika", [("Vollkornbrot", 6, "Stk", 50, "Roggenvollkornbrot"), ("Eier", 3, "Stk", 58, "Hühnerei roh"), ("Paprika", 2, "Stk", 150, "Paprika rot roh"), ("Butter", 20, "g", None, "Butter")])],
    "lunch": [("Linsensalat mit Feta", [("Linsen", 200, "g", None, "Linsen getrocknet"), ("Feta", 150, "g", None, "Schafskäse"), ("Tomaten", 4, "Stk", 80, "Tomate roh"), ("Olivenöl", 30, "ml", None, "Olivenöl")]),
              ("Kartoffelsuppe mit Brokkoli", [("Kartoffeln", 700, "g", None, "Kartoffel roh"), ("Brokkoli", 400, "g", None, "Brokkoli roh"), ("Vollmilch", 300, "ml", None, "Vollmilch 3,5 % Fett")])],
    "dinner": [("Lachs mit Ofengemüse", [("Lachsfilet", 375, "g", None, "Lachs roh"), ("Möhren", 400, "g", None, "Möhre roh"), ("Kartoffeln", 700, "g", None, "Kartoffel roh"), ("Rapsöl", 30, "ml", None, "Rapsöl")]),
               ("Kichererbsenpfanne mit Spinat", [("Kichererbsen", 400, "g", None, "Kichererbse gekocht"), ("Blattspinat", 450, "g", None, "Spinat roh"), ("Basmatireis", 200, "g", None, "Reis poliert roh"), ("Rapsöl", 30, "ml", None, "Rapsöl")])],
    "snack": [("Apfel mit Mandelmus", [("Äpfel", 3, "Stk", 150, "Apfel roh"), ("Mandelmus", 45, "g", None, "Mandel süß")])],
}


def nutrition(body: dict[str, Any]) -> dict[str, Any] | None:
    """Antworten der Funktionen mit festem Schema rund um Nährwerte."""
    system, content = str(body.get("system") or ""), body["messages"][-1]["content"]
    if system.startswith("Du bist Koch und Ernährungsberatung"):
        task = content[-1]["text"]
        head = task.split("\n")[0]
        number = int(re.search(r"Plane den (\d\d)", head).group(1)) + task.count("Vorschlag Nummer")  # type: ignore[union-attr]
        meals = []
        for slot in re.findall(r"(breakfast|lunch|dinner|snack) \(", head):
            title, lines = DISHES[slot][number % len(DISHES[slot])]
            meals.append({"slot": slot, "recipe_id": None, "title": title, "reason": "Bringt Ballaststoffe und passt zum heutigen Bedarf.", "dish": {
                "description": "Einfach und ausgewogen.", "prep_minutes": 10, "cook_minutes": 15, "category": "Hauptgericht", "steps": ["Alles vorbereiten und klein schneiden.", "Garen, abschmecken und servieren."],
                "ingredients": [{"name": n, "quantity": q, "unit": u, "grams_per_unit": g, "food": f, "product_id": None} for n, q, u, g, f in lines]}})
        return {"meals": meals}
    if system.startswith("Du ordnest Zutaten"):
        return {"choices": [{"index": int(m.group(1)), "code": m.group(2), "grams_per_unit": 150 if "(Einheit" in m.group(0) else None} for m in re.finditer(r"^(\d+)\. .*?: (\S+) = ", content[-1]["text"], re.M)]}
    if system.startswith("Du liest Nährwerttabellen"):
        rows = [("energy", 1570, "kJ"), ("energy", 372, "kcal"), ("fat", 7, "g"), ("saturated_fat", 1.3, "g"), ("carbohydrates", 58.7, "g"), ("sugars", 0.7, "g"), ("fiber", 10, "g"), ("protein", 13.5, "g"), ("salt", 0.01, "g"), ("iron", 4.3, "mg")]
        return {"found": True, "basis": "100g", "portion_grams": None, "prepared": False, "confidence": "high", "values": [{"nutrient": k, "amount": a, "unit": u, "below": False} for k, a, u in rows]}
    return None


def scripted(request: httpx.Request) -> httpx.Response:
    """Beantwortet jede Frage mit Werkzeugaufrufen und einem Text. „werkzeug NAME {…}“ ruft genau ein Werkzeug auf."""
    body = json.loads(request.content)
    if (fixed := nutrition(body)) is not None:
        return respond(body, [{"type": "text", "text": json.dumps(fixed)}])
    last = body["messages"][-1]["content"]
    if any(b["type"] == "tool_result" for b in last):
        return respond(body, [{"type": "text", "text": "**Kurz gesagt:** Das ist der aktuelle Stand.\n\n- Erster Punkt\n- Zweiter Punkt"}])
    question = last[-1]["text"].rsplit("</kontext>\n", 1)[-1]
    if question.startswith("werkzeug "):
        _, name, args = question.split(" ", 2)
        calls = [(name, json.loads(args))]
    else:
        calls = next((v for k, v in ANSWERS.items() if k in question), [])
    if not calls:
        return respond(body, [{"type": "text", "text": "Dazu habe ich keine Daten."}])
    return respond(body, [{"type": "text", "text": "Ich sehe nach."}, *(use(n, a, f"toolu_{i}") for i, (n, a) in enumerate(calls))], "tool_use")
