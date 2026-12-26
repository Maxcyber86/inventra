"""Auswertungen. Alles deterministisch; unvollständige Daten werden mitgeliefert statt verschwiegen."""

import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import Date, cast, func, select

from ..context import Ctx
from ..models import Category, Location, Product, Purchase, PurchaseLine, StockLot, StockMovement, Supplier

CENT = Decimal("0.01")


def _day(ctx: Ctx) -> Any:
    return cast(func.timezone(ctx.household.timezone, StockMovement.occurred_at), Date)


def _active() -> Any:
    """Schließt stornierte Buchungen und deren Gegenbuchungen aus."""
    rev = StockMovement.__table__.alias("rev")
    return (StockMovement.kind != "reversal") & ~select(rev.c.id).where(rev.c.reverses_id == StockMovement.id).exists()


async def summary(ctx: Ctx) -> dict[str, Any]:
    row = (await ctx.db.execute(select(
        func.count(func.distinct(StockLot.product_id)), func.count(StockLot.id),
        func.coalesce(func.sum(StockLot.quantity * StockLot.unit_price), 0),
        func.count(StockLot.id).filter(StockLot.unit_price.is_(None))).where(StockLot.quantity > 0))).one()
    return {"products_in_stock": row[0], "lots": row[1], "value": Decimal(row[2]).quantize(CENT), "lots_without_price": row[3],
            "products_total": await ctx.db.scalar(select(func.count(Product.id)).where(Product.archived.is_(False))) or 0}


async def spending(ctx: Ctx, months: int = 12) -> dict[str, Any]:
    start = (ctx.today.replace(day=1) - timedelta(days=31 * (months - 1))).replace(day=1)
    month = func.to_char(Purchase.purchased_on, "YYYY-MM")
    totals = (await ctx.db.execute(select(month, func.sum(Purchase.total), func.count(Purchase.id), func.count(Purchase.id).filter(Purchase.total.is_(None)))
              .where(Purchase.purchased_on >= start).group_by(month))).all()
    by_month = {m: (t or Decimal(0), n, u) for m, t, n, u in totals}
    series, cursor = [], start
    while cursor <= ctx.today:
        key = cursor.strftime("%Y-%m")
        t, n, u = by_month.get(key, (Decimal(0), 0, 0))
        series.append({"month": key, "total": t, "purchases": n, "without_total": u})
        cursor = (cursor + timedelta(days=32)).replace(day=1)
    lines = select(PurchaseLine.total, Category.name.label("category")).join(Purchase, Purchase.id == PurchaseLine.purchase_id).outerjoin(
        Product, Product.id == PurchaseLine.product_id).outerjoin(Category, Category.id == Product.category_id).where(
        Purchase.purchased_on >= start, PurchaseLine.kind == "product", PurchaseLine.total.is_not(None)).subquery()
    cats = await ctx.db.execute(select(func.coalesce(lines.c.category, "Ohne Kategorie"), func.sum(lines.c.total)).group_by(lines.c.category).order_by(func.sum(lines.c.total).desc()))
    shops = await ctx.db.execute(select(func.coalesce(Supplier.name, "Ohne Händler"), func.sum(Purchase.total), func.count(Purchase.id)).outerjoin(
        Supplier, Supplier.id == Purchase.supplier_id).where(Purchase.purchased_on >= start, Purchase.total.is_not(None)).group_by(Supplier.name).order_by(func.sum(Purchase.total).desc()))
    return {"months": series, "categories": [{"name": n, "total": t} for n, t in cats], "suppliers": [{"name": n, "total": t, "purchases": c} for n, t, c in shops],
            "without_total": sum(s["without_total"] for s in series)}


