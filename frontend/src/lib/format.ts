import type { Day } from './types'

let locale = 'de-DE'
let currency = 'EUR'
let timeZone = 'Europe/Berlin'
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()

export function setRegion(next: { locale: string; currency: string; timezone: string }) {
  if (next.locale === locale && next.currency === currency && next.timezone === timeZone) return
  ;({ locale, currency } = next)
  timeZone = next.timezone
  cache.clear()
}
function numberFormat(key: string, options: Intl.NumberFormatOptions) {
  let f = cache.get(key) as Intl.NumberFormat | undefined
  if (!f) cache.set(key, (f = new Intl.NumberFormat(locale, options)))
  return f
}
function dateFormat(key: string, options: Intl.DateTimeFormatOptions) {
  let f = cache.get(key) as Intl.DateTimeFormat | undefined
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(locale, options)))
  return f
}

export const num = (n: number, digits = 2) => numberFormat(`n${digits}`, { maximumFractionDigits: digits }).format(n)
export const money = (n: number | null | undefined) => (n === null || n === undefined ? '–' : numberFormat('m', { style: 'currency', currency }).format(n))
export const moneyShort = (n: number) => numberFormat('ms', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n)
export const usd = (n: number) => numberFormat('usd', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 0.01 ? 4 : 2 }).format(n)
export const percent = (n: number) => numberFormat('p', { style: 'percent', maximumFractionDigits: 0 }).format(n)

const PLURAL: Record<string, string> = { Packung: 'Packungen', Dose: 'Dosen', Flasche: 'Flaschen', Glas: 'Gläser', Rolle: 'Rollen', Zehe: 'Zehen', Prise: 'Prisen', Tasse: 'Tassen' }
export const UNIT_LABEL: Record<string, string> = { Stk: 'Stück' }
export const unitName = (unit: string, amount = 1) => (unit === 'Stk' ? 'Stück' : amount === 1 ? unit : (PLURAL[unit] ?? unit))
export const qty = (n: number | null | undefined, unit = '') => (n === null || n === undefined ? unitName(unit, 2) : `${num(n)} ${unitName(unit, n)}`.trim())

/** Datumswerte ohne Uhrzeit sind Kalendertage und dürfen nicht durch Zeitzonen verrutschen. */
export const parseDay = (d: Day) => new Date(`${d.slice(0, 10)}T12:00:00Z`)
export const isoDay = (d: Date) => d.toISOString().slice(0, 10)
/** Heutiger Kalendertag in der Zeitzone des Haushalts. */
export function today(): Day {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}
export const addDays = (d: Day, n: number): Day => {
  const date = parseDay(d)
  date.setUTCDate(date.getUTCDate() + n)
  return isoDay(date)
}
export const daysBetween = (from: Day, to: Day) => Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000)
export const monday = (d: Day) => addDays(d, -((parseDay(d).getUTCDay() + 6) % 7))

export const day = (d: Day | null | undefined) => (d ? dateFormat('d', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(parseDay(d)) : '–')
export const dayShort = (d: Day) => dateFormat('ds', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(parseDay(d))
export const weekday = (d: Day, style: 'long' | 'short' = 'long') => dateFormat(`w${style}`, { weekday: style, timeZone: 'UTC' }).format(parseDay(d))
export const monthName = (key: string, style: 'long' | 'short' = 'short') => dateFormat(`mo${style}`, { month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${key}-15T12:00:00Z`))
export const dateTime = (iso: string) => dateFormat('dt', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))
export const clock = (iso: string) => dateFormat('c', { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))

export function relativeDay(d: Day): string {
  const n = daysBetween(today(), d)
  if (n === 0) return 'heute'
  if (n === 1) return 'morgen'
  if (n === -1) return 'gestern'
  if (n > 1 && n < 7) return `${weekday(d)}`
  return day(d)
}
export function ago(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'gerade eben'
  if (minutes < 60) return `vor ${minutes} Min.`
  if (minutes < 24 * 60) return `vor ${Math.round(minutes / 60)} Std.`
  const days = Math.round(minutes / 1440)
  return days < 7 ? `vor ${days} ${days === 1 ? 'Tag' : 'Tagen'}` : day(iso)
}
export function duration(days: number): string {
  if (days < 0) return duration(-days)
  if (days < 60) return `${days} ${days === 1 ? 'Tag' : 'Tage'}`
  if (days < 730) return `${Math.round(days / 30.4)} Monate`
  return `${Math.round(days / 365)} Jahre`
}
export const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`
export const bytes = (n: number) => (n > 1e9 ? `${num(n / 1e9, 1)} GB` : n > 1e6 ? `${num(n / 1e6, 1)} MB` : `${num(Math.max(n / 1e3, 1), 0)} KB`)

/** Akzeptiert deutsche und englische Schreibweise: 1,5 · 1.5 · 1.234,50 */
export function parseNumber(text: string): number | null {
  let t = text.trim().replace(/\s|€/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
