import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Markdown } from '@/components/markdown'

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

it('stellt Überschriften, Listen, Betonung und Tabellen dar', () => {
  const out = html('## Plan\n\n- **Milch** kaufen\n- Brot\n\n| Tag | Gericht |\n|---|---|\n| Mo | Suppe |')
  for (const part of ['<h3', '<strong>Milch</strong>', '<li', '<table', 'Suppe']) expect(out).toContain(part)
})
it('erzeugt aus Text nie HTML, Bilder oder Links', () => {
  const out = html('<img src=x onerror=alert(1)> ![x](https://example.org/a.png) [klick](javascript:alert(1))')
  expect(out).not.toMatch(/<img|<a\s|<script/)
})
