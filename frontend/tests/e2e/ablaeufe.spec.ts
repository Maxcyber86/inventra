import { expect, test, type Page } from '@playwright/test'

const stamp = () => Math.random().toString(36).slice(2, 7)
const ean = () => {
  const digits = '40' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0')
  const sum = [...digits].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0)
  return digits + ((10 - (sum % 10)) % 10)
}
const headers = { 'X-Requested-With': 'inventra', Origin: 'http://localhost:4173' }
async function make(page: Page, path: string, data: unknown) {
  const r = await page.request.post(`/api/v1${path}`, { data, headers })
  expect(r.ok(), await r.text()).toBe(true)
  return r.json()
}
const get = async (page: Page, path: string) => (await page.request.get(`/api/v1${path}`)).json()
const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible()
/** Produkt mit Bestand über die API, damit jeder Ablauf für sich steht. */
async function stocked(page: Page, name: string, quantity = 3, extra = {}) {
  const meta = await get(page, '/meta')
  const fridge = meta.locations.find((l: { name: string }) => l.name === 'Kühlschrank').id
  const product = await make(page, '/products', { name, default_location_id: fridge, ...extra })
  if (quantity) await make(page, '/stock/intake', { product_id: product.id, quantity, location_id: fridge, printed_on: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) })
  return product as { id: string }
}

test('Menge schnell ändern und rückgängig machen', async ({ page }) => {
  const name = `Quark ${stamp()}`
  const { id } = await stocked(page, name)
  await page.goto(`/inventar?q=${encodeURIComponent(name)}`)
  await page.getByRole('button', { name: `Eine Einheit ${name} verbrauchen` }).click()
  await expect.poll(async () => (await get(page, `/products/${id}`)).quantity).toBe(2)
  await page.getByRole('button', { name: 'Rückgängig' }).first().click()
  await expect.poll(async () => (await get(page, `/products/${id}`)).quantity).toBe(3)
})

