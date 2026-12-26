import { ArrowRightLeft, ChevronDown, CookingPot, DoorOpen, History, OctagonAlert, Pencil, Printer, Snowflake, Sun, Trash2, TriangleAlert, ClipboardCheck, type LucideIcon } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useMeta, useSession } from '@/lib/data'
import { ago, day, money, qty, today, unitName } from '@/lib/format'
import type { DateType, Day, Hints, Location, Lot, Movement, Operation, Product } from '@/lib/types'
import { Button, Field, Input, Note, NumberInput, Rows, Segmented, Select, Stepper, Textarea } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { contentText, dateLabel, DateInput, ExpiryBadge, expiryText, FreshBand, lotDate, LocationSelect, STATUS_TEXT, Thumb } from './domain'
import { DateScanButton } from './photo'
import { LabelSheet } from './label-sheet'

type LotView = 'main' | 'take' | 'waste' | 'open' | 'freeze' | 'thaw' | 'move' | 'edit' | 'count'
type Target =
  | { kind: 'lot'; id: string; view?: LotView }
  | { kind: 'take'; product: Product; waste?: boolean }
  | { kind: 'intake'; product: Product; hints?: Hints; quantity?: number; done?: (op: Operation) => void }
  | { kind: 'labels'; lots?: string[]; items?: string[] }
interface StockUi { lot: (id: string, view?: LotView) => void; take: (p: Product, waste?: boolean) => void; intake: (p: Product, extra?: { hints?: Hints; quantity?: number; done?: (op: Operation) => void }) => void; labels: (t: { lots?: string[]; items?: string[] }) => void }
const StockContext = createContext<StockUi>(null as unknown as StockUi)
/** Buchungsdialoge stehen überall in der App zur Verfügung, ohne die Seite zu wechseln. */
export const useStock = () => useContext(StockContext)

export function StockProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null)
  const ui = useMemo<StockUi>(() => ({
    lot: (id, view) => setTarget({ kind: 'lot', id, view }), take: (product, waste) => setTarget({ kind: 'take', product, waste }),
    intake: (product, extra) => setTarget({ kind: 'intake', product, ...extra }), labels: (t) => setTarget({ kind: 'labels', ...t }),
  }), [])
  const close = () => setTarget(null)
  return (
    <StockContext.Provider value={ui}>
      {children}
      {target?.kind === 'lot' && <LotSheet key={target.id} id={target.id} initial={target.view} onClose={close} />}
      {target?.kind === 'take' && <TakeSheet product={target.product} waste={target.waste} onClose={close} />}
      {target?.kind === 'intake' && <IntakeSheet {...target} onClose={close} />}
      {target?.kind === 'labels' && <LabelSheet lots={target.lots} items={target.items} onClose={close} />}
    </StockContext.Provider>
  )
}

/** Entnahmemengen dürfen in der Bestandseinheit oder im Packungsinhalt angegeben werden (z. B. 200 g). */
function useAmount(p: { unit: string; content_unit: string | null; content_amount: number | null }, initial: number) {
  const [unit, setUnit] = useState(p.unit)
  const [amount, setAmount] = useState(initial)
  const dual = Boolean(p.content_amount && p.content_unit && p.content_unit !== p.unit)
  const picker = dual && (
    <Segmented label="Einheit" value={unit} onChange={(u) => { setUnit(u); setAmount(u === p.unit ? Math.max(1, Math.round((amount / p.content_amount!) * 100) / 100) : Math.round(amount * p.content_amount! * 100) / 100) }}
      options={[{ value: p.unit, label: unitName(p.unit, 2) }, { value: p.content_unit!, label: p.content_unit! }]} />
  )
  const step = unit === p.unit ? 1 : p.content_unit === 'g' || p.content_unit === 'ml' ? 50 : 0.1
  return { unit, amount, setAmount, picker, step, inStock: unit === p.unit ? amount : amount / (p.content_amount ?? 1) }
}

