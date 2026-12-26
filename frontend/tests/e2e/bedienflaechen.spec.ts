import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { DIALOGS, PAGES, type Path } from './seiten'

/** Größe, Abstand und Überlappung aller Schaltflächen und Felder, vom kleinsten iPhone bis zum Rechner. */
const AUDIT = fileURLToPath(new URL('./bedienflaechen.js', import.meta.url))
const SIZES = [{ width: 320, height: 568 }, { width: 393, height: 852 }, { width: 1440, height: 900 }]
const VIEWS: [string, Path, (string | RegExp)[]][] = [...PAGES.map(([n, p]) => [n, p, []] as [string, Path, string[]]), ...DIALOGS.map(([n, p, c]) => [`Dialog ${n}`, p, c] as [string, Path, (string | RegExp)[]])]

test.beforeEach(({ page: _ }, info) => test.skip(info.project.name !== 'iphone', 'Die Größen stellt dieser Test selbst ein'))
for (const [name, path, clicks] of VIEWS) {
  test(name, async ({ page, request }) => {
    test.setTimeout(90_000)
    await page.route('**/api/v1/household', async (route) => {
      const response = await route.fetch()
      const household = await response.json()
      await route.fulfill({ response, json: { ...household, ai: { ...household.ai, configured: true } } })
    })
    const url = typeof path === 'string' ? path : await path(request)
    const found: string[] = []
    for (const size of SIZES) {
      await page.setViewportSize(size)
      await page.goto(url)
      await expect(page.locator('h1').first()).toBeAttached()
      await expect(page.getByRole('status', { name: 'Wird geladen' })).toHaveCount(0)
      for (const label of clicks) await page.getByRole('button', { name: label, exact: typeof label === 'string' }).or(page.getByRole('menuitem', { name: label, exact: typeof label === 'string' })).filter({ visible: true }).last().click()
      await page.waitForTimeout(700)
      await page.addScriptTag({ path: AUDIT })
      const list = await page.evaluate((touch) => (globalThis as unknown as { __bedienflaechen: (t: boolean) => string[] }).__bedienflaechen(touch), size.width < 1000)
      found.push(...list.map((x) => `${size.width}: ${x}`))
    }
    expect(found).toEqual([])
  })
}