test('Neues Produkt anlegen, einbuchen und Teilmenge verbrauchen', async ({ page }) => {
  const name = `Pesto ${stamp()}`
  await page.goto('/inventar?neu=1')
  const form = page.getByRole('dialog')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByRole('button', { name: 'Mehr', exact: true }).click()
  await form.getByLabel('Mindestens haltbar bis').fill('2027-08-31')
  await form.getByRole('button', { name: 'Anlegen und einbuchen' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const saved = (await get(page, `/products?q=${encodeURIComponent(name)}`)).items[0]
  expect(saved.quantity).toBe(2)
  await page.goto(`/inventar/${saved.id}`)
  await expect(page.locator('main')).toContainText('31.08.2027')
  await page.getByRole('button', { name: 'Verbrauchen' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /verbrauch|entnehmen/i }).last().click()
  await toast(page, /verbraucht|entnommen|gebucht/i)
})

test('Unbekannten Barcode scannen: MHD gleich beim Anlegen eingeben', async ({ page }) => {
  const code = ean(), name = `Senf ${stamp()}`
  await page.route('**/api/v1/scan', (route) => route.fulfill({ json: { type: 'unknown', code, is_gtin: true, hints: {}, external: null, unavailable: [] } }))
  await page.goto(`/scan?code=${code}`)
  await page.getByRole('button', { name: 'Als neues Produkt anlegen' }).click()
  const form = page.getByRole('dialog', { name: 'Neues Produkt' })
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByRole('radio', { name: 'Verbrauchsdatum' }).or(form.getByRole('button', { name: 'Verbrauchsdatum' })).first().click()
  await form.getByLabel('Zu verbrauchen bis').fill('2027-03-14')
  await form.getByRole('button', { name: 'Anlegen und einbuchen' }).click()
  await expect(page.getByRole('region', { name: 'Gerade gescannt' })).toContainText(name)
  const saved = (await get(page, `/products?q=${encodeURIComponent(name)}`)).items[0]
  expect(saved).toMatchObject({ quantity: 1, date_type: 'use_by', next_expiry: '2027-03-14' })
})

test('Produkt nur anlegen, ohne Bestand', async ({ page }) => {
  const name = `Zimt ${stamp()}`
  await page.goto('/inventar?neu=1')
  const form = page.getByRole('dialog')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByRole('button', { name: 'Weniger', exact: true }).click()
  await form.getByRole('button', { name: 'Nur anlegen' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await get(page, `/products?q=${encodeURIComponent(name)}`)).items[0].quantity).toBe(0)
})

test('Handscanner erkennt das Produkt und bucht ein', async ({ page }) => {
  const code = ean(), name = `Tee ${stamp()}`
  const product = await stocked(page, name, 0, { barcodes: [code] })
  await page.goto('/scan')
  await expect(page.getByRole('heading', { name: 'Scannen' })).toBeVisible()
  await page.keyboard.type(code)  // Handscanner tippt schnell und schließt mit Enter
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText(name)
  await sheet.getByRole('button', { name: /einbuchen/i }).last().click()
  await expect.poll(async () => (await get(page, `/products/${product.id}`)).quantity).toBe(1)
})

test('Inventarnummer öffnet genau diese Einheit', async ({ page }) => {
  const product = await stocked(page, `Suppe ${stamp()}`, 1, { tracking: 'unit' })
  const lots = await get(page, `/products/${product.id}/lots`)
  const lot = (lots.items ?? lots)[0]
  await page.goto(`/s/${lot.number}`)
  await expect(page.getByRole('dialog')).toContainText(lot.number)
})

test('Einkaufsliste: eintragen, abhaken, einbuchen', async ({ page }) => {
  const list = await make(page, '/shopping/lists', { name: `Liste ${stamp()}` })
  const name = `Senf ${stamp()}`
  const product = await stocked(page, name, 0)
  await page.goto(`/einkaufen?liste=${list.id}`)
  const input = page.getByRole('combobox', { name: 'Zur Liste hinzufügen' }).or(page.getByLabel('Zur Liste hinzufügen')).first()
  await input.fill(`2 ${name}`)
  await page.getByRole('option', { name: new RegExp(name) }).first().click()
  const check = page.getByRole('checkbox', { name: new RegExp(name) })
  await expect(check).toBeVisible()
  await check.click()
  await page.getByRole('button', { name: /einbuchen/i }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /einbuchen/i }).last().click()
  await expect.poll(async () => (await get(page, `/products/${product.id}`)).quantity).toBe(2)
})

test('Rezept schreiben, einplanen und mit Verbrauch kochen', async ({ page }) => {
  const name = `Linsen ${stamp()}`, title = `Eintopf ${stamp()}`
  const product = await stocked(page, name, 3)
  const recipe = await make(page, '/recipes', { title, servings: 2, ingredients: [{ name, quantity: 2, unit: 'Stk', product_id: product.id }], steps: ['Alles kochen.'] })
  await page.goto(`/rezepte/${recipe.id}`)
  await page.getByRole('button', { name: 'Einplanen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Gekocht, Verbrauch buchen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /buchen/i }).last().click()
  await expect.poll(async () => (await get(page, `/products/${product.id}`)).quantity).toBe(1)
})

test('Etikett drucken und nachdrucken', async ({ page }) => {
  const product = await stocked(page, `Brühe ${stamp()}`, 2)
  await page.goto(`/inventar/${product.id}`)
  await page.getByRole('button', { name: 'Etiketten' }).first().click()
  const popup = page.waitForEvent('popup')
  await page.getByRole('dialog').getByRole('button', { name: 'PDF öffnen' }).click()
  await popup
  await expect.poll(async () => (await get(page, '/labels/jobs')).length).toBeGreaterThan(0)
  const job = (await get(page, '/labels/jobs'))[0]
  const pdf = await page.request.get(`/api/v1/labels/jobs/${job.id}/output?format=pdf`)
  expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF')
})

test('Etikettenvorlage gestalten', async ({ page }) => {
  await page.goto('/etiketten/vorlage/neu')
  await page.getByLabel('Name der Vorlage').fill(`Vorlage ${stamp()}`)
  await page.getByRole('button', { name: 'Barcode' }).click()
  await expect(page.getByRole('heading', { name: 'Barcode' })).toBeVisible()
  await page.getByLabel('Oben', { exact: true }).fill('14')
  await page.getByRole('button', { name: 'Rückgängig' }).click()
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page).toHaveURL(/\/etiketten$/)
})

test('Gegenstand anlegen', async ({ page }) => {
  const name = `Leiter ${stamp()}`
  await page.goto('/gegenstaende')
  await page.getByRole('button', { name: /Neuer Gegenstand|Gegenstand/ }).first().click()
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('dialog').getByRole('button', { name: /Anlegen|Speichern/ }).click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  await expect(page.locator('main')).toContainText('HH-')
})

test('Regel anlegen', async ({ page }) => {
  const name = `Regel ${stamp()}`
  await page.goto('/automatisierungen')
  await page.getByRole('button', { name: 'Neue Regel' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Wenn').selectOption('stock_low')
  await form.getByLabel('Dann').selectOption('shopping_add')
  await form.getByLabel(/^Name/).fill(name)
  await form.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText(name)).toBeVisible()
})

test('Suche per Tastatur findet Produkte und führt Befehle aus', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'Tastenkürzel sind ein Desktop-Ablauf')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('Basmati')
  await expect(page.getByRole('option', { name: /Basmatireis/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Basmatireis' })).toBeVisible()
})

test('Import mit Vorschau und Fehlerzeile', async ({ page }) => {
  const name = `Import ${stamp()}`
  await page.goto('/einstellungen/daten')
  await page.locator('input[type=file]').setInputFiles({ name: 'bestand.csv', mimeType: 'text/csv', buffer: Buffer.from(`Name;Menge;Lagerort;MHD\n${name};2;Kühlschrank;31.12.2027\nKaputt;viele;Kühlschrank;\n`) })
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('1 Zeile ist fehlerhaft')
  await dialog.getByRole('checkbox').click()
  await dialog.getByRole('button', { name: '1 Zeile übernehmen' }).click()
  await toast(page, /eingebucht/)
  expect((await get(page, `/products?q=${encodeURIComponent(name)}`)).items[0].quantity).toBe(2)
})

test('API-Token erscheint genau einmal', async ({ page }) => {
  const name = `Token ${stamp()}`
  await page.goto('/einstellungen/zugriff')
  await page.getByRole('button', { name: 'Token erzeugen' }).click()
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(name)
  await page.getByRole('dialog').getByRole('button', { name: 'Erzeugen' }).click()
  await expect(page.getByRole('dialog').getByLabel('Token', { exact: true })).toHaveValue(/^inv_/)
  await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click()
  await expect(page.getByText(name)).toBeVisible()
  await expect(page.locator('input[value^="inv_"]')).toHaveCount(0)
})

test('Änderungen erscheinen auf einem zweiten Gerät von selbst', async ({ page, context }) => {
  const name = `Live ${stamp()}`
  const { id } = await stocked(page, name, 3)
  const second = await context.newPage()
  await second.goto(`/inventar/${id}`)
  await expect(second.getByRole('button', { name: '3 Stück' })).toBeVisible()
  await second.waitForTimeout(800)
  await make(page, '/stock/take', { lines: [{ product_id: id, quantity: 1 }] })
  await expect(second.locator('main')).toContainText('2 Stück', { timeout: 6000 })
})

test('Nutzer anlegen, Passwort festlegen, sperren und entsperren', async ({ page, browser }) => {
  const id = stamp(), name = `Robin ${id}`, email = `robin-${id}@example.org`, password = 'Eigenes-Passwort-8'
  await page.goto('/einstellungen/mitglieder')
  await page.getByRole('button', { name: 'Nutzer anlegen' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByLabel('E-Mail-Adresse').fill(email)
  await form.getByRole('radio', { name: /Nur ansehen/ }).check()
  await form.getByRole('button', { name: 'Anlegen' }).click()
  const link = await page.getByLabel('Link zum Festlegen des Passworts').inputValue()
  await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click()

  const guest = await (await browser.newContext({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' })).newPage()
  await guest.goto(link)
  await guest.getByLabel('Neues Passwort').fill(password)
  await guest.getByRole('button', { name: 'Speichern und anmelden' }).click()
  await expect(guest.getByRole('heading', { name: 'Übersicht' })).toBeVisible()
  await guest.goto('/inventar')
  await expect(guest.getByRole('button', { name: 'Neues Produkt' })).toHaveCount(0)

  await page.getByRole('button', { name: new RegExp(name) }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Konto sperren' }).click()
  await page.getByRole('button', { name: 'Sperren', exact: true }).click()
  await expect(page.getByRole('dialog').getByText('Dieses Konto ist gesperrt')).toBeVisible()
  await guest.reload()
  await expect(guest.getByLabel('Passwort')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Konto entsperren' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Konto sperren' })).toBeVisible()
})
