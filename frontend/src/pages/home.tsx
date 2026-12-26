import {
  ArrowDown, ArrowUp, Camera, Carrot, CheckCheck, ChevronRight, CookingPot, EyeOff, Plus, PackageMinus, PackagePlus, Printer, Receipt, ScanBarcode, ShoppingBasket, SlidersHorizontal, Snowflake, Sparkles, Trash2, type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useAi, useApi, useSavePrefs, useSession } from '@/lib/data'
import { money, num, plural, qty, relativeDay, today, weekday, dayShort } from '@/lib/format'
import type { Dashboard, Lot, ModuleKey, Operation, Product } from '@/lib/types'
import { Button, Card, Empty, IconButton, LoadError, Rows, Section, Skeleton, Switch } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { PLACE, Thumb } from '@/components/domain'
import { Page } from '@/components/shell'
import { LotRow } from '@/components/stock'
import { WeeklyBars } from '@/components/charts'
import { InstallHint } from '@/components/install'

type WidgetKey = 'urgent' | 'actions' | 'meals' | 'shopping' | 'low' | 'locations' | 'consumption' | 'recent'
const WIDGETS: Record<WidgetKey, { label: string; module?: ModuleKey }> = {
  actions: { label: 'Schnellaktionen' }, urgent: { label: 'Bald verbrauchen', module: 'food' }, shopping: { label: 'Einkaufen', module: 'shopping' }, meals: { label: 'Geplante Mahlzeiten', module: 'mealplan' },
  low: { label: 'Geht zur Neige' }, locations: { label: 'Lagerorte' }, consumption: { label: 'Verbrauch der letzten Wochen', module: 'analytics' }, recent: { label: 'Neu im Inventar' },
}
const DEFAULT: WidgetKey[] = ['actions', 'urgent', 'shopping', 'meals', 'low', 'locations', 'consumption', 'recent']

export function Home() {
  const { user, household, on } = useSession()
  const { data, error, refetch } = useApi<Dashboard>('/dashboard', ['dashboard', 'stock'])
  const [editing, setEditing] = useState(false)
  const chosen = ((user.prefs.dashboard as WidgetKey[] | undefined) ?? DEFAULT).filter((k) => WIDGETS[k] && (!WIDGETS[k].module || on(WIDGETS[k].module)))
  const now = today()
  const blank = data && data.summary.products_total === 0
  const render: Record<WidgetKey, (d: Dashboard) => ReactNode> = {
    actions: () => <QuickActions key="actions" />, urgent: (d) => <Urgent key="urgent" d={d} />, shopping: (d) => <Shopping key="shopping" d={d} />, meals: (d) => <Meals key="meals" d={d} />,
    low: (d) => (d.low.length ? <Low key="low" d={d} /> : null), locations: (d) => <Places key="locations" d={d} />, recent: (d) => (d.recent.length ? <Recent key="recent" d={d} /> : null),
    consumption: (d) => (d.consumption.some((w) => w.consume || w.waste) ? <Section key="consumption" title="Verbrauch" action={<Link to="/analysen" className="font-semibold text-accent">Analysen</Link>}><Card className="p-4"><WeeklyBars weeks={d.consumption} height={150} /></Card></Section> : null),
  }
  const main = chosen.filter((k) => k === 'urgent' || k === 'recent' || k === 'consumption' || k === 'low')
  const side = chosen.filter((k) => k === 'shopping' || k === 'meals' || k === 'locations')
  return (
    <Page title="Übersicht" sub={`${weekday(now)}, ${dayShort(now)} · ${household.name}`} actions={<IconButton icon={SlidersHorizontal} label="Startseite anpassen" className="hidden sm:grid" onClick={() => setEditing(true)} />}>
      <InstallHint />
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <div className="space-y-6"><Skeleton className="h-24" /><Rows /></div>}
      {data && (
        <div className="space-y-8">
          {!blank && <Summary d={data} />}
          {chosen.includes('actions') && render.actions(data)}
          {blank ? <FirstSteps /> : (
            <>
              {/* Auf dem Telefon in der gewählten Reihenfolge, auf großen Schirmen in zwei Spalten */}
              <div className="space-y-8 xl:hidden">{chosen.filter((k) => k !== 'actions').map((k) => render[k](data))}</div>
              <div className="hidden gap-8 xl:grid xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"><div className="space-y-8">{main.map((k) => render[k](data))}</div><div className="space-y-8">{side.map((k) => render[k](data))}</div></div>
            </>
          )}
          <Button variant="quiet" icon={SlidersHorizontal} className="w-full sm:hidden" onClick={() => setEditing(true)}>Startseite anpassen</Button>
        </div>
      )}
      {editing && <Customize chosen={(user.prefs.dashboard as WidgetKey[] | undefined) ?? DEFAULT} onClose={() => setEditing(false)} />}
    </Page>
  )
}

