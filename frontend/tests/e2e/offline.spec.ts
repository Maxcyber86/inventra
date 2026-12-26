import { expect, test } from '@playwright/test'

test('Einkaufsliste lässt sich ohne Netz abhaken und gleicht danach ab', async ({ page, context }) => {
  const headers = { 'X-Requested-With': 'inventra', Origin: 'http://localhost:4173' }
  const list = await (await page.request.post('/api/v1/shopping/lists', { data: { name: 'Offline' }, headers })).json()
  await page.request.post(`/api/v1/shopping/lists/${list.id}/items`, { data: { name: 'Brot ohne Netz' }, headers })
  await page.goto('/')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.goto(`/einkaufen?liste=${list.id}`)
  const item = page.getByRole('checkbox', { name: /Brot ohne Netz/ })
  await expect(item).toBeVisible()
  await page.waitForTimeout(1500) // lokaler Zwischenspeicher wird verzögert geschrieben
  await context.setOffline(true)
  await page.reload()
  await expect(item).toBeVisible()
  await item.click()
  await expect(page.getByText(/Offline/).first()).toBeVisible()
  await context.setOffline(false)
  await expect.poll(async () => {
    const items = await (await page.request.get(`/api/v1/shopping/lists/${list.id}/items`)).json()
    return (items.items ?? items)[0]?.checked
  }, { timeout: 15_000 }).toBe(true)
})
