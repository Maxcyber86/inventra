import { expect, test } from '@playwright/test'

export const EMAIL = 'test@example.org'
export const PASSWORD = 'Sehr-sicher-4711'

test('anmelden', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('E-Mail').fill(EMAIL)
  await page.getByLabel('Passwort', { exact: true }).fill('falsches-passwort')
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible()
  await page.evaluate(() => localStorage.setItem('inventra-install', '1'))
  await page.context().storageState({ path: 'test-results/.auth.json' })
})
