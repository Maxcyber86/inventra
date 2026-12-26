import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { DataCard } from '@/components/chat-parts'

vi.mock('@/lib/data', () => ({ ME: ['/auth/me'], useSession: () => ({ canWrite: true }), useAction: () => ({ busy: false, run: vi.fn() }) }))
const show = (card: string, data: unknown) => renderToString(<MemoryRouter><DataCard card={card} data={data} /></MemoryRouter>)

describe('Karten im Assistenten', () => {
  // Leere Felder fehlen in Gesprächen, die vor Version 1.2.0 gespeichert wurden
  it.each(['products', 'lots', 'items', 'recipes', 'mealplan'])('%s ohne Treffer', (card) => { expect(() => show(card, {})).not.toThrow() })
  it('leere Einkaufsliste', () => { expect(show('shopping', { list: 'Wocheneinkauf', list_id: '1' })).toContain('Alles erledigt') })
  it('Produkt ohne Bestand', () => { expect(show('product', { product: { id: '1', name: 'Milch', quantity: 0, unit: 'Stk' } })).toContain('Milch') })
  it.each(['summary', 'spending', 'waste', 'consumption', 'forecast', 'frequent', 'movements'])('Auswertung %s ohne Daten', (topic) => {
    expect(() => show('analytics', { topic, days: 90 })).not.toThrow()
    expect(() => show('analytics', { topic, days: 90, result: { share: null } })).not.toThrow()
  })
})