export const wasteReasons = ['Verdorben', 'Haltbarkeit überschritten', 'Beschädigt', 'Verloren', 'Sonstiges']

export function TakeSheet({ product, waste, onClose }: { product: Product; waste?: boolean; onClose: () => void }) {
  const { amount, setAmount, unit, picker, step, inStock } = useAmount(product, 1)
  const [kind, setKind] = useState<'consume' | 'waste'>(waste ? 'waste' : 'consume')
  const [place, setPlace] = useState<string>('')
  const [reason, setReason] = useState('')
  const { busy, run } = useAction()
  const available = place ? (product.locations.find((l) => l.id === place)?.quantity ?? 0) : product.quantity
  const book = async () => {
    const ok = await run(() => api.post<Operation>('/stock/take', { kind, reason, lines: [{ product_id: product.id, quantity: amount, unit, location_id: place || null }] }), `${qty(amount, unit)} ${product.name} ${kind === 'waste' ? 'entsorgt' : 'verbraucht'}`)
    if (ok) onClose()
  }
  return (
    <Modal open onClose={onClose} title={kind === 'waste' ? 'Entsorgen' : 'Verbrauchen'} footer={<Button variant="primary" size="lg" busy={busy} disabled={amount <= 0 || inStock > available + 1e-6} onClick={() => void book()}>{qty(amount, unit)} {kind === 'waste' ? 'entsorgen' : 'verbrauchen'}</Button>}>
      <div className="space-y-5">
        <Head name={product.name} image={product.image_id} icon={product.category_icon} sub={`${qty(available, product.unit)} vorhanden`} />
        <div className="flex flex-wrap items-center gap-3"><Stepper value={amount} onChange={setAmount} step={step} min={0} unit={unit} className="min-w-52 flex-1" />{picker}</div>
        {inStock > available + 1e-6 && <p role="alert" className="text-sm font-semibold text-unsafe">So viel ist nicht da.</p>}
        <Segmented className="w-full" label="Art der Buchung" value={kind} onChange={setKind} options={[{ value: 'consume', label: 'Verbraucht' }, { value: 'waste', label: 'Entsorgt' }]} />
        {kind === 'waste' && <Field label="Grund" optional>{(p) => <Select {...p} value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Keine Angabe</option>{wasteReasons.map((r) => <option key={r}>{r}</option>)}</Select>}</Field>}
        {product.locations.length > 1 && <Field label="Aus Lagerort">{(p) => <Select {...p} value={place} onChange={(e) => setPlace(e.target.value)}><option value="">Automatisch, zuerst was bald abläuft</option>{product.locations.filter((l) => l.id).map((l) => <option key={l.id} value={l.id!}>{l.name} ({qty(l.quantity, product.unit)})</option>)}</Select>}</Field>}
      </div>
    </Modal>
  )
}

export const Head = ({ name, image, icon, sub }: { name: string; image?: string | null; icon?: string | null; sub?: ReactNode }) => (
  <div className="flex items-center gap-3.5"><Thumb image={image} icon={icon} className="size-14" /><div className="min-w-0"><p className="text-lg leading-tight font-bold">{name}</p>{sub && <div className="text-muted">{sub}</div>}</div></div>
)

export const QUICK = [{ label: '+3 Tage', days: 3 }, { label: '+1 Woche', days: 7 }, { label: '+1 Monat', days: 30 }, { label: '+6 Monate', days: 182 }, { label: '+1 Jahr', days: 365 }]