async def consumption(ctx: Ctx, days: int = 90, product_id: uuid.UUID | None = None) -> dict[str, Any]:
    start, day = ctx.today - timedelta(days=days - 1), _day(ctx)
    monday = func.date_trunc("week", day)  # ein gemeinsamer Ausdruck, sonst zählt PostgreSQL ihn als zwei verschiedene
    stmt = select(monday, StockMovement.kind, func.count(StockMovement.id), func.sum(-StockMovement.quantity),
                  func.sum(-StockMovement.quantity * StockMovement.unit_price)).where(
        StockMovement.kind.in_(("consume", "waste")), day >= start, _active()).group_by(monday, StockMovement.kind)
    if product_id:
        stmt = stmt.where(StockMovement.product_id == product_id)
    weeks: dict[date, dict[str, Any]] = {}
    cursor = start - timedelta(days=start.weekday())
    while cursor <= ctx.today:
        weeks[cursor] = {"week": cursor, "consume": 0, "waste": 0, "consume_quantity": Decimal(0), "waste_quantity": Decimal(0), "waste_value": Decimal(0)}
        cursor += timedelta(days=7)
    for week, kind, count, amount, value in await ctx.db.execute(stmt):
        row = weeks[week.date()]
        row[kind], row[f"{kind}_quantity"] = count, amount
        if kind == "waste":
            row["waste_value"] = (value or Decimal(0)).quantize(CENT)
    return {"weeks": list(weeks.values())}


async def waste(ctx: Ctx, days: int = 180) -> dict[str, Any]:
    start = ctx.today - timedelta(days=days)
    base = (StockMovement.kind == "waste", _day(ctx) >= start, _active())
    rows = await ctx.db.execute(select(Product.id, Product.name, Product.unit, Product.image_id, func.sum(-StockMovement.quantity),
                                       func.sum(-StockMovement.quantity * StockMovement.unit_price), func.count(StockMovement.id))
                                .join(Product, Product.id == StockMovement.product_id).where(*base)
                                .group_by(Product.id, Product.name, Product.unit, Product.image_id).order_by(func.count(StockMovement.id).desc()).limit(20))
    top = [{"product_id": i, "name": n, "unit": u, "image_id": im, "quantity": a, "value": v.quantize(CENT) if v is not None else None, "count": c} for i, n, u, im, a, v, c in rows]
    totals = (await ctx.db.execute(select(func.count(), func.coalesce(func.sum(-StockMovement.quantity * StockMovement.unit_price), 0),
                                          func.count().filter(StockMovement.unit_price.is_(None))).where(*base))).one()
    used = await ctx.db.scalar(select(func.count()).select_from(StockMovement).where(StockMovement.kind == "consume", _day(ctx) >= start, _active())) or 0
    return {"top": top, "count": totals[0], "value": Decimal(totals[1]).quantize(CENT), "without_price": totals[2],
            "share": round(totals[0] / (totals[0] + used), 3) if totals[0] + used else None}