function Summary({ d }: { d: Dashboard }) {
  const { on } = useSession()
  const over = d.counts.unsafe + d.counts.expired
  const stats = [
    ...(on('food') ? [{ to: '/inventar?status=expired', value: over, label: 'überschritten', tone: d.counts.unsafe ? 'text-unsafe' : over ? 'text-expired' : '' }, { to: '/inventar?status=soon', value: d.counts.soon, label: 'bald fällig', tone: d.counts.soon ? 'text-soon' : '' }] : []),
    { to: '/inventar?status=low', value: d.counts.low, label: 'unter Mindestbestand', tone: '' },
    { to: '/analysen', value: d.summary.value, label: 'Warenwert', tone: '', money: true },
  ]
  return (
    <nav aria-label="Kennzahlen" className="grid grid-cols-2 overflow-hidden rounded-card border border-line bg-surface sm:grid-cols-4">
      {stats.map((s, i) => (
        <Link key={s.label} to={s.to} className={cn('flex flex-col-reverse px-4 py-3.5 hover:bg-sunken/60', i % 2 === 1 && 'border-l border-line', i > 1 && 'border-t border-line sm:border-t-0', i > 0 && 'sm:border-l')}>
          <span className="text-sm text-muted">{s.label}</span><span className={cn('num text-2xl leading-tight font-bold', s.tone)}>{s.money ? money(s.value) : num(s.value)}</span>
        </Link>
      ))}
    </nav>
  )
}

function QuickActions() {
  const { canWrite, on } = useSession()
  const ai = useAi()
  if (!canWrite) return null
  const actions: { label: string; icon: LucideIcon; to: string; show: boolean }[] = [
    { label: 'Scannen', icon: ScanBarcode, to: '/scan', show: true }, { label: 'Einkauf erfassen', icon: PackagePlus, to: '/wareneingang', show: true },
    { label: 'Kassenzettel', icon: Receipt, to: '/wareneingang?bon=1', show: ai.ready }, { label: 'Foto erkennen', icon: Camera, to: '/wareneingang?foto=1', show: ai.ready },
    { label: 'Verbrauchen', icon: PackageMinus, to: '/scan?modus=verbrauch', show: true }, { label: 'Einfrieren', icon: Snowflake, to: '/inventar?aktion=einfrieren', show: on('food') },
    { label: 'Etikett drucken', icon: Printer, to: '/etiketten', show: on('labels') }, { label: 'Assistent', icon: Sparkles, to: '/assistent', show: ai.ready },
  ]
  return (
    <nav aria-label="Schnellaktionen" className="rail -mx-4 gap-2 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
      {actions.filter((a) => a.show).map((a, i) => (
        <Link key={a.label} to={a.to} className={cn('flex h-22 w-26 shrink-0 snap-start flex-col justify-between rounded-card border p-3 text-sm leading-tight font-semibold transition-colors sm:h-12 sm:w-auto sm:flex-row sm:items-center sm:justify-center sm:gap-2.5 sm:px-4', i === 0 ? 'border-accent bg-accent text-on-accent hover:bg-accent-strong' : 'border-line bg-surface hover:border-line-strong')}>
          <a.icon className={cn('size-5.5 shrink-0', i > 0 && 'text-accent')} strokeWidth={1.9} aria-hidden />{a.label}
        </Link>
      ))}
    </nav>
  )
}

