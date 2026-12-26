export type ID = string
export type Day = string
export type ExpiryStatus = 'fresh' | 'soon' | 'expired' | 'unsafe' | 'none'
export type DateType = 'best_before' | 'use_by' | 'none'
export type Role = 'admin' | 'member' | 'viewer'
export type ModuleKey = 'food' | 'items' | 'shopping' | 'recipes' | 'mealplan' | 'labels' | 'analytics' | 'assistant' | 'automations'

export interface NotificationPrefs { push: boolean; email: boolean; muted: string[]; quiet: boolean; quiet_from: string; quiet_to: string }
export interface Prefs { notifications?: Partial<NotificationPrefs>; dashboard?: string[]; view?: string; scan?: { sound?: boolean; vibrate?: boolean }; onboarded?: boolean }
export interface Household { id: ID; name: string; locale: string; timezone: string; currency: string; modules: Record<ModuleKey, boolean>; settings: Record<string, unknown> }
export interface Me {
  user: { id: ID; email: string; name: string; prefs: Prefs; has_password: boolean }
  household: Household | null
  role: Role | null
  households: { id: ID; name: string; role: Role }[]
  version: string
}
export interface HouseholdFull extends Household {
  ai: { configured: boolean; key_source: 'household' | 'server' | null; budget_usd: number; spent_usd: number; models: Record<'fast' | 'vision' | 'chat' | 'expert', string> }
  mcp_url: string
  api_url: string
  email_enabled: boolean
  retention: { receipt_days: number; capture_days: number; conversation_days: number }
}
export interface Category { id: ID; name: string; kind: 'food' | 'household' | 'item'; icon: string; aisle_order: number; warn_days: number | null }
export interface Location { id: ID; name: string; kind: 'fridge' | 'freezer' | 'pantry' | 'drinks' | 'room'; parent_id: ID | null; sort: number; note: string }
export interface LocationUse extends Omit<Location, 'id'> { id: ID | null; products: number; expiring: number; value: number | null; items: number }
export interface NumberRange { id: ID; key: string; label: string; prefix: string; digits: number; next_value: number }
export interface Meta { categories: Category[]; locations: Location[]; suppliers: { id: ID; name: string }[]; brands: { id: ID; name: string }[]; number_ranges: NumberRange[]; units: string[] }