async def prices(ctx: Ctx, product_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = await ctx.db.execute(select(StockLot.purchased_on, func.avg(StockLot.unit_price), Supplier.name).outerjoin(Supplier, Supplier.id == StockLot.supplier_id)
                                .where(StockLot.product_id == product_id, StockLot.unit_price.is_not(None), StockLot.purchased_on.is_not(None))
                                .group_by(StockLot.purchased_on, Supplier.name).order_by(StockLot.purchased_on))
    return [{"date": d, "price": p.quantize(Decimal("0.0001")), "supplier": s} for d, p, s in rows]


async def frequent(ctx: Ctx, days: int = 180, limit: int = 15) -> list[dict[str, Any]]:
    start = ctx.today - timedelta(days=days)
    rows = await ctx.db.execute(
        select(Product.id, Product.name, Product.unit, Product.image_id, func.count(func.distinct(StockMovement.operation_id)), func.sum(StockMovement.quantity))
        .join(Product, Product.id == StockMovement.product_id).where(StockMovement.kind == "intake", _day(ctx) >= start, _active())
        .group_by(Product.id, Product.name, Product.unit, Product.image_id).order_by(func.count(func.distinct(StockMovement.operation_id)).desc(), func.sum(StockMovement.quantity).desc()).limit(limit))
    return [{"product_id": i, "name": n, "unit": u, "image_id": im, "purchases": c, "quantity": a} for i, n, u, im, c, a in rows]


async def storage_time(ctx: Ctx, days: int = 365) -> list[dict[str, Any]]:
    """Durchschnittliche Lagerdauer je Kategorie, gewichtet nach entnommener Menge."""
    out = func.sum((_day(ctx) - StockLot.purchased_on) * -StockMovement.quantity)
    rows = await ctx.db.execute(select(func.coalesce(Category.name, "Ohne Kategorie"), out / func.nullif(func.sum(-StockMovement.quantity), 0), func.count())
        .select_from(StockMovement).join(StockLot, StockLot.id == StockMovement.lot_id).join(Product, Product.id == StockMovement.product_id)
        .outerjoin(Category, Category.id == Product.category_id).where(StockMovement.kind.in_(("consume", "waste")), StockLot.purchased_on.is_not(None),
        _day(ctx) >= ctx.today - timedelta(days=days), _active()).group_by(Category.name).order_by(func.count().desc()))
    return [{"category": c, "days": round(float(d), 1), "samples": n} for c, d, n in rows if d is not None]


async def forecast(ctx: Ctx, horizon_days: int | None = None) -> list[dict[str, Any]]:
    """Reichweite aus dem Durchschnittsverbrauch der letzten 90 Tage.

    Verlässlich erst ab drei Verbrauchstagen und 14 Tagen Beobachtung; sonst `reliable = false`.
    """
    day = _day(ctx)
    since = ctx.today - timedelta(days=90)
    used = (select(StockMovement.product_id, func.sum(-StockMovement.quantity).label("used"), func.count(func.distinct(day)).label("n"), func.min(day).label("first"))
            .where(StockMovement.kind == "consume", day >= since, _active(), StockMovement.household_id == ctx.hid).group_by(StockMovement.product_id).subquery())
    stock = (select(StockLot.product_id, func.sum(StockLot.quantity).label("q")).where(StockLot.quantity > 0, StockLot.household_id == ctx.hid).group_by(StockLot.product_id).subquery())
    rows = await ctx.db.execute(select(Product, used.c.used, used.c.n, used.c.first, func.coalesce(stock.c.q, 0)).join(used, used.c.product_id == Product.id)
                                .outerjoin(stock, stock.c.product_id == Product.id).where(Product.archived.is_(False)))
    result = []
    for product, amount, n, first, quantity in rows:
        span = max((ctx.today - first).days, 14)
        per_day = Decimal(amount) / span
        if per_day <= 0:
            continue
        left = int(Decimal(quantity) / per_day)
        if horizon_days is not None and left > horizon_days:
            continue
        result.append({"product_id": product.id, "name": product.name, "image_id": product.image_id, "unit": product.unit, "quantity": quantity,
                       "per_week": (per_day * 7).quantize(CENT), "days_left": left, "empty_on": ctx.today + timedelta(days=min(left, 3650)), "samples": n,
                       "reliable": n >= 3 and (ctx.today - first).days >= 14})
    return sorted(result, key=lambda x: x["days_left"])


async def stock_by_location(ctx: Ctx) -> list[dict[str, Any]]:
    from ..models import InventoryItem

    soon = ctx.today + timedelta(days=7)
    lots = {r[0]: r for r in await ctx.db.execute(select(StockLot.location_id, func.count(func.distinct(StockLot.product_id)),
        func.count(StockLot.id).filter(StockLot.expires_on <= soon), func.sum(StockLot.quantity * StockLot.unit_price)).where(StockLot.quantity > 0).group_by(StockLot.location_id))}
    things = {r[0]: r[1] for r in await ctx.db.execute(select(InventoryItem.location_id, func.count()).where(InventoryItem.status != "disposed").group_by(InventoryItem.location_id))}
    out = []
    for loc in (await ctx.db.scalars(select(Location).order_by(Location.sort, Location.name))).all():
        row = lots.get(loc.id)
        out.append({"id": loc.id, "name": loc.name, "kind": loc.kind, "parent_id": loc.parent_id, "sort": loc.sort, "note": loc.note,
                    "products": row[1] if row else 0, "expiring": row[2] if row else 0, "value": row[3] if row else None, "items": things.get(loc.id, 0)})
    if None in lots:
        out.append({"id": None, "name": "Ohne Lagerort", "kind": "room", "parent_id": None, "sort": 9999, "note": "", "products": lots[None][1],
                    "expiring": lots[None][2], "value": lots[None][3], "items": things.get(None, 0)})
    return out


async def movements(ctx: Ctx, *, product_id: uuid.UUID | None = None, lot_id: uuid.UUID | None = None, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
    from ..models import User

    origin, target = Location.__table__.alias("o"), Location.__table__.alias("t")
    rev = StockMovement.__table__.alias("r")
    stmt = (select(StockMovement, Product.name, Product.unit, Product.image_id, User.name, origin.c.name, target.c.name,
                   select(rev.c.id).where(rev.c.reverses_id == StockMovement.id).exists())
            .join(Product, Product.id == StockMovement.product_id).outerjoin(User, User.id == StockMovement.user_id)
            .outerjoin(origin, origin.c.id == StockMovement.from_location_id).outerjoin(target, target.c.id == StockMovement.to_location_id)
            .where(StockMovement.kind != "split").order_by(StockMovement.occurred_at.desc(), StockMovement.id.desc()).limit(limit).offset(offset))
    if product_id:
        stmt = stmt.where(StockMovement.product_id == product_id)
    if lot_id:
        stmt = stmt.where(StockMovement.lot_id == lot_id)
    return [{"id": m.id, "operation_id": m.operation_id, "kind": m.kind, "product_id": m.product_id, "product_name": n, "unit": u, "image_id": im, "lot_id": m.lot_id,
             "quantity": m.quantity, "moved_quantity": m.moved_quantity, "reason": m.reason, "user": who, "source": m.source, "from": o, "to": t,
             "occurred_at": m.occurred_at, "reversed": r} for m, n, u, im, who, o, t, r in await ctx.db.execute(stmt)]


async def stock_history(ctx: Ctx, product_id: uuid.UUID, days: int = 180) -> list[dict[str, Any]]:
    """Tagesendbestand, rückwärts aus dem Journal gerechnet."""
    day = _day(ctx)
    deltas: dict[date, Decimal] = defaultdict(Decimal)
    for d, amount in await ctx.db.execute(select(day, func.sum(StockMovement.quantity)).where(StockMovement.product_id == product_id, day > ctx.today - timedelta(days=days)).group_by(day)):
        deltas[d] = amount
    level = Decimal(await ctx.db.scalar(select(func.coalesce(func.sum(StockLot.quantity), 0)).where(StockLot.product_id == product_id)) or 0)
    points = []
    for back in range(days):
        d = ctx.today - timedelta(days=back)
        points.append({"date": d, "quantity": level})
        level -= deltas[d]
    return points[::-1]


async def dashboard(ctx: Ctx) -> dict[str, Any]:
    from . import catalog, recipes, shopping

    urgent = await catalog.lots(ctx, expiring_within=int(ctx.household.settings.get("dashboard_days", 7)), limit=40)
    low, low_total = await catalog.overview(ctx, state="low", limit=8)
    recent, _ = await catalog.overview(ctx, sort="created", limit=8)
    lists = await shopping.lists(ctx)
    meals = await recipes.plan(ctx, ctx.today, ctx.today + timedelta(days=3))
    week = await consumption(ctx, 56)
    return {
        "summary": await summary(ctx), "expiring": urgent,
        "counts": {"unsafe": sum(x["expiry_status"] == "unsafe" for x in urgent), "expired": sum(x["expiry_status"] == "expired" for x in urgent),
                   "soon": sum(x["expiry_status"] in ("soon", "fresh") for x in urgent), "low": low_total, "shopping": sum(x["open"] for x in lists)},
        "low": low, "recent": recent, "shopping_lists": lists, "meals": [m for m in meals if not m["cooked"]], "locations": await stock_by_location(ctx),
        "consumption": week["weeks"], "suggestions": (await shopping.suggestions(ctx))[:6],
    }


