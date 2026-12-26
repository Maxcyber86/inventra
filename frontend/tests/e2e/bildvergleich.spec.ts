import { expect, test } from '@playwright/test'

/** Bildvergleich für Ansichten, deren Inhalt nicht vom heutigen Datum abhängt. Neue Vorlagen: `npx playwright test bildvergleich --update-snapshots`. */
const VIEWS = [['lagerorte', '/lagerorte'], ['rezepte', '/rezepte'], ['etiketten', '/etiketten'], ['darstellung', '/einstellungen/darstellung'], ['kategorien', '/einstellungen/kategorien']] as const

for (const scheme of ['light', 'dark'] as const) {
  test.describe(scheme === 'light' ? 'hell' : 'dunkel', () => {
    test.use({ colorScheme: scheme })
    for (const [name, path] of VIEWS) {
      test(name, async ({ page }) => {
        await page.goto(path)
        await expect(page.locator('h1')).toBeVisible()
        await expect(page.getByRole('status', { name: 'Wird geladen' })).toHaveCount(0)
        await page.evaluate(() => document.fonts.ready)
        // Etikettenvorschauen zeigen ein Datum relativ zu heute: abwarten, dann verdecken
        const labels = page.locator('main img[src^="blob:"]')
        if (name === 'etiketten') {
          await expect(labels.first()).toBeVisible()
          await expect(page.locator('main .animate-pulse')).toHaveCount(0)
        }
        await expect(page).toHaveScreenshot(`${name}-${scheme}.png`, { mask: name === 'etiketten' ? [labels] : [] })
      })
    }
  })
}
