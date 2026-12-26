import { expect, test, type APIRequestContext } from '@playwright/test'
import { check, VIEWS } from './seiten'

/** Der Haushalt direkt nach der Ersteinrichtung: erst ganz leer, dann nur mit Pflichtangaben gefüllt. */
test.describe.configure({ mode: 'serial' })
const ORIGIN = 'http://localhost:4174'
const headers = { 'X-Requested-With': 'inventra', Origin: ORIGIN }

test.beforeEach(async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/login', { headers, data: { email: 'kim@example.org', password: 'Ein-langes-Passwort-9' } })
  expect(r.ok(), await r.text()).toBe(true)
})

const STATIC = VIEWS.filter((v): v is [string, string, (string | RegExp)[]] => typeof v[1] === 'string')

test('Leerer Haushalt: jede Ansicht und jeder Dialog öffnet', async ({ page }) => {
  test.setTimeout(240_000)
  for (const [name, path, clicks] of STATIC) await test.step(name, () => check(page, path, clicks))
})

test('Nur Pflichtangaben: jede Ansicht und jede Einzelseite öffnet', async ({ page }) => {
  test.setTimeout(300_000)
  const post = async (r: APIRequestContext, path: string, data: object) => {
    const response = await r.post(`/api/v1${path}`, { headers, data })
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
    return response.json()
  }
  const r = page.request
  const long = 'Ein außergewöhnlich ausführlich benanntes Produkt ohne jede weitere Angabe Donaudampfschifffahrtsgesellschaft'
  const products = [
    await post(r, '/products', { name: 'Nur ein Name' }), await post(r, '/products', { name: 'Nur Haushalt', kind: 'household' }), await post(r, '/products', { name: long }),
    await post(r, '/products', { name: 'Teilweise Nährwerte', nutrition: { kcal: 0 } }), await post(r, '/products', { name: 'Nur Vitamin', nutrition: { vitamin_c: 12 }, nutriscore: 'a' }), await post(r, '/products', { name: 'Ohne Bestand', nutrition: {} }),
  ]
  for (const p of products.slice(0, 5)) await post(r, '/stock/intake', { product_id: p.id, quantity: 1 })
  await post(r, '/stock/take', { kind: 'consume', lines: [{ product_id: products[1].id, quantity: 1 }] })
  const item = await post(r, '/items', { name: 'Nur ein Gegenstand' })
  const recipes = [await post(r, '/recipes', { title: 'Nur ein Titel' }), await post(r, '/recipes', { title: 'Zutat ohne Menge', ingredients: [{ name: 'Salz' }] })]
  const day = new Date().toISOString().slice(0, 10)
  await post(r, '/mealplan', { day, slot: 'dinner', title: 'Reste' })
  await post(r, '/mealplan', { day, slot: 'lunch', recipe_id: recipes[0].id })
  const [list] = await (await r.get('/api/v1/shopping/lists')).json()
  await post(r, `/shopping/lists/${list.id}/items`, { name: 'Nur ein Wort' })
  for (const p of products) {
    const lots = await (await r.get(`/api/v1/products/${p.id}/lots`)).json() as { id: string }[]
    await test.step(p.name, () => check(page, `/inventar/${p.id}`, []))
    if (lots[0]) await test.step(`${p.name}, Charge`, () => check(page, `/inventar/${p.id}?lot=${lots[0]!.id}`, []))
  }
  await check(page, `/gegenstaende/${item.id}`, [])
  for (const x of recipes) for (const clicks of [[], ['Einplanen'], ['Gekocht, Verbrauch buchen'], ['Rezept bearbeiten', 'Bearbeiten']]) await test.step(`Rezept ${x.title}: ${clicks.join(', ')}`, () => check(page, `/rezepte/${x.id}`, clicks))
  for (const [name, path, clicks] of STATIC) await test.step(name, () => check(page, path, clicks))
})
