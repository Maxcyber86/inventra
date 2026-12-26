import { expect, test, type Page } from '@playwright/test'
import { deflateSync } from 'node:zlib'

/** Die KI ist nachgebildet (backend/tests/fake_ai.py). Nährstoffdatenbank, Bilanz, Speicherung und Darstellung sind echt. */
test.describe.configure({ mode: 'serial' })
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/household', async (route) => {
    const response = await route.fetch()
    const household = await response.json()
    await route.fulfill({ response, json: { ...household, ai: { ...household.ai, configured: true } } })
  })
})

/** Einfarbiges PNG als Ersatz für ein Foto. */
function png(size = 64) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2
  const rows = Buffer.concat(Array.from({ length: size }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0xb4)])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
const openProduct = async (page: Page, name: string) => {
  const found = await page.request.get(`/api/v1/products?q=${encodeURIComponent(name)}`)
  await page.goto(`/inventar/${((await found.json()) as { items: { id: string }[] }).items[0]!.id}`)
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible()
}

test('Nährwerttabelle fotografieren und Lücken aus der Datenbank füllen', async ({ page }) => {
  await openProduct(page, 'Haferflocken')
  await page.getByRole('button', { name: /^Nährwerte (erfassen|bearbeiten)$/ }).click()
  const editor = page.getByRole('dialog', { name: 'Nährwerte' })
  const chooser = page.waitForEvent('filechooser')
  await editor.getByRole('button', { name: 'Tabelle fotografieren' }).click()
  await (await chooser).setFiles({ name: 'tabelle.png', mimeType: 'image/png', buffer: png() })
  await expect(editor.getByText('9 Werte vom Foto gelesen')).toBeVisible()
  await expect(editor.getByLabel('Eisen')).toHaveValue('4,3')
  await editor.getByRole('button', { name: /^(Lebensmittel suchen|Anderes Lebensmittel wählen)$/ }).click()
  const search = page.getByRole('dialog', { name: 'Lebensmittel suchen' })
  await search.getByLabel('Suche').fill('Haferflocken')
  await search.getByRole('button', { name: /Hafer/ }).first().click()
  await editor.getByRole('button', { name: 'Speichern' }).click()
  await expect(editor).toBeHidden()
  const card = page.locator('aside')
  await expect(card.getByText('372 kcal')).toBeVisible()
  await card.getByRole('button', { name: /Mineralstoffe und Vitamine/ }).click()
  await expect(card.getByText('4,3 mg')).toBeVisible() // vom Foto
  await expect(card.getByText(/ungefähr/).first()).toBeAttached() // ergänzt aus der Datenbank
  await expect(card.getByText(/Vergleichswerte für/)).toBeVisible()
})

test('Personen anlegen, Woche planen, Tag tauschen und übernehmen', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone', 'Personen gelten für den ganzen Haushalt, deshalb nur ein Lauf')
  await page.goto('/essensplan?planen=1')
  await page.getByRole('button', { name: 'Personen anlegen' }).click()
  const people = page.getByRole('dialog', { name: 'Wer isst mit?' })
  const add = async (name: string, year: string, sex: string, avoid = '') => {
    await people.getByRole('button', { name: 'Person hinzufügen' }).click()
    const form = page.getByRole('dialog', { name: 'Person hinzufügen' })
    await form.getByLabel('Name oder Kürzel').fill(name)
    await form.getByLabel('Geburtsmonat').selectOption('3')
    await form.getByLabel('Geburtsjahr').fill(year)
    await form.getByRole('radio', { name: sex }).click()
    if (avoid) await form.getByLabel(/Allergien/).fill(avoid)
    await form.getByRole('button', { name: 'Speichern' }).click()
    await expect(people.getByText(name)).toBeVisible()
  }
  await add('Person A', '1988', 'Männlich')
  await add('Person B', '1990', 'Weiblich')
  await add('Kind', '2019', 'Weiblich', 'Laktose')
  await expect(people.getByText(/ohne Laktose/)).toBeVisible()
  await people.getByRole('button', { name: 'Schließen' }).click()

  await page.getByRole('dialog', { name: 'Woche planen' }).getByRole('button', { name: 'Planen', exact: true }).click()
  const plan = page.getByRole('dialog', { name: 'Dein Wochenplan' })
  const accept = plan.getByRole('button', { name: /Mahlzeiten übernehmen/ })
  await expect(accept).toBeEnabled({ timeout: 60_000 })
  await expect(plan.getByText('Könnte Ausgeschlossenes enthalten').first()).toBeVisible()
  await expect(plan.getByText('Energie im Schnitt je Tag')).toBeVisible()
  await plan.getByRole('radio', { name: 'Kind' }).click()
  await plan.getByRole('button', { name: /neu vorschlagen/ }).first().click()
  await expect(accept).toBeEnabled({ timeout: 30_000 })
  const before = Number((await accept.innerText()).match(/\d+/)![0])
  await plan.getByRole('button', { name: /entfernen$/ }).first().click()
  await expect(accept).toContainText(String(before - 1))
  await accept.click()
  await expect(plan).toBeHidden()

  const week = page.locator('section', { has: page.getByRole('heading', { name: 'Nährstoffe dieser Woche' }) }).last()
  await expect(week.getByText(/Gerechnet mit/)).toBeVisible()
  await week.getByRole('radio', { name: 'Person B' }).click()
  await expect(week.getByText('Eisen')).toBeVisible()
  await expect(week.getByText(/Bundeslebensmittelschlüssel/).first()).toBeVisible()
})

test('Rezept zeigt Nährwerte je Portion und ordnet Zutaten zu', async ({ page }) => {
  const made = await page.request.post('/api/v1/recipes', { headers: { 'X-Requested-With': 'inventra', Origin: 'http://localhost:4173' }, data: { title: `Linsensuppe ${Date.now()}`, servings: 2, ingredients: [{ name: 'Linsen', quantity: 200, unit: 'g' }, { name: 'Möhren', quantity: 150, unit: 'g' }], steps: ['Kochen.'] } })
  await page.goto(`/rezepte/${((await made.json()) as { id: string }).id}`)
  await page.getByRole('button', { name: 'Automatisch zuordnen' }).click()
  await expect(page.getByText(/zugeordnet|Zugeordnet/).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nährwerte je Portion' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Alle Nährstoffe' })).toBeVisible()
})