export function IntakeSheet({ product, hints, quantity, done, onClose }: { product: Product; hints?: Hints; quantity?: number; done?: (op: Operation) => void; onClose: () => void }) {
  const { data: meta } = useMeta()
  const { household, on } = useSession()
  const [amount, setAmount] = useState(hints?.weight_kg && product.unit === 'kg' ? hints.weight_kg : (quantity ?? 1))
  const [place, setPlace] = useState<string | null>(product.default_location_id ?? product.locations[0]?.id ?? null)
  const [type, setType] = useState<DateType>(hints?.date_type ?? product.date_type)
  const [date, setDate] = useState<Day | null>(hints?.printed_on ?? null)
  const [price, setPrice] = useState<number | null>(null)
  const [more, setMore] = useState(false)
  const [supplier, setSupplier] = useState('')
  const [bought, setBought] = useState<Day | null>(today())
  const [lotNumber, setLotNumber] = useState(hints?.lot_number ?? '')
  const [note, setNote] = useState('')
  const [single, setSingle] = useState(product.tracking === 'unit' || product.tracking === 'serial')
  const [serials, setSerials] = useState<string[]>(hints?.serial ? [hints.serial] : [])
  const [print, setPrint] = useState(false)
  const stock = useStock()
  const { busy, run } = useAction()
  const target = meta?.locations.find((l) => l.id === place)
  const whole = Number.isInteger(amount)
  const book = async () => {
    const op = await run(() => api.post<Operation>('/stock/intake', {
      product_id: product.id, quantity: amount, location_id: place, printed_on: type === 'none' ? null : date, date_type: type, unit_price: price, purchased_on: bought,
      produced_on: hints?.produced_on ?? null, supplier: supplier || null, lot_number: lotNumber || null, note, individually: single, serials: product.tracking === 'serial' ? serials : serials.filter(Boolean),
    }), `${qty(amount, product.unit)} ${product.name} eingebucht`)
    if (!op) return
    done?.(op)
    if (print) stock.labels({ lots: op.lots.map((l) => l.id) })
    else onClose()
  }
  return (
    <Modal open onClose={onClose} title="Einbuchen" footer={<Button variant="primary" size="lg" busy={busy} disabled={amount <= 0 || (single && !whole)} onClick={() => void book()}>{qty(amount, product.unit)} einbuchen</Button>}>
      <div className="space-y-5">
        <Head name={product.name} image={product.image_id} icon={product.category_icon} sub={[product.brand, contentText(product)].filter(Boolean).join(' · ') || product.category} />
        <Stepper value={amount} onChange={setAmount} min={0} unit={product.unit} className="w-full" />
        <Field label="Lagerort">{(p) => <LocationSelect {...p} value={place} onChange={setPlace} />}</Field>
        {target?.kind === 'freezer' && product.kind === 'food' && <Note tone="frozen" icon={Snowflake}>Wird als heute eingefroren gebucht.</Note>}
        {product.kind === 'food' && (
          <div className="space-y-3">
            <Segmented className="w-full" label="Art des Datums" value={type} onChange={setType} options={[{ value: 'best_before', label: 'MHD' }, { value: 'use_by', label: 'Verbrauchsdatum' }, { value: 'none', label: 'Ohne' }]} />
            {type !== 'none' && <Field label={dateLabel(type)}>{(p) => (
              <div className="flex gap-2.5"><div className="min-w-0 flex-1"><DateInput {...p} value={date} onChange={setDate} quick={QUICK} /></div><DateScanButton onDate={(d, kind, number) => { setDate(d); if (kind !== 'unknown') setType(kind); if (number && !lotNumber) setLotNumber(number) }} /></div>
            )}</Field>}
          </div>
        )}
        {!more ? <Button variant="quiet" className="-ml-3" icon={ChevronDown} onClick={() => setMore(true)}>Preis, Händler und mehr</Button> : (
          <div className="grid grid-cols-2 gap-4">
            <Field label={`Preis je ${unitName(product.unit)}`}>{(p) => <NumberInput {...p} value={price} onChange={setPrice} placeholder="0,00 €" />}</Field>
            <Field label="Gekauft am">{(p) => <DateInput {...p} value={bought} onChange={setBought} max={today()} />}</Field>
            <Field label="Händler">{(p) => <><Input {...p} list="haendler" value={supplier} onChange={(e) => setSupplier(e.target.value)} /><datalist id="haendler">{meta?.suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></>}</Field>
            <Field label="Chargennummer">{(p) => <Input {...p} value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} />}</Field>
            <Field label="Notiz" className="col-span-2">{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
        )}
        <div className="space-y-1 border-t border-line pt-3">
          <Check label="Jede Packung einzeln nummerieren" hint="Vergibt je Stück eine Inventarnummer." checked={single} disabled={product.tracking === 'serial'} onChange={setSingle} />
          {on('labels') && <Check label="Etiketten drucken" checked={print} onChange={setPrint} hint={household.settings.default_printer_auto ? 'Der Standarddrucker druckt bereits automatisch.' : undefined} />}
        </div>
        {product.tracking === 'serial' && whole && amount <= 50 && <fieldset className="space-y-2.5"><legend className="mb-1.5 text-sm font-semibold text-muted">Seriennummern</legend>{Array.from({ length: amount }, (_, i) => <Input key={i} aria-label={`Seriennummer ${i + 1}`} placeholder={`Seriennummer ${i + 1}`} value={serials[i] ?? ''} onChange={(e) => setSerials((s) => Object.assign([...s], { [i]: e.target.value }))} />)}</fieldset>}
      </div>
    </Modal>
  )
}
function Check({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-accent" />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-sm text-muted">{hint}</span>}</span>
    </label>
  )
}

