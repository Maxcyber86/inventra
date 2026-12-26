import { Check, ChevronRight, CircleAlert, Clock, Plug, ShieldQuestion, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '@/lib/api'
import { useAction, useSession } from '@/lib/data'
import { ago, day, duration, money, moneyShort, monthName, num, plural, qty, relativeDay } from '@/lib/format'
import type { Action, Day, DateType, ExpiryStatus, Ingredient, Week } from '@/lib/types'
import { Badge, Button, Card } from '@/ui/kit'
import { Columns, WeeklyBars } from './charts'
import { ErrorBoundary } from './boundary'
import { ExpiryBadge } from './domain'
import { SLOTS } from './meal-form'

const STATE: Record<Action['status'], { label: string; tone: 'neutral' | 'accent' | 'fresh' | 'unsafe' }> = {
  pending: { label: 'Wartet auf dich', tone: 'accent' }, approved: { label: 'Bestätigt', tone: 'fresh' }, done: { label: 'Ausgeführt', tone: 'fresh' }, failed: { label: 'Fehlgeschlagen', tone: 'unsafe' }, rejected: { label: 'Abgelehnt', tone: 'neutral' }, expired: { label: 'Abgelaufen', tone: 'neutral' },
}

/** Vorgeschlagene Änderung. Ausgeführt wird sie erst, wenn der Server die Bestätigung angenommen hat. */
export function ActionCard({ action, onDecided }: { action: Action; onDecided?: (a: Action) => void }) {
  const { canWrite } = useSession()
  const { busy, run } = useAction()
  const decide = (approve: boolean) => void run(() => api.post<Action>(`/approvals/${action.id}`, { approve }), (a) => (a.status === 'done' ? 'Ausgeführt' : a.status === 'rejected' ? 'Abgelehnt' : undefined)).then((a) => a && onDecided?.(a))
  const s = STATE[action.status]
  const failure = action.status === 'failed' ? ((action.result as { error?: string } | null)?.error ?? 'Die Änderung ließ sich nicht ausführen.') : null
  return (
    <Card className="overflow-hidden">
      <div className="p-4">
        <div className="flex items-start gap-3">
          <ShieldQuestion className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <div className="min-w-0 flex-1"><p className="font-semibold">{action.title}</p><p className="text-[0.9375rem] text-muted">{action.summary}</p></div>
          <Badge tone={s.tone}>{s.label}</Badge>
        </div>
        {action.details.length > 0 && <ul className="num mt-3 space-y-1 border-t border-line pt-3 text-[0.9375rem]">{action.details.map((d, i) => <li key={i}>{d}</li>)}</ul>}
        {failure && <p role="alert" className="mt-3 flex gap-2 text-sm font-medium text-unsafe"><CircleAlert className="size-4.5 shrink-0" aria-hidden />{failure}</p>}
        {action.source === 'mcp' && <p className="mt-3 flex items-center gap-1.5 text-sm text-muted"><Plug className="size-4" aria-hidden />{action.client || 'Verbundene Anwendung'}, {ago(action.created_at)}</p>}
      </div>
      {action.status === 'pending' && canWrite && <div className="flex gap-2.5 border-t border-line bg-sunken/50 p-3 *:flex-1"><Button icon={X} disabled={busy} onClick={() => decide(false)}>Ablehnen</Button><Button variant="primary" icon={Check} busy={busy} onClick={() => decide(true)}>Bestätigen</Button></div>}
    </Card>
  )
}

const Rows = ({ children }: { children: ReactNode }) => <Card className="divide-y divide-line">{children}</Card>
function Row({ to, title, sub, end }: { to: string; title: ReactNode; sub?: ReactNode; end?: ReactNode }) {
  return <Link to={to} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-sunken/50"><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{title}</span>{sub && <span className="num block truncate text-sm text-muted">{sub}</span>}</span>{end}<ChevronRight className="size-4.5 shrink-0 text-faint" aria-hidden /></Link>
}
const More = ({ shown, total, to }: { shown: number; total: number; to: string }) => (total > shown ? <Link to={to} className="block px-4 py-3 text-[0.9375rem] font-semibold text-accent hover:bg-sunken/50">Alle {num(total)} anzeigen</Link> : null)

interface P { id: string; name: string; brand?: string | null; quantity: number | string; unit: string; next_expiry?: Day | null; expiry_status?: ExpiryStatus; locations?: (string | { name: string })[] }
interface L { lot_id: string; product_id: string; name: string; number?: string | null; quantity: number | string; unit: string; location?: string | null; date_type: DateType; expires_on: Day | null; expiry_status: ExpiryStatus; frozen: boolean }
interface R { id: string; title: string; minutes?: number | null; coverage: { total: number; available: number; missing: number; unlinked: number }; uses_expiring?: boolean }

const Lots = ({ lots }: { lots: L[] }) => <>{lots.slice(0, 8).map((l) => <Row key={l.lot_id} to={`/inventar/${l.product_id}?lot=${l.lot_id}`} title={l.name} sub={[qty(Number(l.quantity), l.unit), l.location, l.number].filter(Boolean).join(' · ')} end={<ExpiryBadge expires={l.expires_on} status={l.expiry_status} type={l.date_type} frozen={l.frozen} />} />)}</>

/** Ergebnisse als echte Bedienelemente statt als Text. Eine Karte, die sich nicht darstellen lässt, entfällt, die Antwort bleibt lesbar. */
export const DataCard = ({ card, data }: { card: string; data: unknown }) => <ErrorBoundary fallback={null}><CardBody card={card} data={data ?? {}} /></ErrorBoundary>

/** Vor Version 1.2.0 gespeicherte Gespräche enthalten keine leeren Listen, deshalb die Vorgaben. */
function CardBody({ card, data }: { card: string; data: unknown }) {
  switch (card) {
    case 'products': {
      const { products = [], total = 0 } = data as { total?: number; products?: P[] }
      return products.length ? <Rows>{products.slice(0, 6).map((p) => <Row key={p.id} to={`/inventar/${p.id}`} title={p.name} sub={[p.brand, p.locations?.map((l) => (typeof l === 'string' ? l : l.name)).join(', ')].filter(Boolean).join(' · ')} end={<span className="num font-semibold">{Number(p.quantity) > 0 ? qty(Number(p.quantity), p.unit) : 'leer'}</span>} />)}<More shown={6} total={total} to="/inventar" /></Rows> : null
    }
    case 'product': {
      const d = data as { product: P; lots?: L[] }
      return <Rows><Row to={`/inventar/${d.product.id}`} title={d.product.name} sub={d.product.brand} end={<span className="num font-semibold">{qty(Number(d.product.quantity), d.product.unit)}</span>} /><Lots lots={(d.lots ?? []).slice(0, 4)} /></Rows>
    }
    case 'lots': {
      const { lots = [] } = data as { lots?: L[] }
      return lots.length ? <Rows><Lots lots={lots} /><More shown={8} total={lots.length} to="/lebensmittel?status=soon" /></Rows> : null
    }
    case 'items': {
      const { items = [], total = 0 } = data as { total?: number; items?: { id: string; number: string; name: string; location?: string | null; warranty_until?: Day | null }[] }
      return items.length ? <Rows>{items.slice(0, 6).map((i) => <Row key={i.id} to={`/gegenstaende/${i.id}`} title={i.name} sub={[i.number, i.location, i.warranty_until && `Garantie bis ${day(i.warranty_until)}`].filter(Boolean).join(' · ')} />)}<More shown={6} total={total} to="/gegenstaende" /></Rows> : null
    }
    case 'shopping': {
      const d = data as { list: string; list_id: string; items?: { id: string; name: string; quantity: number | string; unit: string; checked: boolean }[] }
      const open = (d.items ?? []).filter((i) => !i.checked)
      return <Rows><Row to={`/einkaufen?liste=${d.list_id}`} title={d.list} sub={open.length ? `${plural(open.length, 'Eintrag', 'Einträge')} offen` : 'Alles erledigt'} />{open.length > 0 && <div className="px-4 py-3 text-[0.9375rem]">{open.slice(0, 12).map((i) => `${qty(Number(i.quantity), i.unit)} ${i.name}`).join(', ')}{open.length > 12 && ' …'}</div>}</Rows>
    }
    case 'recipes': {
      const { recipes = [] } = data as { recipes?: R[] }
      return recipes.length ? <Rows>{recipes.slice(0, 5).map((r) => <Row key={r.id} to={`/rezepte/${r.id}`} title={r.title} sub={[r.minutes && `${r.minutes} min`, `${r.coverage.available} von ${r.coverage.total} Zutaten da`].filter(Boolean).join(' · ')} end={r.uses_expiring && <Badge tone="soon">nutzt Ablaufendes</Badge>} />)}</Rows> : null
    }
    case 'recipe': {
      const d = data as { id: string; title: string; scaled_servings: number; ingredients: Ingredient[]; coverage: R['coverage'] }
      return <Rows><Row to={`/rezepte/${d.id}`} title={d.title} sub={`${plural(Number(d.scaled_servings), 'Portion', 'Portionen')} · ${d.coverage.available} von ${d.coverage.total} Zutaten da`} /></Rows>
    }
    case 'mealplan': {
      const { meals = [], missing = [] } = data as { meals?: { id: string; day: Day; slot: string; title: string; recipe_id: string | null }[]; missing?: unknown[] }
      return <Rows>{meals.slice(0, 10).map((m) => <Row key={m.id} to={m.recipe_id ? `/rezepte/${m.recipe_id}` : '/essensplan'} title={m.title} sub={`${relativeDay(m.day)}, ${SLOTS.find((s) => s.value === m.slot)?.label ?? ''}`} />)}<Row to="/essensplan" title="Essensplan öffnen" sub={missing.length ? `${plural(missing.length, 'Zutat fehlt', 'Zutaten fehlen')}` : undefined} /></Rows>
    }
    case 'analytics':
      return <Figures {...(data as { topic: string; result?: unknown })} />
    default:
      return null
  }
}

function Figures({ topic, result = {} }: { topic: string; result?: unknown }) {
  if (topic === 'spending') {
    const { months = [] } = result as { months?: { month: string; total: number | string; purchases: number }[] }
    return months.length > 1 ? <Card className="p-4 pt-8"><Columns label="Ausgaben je Monat" names={['Ausgaben']} colors={['bg-chart-1']} format={moneyShort} height={140} data={months.map((m) => ({ key: m.month, label: monthName(m.month), title: monthName(m.month, 'long'), values: [Number(m.total)], note: plural(m.purchases, 'Einkauf', 'Einkäufe') }))} /></Card> : null
  }
  if (topic === 'consumption') {
    const weeks = ((result as { weeks?: Week[] }).weeks ?? []).map((w) => ({ ...w, consume: Number(w.consume), waste: Number(w.waste), waste_value: Number(w.waste_value) }))
    return weeks.some((w) => w.consume + w.waste > 0) ? <Card className="p-4 pt-8"><WeeklyBars weeks={weeks} height={140} /></Card> : null
  }
  if (topic === 'forecast') {
    const rows = (Array.isArray(result) ? result : []) as { product_id: string; name: string; days_left: number; quantity: number | string; unit: string }[]
    return rows.length ? <Rows>{rows.slice(0, 6).map((f) => <Row key={f.product_id} to={`/inventar/${f.product_id}`} title={f.name} sub={qty(Number(f.quantity), f.unit)} end={<span className="num flex items-center gap-1 text-sm font-semibold"><Clock className="size-4 text-faint" aria-hidden />{duration(Number(f.days_left))}</span>} />)}</Rows> : null
  }
  if (topic === 'waste') {
    const { top = [] } = result as { top?: { product_id: string; name: string; count: number; value: number | string | null }[] }
    return top.length ? <Rows>{top.slice(0, 5).map((w) => <Row key={w.product_id} to={`/inventar/${w.product_id}`} title={w.name} sub={`${w.count}× entsorgt`} end={w.value ? <span className="num font-semibold">{money(Number(w.value))}</span> : undefined} />)}</Rows> : null
  }
  return null
}