function Urgent({ d }: { d: Dashboard }) {
  const { canWrite } = useSession()
  const { busy, run } = useAction()
  const [all, setAll] = useState(false)
  const lots = all ? d.expiring : d.expiring.slice(0, 6)
  const primary = (lot: Lot) => {
    const waste = lot.expiry_status === 'unsafe'
    return <IconButton icon={waste ? Trash2 : CookingPot} disabled={busy} className={waste ? 'bg-unsafe-soft text-unsafe' : 'bg-sunken'} label={waste ? `${lot.product_name} entsorgen` : `${lot.product_name} verbraucht`}
      onClick={() => void run(() => api.post<Operation>('/stock/take', { kind: waste ? 'waste' : 'consume', reason: waste ? 'Haltbarkeit überschritten' : '', lines: [{ product_id: lot.product_id, lot_id: lot.id, quantity: lot.quantity }] }), `${qty(lot.quantity, lot.unit)} ${lot.product_name} ${waste ? 'entsorgt' : 'verbraucht'}`)} />
  }
  return (
    <Section title="Bald verbrauchen" action={d.expiring.length > 6 && <Button size="sm" variant="quiet" className="-mr-2" onClick={() => setAll(!all)}>{all ? 'Weniger' : `Alle ${d.expiring.length}`}</Button>}>
      {lots.length ? <Card className="divide-y divide-line">{lots.map((lot) => <LotRow key={lot.id} lot={lot} action={canWrite && primary(lot)} />)}</Card>
        : <Card className="flex items-center gap-3 p-4 text-muted"><CheckCheck className="size-5 text-fresh" aria-hidden />In den nächsten Tagen läuft nichts ab.</Card>}
    </Section>
  )
}

function Low({ d }: { d: Dashboard }) {
  const { on, canWrite } = useSession()
  const { busy, run } = useAction()
  return (
    <Section title="Geht zur Neige" action={d.counts.low > d.low.length && <Link to="/inventar?status=low" className="font-semibold text-accent">Alle {d.counts.low}</Link>}>
      <Card className="divide-y divide-line">
        {d.low.map((p) => (
          <div key={p.id} className="relative flex items-center gap-3 px-4 py-2.5">
            <Thumb image={p.image_id} icon={p.category_icon} className="size-10" />
            <div className="min-w-0 flex-1"><Link to={`/inventar/${p.id}`} className="block truncate font-semibold after:absolute after:inset-0">{p.name}</Link><p className="num text-sm text-muted">{p.out ? 'Leer' : `Noch ${qty(p.quantity, p.unit)}`}, Ziel {num(p.target_stock ?? p.min_stock)}</p></div>
            {on('shopping') && canWrite && <IconButton icon={ShoppingBasket} label={`${p.name} auf die Einkaufsliste`} className="relative z-1 bg-sunken" disabled={busy} onClick={() => void run(() => addToList(p, d), `${p.name} steht auf der Einkaufsliste`)} />}
          </div>
        ))}
      </Card>
    </Section>
  )
}
const addToList = (p: Product, d: Dashboard) => api.post(`/shopping/lists/${d.shopping_lists[0]!.id}/items`, { product_id: p.id, quantity: Math.max((p.target_stock ?? p.min_stock) - p.quantity, 1), unit: p.unit })