export interface Product {
  id: ID; name: string; kind: 'food' | 'household'; brand: string | null; category_id: ID | null; category: string | null; category_icon: string | null
  image_id: ID | null; unit: string; content_amount: number | null; content_unit: string | null; tracking: 'quantity' | 'lot' | 'unit' | 'serial'
  quantity: number; lots: number; value: number | null; min_stock: number; target_stock: number | null; low: boolean; out: boolean; favorite: boolean
  date_type: DateType; next_expiry: Day | null; expiry_status: ExpiryStatus; locations: { id: ID | null; name: string; quantity: number }[]
  default_location_id: ID | null; last_used_at: string | null
}
export interface ProductDetail extends Product {
  warn_days: number | null; default_shelf_days: number | null; days_after_open: number | null; days_after_freeze: number | null; days_after_thaw: number | null
  ingredients: string; allergens: string[]; nutrition: Record<string, number>; nutriscore: string | null; notes: string; synonyms: string; archived: boolean
  field_sources: Record<string, unknown>; external_ref: { provider?: string; code?: string; url?: string; label?: string; license?: string }; image_attribution: string | null
  nutrients: ProductNutrients
  barcodes: { id: ID; code: string; variant: string | null; amount: number | null }[]; variants: { id: ID; name: string; amount: number }[]
}
export interface Nutrient { key: string; label: string; unit: string; group: 'energy' | 'macro' | 'mineral' | 'vitamin'; note: string }
export interface NutrientValue extends Omit<Nutrient, 'note'> { value: number; source: string }
export interface Food { code: string; name: string; kcal?: number | null }
export interface ProductNutrients { values: NutrientValue[]; food: Food | null }
/** `known` ist der Gewichtsanteil der Zutaten, für den ein Wert vorliegt. */
export interface RecipeNutrition {
  per_serving: (Omit<Nutrient, 'note'> & { value: number; known: number })[]; grams: number; open: number
  lines: { id: ID; name: string; status: 'ok' | 'unknown' | 'unmeasured'; unit: string; measurable: boolean; grams: number | null; food: Food | null }[]
}
export interface Source { label: string; url: string; license?: string; citation?: string }
export interface Person { id?: string; name: string; birth_year: number; birth_month: number; sex: 'm' | 'w'; activity: 'low' | 'medium' | 'high'; special: boolean; avoid: string[]; wishes: string }
export interface PersonFacts { id: string; name: string; age: number; age_group: string; sex: 'm' | 'w'; reference: Record<string, number> | null; notice: string | null }
export interface BalanceRow extends Nutrient { per_day: number; reference: number; percent: number; known: number; status: 'ok' | 'over' | 'low' | 'unknown' }
export interface PersonBalance extends PersonFacts { rows: BalanceRow[] }
export interface WeekBalance { persons: PersonBalance[]; meals: number; skipped: string[]; days: number; unmeasured: number; sources: Source[] }
export interface Lot {
  id: ID; product_id: ID; product_name: string; product_image_id: ID | null; kind: 'food' | 'household'; unit: string; content_amount: number | null; content_unit: string | null
  category_icon: string | null; quantity: number; initial_quantity: number; unit_price: number | null; location_id: ID | null; location: string | null; date_type: DateType
  printed_on: Day | null; expires_on: Day | null; expires_basis: string; days_left: number | null; expiry_status: ExpiryStatus; produced_on: Day | null; purchased_on: Day | null
  opened_on: Day | null; frozen_on: Day | null; thawed_on: Day | null; frozen: boolean; lot_number: string | null; supplier: string | null; note: string
  number: string | null; serial: string | null; created_at: string; movements?: Movement[]
}
export interface Movement {
  id: ID; operation_id: ID; kind: string; product_id: ID; product_name: string; unit: string; image_id: ID | null; lot_id: ID | null; quantity: number; moved_quantity: number | null
  reason: string; user: string | null; source: string; from: string | null; to: string | null; occurred_at: string; reversed: boolean
}
export interface Operation { operation_id: ID | null; lots: { id: ID; product_id: ID; quantity: number; number: string | null }[]; changed?: number }
export interface Page<T> { items: T[]; total: number; limit: number; offset: number }

export interface External {
  name: string; brand: string | null; category: string | null; content_amount: string | number | null; content_unit: string | null; pack_count: number | null
  image_url: string | null; ingredients: string; allergens: string[]; nutrition: Record<string, number>; source: string; source_label: string; source_url: string; license: string
}
export interface Hints { printed_on?: Day; date_type?: DateType; lot_number?: string; serial?: string; produced_on?: Day; weight_kg?: number }
export type ScanResult =
  | { type: 'lot'; lot_id: ID; product_id: ID; number?: string; lot: Lot; product: Product | null }
  | { type: 'item'; item_id: ID; number: string; item: ItemDetail }
  | { type: 'product'; code: string; is_gtin: boolean; hints: Hints; product: Product; variant: { name: string; amount: number } | null; lots: Lot[] }
  | { type: 'unknown'; code: string; is_gtin: boolean; hints: Hints; external: External | null; unavailable: { provider: string; reason: string }[] }

export interface ShoppingListRow { id: ID; name: string; supplier_id: ID | null; sort: number; open: number }
export interface ShoppingItem {
  id: ID; list_id: ID; product_id: ID | null; name: string; quantity: number; unit: string; note: string; priority: boolean; recur_days: number | null; source: string
  checked: boolean; checked_at: string | null; image_id: ID | null; category_id: ID | null; category: string | null; category_icon: string | null; aisle_order: number
}
export interface Suggestion { product_id: ID; name: string; image_id: ID | null; unit: string; quantity: number; reason: string; basis: string }

