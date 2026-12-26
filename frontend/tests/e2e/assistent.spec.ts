import { expect, test, type Page } from '@playwright/test'

/** Die KI ist nachgebildet (backend/tests/fake_ai.py), Werkzeuge, Datenbank und Darstellung sind echt. */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/household', async (route) => {
    const response = await route.fetch()
    const household = await response.json()
    await route.fulfill({ response, json: { ...household, ai: { ...household.ai, configured: true } } })
  })
})
const answered = async (page: Page, problems: string[]) => {
  await expect(page.getByText('Das ist der aktuelle Stand.')).toBeVisible()
  await expect(page.getByText('Diese Ansicht ist abgestürzt')).toHaveCount(0)
  expect(problems).toEqual([])
}
const watch = (page: Page) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  return problems
}

for (const question of ['Was sollte ich diese Woche aufbrauchen?', 'Was kann ich heute kochen, ohne einzukaufen?', 'Was fehlt für den Wocheneinkauf?', 'Wofür habe ich zuletzt am meisten ausgegeben?']) {
  test(question, async ({ page }) => {
    const problems = watch(page)
    await page.goto('/assistent')
    await page.getByRole('button', { name: question }).click()
    await answered(page, problems)
    await page.reload() // gespeichertes Gespräch
    await answered(page, problems)
  })
}

test('Datum fotografieren: Ausschnitt markieren und erneut lesen', async ({ page }) => {
  const sizes: number[] = []
  await page.route('**/api/v1/ai/date', async (r) => {
    sizes.push(r.request().postDataBuffer()!.length)
    const found = { date: '2027-03-14', kind: 'best_before', raw_text: '14.03.27', lot_number: null, confidence: 'high', warnings: [] }
    await r.fulfill({ json: { image_id: null, dates: sizes.length > 1 ? [found] : [] } })
  })
  await page.goto('/inventar?neu=1')
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 800
    c.height = 600
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 800, 600)
    g.fillStyle = '#000'
    g.font = '48px sans-serif'
    g.fillText('14.03.27', 300, 320)
    return c.toDataURL('image/png').split(',')[1]!
  })
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Datum fotografieren' }).click()
  await (await chooser).setFiles({ name: 'mhd.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') })
  const dialog = page.getByRole('dialog', { name: 'Datum prüfen' })
  await expect(dialog.getByText('Kein Datum sicher lesbar')).toBeVisible()
  const photo = dialog.getByAltText('Aufgenommenes Foto der Verpackung')
  await photo.click({ trial: true }) // wartet, bis der Dialog zur Ruhe gekommen ist
  const box = (await photo.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 })
  await page.mouse.up()
  await dialog.getByRole('button', { name: 'Ausschnitt lesen' }).click()
  await dialog.getByRole('button', { name: 'Übernehmen' }).click()
  await expect(page.getByLabel('Mindestens haltbar bis')).toHaveValue('2027-03-14')
  expect(sizes).toHaveLength(2)
})