const TITLES: Record<LotView, string> = { main: 'Bestand', take: 'Verbrauchen', waste: 'Entsorgen', open: 'Öffnen', freeze: 'Einfrieren', thaw: 'Auftauen', move: 'Umlagern', edit: 'Angaben korrigieren', count: 'Menge korrigieren' }

export function LotSheet({ id, initial = 'main', onClose }: { id: string; initial?: LotView; onClose: () => void }) {
  const { data: lot, error } = useApi<Lot>(`/stock/lots/${id}`, ['stock', 'products'])
  const [view, setView] = useState<LotView>(initial)
  return (
    <Modal open onClose={onClose} title={TITLES[view]}>
      {error && <Note tone="expired">{error.message}</Note>}
      {!lot && !error && <Rows n={3} />}
      {lot && (view === 'main' ? <LotMain lot={lot} go={setView} onClose={onClose} /> : <LotForm key={view} lot={lot} view={view} back={() => (initial === 'main' ? setView('main') : onClose())} done={onClose} />)}
    </Modal>
  )
}

function LotMain({ lot, go, onClose }: { lot: Lot; go: (v: LotView) => void; onClose: () => void }) {
  const { canWrite, on } = useSession()
  const stock = useStock()
  const food = lot.kind === 'food'
  const unsafe = lot.expiry_status === 'unsafe'
  const actions: { label: string; icon: LucideIcon; view?: LotView; run?: () => void; show: boolean; tone?: string }[] = [
    { label: 'Verbrauchen', icon: CookingPot, view: 'take', show: !unsafe },
    { label: 'Entsorgen', icon: Trash2, view: 'waste', show: true, tone: unsafe ? 'bg-unsafe-soft text-unsafe' : undefined },
    { label: 'Einfrieren', icon: Snowflake, view: 'freeze', show: food && !lot.frozen && !unsafe },
    { label: 'Auftauen', icon: Sun, view: 'thaw', show: lot.frozen },
    { label: 'Öffnen', icon: DoorOpen, view: 'open', show: food && !lot.opened_on && !unsafe && !lot.frozen },
    { label: 'Umlagern', icon: ArrowRightLeft, view: 'move', show: true },
    { label: 'Menge', icon: ClipboardCheck, view: 'count', show: true },
    { label: 'Angaben', icon: Pencil, view: 'edit', show: true },
    { label: 'Etikett', icon: Printer, run: () => stock.labels({ lots: [lot.id] }), show: on('labels') },
  ]
  const facts: [string, ReactNode][] = [
    ['Lagerort', lot.location ?? 'Nicht zugeordnet'],
    [lot.date_type === 'use_by' ? 'Verbrauchsdatum' : 'MHD laut Packung', lot.printed_on ? day(lot.printed_on) : 'Nicht erfasst'],
    ...(lot.opened_on ? [['Geöffnet', day(lot.opened_on)] as [string, ReactNode]] : []),
    ...(lot.frozen_on ? [['Eingefroren', day(lot.frozen_on)] as [string, ReactNode]] : []),
    ...(lot.thawed_on ? [['Aufgetaut', day(lot.thawed_on)] as [string, ReactNode]] : []),
    ['Gekauft', [day(lot.purchased_on), lot.supplier].filter(Boolean).join(', ')],
    ...(lot.unit_price !== null ? [['Preis', `${money(lot.unit_price)} je ${unitName(lot.unit)}`] as [string, ReactNode]] : []),
    ...(lot.lot_number ? [['Charge', lot.lot_number] as [string, ReactNode]] : []),
    ...(lot.serial ? [['Seriennummer', lot.serial] as [string, ReactNode]] : []),
    ...(lot.note ? [['Notiz', lot.note] as [string, ReactNode]] : []),
  ]
  return (
    <div className="space-y-5">
      <Link to={`/inventar/${lot.product_id}`} onClick={onClose} className="block rounded-field"><Head name={lot.product_name} image={lot.product_image_id} icon={lot.category_icon} sub={<span className="num">{qty(lot.quantity, lot.unit)}{lot.number && <> · {lot.number}</>}</span>} /></Link>
      <div><ExpiryBadge expires={lot.expires_on} status={lot.expiry_status} type={lot.date_type} basis={lot.expires_basis} frozen={lot.frozen} /><FreshBand expires={lot.expires_on} status={lot.expiry_status} frozen={lot.frozen} className="mt-2.5" /></div>
      {unsafe && <Note tone="unsafe" icon={OctagonAlert} title="Nicht mehr verzehren">{lot.expires_basis === 'thawed' ? 'Die Ware ist zu lange aufgetaut.' : 'Das Verbrauchsdatum ist überschritten.'} Bitte entsorgen, auch wenn es noch gut aussieht.</Note>}
      {lot.expiry_status === 'expired' && <Note tone="expired" icon={TriangleAlert}>Das Mindesthaltbarkeitsdatum ist überschritten. Das heißt nicht, dass die Ware verdorben ist: Prüfe sie selbst mit Augen, Nase und Zunge.</Note>}
      {canWrite && lot.quantity > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {actions.filter((a) => a.show).map((a) => (
            <button key={a.label} type="button" onClick={() => (a.view ? go(a.view) : a.run?.())} className={cn('flex h-19 flex-col items-center justify-center gap-1.5 rounded-field bg-sunken text-[0.78rem] font-semibold transition hover:brightness-95 dark:hover:brightness-115', a.tone)}><a.icon className="size-5" aria-hidden />{a.label}</button>
          ))}
        </div>
      )}
      <dl className="divide-y divide-line">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="num text-right font-medium">{v}</dd></div>)}</dl>
      {lot.movements && lot.movements.length > 0 && <div><h3 className="mb-1 flex items-center gap-2 font-bold"><History className="size-4.5 text-muted" aria-hidden />Verlauf</h3><Movements rows={lot.movements} /></div>}
    </div>
  )
}