function Shopping({ d }: { d: Dashboard }) {
  const { canWrite } = useSession()
  const { busy, run } = useAction()
  return (
    <Section title="Einkaufen" action={<Link to="/einkaufen" className="font-semibold text-accent">Öffnen</Link>}>
      <Card className="divide-y divide-line">
        {d.shopping_lists.map((l) => <Link key={l.id} to={`/einkaufen?liste=${l.id}`} className="flex min-h-14 items-center gap-3 px-4 hover:bg-sunken/60"><ShoppingBasket className="size-5 text-accent" aria-hidden /><span className="flex-1 font-semibold">{l.name}</span><span className="num text-muted">{l.open ? plural(l.open, 'Eintrag', 'Einträge') : 'leer'}</span><ChevronRight className="size-4.5 text-faint" aria-hidden /></Link>)}
        {canWrite && d.suggestions.length > 0 && (
          <div className="px-4 py-3">
            <p className="mb-2 text-sm font-semibold text-muted">Vorschläge</p>
            <div className="flex flex-wrap gap-2">{d.suggestions.map((s) => <button key={s.product_id} type="button" disabled={busy} title={s.reason} onClick={() => void run(() => api.post(`/shopping/lists/${d.shopping_lists[0]!.id}/items`, { product_id: s.product_id, quantity: s.quantity, unit: s.unit }), `${s.name} hinzugefügt`)} className="flex h-10 max-w-full items-center gap-1.5 rounded-full border border-line pr-3.5 pl-2.5 text-sm font-semibold hover:border-line-strong"><Plus className="size-4 shrink-0 text-accent" aria-hidden /><span className="truncate">{s.name}</span></button>)}</div>
          </div>
        )}
      </Card>
    </Section>
  )
}