export interface Ingredient {
  id?: ID; name: string; quantity: number | null; unit: string; note: string; product_id: ID | null; product_name?: string | null; stock_quantity?: number | null; stock_unit?: string | null
  available?: number | null; missing_quantity?: number | null; next_expiry?: Day | null; status?: 'available' | 'partial' | 'missing' | 'unknown' | 'unclear'
}
export interface Coverage { total: number; available: number; missing: number; unlinked: number }
export interface RecipeRow {
  id: ID; title: string; description: string; image_id: ID | null; servings: number; category: string; minutes: number | null; favorite: boolean; rating: number | null
  source: string; coverage: Coverage; uses_expiring: boolean
}
export interface Recipe {
  id: ID; title: string; description: string; servings: number; scaled_servings: number; prep_minutes: number | null; cook_minutes: number | null; category: string; steps: string[]
  image_id: ID | null; source_url: string | null; source: 'manual' | 'import' | 'ai'; favorite: boolean; rating: number | null; notes: string; ingredients: Ingredient[]; coverage: Coverage
  allergens: string[]; allergens_complete: boolean
}
export interface RecipeDraft {
  title: string; description: string; servings: number; prep_minutes: number | null; cook_minutes: number | null; category: string; steps: string[]; ingredients: Ingredient[]
  source_url?: string | null; source?: string; image_id?: ID | null; reason?: string
}
export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export interface FoodAmount { code: string | null; grams: number | null; unit: string }
export interface PlannedMeal { day: Day; slot: Slot; recipe_id: ID | null; title: string; servings: number; reason: string; kcal: number | null; conflicts: string[]; new_recipe: (Omit<RecipeDraft, 'ingredients'> & { ingredients: (Ingredient & { link?: FoodAmount | null })[] }) | null }
export interface PlannedDay { day: Day; meals: PlannedMeal[]; persons: PersonBalance[]; days: number }
export interface Meal { id: ID; day: Day; slot: Slot; recipe_id: ID | null; title: string; servings: number; note: string; cooked: boolean; image_id?: ID | null }

export interface Item {
  id: ID; number: string; name: string; category_id: ID | null; category: string | null; category_icon: string | null; location_id: ID | null; location: string | null; supplier: string | null
  manufacturer: string; model: string; serial: string | null; purchased_on: Day | null; price: number | null; warranty_until: Day | null; condition: 'new' | 'good' | 'used' | 'defective'
  status: 'active' | 'lent' | 'disposed'; lent_to: string; custom: Record<string, string>; notes: string; maintenance_days: number | null; maintained_on: Day | null
  next_maintenance: Day | null; image_id: ID | null; created_at: string
}
export interface ItemDetail extends Item { assets: { id: ID; kind: 'photo' | 'receipt' | 'document'; filename: string; mime: string; size: number; created_at: string }[] }

export interface LabelElement { type: 'text' | 'qr' | 'code128' | 'image' | 'line'; field?: string; x: number; y: number; w: number; h: number; size?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; lines?: number; text?: string }
export interface LabelTemplate { id: ID; name: string; width_mm: number; height_mm: number; sheet: { cols: number; rows: number; margin_x: number; margin_y: number; gap_x: number; gap_y: number } | null; elements: LabelElement[]; is_default: boolean }
export interface PrintJob { id: ID; title: string; status: string; error: string; copies: number; count: number; printer_id: ID | null; template_id: ID | null; created_at: string }
export interface Printer { id: ID; name: string; kind: 'ipp' | 'zpl'; uri: string; dpi: 203 | 300 | 600; active: boolean; is_default: boolean }