const KIND: Record<string, string> = { intake: 'Eingebucht', consume: 'Verbraucht', waste: 'Entsorgt', transfer: 'Umgelagert', open: 'Geöffnet', freeze: 'Eingefroren', thaw: 'Aufgetaut', adjust: 'Inventur', edit: 'Angaben geändert', reversal: 'Storniert' }
const SOURCE: Record<string, string> = { ai: 'Assistent', mcp: 'MCP', api: 'API', automation: 'Automatisierung', import: 'Import' }
export function Movements({ rows, showProduct }: { rows: Movement[]; showProduct?: boolean }) {
  const { canWrite } = useSession()
  const { busy, run } = useAction()
  return (
    <ul className="divide-y divide-line">
      {rows.map((m) => {
        const place = m.from && m.to ? `${m.from} → ${m.to}` : (m.to ?? m.from)
        const amount = m.quantity !== 0 ? `${m.quantity > 0 ? '+' : ''}${qty(m.quantity, m.unit)}` : m.moved_quantity ? qty(m.moved_quantity, m.unit) : ''
        return (
          <li key={m.id} className={cn('flex items-center gap-3 py-2.5', m.reversed && 'text-faint')}>
            <div className="min-w-0 flex-1">
              <p className={cn('truncate font-medium', m.reversed && 'line-through')}>{KIND[m.kind] ?? m.kind}{showProduct && <span className="font-normal">: {m.product_name}</span>}</p>
              <p className="truncate text-sm text-muted">{[ago(m.occurred_at), m.user, SOURCE[m.source], place, m.reason].filter(Boolean).join(' · ')}</p>
            </div>
            <span className="num shrink-0 text-sm font-semibold">{amount}</span>
            {canWrite && !m.reversed && m.kind !== 'reversal' && <Button size="sm" variant="quiet" disabled={busy} className="-mr-2 px-2" onClick={() => void run(() => api.post(`/stock/operations/${m.operation_id}/reverse`), 'Vorgang storniert')}>Storno</Button>}
          </li>
        )
      })}
    </ul>
  )
}

