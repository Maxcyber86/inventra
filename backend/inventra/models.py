"""Datenmodell. Mengen sind numeric(14,4), Geldbeträge numeric(12,4); niemals float."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    ARRAY,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, declared_attr, mapped_column, relationship

Qty = Numeric(14, 4)
Money = Numeric(12, 4)


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {
        uuid.UUID: UUID(as_uuid=True),
        dict[str, Any]: JSONB,
        list[Any]: JSONB,
        list[str]: ARRAY(Text),
        datetime: DateTime(timezone=True),
        date: Date,
    }


def _uuid() -> uuid.UUID:
    from .db import uuid7

    return uuid7()


class IdMixin:
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=_uuid)


class TimeMixin:
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class HouseholdScoped:
    """Markiert Tabellen, die genau einem Haushalt gehören (siehe db.py)."""

    @declared_attr
    def household_id(cls) -> Mapped[uuid.UUID]:
        return mapped_column(ForeignKey("household.id", ondelete="CASCADE"), index=True)


def fk(target: str, ondelete: str = "SET NULL", **kw: Any) -> Any:
    return mapped_column(ForeignKey(target, ondelete=ondelete), **kw)


# --- Haushalt, Benutzer, Zugang -------------------------------------------------------------------


class Household(Base, IdMixin, TimeMixin):
    __tablename__ = "household"
    name: Mapped[str] = mapped_column(String(120))
    locale: Mapped[str] = mapped_column(String(10), default="de-DE")
    timezone: Mapped[str] = mapped_column(String(64), default="Europe/Berlin")
    currency: Mapped[str] = mapped_column(String(3), default="EUR")
    modules: Mapped[dict[str, Any]] = mapped_column(default=dict)
    settings: Mapped[dict[str, Any]] = mapped_column(default=dict)


class User(Base, IdMixin, TimeMixin):
    __tablename__ = "user_account"
    email: Mapped[str] = mapped_column(String(254), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str | None] = mapped_column(Text)
    oidc_subject: Mapped[str | None] = mapped_column(String(255), unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    prefs: Mapped[dict[str, Any]] = mapped_column(default=dict)


class Membership(Base, IdMixin, TimeMixin):
    __tablename__ = "membership"
    __table_args__ = (
        UniqueConstraint("user_id", "household_id"),
        CheckConstraint("role in ('admin','member','viewer')", name="role"),
    )
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE")
    household_id: Mapped[uuid.UUID] = fk("household.id", "CASCADE", index=True)
    role: Mapped[str] = mapped_column(String(10))
    user: Mapped[User] = relationship(lazy="joined")
    household: Mapped[Household] = relationship(lazy="joined")


class LoginSession(Base, IdMixin):
    __tablename__ = "login_session"
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    household_id: Mapped[uuid.UUID | None] = fk("household.id")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_seen_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    user_agent: Mapped[str] = mapped_column(String(300), default="")


class Passkey(Base, IdMixin):
    __tablename__ = "passkey"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    credential_id: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    sign_count: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_used_at: Mapped[datetime | None]


class EphemeralState(Base):
    """Kurzlebige Einmalwerte: WebAuthn-Challenges, OIDC-State, OAuth-Anfragen."""

    __tablename__ = "ephemeral_state"
    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    data: Mapped[dict[str, Any]]
    expires_at: Mapped[datetime]


class RateBucket(Base):
    __tablename__ = "rate_bucket"
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    window: Mapped[int] = mapped_column(Integer, primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


class Invitation(Base, IdMixin, HouseholdScoped):
    __tablename__ = "invitation"
    email: Mapped[str | None] = mapped_column(String(254))
    role: Mapped[str] = mapped_column(String(10))
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    created_by: Mapped[uuid.UUID | None] = fk("user_account.id")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    accepted_at: Mapped[datetime | None]


class ApiToken(Base, IdMixin, HouseholdScoped):
    __tablename__ = "api_token"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE")
    name: Mapped[str] = mapped_column(String(80))
    prefix: Mapped[str] = mapped_column(String(16))
    token_hash: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    scopes: Mapped[list[str]]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime | None]
    last_used_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]


class OAuthClient(Base):
    __tablename__ = "oauth_client"
    client_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    data: Mapped[dict[str, Any]]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class OAuthGrant(Base, IdMixin, HouseholdScoped):
    """Eine freigegebene MCP-Verbindung; Tokens werden bei jedem Refresh rotiert."""

    __tablename__ = "oauth_grant"
    client_id: Mapped[str] = mapped_column(ForeignKey("oauth_client.client_id", ondelete="CASCADE"))
    client_name: Mapped[str] = mapped_column(String(200), default="")
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE")
    scopes: Mapped[list[str]]
    resource: Mapped[str | None] = mapped_column(Text)
    code_hash: Mapped[bytes | None] = mapped_column(LargeBinary, unique=True)
    code_data: Mapped[dict[str, Any] | None]
    code_expires_at: Mapped[datetime | None]
    access_hash: Mapped[bytes | None] = mapped_column(LargeBinary, unique=True)
    access_expires_at: Mapped[datetime | None]
    refresh_hash: Mapped[bytes | None] = mapped_column(LargeBinary, unique=True)
    previous_refresh_hash: Mapped[bytes | None] = mapped_column(LargeBinary, index=True)
    refresh_expires_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_used_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]


class HouseholdSecret(Base, IdMixin, HouseholdScoped):
    __tablename__ = "household_secret"
    __table_args__ = (UniqueConstraint("household_id", "key"),)
    key: Mapped[str] = mapped_column(String(60))
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)


class AppSecret(Base):
    __tablename__ = "app_secret"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)


# --- Dateien -------------------------------------------------------------------------------------


class Asset(Base, IdMixin, HouseholdScoped):
    __tablename__ = "asset"
    purpose: Mapped[str] = mapped_column(String(20))  # product, recipe, item, document, receipt, capture
    filename: Mapped[str] = mapped_column(String(200), default="")
    mime: Mapped[str] = mapped_column(String(80))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    width: Mapped[int | None]
    height: Mapped[int | None]
    source: Mapped[str] = mapped_column(String(40), default="upload")
    source_url: Mapped[str | None] = mapped_column(Text)
    attribution: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = fk("user_account.id")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime | None] = mapped_column(index=True)


# --- Stammdaten ----------------------------------------------------------------------------------


class Category(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "category"
    __table_args__ = (UniqueConstraint("household_id", "kind", "name"),)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(12), default="food")  # food, household, item
    icon: Mapped[str] = mapped_column(String(40), default="package")
    aisle_order: Mapped[int] = mapped_column(Integer, default=100)
    warn_days: Mapped[int | None]


class Brand(Base, IdMixin, HouseholdScoped):
    __tablename__ = "brand"
    __table_args__ = (UniqueConstraint("household_id", "name"),)
    name: Mapped[str] = mapped_column(String(120))


class Supplier(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "supplier"
    __table_args__ = (UniqueConstraint("household_id", "name"),)
    name: Mapped[str] = mapped_column(String(120))


class Location(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "location"
    __table_args__ = (UniqueConstraint("household_id", "name"),)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(12), default="room")  # fridge, freezer, pantry, drinks, room
    parent_id: Mapped[uuid.UUID | None] = fk("location.id")
    sort: Mapped[int] = mapped_column(Integer, default=100)
    note: Mapped[str] = mapped_column(Text, default="")


class Product(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "product"
    __table_args__ = (
        CheckConstraint("tracking in ('quantity','lot','unit','serial')", name="tracking"),
        CheckConstraint("kind in ('food','household')", name="kind"),
        CheckConstraint("min_stock >= 0", name="min_stock"),
        Index("ix_product_search", "search_text", postgresql_using="gin", postgresql_ops={"search_text": "gin_trgm_ops"}),
    )
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(12), default="food")
    brand_id: Mapped[uuid.UUID | None] = fk("brand.id", index=True)
    category_id: Mapped[uuid.UUID | None] = fk("category.id", index=True)
    tracking: Mapped[str] = mapped_column(String(10), default="lot")
    unit: Mapped[str] = mapped_column(String(12), default="Stk")
    content_amount: Mapped[Decimal | None] = mapped_column(Qty)  # Inhalt je Bestandseinheit, z. B. 500
    content_unit: Mapped[str | None] = mapped_column(String(12))  # z. B. g
    default_location_id: Mapped[uuid.UUID | None] = fk("location.id")
    min_stock: Mapped[Decimal] = mapped_column(Qty, default=Decimal(0))
    target_stock: Mapped[Decimal | None] = mapped_column(Qty)
    date_type: Mapped[str] = mapped_column(String(12), default="best_before")  # best_before, use_by, none
    warn_days: Mapped[int | None]
    default_shelf_days: Mapped[int | None]
    days_after_open: Mapped[int | None]
    days_after_freeze: Mapped[int | None]
    days_after_thaw: Mapped[int | None]
    image_id: Mapped[uuid.UUID | None] = fk("asset.id")
    ingredients: Mapped[str] = mapped_column(Text, default="")
    allergens: Mapped[list[str]] = mapped_column(default=list)
    nutrition: Mapped[dict[str, Any]] = mapped_column(default=dict)
    nutriscore: Mapped[str | None] = mapped_column(String(1))
    notes: Mapped[str] = mapped_column(Text, default="")
    synonyms: Mapped[str] = mapped_column(Text, default="")
    favorite: Mapped[bool] = mapped_column(Boolean, default=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    # Herkunft je Feld: {"name": "openfoodfacts", "brand": "manual", ...}; "manual" wird nie überschrieben.
    field_sources: Mapped[dict[str, Any]] = mapped_column(default=dict)
    external_ref: Mapped[dict[str, Any]] = mapped_column(default=dict)
    search_text: Mapped[str] = mapped_column(Text, default="")
    last_used_at: Mapped[datetime | None]


class ProductVariant(Base, IdMixin, HouseholdScoped):
    """Gebinde eines Produkts, z. B. Sixpack = 6 Stk."""

    __tablename__ = "product_variant"
    __table_args__ = (UniqueConstraint("product_id", "name"), CheckConstraint("amount > 0", name="amount"))
    product_id: Mapped[uuid.UUID] = fk("product.id", "CASCADE", index=True)
    name: Mapped[str] = mapped_column(String(80))
    amount: Mapped[Decimal] = mapped_column(Qty)


class ProductBarcode(Base, IdMixin, HouseholdScoped):
    __tablename__ = "product_barcode"
    __table_args__ = (UniqueConstraint("household_id", "code"),)
    product_id: Mapped[uuid.UUID] = fk("product.id", "CASCADE", index=True)
    variant_id: Mapped[uuid.UUID | None] = fk("product_variant.id")
    code: Mapped[str] = mapped_column(String(80))


class ProductDataCache(Base):
    """Antworten externer Produktdatenbanken; enthält keine Haushaltsdaten."""

    __tablename__ = "product_data_cache"
    provider: Mapped[str] = mapped_column(String(30), primary_key=True)
    code: Mapped[str] = mapped_column(String(80), primary_key=True)
    found: Mapped[bool]
    data: Mapped[dict[str, Any]] = mapped_column(default=dict)
    fetched_at: Mapped[datetime] = mapped_column(server_default=func.now())


# --- Bestand -------------------------------------------------------------------------------------


class StockLot(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "stock_lot"
    __table_args__ = (
        CheckConstraint("quantity >= 0", name="quantity"),
        Index("ix_stock_lot_open", "household_id", "product_id", postgresql_where=text("quantity > 0")),
        Index("ix_stock_lot_expiry", "household_id", "expires_on", postgresql_where=text("quantity > 0")),
    )
    product_id: Mapped[uuid.UUID] = fk("product.id", "RESTRICT")
    location_id: Mapped[uuid.UUID | None] = fk("location.id", index=True)
    quantity: Mapped[Decimal] = mapped_column(Qty)
    initial_quantity: Mapped[Decimal] = mapped_column(Qty)
    unit_price: Mapped[Decimal | None] = mapped_column(Money)
    date_type: Mapped[str] = mapped_column(String(12), default="best_before")
    printed_on: Mapped[date | None]  # aufgedrucktes MHD bzw. Verbrauchsdatum
    expires_on: Mapped[date | None]  # daraus und aus Öffnen/Einfrieren abgeleitet
    expires_basis: Mapped[str] = mapped_column(String(12), default="printed")  # printed, rule, opened, frozen, thawed
    produced_on: Mapped[date | None]
    purchased_on: Mapped[date | None]
    opened_on: Mapped[date | None]
    frozen_on: Mapped[date | None]
    thawed_on: Mapped[date | None]
    lot_number: Mapped[str | None] = mapped_column(String(80))
    supplier_id: Mapped[uuid.UUID | None] = fk("supplier.id")
    purchase_id: Mapped[uuid.UUID | None] = fk("purchase.id", index=True)
    note: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    unit: Mapped["StockUnit | None"] = relationship(back_populates="lot", uselist=False, lazy="selectin")
    product: Mapped[Product] = relationship(lazy="raise")


class StockUnit(Base, IdMixin, HouseholdScoped, TimeMixin):
    """Einzeln gekennzeichnete Packung. Jede Packung führt dafür eine eigene Charge (1:1)."""

    __tablename__ = "stock_unit"
    __table_args__ = (UniqueConstraint("household_id", "number"),)
    lot_id: Mapped[uuid.UUID] = fk("stock_lot.id", "CASCADE", unique=True)
    number: Mapped[str] = mapped_column(String(60))
    serial: Mapped[str | None] = mapped_column(String(120), index=True)
    lot: Mapped[StockLot] = relationship(back_populates="unit", lazy="raise")


class StockMovement(Base, IdMixin, HouseholdScoped):
    """Unveränderliches Buchungsjournal. Korrekturen erfolgen durch Gegenbuchungen."""

    __tablename__ = "stock_movement"
    __table_args__ = (Index("ix_stock_movement_product_time", "product_id", "occurred_at"),)
    operation_id: Mapped[uuid.UUID] = mapped_column(index=True)
    kind: Mapped[str] = mapped_column(String(12))
    product_id: Mapped[uuid.UUID] = fk("product.id", "RESTRICT")
    lot_id: Mapped[uuid.UUID] = fk("stock_lot.id", "RESTRICT", index=True)
    quantity: Mapped[Decimal] = mapped_column(Qty)  # vorzeichenbehaftete Änderung des Gesamtbestands
    moved_quantity: Mapped[Decimal] = mapped_column(Qty, default=Decimal(0))  # bestandsneutrale Vorgänge
    from_location_id: Mapped[uuid.UUID | None] = fk("location.id")
    to_location_id: Mapped[uuid.UUID | None] = fk("location.id")
    unit_price: Mapped[Decimal | None] = mapped_column(Money)
    reason: Mapped[str] = mapped_column(Text, default="")
    before: Mapped[dict[str, Any]] = mapped_column(default=dict)
    lot_version: Mapped[int] = mapped_column(Integer, default=1)
    reverses_id: Mapped[uuid.UUID | None] = fk("stock_movement.id", unique=True)
    user_id: Mapped[uuid.UUID | None] = fk("user_account.id")
    source: Mapped[str] = mapped_column(String(12), default="ui")
    occurred_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp(), index=True)


class NumberRange(Base, IdMixin, HouseholdScoped):
    __tablename__ = "number_range"
    __table_args__ = (UniqueConstraint("household_id", "key"), UniqueConstraint("household_id", "prefix"))
    key: Mapped[str] = mapped_column(String(30))
    label: Mapped[str] = mapped_column(String(80))
    prefix: Mapped[str] = mapped_column(String(12))
    digits: Mapped[int] = mapped_column(Integer, default=8)
    next_value: Mapped[int] = mapped_column(Integer, default=1)


class InventoryItem(Base, IdMixin, HouseholdScoped, TimeMixin):
    """Dauerhafter Haushaltsgegenstand (Gerät, Werkzeug, Dokument ...)."""

    __tablename__ = "inventory_item"
    __table_args__ = (
        UniqueConstraint("household_id", "number"),
        Index("ix_inventory_item_search", "search_text", postgresql_using="gin", postgresql_ops={"search_text": "gin_trgm_ops"}),
    )
    number: Mapped[str] = mapped_column(String(60))
    name: Mapped[str] = mapped_column(String(200))
    category_id: Mapped[uuid.UUID | None] = fk("category.id")
    location_id: Mapped[uuid.UUID | None] = fk("location.id", index=True)
    manufacturer: Mapped[str] = mapped_column(String(120), default="")
    model: Mapped[str] = mapped_column(String(120), default="")
    serial: Mapped[str | None] = mapped_column(String(120), index=True)
    purchased_on: Mapped[date | None]
    price: Mapped[Decimal | None] = mapped_column(Money)
    supplier_id: Mapped[uuid.UUID | None] = fk("supplier.id")
    warranty_until: Mapped[date | None]
    condition: Mapped[str] = mapped_column(String(12), default="good")  # new, good, used, defective
    status: Mapped[str] = mapped_column(String(12), default="active")  # active, lent, disposed
    lent_to: Mapped[str] = mapped_column(String(120), default="")
    custom: Mapped[dict[str, Any]] = mapped_column(default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    maintenance_days: Mapped[int | None]
    maintained_on: Mapped[date | None]
    next_maintenance: Mapped[date | None]
    image_id: Mapped[uuid.UUID | None] = fk("asset.id")
    search_text: Mapped[str] = mapped_column(Text, default="")


class ItemAsset(Base, IdMixin, HouseholdScoped):
    __tablename__ = "item_asset"
    item_id: Mapped[uuid.UUID] = fk("inventory_item.id", "CASCADE", index=True)
    asset_id: Mapped[uuid.UUID] = fk("asset.id", "CASCADE")
    kind: Mapped[str] = mapped_column(String(12), default="photo")  # photo, receipt, document


# --- Einkauf -------------------------------------------------------------------------------------


class Receipt(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "receipt"
    __table_args__ = (
        Index(
            "uq_receipt_fingerprint", "household_id", "fingerprint", unique=True,
            postgresql_where=text("status = 'booked' and fingerprint is not null"),
        ),
    )
    asset_id: Mapped[uuid.UUID | None] = fk("asset.id")
    image_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    fingerprint: Mapped[str | None] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending, ready, failed, booked, discarded
    error: Mapped[str] = mapped_column(Text, default="")
    parsed: Mapped[dict[str, Any]] = mapped_column(default=dict)
    created_by: Mapped[uuid.UUID | None] = fk("user_account.id")


class Purchase(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "purchase"
    supplier_id: Mapped[uuid.UUID | None] = fk("supplier.id")
    receipt_id: Mapped[uuid.UUID | None] = fk("receipt.id")
    purchased_on: Mapped[date] = mapped_column(index=True)
    total: Mapped[Decimal | None] = mapped_column(Money)
    note: Mapped[str] = mapped_column(Text, default="")
    operation_id: Mapped[uuid.UUID | None]
    user_id: Mapped[uuid.UUID | None] = fk("user_account.id")


class PurchaseLine(Base, IdMixin, HouseholdScoped):
    __tablename__ = "purchase_line"
    purchase_id: Mapped[uuid.UUID] = fk("purchase.id", "CASCADE", index=True)
    product_id: Mapped[uuid.UUID | None] = fk("product.id", index=True)
    kind: Mapped[str] = mapped_column(String(10), default="product")  # product, deposit, discount, other
    text: Mapped[str] = mapped_column(String(200))
    quantity: Mapped[Decimal] = mapped_column(Qty)
    total: Mapped[Decimal | None] = mapped_column(Money)


class ReceiptAlias(Base, IdMixin, HouseholdScoped):
    """Gelernte Zuordnung: Bontext eines Händlers -> Produkt."""

    __tablename__ = "receipt_alias"
    __table_args__ = (UniqueConstraint("household_id", "supplier_id", "text", postgresql_nulls_not_distinct=True),)
    supplier_id: Mapped[uuid.UUID | None] = fk("supplier.id", "CASCADE")
    text: Mapped[str] = mapped_column(String(200))
    product_id: Mapped[uuid.UUID] = fk("product.id", "CASCADE")


class ShoppingList(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "shopping_list"
    name: Mapped[str] = mapped_column(String(80))
    supplier_id: Mapped[uuid.UUID | None] = fk("supplier.id")
    sort: Mapped[int] = mapped_column(Integer, default=100)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class ShoppingItem(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "shopping_item"
    __table_args__ = (Index("ix_shopping_item_list", "list_id", "checked_at"),)
    list_id: Mapped[uuid.UUID] = fk("shopping_list.id", "CASCADE")
    product_id: Mapped[uuid.UUID | None] = fk("product.id", "CASCADE")
    category_id: Mapped[uuid.UUID | None] = fk("category.id")
    name: Mapped[str] = mapped_column(String(200))
    quantity: Mapped[Decimal] = mapped_column(Qty, default=Decimal(1))
    unit: Mapped[str] = mapped_column(String(12), default="Stk")
    note: Mapped[str] = mapped_column(Text, default="")
    priority: Mapped[bool] = mapped_column(Boolean, default=False)
    recur_days: Mapped[int | None]
    source: Mapped[str] = mapped_column(String(12), default="manual")  # manual, stock, recipe, ai, recurring
    checked_at: Mapped[datetime | None]
    checked_by: Mapped[uuid.UUID | None] = fk("user_account.id")
    booked_at: Mapped[datetime | None]
    created_by: Mapped[uuid.UUID | None] = fk("user_account.id")


# --- Rezepte und Planung --------------------------------------------------------------------------


class Recipe(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "recipe"
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    servings: Mapped[int] = mapped_column(Integer, default=2)
    prep_minutes: Mapped[int | None]
    cook_minutes: Mapped[int | None]
    category: Mapped[str] = mapped_column(String(80), default="")
    steps: Mapped[list[Any]] = mapped_column(default=list)
    image_id: Mapped[uuid.UUID | None] = fk("asset.id")
    source_url: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(12), default="manual")  # manual, import, ai
    favorite: Mapped[bool] = mapped_column(Boolean, default=False)
    rating: Mapped[int | None]
    nutrition: Mapped[dict[str, Any]] = mapped_column(default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    ingredients: Mapped[list["RecipeIngredient"]] = relationship(
        order_by="RecipeIngredient.position", cascade="all, delete-orphan", lazy="selectin"
    )


class RecipeIngredient(Base, IdMixin, HouseholdScoped):
    __tablename__ = "recipe_ingredient"
    recipe_id: Mapped[uuid.UUID] = fk("recipe.id", "CASCADE", index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(200))
    quantity: Mapped[Decimal | None] = mapped_column(Qty)
    unit: Mapped[str] = mapped_column(String(12), default="")
    note: Mapped[str] = mapped_column(String(200), default="")
    product_id: Mapped[uuid.UUID | None] = fk("product.id")


class MealPlanEntry(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "meal_plan_entry"
    day: Mapped[date] = mapped_column(index=True)
    slot: Mapped[str] = mapped_column(String(12), default="dinner")  # breakfast, lunch, dinner, snack
    recipe_id: Mapped[uuid.UUID | None] = fk("recipe.id", "CASCADE")
    title: Mapped[str] = mapped_column(String(200))
    servings: Mapped[int] = mapped_column(Integer, default=2)
    note: Mapped[str] = mapped_column(Text, default="")
    cooked_at: Mapped[datetime | None]


# --- Etiketten -----------------------------------------------------------------------------------


class LabelTemplate(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "label_template"
    name: Mapped[str] = mapped_column(String(80))
    width_mm: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    height_mm: Mapped[Decimal] = mapped_column(Numeric(6, 2))
    sheet: Mapped[dict[str, Any] | None]  # A4-Bogen: cols, rows, margin_x, margin_y, gap_x, gap_y
    elements: Mapped[list[Any]] = mapped_column(default=list)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)


class Printer(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "printer"
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(8))  # ipp (auch CUPS), zpl
    uri: Mapped[str] = mapped_column(Text)
    dpi: Mapped[int] = mapped_column(Integer, default=203)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)


class PrintJob(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "print_job"
    template_id: Mapped[uuid.UUID | None] = fk("label_template.id")
    printer_id: Mapped[uuid.UUID | None] = fk("printer.id")  # leer = PDF
    title: Mapped[str] = mapped_column(String(200))
    template: Mapped[dict[str, Any]]  # eingefrorene Vorlage, damit Nachdrucke identisch sind
    labels: Mapped[list[Any]]
    copies: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(10), default="ready")  # ready, queued, printing, done, failed
    error: Mapped[str] = mapped_column(Text, default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    user_id: Mapped[uuid.UUID | None] = fk("user_account.id")


# --- Automatisierung, Benachrichtigung --------------------------------------------------------------


class Automation(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "automation"
    name: Mapped[str] = mapped_column(String(120))
    trigger: Mapped[str] = mapped_column(String(30))
    conditions: Mapped[dict[str, Any]] = mapped_column(default=dict)
    action: Mapped[str] = mapped_column(String(30))
    config: Mapped[dict[str, Any]] = mapped_column(default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID | None] = fk("user_account.id")
    last_run_at: Mapped[datetime | None]


class AutomationRun(Base, IdMixin, HouseholdScoped):
    __tablename__ = "automation_run"
    __table_args__ = (UniqueConstraint("automation_id", "dedupe_key"),)
    automation_id: Mapped[uuid.UUID] = fk("automation.id", "CASCADE")
    dedupe_key: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(10), default="done")
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Notification(Base, IdMixin, HouseholdScoped):
    __tablename__ = "notification"
    __table_args__ = (UniqueConstraint("user_id", "dedupe_key"),)
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    kind: Mapped[str] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(300), default="")
    dedupe_key: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    read_at: Mapped[datetime | None]
    delivered_at: Mapped[datetime | None]


class PushSubscription(Base, IdMixin):
    __tablename__ = "push_subscription"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    keys: Mapped[dict[str, Any]]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# --- KI ------------------------------------------------------------------------------------------


class AiUsage(Base, IdMixin, HouseholdScoped):
    __tablename__ = "ai_usage"
    user_id: Mapped[uuid.UUID | None] = fk("user_account.id")
    task: Mapped[str] = mapped_column(String(30))
    model: Mapped[str] = mapped_column(String(60))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cache_read_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cache_write_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[Decimal] = mapped_column(Numeric(12, 6), default=Decimal(0))
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)


class AiConversation(Base, IdMixin, HouseholdScoped, TimeMixin):
    __tablename__ = "ai_conversation"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    title: Mapped[str] = mapped_column(String(200), default="")


class AiMessage(Base, IdMixin, HouseholdScoped):
    __tablename__ = "ai_message"
    conversation_id: Mapped[uuid.UUID] = fk("ai_conversation.id", "CASCADE", index=True)
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[list[Any]]  # Anthropic-Inhaltsblöcke, unverändert
    display: Mapped[list[Any]] = mapped_column(default=list)  # Darstellung in der Oberfläche
    model: Mapped[str] = mapped_column(String(60), default="")
    created_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class PendingAction(Base, IdMixin, HouseholdScoped):
    """Serverseitig erzwungene Freigabe für schreibende KI- und MCP-Aktionen."""

    __tablename__ = "pending_action"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE", index=True)
    conversation_id: Mapped[uuid.UUID | None] = fk("ai_conversation.id", "CASCADE")
    source: Mapped[str] = mapped_column(String(12))
    client: Mapped[str] = mapped_column(String(200), default="")
    tool: Mapped[str] = mapped_column(String(60))
    args: Mapped[dict[str, Any]]
    summary: Mapped[str] = mapped_column(Text)
    details: Mapped[list[Any]] = mapped_column(default=list)
    status: Mapped[str] = mapped_column(String(10), default="pending")  # pending, done, rejected, failed, expired
    result: Mapped[dict[str, Any]] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    decided_at: Mapped[datetime | None]


# --- Querschnitt ----------------------------------------------------------------------------------


class SavedFilter(Base, IdMixin, HouseholdScoped):
    __tablename__ = "saved_filter"
    user_id: Mapped[uuid.UUID] = fk("user_account.id", "CASCADE")
    name: Mapped[str] = mapped_column(String(80))
    query: Mapped[dict[str, Any]]


class IdempotencyKey(Base, HouseholdScoped):
    __tablename__ = "idempotency_key"
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[int | None]
    response: Mapped[dict[str, Any] | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)


class AuditEvent(Base, IdMixin, HouseholdScoped):
    __tablename__ = "audit_event"
    user_id: Mapped[uuid.UUID | None] = fk("user_account.id")
    source: Mapped[str] = mapped_column(String(12))
    action: Mapped[str] = mapped_column(String(60))
    entity: Mapped[str] = mapped_column(String(40), default="")
    entity_id: Mapped[str] = mapped_column(String(60), default="")
    data: Mapped[dict[str, Any]] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
