import { ChartColumn, Sparkles } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '@/lib/api'
import { useAction, useAi, useApi } from '@/lib/data'
import { duration, money, moneyShort, monthName, num, percent, plural, qty, unitName } from '@/lib/format'
import type { AnalyticsData } from '@/lib/types'
import { Badge, Button, Card, Empty, Input, LoadError, Rows, Section, Segmented } from '@/ui/kit'
import { Bars, ChartFrame, Columns, WeeklyBars } from '@/components/charts'
import { Thumb } from '@/components/domain'
import { Markdown } from '@/components/markdown'
import { Page } from '@/components/shell'

export function Analytics() {
  const [days, setDays] = useState<'90' | '180' | '365'>('180')
  const { data: d, error, refetch } = useApi<AnalyticsData>('/analytics', ['stock', 'purchases'], { days }, { placeholderData: (p) => p })
  const ai = useAi()
  if (error && !d) return <Page title="Analysen"><LoadError error={error} retry={() => void refetch()} /></Page>
  if (!d) return <Page title="Analysen"><Rows /></Page>
  const s = d.spending
  const spent = s.months.reduce((a, m) => a + m.total, 0)
  const none = !d.summary.products_total
  if (none) return <Page title="Analysen"><Empty icon={ChartColumn} title="Noch keine Daten">Sobald du Ware einbuchst und verbrauchst, zeigt Inventra hier Ausgaben, Verbrauch und Reichweiten.</Empty></Page>
  const figures: [string, string, ReactNode][] = [
    ['Warenwert', moneyShort(d.summary.value), d.summary.lots_without_price ? `${plural(d.summary.lots_without_price, 'Bestand', 'Bestände')} ohne Preis` : 'Alle Bestände mit Preis'],
    ['Ausgaben', moneyShort(spent), s.without_total ? `${plural(s.without_total, 'Einkauf', 'Einkäufe')} ohne Summe` : `in ${plural(s.months.length, 'Monat', 'Monaten')}`],
    ['Entsorgt', plural(d.waste.count, 'Mal', 'Mal'), d.waste.value ? `Warenwert ${money(d.waste.value)}` : d.waste.count ? 'ohne Preisangabe' : 'Nichts weggeworfen'],
    ['Anteil Entsorgtes', d.waste.share === null ? '–' : percent(d.waste.share), 'an allen Entnahmen'],
  ]
  return (
    <Page title="Analysen">
      <Segmented className="mb-5 w-full sm:w-auto" label="Zeitraum" value={days} onChange={setDays} options={[{ value: '90', label: '3 Monate' }, { value: '180', label: '6 Monate' }, { value: '365', label: '1 Jahr' }]} />
      <dl className="mb-8 grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line lg:grid-cols-4">{figures.map(([k, v, n]) => <div key={k} className="bg-surface p-4"><dt className="text-sm font-semibold text-muted">{k}</dt><dd className="num mt-1 text-[1.75rem] leading-tight font-bold">{v}</dd><dd className="mt-0.5 text-sm text-muted">{n}</dd></div>)}</dl>
      {ai.ready && <Ask />}
      <div className="grid grid-cols-1 gap-x-8 gap-y-9 lg:grid-cols-2">
        <Section title="Ausgaben je Monat">{s.months.length ? <Card className="p-4 pt-8 sm:p-5 sm:pt-8"><ChartFrame columns={['Monat', 'Ausgaben', 'Einkäufe']} rows={s.months.map((m) => [monthName(m.month, 'long'), money(m.total), num(m.purchases)])}><Columns label="Ausgaben je Monat" names={['Ausgaben']} colors={['bg-chart-1']} format={moneyShort} data={s.months.map((m) => ({ key: m.month, label: monthName(m.month), title: monthName(m.month, 'long'), values: [m.total], note: m.without_total ? `${m.without_total} ohne Summe` : plural(m.purchases, 'Einkauf', 'Einkäufe') }))} /></ChartFrame></Card> : <Hint>Erfasse Einkäufe mit Preisen oder per Kassenzettel.</Hint>}</Section>
        <Section title="Entnahmen je Woche">{d.consumption.weeks.some((w) => w.consume + w.waste > 0) ? <Card className="p-4 pt-8 sm:p-5 sm:pt-8"><WeeklyBars weeks={d.consumption.weeks} /></Card> : <Hint>Noch keine Entnahmen im Zeitraum.</Hint>}</Section>
        <Section title="Ausgaben nach Kategorie">{s.categories.length ? <Card className="p-4 sm:p-5"><Bars format={money} rows={s.categories.slice(0, 8).map((c) => ({ key: c.name, name: c.name, value: c.total }))} /></Card> : <Hint>Hierfür braucht es Preise je Position.</Hint>}</Section>
        <Section title="Händler">{s.suppliers.length ? <Card className="p-4 sm:p-5"><Bars format={money} rows={s.suppliers.slice(0, 8).map((c) => ({ key: c.name, name: c.name, value: c.total, note: plural(c.purchases, 'Einkauf', 'Einkäufe') }))} /></Card> : <Hint>Noch keine Einkäufe mit Händler.</Hint>}</Section>
        <Section title="Am häufigsten entsorgt">{d.waste.top.length ? <Card className="divide-y divide-line">{d.waste.top.slice(0, 8).map((w) => <Link key={w.product_id} to={`/inventar/${w.product_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken/50"><Thumb image={w.image_id} className="size-10" /><span className="min-w-0 flex-1 truncate font-semibold">{w.name}</span><span className="num text-right text-sm text-muted">{w.count}×, {qty(w.quantity, w.unit)}{w.value ? <span className="block font-semibold text-ink">{money(w.value)}</span> : null}</span></Link>)}</Card> : <Hint>Im Zeitraum wurde nichts entsorgt.</Hint>}</Section>
        <Section title="Reichweite">{d.forecast.length ? <Card className="divide-y divide-line">{d.forecast.slice(0, 8).map((f) => <Link key={f.product_id} to={`/inventar/${f.product_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken/50"><Thumb image={f.image_id} className="size-10" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{f.name}</span><span className="num block text-sm text-muted">{qty(f.per_week, f.unit)} je Woche</span></span><span className="flex flex-col items-end gap-1"><span className="num font-semibold">{f.quantity > 0 ? `noch ${duration(f.days_left)}` : 'leer'}</span>{!f.reliable && <Badge>wenig Daten</Badge>}</span></Link>)}</Card> : <Hint>Nach einigen Entnahmen schätzt Inventra, wie lange der Vorrat reicht.</Hint>}</Section>
        <Section title="Oft gekauft">{d.frequent.length ? <Card className="p-4 sm:p-5"><Bars format={(n) => `${num(n)}×`} rows={d.frequent.slice(0, 8).map((f) => ({ key: f.product_id, name: <Link to={`/inventar/${f.product_id}`} className="hover:underline">{f.name}</Link>, value: f.purchases, note: `${num(f.quantity)} ${unitName(f.unit, f.quantity)}` }))} /></Card> : <Hint>Noch keine wiederholten Einkäufe.</Hint>}</Section>
        <Section title="Lagerdauer bis zum Verbrauch">{d.storage_time.length ? <Card className="p-4 sm:p-5"><Bars format={(n) => plural(Math.round(n), 'Tag', 'Tage')} rows={d.storage_time.slice(0, 8).map((c) => ({ key: c.category, name: c.category, value: c.days, note: c.samples < 5 ? 'wenig Daten' : undefined }))} /></Card> : <Hint>Wird berechnet, sobald Ware aufgebraucht ist.</Hint>}</Section>
      </div>
    </Page>
  )
}
const Hint = ({ children }: { children: ReactNode }) => <p className="rounded-card border border-dashed border-line-strong/60 px-4 py-6 text-muted">{children}</p>

function Ask() {
  const [q, setQ] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const { busy, run } = useAction()
  const ask = (question: string) => void run(() => api.post<{ text: string }>('/ai/insight', { question })).then((r) => r && setAnswer(r.text))
  return (
    <Card className="mb-9 p-4 sm:p-5">
      <form className="flex gap-2.5" onSubmit={(e) => { e.preventDefault(); ask(q) }}><Input aria-label="Frage zu deinen Zahlen" placeholder="Wo gebe ich am meisten aus?" value={q} onChange={(e) => setQ(e.target.value)} /><Button type="submit" variant="soft" icon={Sparkles} busy={busy} className="px-3.5 sm:px-4" aria-label="Fragen"><span className="hidden sm:inline">{q.trim() ? 'Fragen' : 'Zusammenfassen'}</span></Button></form>
      {answer && <div className="mt-4 border-t border-line pt-4" aria-live="polite"><Markdown text={answer} /><p className="mt-3 text-sm text-faint">Von der KI formuliert, die Zahlen stammen aus deinen Buchungen.</p></div>}
    </Card>
  )
}