function LotForm({ lot, view, back, done }: { lot: Lot; view: LotView; back: () => void; done: () => void }) {
  const { data: meta } = useMeta()
  const { amount, setAmount, unit, picker, step, inStock } = useAmount(lot, view === 'take' && lot.quantity > 1 ? 1 : lot.quantity)
  const [place, setPlace] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [on, setOn] = useState<Day | null>(today())
  const { busy, run } = useAction()
  const partial = amount < lot.quantity ? amount : null
  const freezer = meta?.locations.filter((l) => l.kind === 'freezer') ?? []
  const unfrozen = meta?.locations.filter((l) => l.kind !== 'freezer') ?? []
  const target = place ?? (view === 'freeze' ? (freezer[0]?.id ?? null) : view === 'thaw' ? (unfrozen.find((l) => l.kind === 'fridge')?.id ?? null) : null)
  const submit = async (work: () => Promise<unknown>, text: string) => (await run(work, text)) && done()
  const foot = (label: string, work: () => Promise<unknown>, text: string, disabled = false) => (
    <div className="flex gap-2.5 pt-2 *:flex-1"><Button size="lg" onClick={back}>Zurück</Button><Button size="lg" variant="primary" busy={busy} disabled={disabled} onClick={() => void submit(work, text)}>{label}</Button></div>
  )
  const head = <Head name={lot.product_name} image={lot.product_image_id} icon={lot.category_icon} sub={`${qty(lot.quantity, lot.unit)} · ${lotDate(lot)}`} />
  if (view === 'edit') return <LotEdit lot={lot} head={head} foot={foot} />
  const tooMuch = inStock > lot.quantity + 1e-6
  const stepper = <div className="flex flex-wrap items-center gap-3"><Stepper value={amount} onChange={setAmount} step={step} min={0} unit={unit} className="min-w-52 flex-1" />{(view === 'take' || view === 'waste') && picker}</div>
  const state = { lot_ids: [lot.id], quantity: partial, location_id: target }
  return (
    <div className="space-y-5">
      {head}
      {lot.expiry_status === 'unsafe' && view === 'take' && <Note tone="unsafe" icon={OctagonAlert} title="Nicht mehr verzehren">Das Verbrauchsdatum ist überschritten.</Note>}
      {(lot.quantity !== 1 || view === 'count' || view === 'take' || view === 'waste') && stepper}
      {tooMuch && view !== 'count' && <p role="alert" className="text-sm font-semibold text-unsafe">So viel ist nicht da.</p>}
      {view === 'waste' && <Field label="Grund" optional>{(p) => <Select {...p} value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Keine Angabe</option>{wasteReasons.map((r) => <option key={r}>{r}</option>)}</Select>}</Field>}
      {view === 'count' && <Field label="Grund" optional hint="Die gezählte Menge ersetzt den bisherigen Bestand. Die Korrektur steht im Verlauf.">{(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="z. B. Inventur" />}</Field>}
      {(view === 'freeze' || view === 'thaw' || view === 'open') && <Field label={view === 'freeze' ? 'Eingefroren am' : view === 'thaw' ? 'Aufgetaut am' : 'Geöffnet am'}>{(p) => <DateInput {...p} value={on} onChange={setOn} max={today()} />}</Field>}
      {(view === 'freeze' || view === 'thaw') && <Field label="Neuer Lagerort">{(p) => <LocationSelect {...p} value={target} onChange={setPlace} empty="Unverändert" />}</Field>}
      {view === 'thaw' && <Note tone="soon" icon={TriangleAlert}>Aufgetautes zügig verbrauchen und nicht wieder einfrieren. Ohne eigene Regel gilt morgen als letzter Tag.</Note>}
      {view === 'move' && <PlaceGrid places={(meta?.locations ?? []).filter((l) => l.id !== lot.location_id)} value={place} onChange={setPlace} />}
      {view === 'take' && foot('Verbrauchen', () => api.post<Operation>('/stock/take', { lines: [{ product_id: lot.product_id, lot_id: lot.id, quantity: amount, unit }] }), `${qty(amount, unit)} ${lot.product_name} verbraucht`, tooMuch || amount <= 0)}
      {view === 'waste' && foot('Entsorgen', () => api.post<Operation>('/stock/take', { kind: 'waste', reason, lines: [{ product_id: lot.product_id, lot_id: lot.id, quantity: amount, unit }] }), `${qty(amount, unit)} ${lot.product_name} entsorgt`, tooMuch || amount <= 0)}
      {view === 'count' && foot('Übernehmen', () => api.post<Operation>('/stock/count', { reason, lines: [{ lot_id: lot.id, counted: amount }] }), 'Menge korrigiert', amount === lot.quantity)}
      {view === 'open' && foot('Öffnen', () => api.post<Operation>('/stock/state', { ...state, state: 'open', on, location_id: null }), `${lot.product_name} geöffnet`, tooMuch || amount <= 0)}
      {view === 'freeze' && foot('Einfrieren', () => api.post<Operation>('/stock/state', { ...state, state: 'freeze', on }), `${lot.product_name} eingefroren`, tooMuch || amount <= 0)}
      {view === 'thaw' && foot('Auftauen', () => api.post<Operation>('/stock/state', { ...state, state: 'thaw', on }), `${lot.product_name} aufgetaut`, tooMuch || amount <= 0)}
      {view === 'move' && foot('Umlagern', () => api.post<Operation>('/stock/transfer', { lot_ids: [lot.id], location_id: place, quantity: partial }), `${lot.product_name} umgelagert`, !place || tooMuch || amount <= 0)}
    </div>
  )
}

export function PlaceGrid({ places, value, onChange }: { places: Location[]; value: string | null; onChange: (id: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Neuer Lagerort" className="grid grid-cols-2 gap-2">
      {places.map((l) => <button key={l.id} type="button" role="radio" aria-checked={value === l.id} onClick={() => onChange(l.id)} className={cn('min-h-12 rounded-field border px-3.5 py-2 text-left font-semibold', value === l.id ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line hover:border-line-strong')}>{l.name}</button>)}
    </div>
  )
}

function LotEdit({ lot, head, foot }: { lot: Lot; head: ReactNode; foot: (label: string, work: () => Promise<unknown>, text: string, disabled?: boolean) => ReactNode }) {
  const [v, setV] = useState({ date_type: lot.date_type, printed_on: lot.printed_on, purchased_on: lot.purchased_on, produced_on: lot.produced_on, unit_price: lot.unit_price, lot_number: lot.lot_number ?? '', note: lot.note })
  const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => (x === '' ? null : x) !== ((lot as unknown as Record<string, unknown>)[k] === '' ? null : (lot as unknown as Record<string, unknown>)[k])))
  return (
    <div className="space-y-5">
      {head}
      {lot.kind === 'food' && <Segmented className="w-full" label="Art des Datums" value={v.date_type} onChange={(date_type) => setV({ ...v, date_type })} options={[{ value: 'best_before', label: 'MHD' }, { value: 'use_by', label: 'Verbrauchsdatum' }, { value: 'none', label: 'Ohne' }]} />}
      {v.date_type !== 'none' && <Field label={dateLabel(v.date_type)}>{(p) => <div className="flex gap-2.5"><div className="min-w-0 flex-1"><DateInput {...p} value={v.printed_on} onChange={(printed_on) => setV({ ...v, printed_on })} /></div><DateScanButton onDate={(d, kind) => setV((x) => ({ ...x, printed_on: d, ...(kind !== 'unknown' ? { date_type: kind } : {}) }))} /></div>}</Field>}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Gekauft am">{(p) => <DateInput {...p} value={v.purchased_on} onChange={(purchased_on) => setV({ ...v, purchased_on })} max={today()} />}</Field>
        <Field label="Hergestellt am">{(p) => <DateInput {...p} value={v.produced_on} onChange={(produced_on) => setV({ ...v, produced_on })} max={today()} />}</Field>
        <Field label={`Preis je ${unitName(lot.unit)}`}>{(p) => <NumberInput {...p} value={v.unit_price} onChange={(unit_price) => setV({ ...v, unit_price })} />}</Field>
        <Field label="Chargennummer">{(p) => <Input {...p} value={v.lot_number} onChange={(e) => setV({ ...v, lot_number: e.target.value })} />}</Field>
      </div>
      <Field label="Notiz">{(p) => <Textarea {...p} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
      {foot('Speichern', () => api.patch<Operation>(`/stock/lots/${lot.id}`, changed), 'Angaben gespeichert', Object.keys(changed).length === 0)}
    </div>
  )
}

export function LotRow({ lot, showProduct = true, action }: { lot: Lot; showProduct?: boolean; action?: ReactNode }) {
  const stock = useStock()
  return (
    <div className="relative flex items-center gap-3 px-4 py-3">
      {showProduct && <Thumb image={lot.product_image_id} icon={lot.category_icon} />}
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => stock.lot(lot.id)} className="block max-w-full truncate text-left font-semibold after:absolute after:inset-0">{showProduct ? lot.product_name : qty(lot.quantity, lot.unit)}</button>
        <p className="num truncate text-sm text-muted">{[showProduct ? qty(lot.quantity, lot.unit) : null, lot.location ?? 'Ohne Lagerort', lot.number].filter(Boolean).join(' · ')}</p>
        {lot.expires_on ? <p className={cn('num mt-0.5 text-sm font-semibold sm:hidden', STATUS_TEXT[lot.expiry_status])}>{expiryText(lot.expires_on, lot.expiry_status, lot.date_type, lot.expires_basis)}</p> : lot.frozen && <p className="mt-0.5 text-sm font-semibold text-frozen sm:hidden">Eingefroren</p>}
        <FreshBand expires={lot.expires_on} status={lot.expiry_status} frozen={lot.frozen} className="mt-2 max-w-64" />
      </div>
      <div className="hidden shrink-0 flex-col items-end gap-1.5 sm:flex"><ExpiryBadge expires={lot.expires_on} status={lot.expiry_status} type={lot.date_type} basis={lot.expires_basis} frozen={lot.frozen} />{!showProduct && <span className="num text-sm text-muted">{lotDate(lot)}</span>}</div>
      {action && <div className="relative z-1">{action}</div>}
    </div>
  )
}
