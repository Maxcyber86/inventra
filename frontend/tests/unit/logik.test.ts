import { beforeAll, describe, expect, it } from 'vitest'
import { niceMax } from '@/components/charts'
import { addDays, daysBetween, duration, monday, money, parseNumber, plural, qty, setRegion } from '@/lib/format'
import { withParams } from '@/lib/api'
import { typeName } from '@/pages/api-docs'
import { append } from '@/pages/assistant'
import { actionAllowed } from '@/pages/automations'
import { parseEntry } from '@/pages/shopping'

beforeAll(() => setRegion({ locale: 'de-DE', currency: 'EUR', timezone: 'Europe/Berlin' }))

describe('Schnelleingabe der Einkaufsliste', () => {
  it.each([
    ['Milch', { name: 'Milch', quantity: 1, unit: null }],
    ['2 Milch', { name: 'Milch', quantity: 2, unit: null }],
    ['3x Joghurt', { name: 'Joghurt', quantity: 3, unit: null }],
    ['500 g Hackfleisch', { name: 'Hackfleisch', quantity: 500, unit: 'g' }],
    ['1,5 l Apfelsaft', { name: 'Apfelsaft', quantity: 1.5, unit: 'l' }],
    ['  2   Dosen  Mais ', { name: 'Mais', quantity: 2, unit: 'Dose' }],
    ['7 Up', { name: 'Up', quantity: 7, unit: null }],
  ])('%s', (text, expected) => expect(parseEntry(text)).toEqual(expected))
})

describe('Zahlen und Daten', () => {
  it('liest deutsche und englische Schreibweise', () => {
    expect(['1,5', '1.5', '1.234,50', ' 3 € ', '', 'abc'].map(parseNumber)).toEqual([1.5, 1.5, 1234.5, 3, null, null])
  })
  it('formatiert Geld, Mengen und Mehrzahl', () => {
    expect(money(1234.5).replace(/\s/g, ' ')).toBe('1.234,50 €')
    expect(money(null)).toBe('–')
    expect(qty(1, 'Dose')).toBe('1 Dose')
    expect(qty(2, 'Dose')).toBe('2 Dosen')
    expect(plural(1, 'Tag', 'Tage')).toBe('1 Tag')
    expect(duration(1)).toBe('1 Tag')
  })
  it('rechnet über Monats-, Jahres- und Zeitumstellungsgrenzen', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2)
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(monday('2026-12-27')).toBe('2026-12-21')
  })
  it('wählt glatte Achsenenden', () => expect([0, 3, 9, 21, 240].map(niceMax)).toEqual([1, 5, 10, 25, 250]))
})

it('lässt leere Filter aus der Adresse weg', () => expect(withParams('/products', { q: '', favorite: null, limit: 5 })).toBe('/products?limit=5'))

describe('Antworten des Assistenten', () => {
  const start = [{ role: 'user', parts: [{ type: 'text', text: 'Hallo' }] }, { role: 'assistant', parts: [] }] as unknown as Parameters<typeof append>[0]
  it('fügt Textstücke zusammen, ohne den alten Stand zu verändern', () => {
    const one = append(start, { type: 'text', delta: 'Gu' })
    const two = append(one, { type: 'text', delta: 'ten Tag' })
    expect(two[1]!.parts).toEqual([{ type: 'text', text: 'Guten Tag' }])
    expect(one[1]!.parts).toEqual([{ type: 'text', text: 'Gu' }])
    expect(start[1]!.parts).toEqual([])
  })
  it('ignoriert Ereignisse ohne laufende Antwort', () => expect(append(start.slice(0, 1), { type: 'text', delta: 'x' })).toHaveLength(1))
})

it('bietet nur Regeln an, die der Server auch annimmt', () => {
  expect(actionAllowed('stock_low', 'shopping_add')).toBe(true)
  expect(actionAllowed('stock_low', 'print_label')).toBe(false)
  expect(actionAllowed('maintenance_due', 'shopping_add')).toBe(false)
})

it('beschreibt Typen in der API-Dokumentation', () => {
  const spec = { components: { schemas: { Art: { enum: ['food', 'household'] } } } } as unknown as Parameters<typeof typeName>[1]
  expect(typeName({ $ref: '#/components/schemas/Art' }, spec)).toBe('"food" | "household"')
})