const SLOT = { breakfast: 'Frühstück', lunch: 'Mittag', dinner: 'Abend', snack: 'Snack' }
function Meals({ d }: { d: Dashboard }) {
  return (
    <Section title="Geplante Mahlzeiten" action={<Link to="/essensplan" className="font-semibold text-accent">Wochenplan</Link>}>
      {d.meals.length ? (
        <Card className="divide-y divide-line">{d.meals.slice(0, 4).map((m) => <Link key={m.id} to={m.recipe_id ? `/rezepte/${m.recipe_id}?portionen=${m.servings}&plan=${m.id}` : '/essensplan'} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken/60"><Thumb image={m.image_id} icon="utensils" fit="cover" className="size-11" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{m.title}</span><span className="block text-sm text-muted first-letter:uppercase">{relativeDay(m.day)}, {SLOT[m.slot]}</span></span><ChevronRight className="size-4.5 text-faint" aria-hidden /></Link>)}</Card>
      ) : <Card className="p-4 text-muted">Noch nichts geplant. <Link to="/essensplan" className="font-semibold text-accent">Woche planen</Link></Card>}
    </Section>
  )
}

function Places({ d }: { d: Dashboard }) {
  const used = d.locations.filter((l) => l.products + l.items > 0)
  if (!used.length) return null
  return (
    <Section title="Lagerorte" action={<Link to="/lagerorte" className="font-semibold text-accent">Alle</Link>}>
      <div className="grid grid-cols-2 gap-2.5">
        {used.slice(0, 6).map((l) => {
          const Icon = PLACE[l.kind].icon
          return <Link key={l.id ?? 'none'} to={`/lagerorte?ort=${l.id ?? 'ohne'}`} className="rounded-card border border-line bg-surface p-3.5 hover:border-line-strong"><Icon className="size-5 text-accent" aria-hidden /><p className="mt-2.5 truncate font-semibold">{l.name}</p><p className="num text-sm text-muted">{plural(l.products + l.items, 'Artikel', 'Artikel')}{l.expiring > 0 && <span className="text-soon">, {l.expiring} bald</span>}</p></Link>
        })}
      </div>
    </Section>
  )
}

function Recent({ d }: { d: Dashboard }) {
  return (
    <Section title="Neu im Inventar">
      <div className="rail -mx-4 gap-2.5 px-4 sm:mx-0 sm:px-0">
        {d.recent.map((p) => <Link key={p.id} to={`/inventar/${p.id}`} className="w-34 shrink-0 snap-start rounded-card border border-line bg-surface p-2.5 hover:border-line-strong"><Thumb image={p.image_id} icon={p.category_icon} className="h-24 w-full rounded-xl" /><p className="mt-2 line-clamp-2 min-h-10 text-sm leading-tight font-semibold">{p.name}</p><p className="num mt-1 text-sm text-muted">{qty(p.quantity, p.unit)}</p></Link>)}
      </div>
    </Section>
  )
}

function FirstSteps() {
  const { canWrite } = useSession()
  const navigate = useNavigate()
  if (!canWrite) return <Empty icon={Carrot} title="Noch nichts erfasst">Sobald jemand aus dem Haushalt etwas einbucht, erscheint es hier.</Empty>
  const steps: [LucideIcon, string, string, string][] = [
    [ScanBarcode, 'Ersten Barcode scannen', 'Name, Bild und Nährwerte kommen aus Open Food Facts.', '/scan'],
    [PackagePlus, 'Einkauf erfassen', 'Mehrere Produkte in einem Rutsch einbuchen.', '/wareneingang'],
    [ArrowDown, 'Vorhandene Daten übernehmen', 'CSV, Grocy oder Homebox importieren.', '/einstellungen/daten'],
  ]
  return (
    <Section title="So füllt sich dein Inventar">
      <Card className="divide-y divide-line">{steps.map(([Icon, title, text, to]) => <button key={to} type="button" onClick={() => void navigate(to)} className="flex w-full items-center gap-4 px-4 py-4 text-left hover:bg-sunken/60"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong"><Icon className="size-5.5" aria-hidden /></span><span className="flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-muted">{text}</span></span><ChevronRight className="size-5 text-faint" aria-hidden /></button>)}</Card>
    </Section>
  )
}

function Customize({ chosen, onClose }: { chosen: WidgetKey[]; onClose: () => void }) {
  const { on } = useSession()
  const save = useSavePrefs()
  const [order, setOrder] = useState<WidgetKey[]>([...chosen, ...DEFAULT.filter((k) => !chosen.includes(k))])
  const [shown, setShown] = useState(new Set(chosen))
  const move = (i: number, by: number) => {
    const next = [...order]
    const [x] = next.splice(i, 1)
    next.splice(i + by, 0, x!)
    setOrder(next)
  }
  return (
    <Modal open onClose={onClose} title="Startseite anpassen" footer={<><Button size="lg" onClick={() => { setOrder(DEFAULT); setShown(new Set(DEFAULT)) }}>Zurücksetzen</Button><Button size="lg" variant="primary" onClick={() => { void save({ dashboard: order.filter((k) => shown.has(k)) }); onClose() }}>Übernehmen</Button></>}>
      <ul className="divide-y divide-line">
        {order.map((k, i) => {
          const module = WIDGETS[k].module
          if (module && !on(module)) return null
          return (
            <li key={k} className="flex h-14 items-center gap-1">
              <span className={cn('flex-1 font-semibold', !shown.has(k) && 'text-faint')}>{WIDGETS[k].label}{!shown.has(k) && <EyeOff className="ml-2 inline size-4" aria-hidden />}</span>
              <IconButton icon={ArrowUp} size="sm" label={`${WIDGETS[k].label} nach oben`} disabled={i === 0} onClick={() => move(i, -1)} /><IconButton icon={ArrowDown} size="sm" label={`${WIDGETS[k].label} nach unten`} disabled={i === order.length - 1} onClick={() => move(i, 1)} />
              <Switch className="ml-2" aria-label={`${WIDGETS[k].label} anzeigen`} checked={shown.has(k)} onCheckedChange={(v) => setShown((s) => { const n = new Set(s); if (v) n.add(k); else n.delete(k); return n })} />
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
