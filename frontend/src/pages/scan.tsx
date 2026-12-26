import { ArrowRight, ArrowRightLeft, Check, ClipboardCheck, Link2, PackageMinus, PackagePlus, Printer, Repeat, Search, SearchX, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { showError, undo, useAction, useApi, useMeta, useSession } from '@/lib/data'
import { plural, qty } from '@/lib/format'
import type { Lot, Operation, Product, ProductDetail, ScanResult } from '@/lib/types'
import { Button, Card, Empty, Field, IconButton, Note, Rows, Stepper, SwitchRow } from '@/ui/kit'
import { Modal, useDesktop } from '@/ui/modal'
import { LocationSelect, lotDate, Thumb } from '@/components/domain'
import { ProductPicker } from '@/components/picker'
import { ProductForm, type Saved } from '@/components/product-form'
import { beep, Scanner } from '@/components/scanner'
import { Page } from '@/components/shell'
import { useStock } from '@/components/stock'

type Mode = 'wareneingang' | 'verbrauch' | 'inventur' | 'umlagern' | 'suchen' | 'etikett'
const MODES: { key: Mode; label: string; icon: typeof Search; hint: string; write?: boolean }[] = [
  { key: 'suchen', label: 'Suchen', icon: Search, hint: 'Zeigt, was hinter dem Code steckt.' },
  { key: 'wareneingang', label: 'Einbuchen', icon: PackagePlus, hint: 'Jeder Scan legt Ware in den Bestand.', write: true },
  { key: 'verbrauch', label: 'Verbrauchen', icon: PackageMinus, hint: 'Entnimmt zuerst, was am ehesten abläuft.', write: true },
  { key: 'umlagern', label: 'Umlagern', icon: ArrowRightLeft, hint: 'Ziel wählen, dann Ware scannen.', write: true },
  { key: 'inventur', label: 'Inventur', icon: ClipboardCheck, hint: 'Ort wählen, alles scannen, Abweichungen buchen.', write: true },
  { key: 'etikett', label: 'Etikett', icon: Printer, hint: 'Druckt das Etikett zum gescannten Bestand noch einmal.' },
]
interface Entry { key: number; product: { id: string; name: string; image_id: string | null; category_icon: string | null }; text: string; operation: string | null; lot?: string; noDate?: boolean; undone?: boolean }
let counter = 0

export function Scan() {
  const [params, setParams] = useSearchParams()
  const { canWrite, on } = useSession()
  const desktop = useDesktop()
  const navigate = useNavigate()
  const stock = useStock()
  const wanted = params.get('modus') as Mode | null
  const modes = MODES.filter((m) => (canWrite || !m.write) && (m.key !== 'etikett' || on('labels')))
  const mode = modes.find((m) => m.key === wanted)?.key ?? (canWrite ? 'wareneingang' : 'suchen')
  const [series, setSeries] = useState(false)
  const [place, setPlace] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [unknown, setUnknown] = useState<Extract<ScanResult, { type: 'unknown' }> | null>(null)
  const [log, setLog] = useState<Entry[]>([])
  const count = useRef<(r: ScanResult) => void>(() => {})
  const note = (e: Omit<Entry, 'key'>) => setLog((l) => [{ ...e, key: ++counter }, ...l].slice(0, 100))

  const handle = async (r: ScanResult) => {
    if (r.type === 'unknown') {
      beep(false)
      return setUnknown(r)
    }
    if (r.type === 'item') return void navigate(`/gegenstaende/${r.item_id}`)
    if (mode === 'inventur') return count.current(r)
    const { product } = r
    const amount = r.type === 'product' ? (r.variant?.amount ?? (r.product.unit === 'kg' ? r.hints.weight_kg : null) ?? 1) : 1
    const lot = r.type === 'lot' ? r.lot : undefined
    if (mode === 'suchen') return lot ? stock.lot(lot.id) : void navigate(`/inventar/${product!.id}`)
    if (mode === 'etikett') {
      const ids = lot ? [lot.id] : r.type === 'product' ? r.lots.map((l) => l.id) : []
      return ids.length ? stock.labels({ lots: ids }) : void toast(`${product?.name ?? 'Das Produkt'} ist nicht auf Lager, es gibt nichts zu drucken.`)
    }
    if (!product && !lot) return
    const face = product ?? { id: lot!.product_id, name: lot!.product_name, image_id: lot!.product_image_id, category_icon: lot!.category_icon }
    if (mode === 'wareneingang') {
      if (!product) return void toast('Dieses Produkt ist archiviert.')
      const hints = r.type === 'product' ? r.hints : {}
      const plain = product.tracking === 'quantity' || product.tracking === 'lot'
      if (!series || !plain) return stock.intake(product, { hints, quantity: amount, done: (op) => note({ product: face, text: `${qty(amount, product.unit)} eingebucht`, operation: op.operation_id, lot: op.lots[0]?.id }) })
      const op = await api.post<Operation>('/stock/intake', { product_id: product.id, quantity: amount, location_id: place ?? product.default_location_id ?? product.locations[0]?.id ?? null, printed_on: hints.printed_on ?? null, date_type: hints.date_type ?? product.date_type, lot_number: hints.lot_number ?? null, produced_on: hints.produced_on ?? null })
      return note({ product: face, text: `${qty(amount, product.unit)} eingebucht`, operation: op.operation_id, lot: op.lots[0]?.id, noDate: product.kind === 'food' && product.date_type !== 'none' && !hints.printed_on })
    }
    const lots = r.type === 'product' ? r.lots : [lot!]
    if (mode === 'verbrauch') {
      if (!lots.some((l) => l.quantity > 0)) return void (beep(false), toast(`${face.name} ist nicht mehr auf Lager.`))
      if (lots.every((l) => l.expiry_status === 'unsafe')) return stock.lot(lots[0]!.id)
      if (!series) return lot ? stock.lot(lot.id, 'take') : stock.take(product!)
      const op = await api.post<Operation>('/stock/take', { lines: [{ product_id: face.id, quantity: amount, lot_id: lot?.id ?? null }] })
      return note({ product: face, text: `${qty(amount, product?.unit ?? lot!.unit)} verbraucht`, operation: op.operation_id })
    }
    // Umlagern
    if (!place) return void toast('Wähle zuerst das Ziel.')
    const from = lots.find((l) => l.quantity > 0 && l.location_id !== place)
    if (!from) return void (beep(false), toast(`${face.name} liegt bereits dort oder ist nicht auf Lager.`))
    const move = lot ? from.quantity : Math.min(1, from.quantity)
    const op = await api.post<Operation>('/stock/transfer', { lot_ids: [from.id], location_id: place, quantity: lot ? null : move })
    note({ product: face, text: `${qty(move, from.unit)} umgelagert`, operation: op.operation_id, lot: from.id })
  }
  const scan = async (code: string) => {
    if (code.length > 600) return
    setBusy(true)
    try {
      await handle(await api.post<ScanResult>('/scan', { code }))
    } catch (error) {
      beep(false)
      if (error instanceof ApiError && error.offline) toast.error('Ohne Verbindung lassen sich Codes nicht nachschlagen.')
      else showError(error)
    } finally {
      setBusy(false)
    }
  }
  const linked = params.get('code')
  useEffect(() => {
    if (!linked) return
    setParams((p) => (p.delete('code'), p), { replace: true })
    void scan(linked)
  }, [linked]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = MODES.find((m) => m.key === mode)!
  const serial = mode === 'wareneingang' || mode === 'verbrauch'
  return (
    <Page title="Scannen" bare={!desktop} width="max-w-6xl">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-8 lg:pt-2">
        <div className="lg:sticky lg:top-20 lg:self-start">
          <div role="tablist" aria-label="Was soll der Scan tun?" className="rail gap-1.5 px-4 pb-3 lg:px-0">
            {modes.map((m) => <button key={m.key} type="button" role="tab" aria-selected={mode === m.key} onClick={() => setParams((p) => (p.set('modus', m.key), p), { replace: true })} className={cn('inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 font-semibold transition-colors', mode === m.key ? 'bg-accent text-on-accent' : 'bg-sunken text-muted hover:text-ink')}><m.icon className="size-4.5" aria-hidden />{m.label}</button>)}
          </div>
          <Scanner onCode={(c) => void scan(c)} paused={busy || Boolean(unknown)} className="h-[min(46dvh,26rem)] lg:h-[27rem] lg:rounded-card" overlay={<p className="bg-gradient-to-b from-black/65 to-transparent px-4 pt-3 pb-8 text-center text-sm font-medium" role="status">{busy ? 'Wird nachgeschlagen …' : current.hint}</p>} />
        </div>
        <div className="space-y-5 px-4 pt-4 lg:px-0 lg:pt-0">
          {serial && <Card className="px-4 py-1"><SwitchRow title={<span className="inline-flex items-center gap-2"><Repeat className="size-4.5 text-muted" aria-hidden />Serienscan</span>} hint={mode === 'verbrauch' ? 'Jeder Scan verbraucht sofort eine Einheit.' : 'Jeder Scan bucht sofort eine Einheit ein.'} checked={series} onCheckedChange={setSeries} /></Card>}
          {(mode === 'umlagern' || mode === 'inventur' || (mode === 'wareneingang' && series)) && <Field label={mode === 'umlagern' ? 'Ziel' : mode === 'inventur' ? 'Lagerort, der gezählt wird' : 'Lagerort'}>{(p) => <LocationSelect {...p} value={place} onChange={setPlace} empty={mode === 'wareneingang' ? 'Üblicher Ort des Produkts' : 'Bitte wählen'} />}</Field>}
          {mode === 'inventur' ? (place ? <Count key={place} place={place} bind={(f) => { count.current = f }} /> : <Note icon={ClipboardCheck}>Wähle einen Lagerort. Danach zählt jeder Scan eine Einheit.</Note>) : <Log entries={log} setLog={setLog} />}
        </div>
      </div>
      {unknown && <Unknown result={unknown} mode={mode} onClose={() => setUnknown(null)} onProduct={(p, saved) => {
        setUnknown(null)
        const done = (op: Operation) => note({ product: p, text: `${qty(saved?.quantity ?? op.lots[0]?.quantity ?? 1, p.unit)} eingebucht`, operation: op.operation_id, lot: op.lots[0]?.id })
        if (saved?.booked) return done(saved.booked)
        if (saved) return void (saved.quantity && stock.intake(p, { quantity: saved.quantity, hints: saved.hints, done }))
        if (mode === 'wareneingang' || !p.quantity) stock.intake(p, { hints: unknown.hints })
        else void scan(unknown.code)
      }} />}
    </Page>
  )
}

function Log({ entries, setLog }: { entries: Entry[]; setLog: (f: (l: Entry[]) => Entry[]) => void }) {
  const stock = useStock()
  if (!entries.length) return <p className="text-muted lg:pt-1">Was du scannst, erscheint hier. Handscanner und Tastatur funktionieren auf dieser Seite ebenfalls.</p>
  const open = entries.filter((e) => !e.undone).length
  return (
    <section aria-label="Gerade gescannt">
      <h2 className="mb-2.5 text-lg font-bold">{plural(open, 'Buchung', 'Buchungen')}</h2>
      <Card className="divide-y divide-line">
        {entries.map((e) => (
          <div key={e.key} className={cn('rise flex items-center gap-3 px-3.5 py-2.5', e.undone && 'opacity-50')}>
            <Thumb image={e.product.image_id} icon={e.product.category_icon} className="size-11" />
            <div className="min-w-0 flex-1"><Link to={`/inventar/${e.product.id}`} className={cn('block truncate font-semibold', e.undone && 'line-through')}>{e.product.name}</Link><p className="text-sm text-muted">{e.text}</p></div>
            {e.noDate && !e.undone && e.lot && <Button size="sm" variant="soft" onClick={() => { stock.lot(e.lot!, 'edit'); setLog((l) => l.map((x) => (x.key === e.key ? { ...x, noDate: false } : x))) }}>MHD</Button>}
            {e.operation && !e.undone && <Button size="sm" variant="quiet" className="-mr-1.5" onClick={() => void undo(e.operation!).then(() => setLog((l) => l.map((x) => (x.key === e.key ? { ...x, undone: true } : x))))}>Rückgängig</Button>}
          </div>
        ))}
      </Card>
    </section>
  )
}

/** Inventur: gezählt wird je Charge, gebucht werden nur Abweichungen. */
function Count({ place, bind }: { place: string; bind: (f: (r: ScanResult) => void) => void }) {
  const { data: meta } = useMeta()
  const { data: lots, error } = useApi<Lot[]>('/stock/lots', ['stock'], { location_id: place, limit: 500 })
  const [counted, setCounted] = useState<Record<string, number>>({})
  const [missing, setMissing] = useState(false)
  const { busy, run } = useAction()
  const list = useMemo(() => [...(lots ?? [])].sort((a, b) => a.product_name.localeCompare(b.product_name, 'de')), [lots])
  const add = (r: ScanResult) => {
    const hits = r.type === 'lot' ? list.filter((l) => l.id === r.lot_id) : r.type === 'product' ? list.filter((l) => l.product_id === r.product.id) : []
    if (!hits.length) {
      beep(false)
      const name = r.type === 'lot' ? r.lot.product_name : r.type === 'product' ? r.product.name : ''
      return void toast(`${name} ist hier nicht verzeichnet. Buche es ein oder lagere es um.`)
    }
    const amount = r.type === 'product' ? (r.variant?.amount ?? 1) : hits[0]!.number ? hits[0]!.quantity : 1
    setCounted((c) => {
      const lot = hits.find((l) => (c[l.id] ?? 0) < l.quantity) ?? hits.at(-1)!
      return { ...c, [lot.id]: Math.round(((c[lot.id] ?? 0) + amount) * 1000) / 1000 }
    })
  }
  useEffect(() => { bind(add); return () => bind(() => {}) }) // immer die aktuelle Liste verwenden
  if (error) return <Note tone="expired">{error.message}</Note>
  if (!lots) return <Rows n={4} />
  if (!lots.length) return <Empty icon={ClipboardCheck} title="Hier liegt laut Bestand nichts">Ware, die du hier findest, buchst du im Modus „Einbuchen“ ein.</Empty>
  const lines = list.filter((l) => l.id in counted || missing).map((l) => ({ lot_id: l.id, counted: counted[l.id] ?? 0, before: l.quantity }))
  const diff = lines.filter((l) => l.counted !== l.before)
  const done = Object.keys(counted).length
  return (
    <section>
      <div className="mb-2.5 flex items-baseline justify-between"><h2 className="text-lg font-bold">{done} von {list.length} gezählt</h2>{done > 0 && <Button size="sm" variant="quiet" className="-mr-2" onClick={() => setCounted({})}>Neu beginnen</Button>}</div>
      <Card className="divide-y divide-line">
        {list.map((l) => {
          const n = counted[l.id]
          return (
            <div key={l.id} className="px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <Thumb image={l.product_image_id} icon={l.category_icon} className="size-11" />
                <div className="min-w-0 flex-1"><p className="truncate font-semibold">{l.product_name}</p><p className="num truncate text-sm text-muted">Soll {qty(l.quantity, l.unit)} · {l.number ?? lotDate(l)}</p></div>
                {n === undefined ? <IconButton icon={Check} label={`${l.product_name} stimmt`} onClick={() => setCounted((c) => ({ ...c, [l.id]: l.quantity }))} /> : n === l.quantity ? <span className="grid size-9 place-items-center rounded-full bg-fresh-soft text-fresh"><Check className="size-5" aria-label="Stimmt" /></span> : <TriangleAlert className="size-5 text-soon" aria-label="Abweichung" />}
              </div>
              {n !== undefined && <Stepper className="mt-2" label={`${l.product_name} gezählt`} value={n} unit={l.unit} onChange={(v) => setCounted((c) => ({ ...c, [l.id]: v }))} />}
            </div>
          )
        })}
      </Card>
      {done > 0 && (
        <div className="mt-4 space-y-3">
          {done < list.length && <SwitchRow title="Nicht Gezähltes fehlt" hint={`Setzt ${plural(list.length - done, 'Eintrag', 'Einträge')} auf null.`} checked={missing} onCheckedChange={setMissing} />}
          <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void run(() => api.post<Operation>('/stock/count', { reason: `Inventur ${meta?.locations.find((l) => l.id === place)?.name ?? ''}`.trim(), lines: lines.map(({ lot_id, counted: c }) => ({ lot_id, counted: c })) }), diff.length ? `Inventur gebucht, ${plural(diff.length, 'Abweichung', 'Abweichungen')}` : 'Alles stimmt').then((ok) => ok && (setCounted({}), setMissing(false)))}>{diff.length ? `${plural(diff.length, 'Abweichung', 'Abweichungen')} buchen` : 'Ohne Abweichung abschließen'}</Button>
        </div>
      )}
    </section>
  )
}

function Unknown({ result, mode, onClose, onProduct }: { result: Extract<ScanResult, { type: 'unknown' }>; mode: Mode; onClose: () => void; onProduct: (p: Product, saved?: Saved) => void }) {
  const { canWrite } = useSession()
  const [step, setStep] = useState<'ask' | 'new' | 'link'>(result.external && mode === 'wareneingang' ? 'new' : 'ask')
  const { run } = useAction()
  if (step === 'new') return <ProductForm code={result.code} external={result.external} hints={result.hints} onClose={onClose} onSaved={onProduct} />
  if (step === 'link') return <ProductPicker open onClose={onClose} title="Zu welchem Produkt gehört der Code?" onPick={(p) => void run(() => api.post<ProductDetail>(`/products/${p.id}/barcodes`, { code: result.code }), `Code gehört jetzt zu ${p.name}`).then((ok) => ok && onProduct(p))} />
  return (
    <Modal open onClose={onClose} title={result.external?.name ?? 'Noch nicht bekannt'} description={result.external ? [result.external.brand, result.external.source_label].filter(Boolean).join(' · ') : result.code}>
      {result.external?.image_url && <Thumb src={result.external.image_url} className="mb-4 h-32 w-full rounded-card" />}
      {!result.external && <p className="mb-4 text-muted">{!result.is_gtin ? 'Dieser Code steht in keiner Produktdatenbank.' : result.unavailable.length ? 'Die Produktdatenbank antwortet gerade nicht. Du kannst das Produkt trotzdem anlegen und die Daten später ergänzen.' : 'Auch die offene Produktdatenbank kennt diesen Code nicht.'}</p>}
      {canWrite ? <div className="space-y-2.5"><Button variant="primary" size="lg" className="w-full" onClick={() => setStep('new')}>Als neues Produkt anlegen<ArrowRight className="size-5" aria-hidden /></Button><Button size="lg" icon={Link2} className="w-full" onClick={() => setStep('link')}>Vorhandenem Produkt zuordnen</Button></div> : <Note>Nur Mitglieder mit Schreibrecht können Produkte anlegen.</Note>}
    </Modal>
  )
}

/** Ziel der QR-Codes auf Inventra-Etiketten. */
export function Resolve() {
  const { code = '' } = useParams()
  const navigate = useNavigate()
  const [fault, setFault] = useState<string | null>(null)
  useEffect(() => {
    void api.post<ScanResult>('/scan', { code, external: false }).then((r) => {
      if (r.type === 'item') return navigate(`/gegenstaende/${r.item_id}`, { replace: true })
      if (r.type === 'lot') return navigate(`/inventar/${r.product_id}?lot=${r.lot_id}`, { replace: true })
      if (r.type === 'product') return navigate(`/inventar/${r.product.id}`, { replace: true })
      setFault('Zu diesem Etikett gibt es in deinem Haushalt keinen Eintrag.')
    }).catch((e: ApiError) => setFault(e.message))
  }, [code]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Page title="Etikett">{fault ? <Empty icon={SearchX} title="Nicht gefunden" action={<Button asChild><Link to="/scan">Zum Scanner</Link></Button>}>{fault}</Empty> : <Rows n={3} />}</Page>
}
