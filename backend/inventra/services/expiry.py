"""Haltbarkeitsregeln. Deterministisch und nachvollziehbar, siehe docs/DATABASE.md.

- Das aufgedruckte Datum ist maßgeblich.
- Öffnen verkürzt: min(aufgedruckt, geöffnet + Tage nach Öffnen).
- Einfrieren setzt eine Frist nur, wenn beim Produkt eine Regel hinterlegt ist.
- Auftauen ist konservativ: höchstens aufgetaut + Tage nach Auftauen (Vorgabe 1 Tag).
- Ein überschrittenes Verbrauchsdatum gilt immer als "nicht mehr verzehren"; Einfrieren nach Ablauf
  verlängert es nicht.
"""

from datetime import date, timedelta
from typing import Any

DEFAULT_WARN_BEST_BEFORE = 7
DEFAULT_WARN_USE_BY = 2
DEFAULT_DAYS_AFTER_THAW = 1


def effective(product: Any, lot: Any) -> tuple[date | None, str]:
    printed: date | None = lot.printed_on
    basis = "printed" if lot.expires_basis in ("printed", "opened", "frozen", "thawed") else lot.expires_basis
    result = printed
    use_by_passed = lot.date_type == "use_by" and printed and lot.frozen_on and lot.frozen_on > printed
    if use_by_passed:
        return printed, "printed"
    if lot.thawed_on and (not lot.frozen_on or lot.thawed_on >= lot.frozen_on):
        limit = lot.thawed_on + timedelta(days=product.days_after_thaw or DEFAULT_DAYS_AFTER_THAW)
        return limit, "thawed"
    if lot.frozen_on:
        if product.days_after_freeze:
            return lot.frozen_on + timedelta(days=product.days_after_freeze), "frozen"
        return (None, "frozen") if lot.date_type == "use_by" else (printed, basis)
    if lot.opened_on and product.days_after_open:
        limit = lot.opened_on + timedelta(days=product.days_after_open)
        if result is None or limit < result:
            return limit, "opened"
    return result, basis


def warn_days(product: Any, category: Any, date_type: str, household: Any) -> int:
    if product.warn_days is not None:
        return product.warn_days
    if category is not None and category.warn_days is not None:
        return category.warn_days
    if date_type == "use_by":
        return int(household.settings.get("warn_use_by", DEFAULT_WARN_USE_BY))
    return int(household.settings.get("warn_best_before", DEFAULT_WARN_BEST_BEFORE))


def status(expires_on: date | None, date_type: str, basis: str, today: date, warn: int) -> str:
    """fresh, soon, expired (MHD überschritten, prüfen), unsafe (Verbrauchsdatum überschritten), none."""
    if expires_on is None:
        return "none"
    days = (expires_on - today).days
    if days < 0:
        return "unsafe" if date_type == "use_by" or basis == "thawed" else "expired"
    return "soon" if days <= warn else "fresh"