export interface Match { product_id: ID | null; product_name: string | null; confidence: number; alternatives: { product_id: ID; name: string; confidence: number }[] }
export interface ReceiptLine { text: string; name: string; kind: 'product' | 'deposit' | 'discount' | 'other'; quantity: number; unit: string; unit_price: number | null; total: number | null; confidence: string; match?: Match; category_id?: ID | null; location_id?: ID | null }
export interface Receipt { id: ID; status: 'pending' | 'ready' | 'failed' | 'booked'; error: string; asset_id: ID | null; parsed: { merchant?: string | null; purchased_on?: Day | null; total?: number | null; lines?: ReceiptLine[]; warnings?: string[]; taxes?: { rate: string; amount: string | null }[] }; created_at: string }
export interface PurchaseRow { id: ID; supplier: string | null; purchased_on: Day; total: number | null; lines: number; has_receipt: boolean }
export interface PurchaseDetail { id: ID; supplier: string | null; purchased_on: Day; total: number | null; note: string; operation_id: ID; receipt_asset_id: ID | null; lines: { id: ID; kind: string; text: string; quantity: number; total: number | null; product_id: ID | null; product_name: string | null; unit: string | null }[] }

export interface SeenProduct { name: string; brand: string | null; kind: 'food' | 'household'; quantity: number; content_amount: number | null; content_unit: string | null; barcode: string | null; date_text: string | null; confidence: string; uncertainty: string | null; category_id: ID | null; location_id: ID | null; match: Match }
export interface DateReading { raw_text: string | null; date: Day | null; kind: 'best_before' | 'use_by' | 'production' | 'frozen' | 'unknown'; lot_number: string | null; confidence: string; warnings: string[] }

export interface Action { id: ID; tool: string; title: string; summary: string; details: string[]; status: 'pending' | 'done' | 'failed' | 'rejected' | 'expired' | 'approved'; source: string; client: string | null; result: unknown; created_at: string; expires_at: string }
export type ChatPart = { type: 'text'; text: string } | { type: 'image'; id: ID } | { type: 'card'; card: string; data: unknown } | { type: 'action'; action: Action }
export interface ChatMessage { id: ID; role: 'user' | 'assistant'; parts: ChatPart[]; created_at?: string }

export interface Week { week: Day; consume: number; waste: number; waste_value: number }
export interface Dashboard {
  summary: { products_in_stock: number; lots: number; value: number; lots_without_price: number; products_total: number }
  expiring: Lot[]; counts: { unsafe: number; expired: number; soon: number; low: number; shopping: number }
  low: Product[]; recent: Product[]; shopping_lists: ShoppingListRow[]; meals: Meal[]; locations: LocationUse[]; consumption: Week[]; suggestions: Suggestion[]
}
export interface Forecast { product_id: ID; name: string; image_id: ID | null; unit: string; quantity: number; per_week: number; days_left: number; empty_on: Day; samples: number; reliable: boolean }
export interface AnalyticsData {
  summary: Dashboard['summary']
  spending: { months: { month: string; total: number; purchases: number; without_total: number }[]; categories: { name: string; total: number }[]; suppliers: { name: string; total: number; purchases: number }[]; without_total: number }
  consumption: { weeks: Week[] }
  waste: { top: { product_id: ID; name: string; unit: string; image_id: ID | null; quantity: number; value: number | null; count: number }[]; count: number; value: number; without_price: number; share: number | null }
  frequent: { product_id: ID; name: string; unit: string; image_id: ID | null; purchases: number; quantity: number }[]
  storage_time: { category: string; days: number; samples: number }[]
  forecast: Forecast[]
  locations: LocationUse[]
}
export interface Automation { id: ID; name: string; trigger: string; conditions: Record<string, unknown>; action: string; config: Record<string, unknown>; active: boolean; last_run_at: string | null }
export interface Notice { id: ID; kind: string; title: string; body: string; link: string; created_at: string; read: boolean }
export interface SearchHit { type: string; id: ID; title: string; subtitle: string; link: string; image_id?: ID | null }
