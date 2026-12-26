import { expect, test, type Page } from '@playwright/test'
import { check, VIEWS, type Path } from './seiten'

/** Echte Daten haben Lücken. Keine Ansicht und kein Dialog darf daran scheitern, auch nicht an einem alten Stand auf dem Gerät. */

/** Felder, die laut Schnittstelle leer sein dürfen (siehe lib/types.ts). */
const NULLABLE = new Set(['key_source', 'warn_days', 'parent_id', 'brand', 'category_id', 'category', 'category_icon', 'image_id', 'content_amount', 'content_unit', 'target_stock', 'next_expiry', 'default_location_id', 'last_used_at', 'default_shelf_days',
  'days_after_open', 'days_after_freeze', 'days_after_thaw', 'nutriscore', 'image_attribution', 'food', 'variant', 'kcal', 'product_image_id', 'unit_price', 'location_id', 'location', 'printed_on', 'expires_on', 'days_left', 'produced_on', 'opened_on',
  'frozen_on', 'thawed_on', 'lot_number', 'supplier', 'serial', 'lot_id', 'moved_quantity', 'user', 'from', 'to', 'supplier_id', 'recur_days', 'checked_at', 'product_name', 'stock_quantity', 'stock_unit', 'missing_quantity', 'minutes', 'rating',
  'prep_minutes', 'cook_minutes', 'source_url', 'price', 'warranty_until', 'maintenance_days', 'maintained_on', 'next_maintenance', 'printer_id', 'template_id', 'last_run_at', 'client', 'share', 'reference', 'notice', 'grams', 'asset_id'])
/** Texte und Listen, die niemand ausfüllen muss. */
const EMPTY = new Set(['note', 'notes', 'reason', 'synonyms', 'description', 'manufacturer', 'model', 'lent_to', 'body', 'subtitle'])
const LISTS = new Set(['allergens', 'barcodes', 'variants', 'movements', 'assets', 'steps', 'history', 'prices', 'values', 'avoid', 'warnings'])

function sparse(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sparse)
  if (x === null || typeof x !== 'object') return x
  return Object.fromEntries(Object.entries(x).map(([k, v]) => {
    if (k === 'user' && typeof v === 'object') return [k, v] // angemeldete Person
    if (NULLABLE.has(k)) return [k, null]
    if (EMPTY.has(k) && typeof v === 'string') return [k, '']
    if (LISTS.has(k) && Array.isArray(v)) return [k, []]
    if (k === 'forecast' && !Array.isArray(v)) return [k, null] // nur am Produkt, in den Auswertungen ist es eine Liste
    if (k === 'external_ref' || k === 'nutrition' || k === 'field_sources' || k === 'custom') return [k, {}]
    return [k, sparse(v)]
  }))
}

const json = async (page: Page, path: string) => (await (await page.request.get(`/api/v1${path}`)).json())

test.describe('ohne freiwillige Angaben', () => {
  test.beforeEach(({ page: _ }, info) => test.skip(info.project.name !== 'iphone', 'Die Bildschirmgröße spielt hier keine Rolle'))
  const lot: Path = async (r) => {
    const [product] = (await (await r.get('/api/v1/products?q=Vollmilch')).json()).items
    return `/inventar/${product.id}?lot=${(await (await r.get(`/api/v1/products/${product.id}/lots`)).json())[0].id}`
  }
  for (const [name, path, clicks] of [...VIEWS, ['Dialog Charge', lot, []] as (typeof VIEWS)[number]]) {
    test(name, async ({ page, request }) => {
      const url = typeof path === 'string' ? path : await path(request)
      await page.route('**/api/v1/**', async (route) => {
        if (route.request().method() !== 'GET' || /\/(events|files|openapi)/.test(route.request().url())) return route.fallback()
        const response = await route.fetch()
        if (!response.headers()['content-type']?.includes('json')) return route.fulfill({ response })
        await route.fulfill({ response, json: sparse(await response.json()) })
      })
      await check(page, url, clicks)
      await page.unrouteAll({ behavior: 'ignoreErrors' }) // Live-Abfragen können beim Schließen noch laufen
    })
  }
})

test.describe('alter Stand auf dem Gerät', () => {
  test.beforeEach(({ page: _ }, info) => test.skip(info.project.name !== 'iphone', 'Die Bildschirmgröße spielt hier keine Rolle'))

  /** Ändert den gespeicherten Stand so, als stamme er von früher: Produkte ohne das später ergänzte Feld `nutrients`. */
  const age = (page: Page, version: string | null) => page.evaluate((v) => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('inventra')
    open.onerror = () => reject(new Error('IndexedDB'))
    open.onsuccess = () => {
      const store = open.result.transaction('cache', 'readwrite').objectStore('cache')
      const read = store.get('queries')
      read.onsuccess = () => {
        const saved = read.result as { version?: string; queries: { key: string[]; data: Record<string, unknown> }[] }
        const products = saved.queries.filter((q) => /^\/products\/[^/]+$/.test(q.key[0]!))
        products.forEach((q) => { delete q.data.nutrients })
        if (v) saved.version = v
        store.put(saved, 'queries').onsuccess = () => { open.result.close(); resolve(products.length) }
      }
    }
  }), version)
  const saved = (page: Page) => page.evaluate(() => new Promise<{ version?: string; keys: string[] } | null>((resolve) => {
    const open = indexedDB.open('inventra')
    open.onsuccess = () => {
      const read = open.result.transaction('cache').objectStore('cache').get('queries')
      read.onsuccess = () => { open.result.close(); resolve(read.result ? { version: read.result.version, keys: read.result.queries.map((q: { key: string[] }) => q.key[0]) } : null) }
    }
  }))
  async function visit(page: Page) {
    const { items: [product] } = await json(page, '/products?q=Vollmilch')
    await page.goto(`/inventar/${product.id}`)
    await expect(page.getByRole('heading', { name: 'Nährwerte' })).toBeVisible()
    await expect.poll(async () => (await saved(page))?.keys.includes(`/products/${product.id}`)).toBe(true)
    await page.waitForTimeout(1700) // Der Zwischenspeicher wird verzögert geschrieben
  }

  test('von einer früheren Version wird nicht weiterverwendet', async ({ page }) => {
    await visit(page)
    expect(await age(page, '1.2.1')).toBe(1)
    const crashes: string[] = []
    page.on('request', (r) => { if (r.url().endsWith('/client-errors')) crashes.push(r.url()) })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Nährwerte' })).toBeVisible()
    expect(crashes).toEqual([])
  })

  test('aus derselben Version heilt sich beim Öffnen selbst', async ({ page }) => {
    await visit(page)
    expect(await age(page, null)).toBe(1)
    const report = page.waitForRequest((r) => r.url().endsWith('/client-errors'))
    await page.reload()
    await report
    await expect(page.getByRole('heading', { name: 'Nährwerte' })).toBeVisible()
    await expect(page.getByText('Diese Ansicht ist abgestürzt')).toHaveCount(0)
  })
})
