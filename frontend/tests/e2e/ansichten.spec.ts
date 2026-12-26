import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { PAGES } from './seiten'

for (const scheme of ['light', 'dark'] as const) {
  test.describe(scheme === 'light' ? 'hell' : 'dunkel', () => {
    test.use({ colorScheme: scheme })
    for (const [name, path] of PAGES) {
      test(name, async ({ page, request }) => {
        const problems: string[] = []
        page.on('pageerror', (e) => problems.push(e.message))
        page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
        await page.goto(typeof path === 'string' ? path : await path(request))
        await expect(page.locator('h1')).toBeVisible()
        await expect(page.getByRole('status', { name: 'Wird geladen' })).toHaveCount(0)
        await page.waitForTimeout(350)
        const wide = await page.evaluate(() => {
          const limit = document.documentElement.clientWidth + 1
          const inScroller = (e: Element | null): boolean => e !== null && e !== document.body && (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(e).overflowX) || inScroller(e.parentElement))
          return [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > limit && !inScroller(e.parentElement) && getComputedStyle(e).position !== 'fixed' }).slice(0, 3).map((e) => e.outerHTML.slice(0, 140))
        })
        expect(wide, 'ragt über den Bildschirmrand').toEqual([])
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
        // Diagrammsäulen und Etikettenelemente dürfen kleiner sein: Tabelle und Zahlenfelder bieten dasselbe (WCAG 2.5.8, gleichwertige Bedienung)
        const violations = axe.violations.map((v) => ({ ...v, nodes: v.nodes.filter((n) => v.id !== 'target-size' || !n.html.includes('data-dense')) })).filter((v) => v.nodes.length)
        expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([])
        expect(problems).toEqual([])
      })
    }
  })
}
