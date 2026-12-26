import { ArrowRight, CalendarDays, MapPin, Package, Plus, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useMeta, useSession } from '@/lib/data'
import { day, money, num, plural, qty, today, unitName } from '@/lib/format'
import type { DateType, Day, Product } from '@/lib/types'
import { Badge, Button, Card, Field, Input, Note, NumberInput, Segmented, Select, Stepper } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { CategorySelect, dateLabel, DateInput, LocationSelect, Thumb } from './domain'
import { DateScanButton } from './photo'
import { ProductField, ProductPicker } from './picker'
import { useStock } from './stock'

export interface EditLine {
  key: string; kind: 'product' | 'deposit' | 'discount' | 'other'; text: string; name: string; product_id: string | null; image_id?: string | null; icon?: string | null
  fresh?: { kind: 'food' | 'household'; category_id: string | null; content_amount?: number | null; content_unit?: string | null; brand?: string | null; image_id?: string | null }
  barcode?: string | null; quantity: number; unit: string; total: number | null; location_id: string | null; printed_on: Day | null; date_type: DateType; skip?: boolean; unsure?: string | null
  alternatives?: { product_id: string; name: string }[]
}
export interface Draft { supplier: string; purchased_on: Day | null; total: number | null; note: string; lines: EditLine[] }
let serial = 0
export const lineKey = () => `l${++serial}`
export const lineFrom = (p: Product, quantity = 1): EditLine => ({ key: lineKey(), kind: 'product', text: p.name, name: p.name, product_id: p.id, image_id: p.image_id, icon: p.category_icon, quantity, unit: p.unit, total: null, location_id: p.default_location_id ?? p.locations[0]?.id ?? null, printed_on: null, date_type: p.date_type })
const KINDS = { product: 'Ware', deposit: 'Pfand', discount: 'Rabatt', other: 'Sonstiges' }

/** Gemeinsame Prüfansicht für Einkauf, Kassenzettel und Fotoerkennung: sehen, korrigieren, dann alles in einem Schritt buchen. */
export function PurchaseEditor({ draft, onChange, receiptId, onBooked, allowAdd = true }: { draft: Draft; onChange: (d: Draft) => void; receiptId?: string; onBooked?: () => void; allowAdd?: boolean }) {
  const { data: meta } = useMeta()
  const { on } = useSession()
  const navigate = useNavigate()
  const stock = useStock()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const lines = draft.lines
  const active = lines.filter((l) => !l.skip)
  const goods = active.filter((l) => l.kind === 'product')
  const sum = Math.round(active.reduce((s, l) => s + (l.total ?? 0), 0) * 100) / 100
  const unassigned = goods.filter((l) => !l.product_id && !l.fresh)
  const set = (key: string, patch: Partial<EditLine>) => onChange({ ...draft, lines: lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })
  const gap = draft.total !== null && active.some((l) => l.total !== null) ? Math.round((draft.total - sum) * 100) / 100 : 0
  const book = async () => {
    if (Math.abs(gap) >= 0.01 && !(await confirm({ title: `${money(Math.abs(gap))} Differenz`, text: `Die Positionen ergeben ${money(sum)}, als Summe ist ${money(draft.total)} eingetragen. Trotzdem buchen?`, action: 'Trotzdem buchen' }))) return
    const done = await run(() => api.post<{ id: string; lot_ids: string[] }>('/purchases', {
      supplier: draft.supplier || null, purchased_on: draft.purchased_on, total: draft.total, note: draft.note, receipt_id: receiptId ?? null,
      lines: active.map((l) => ({
        kind: l.kind, text: l.text || l.name, quantity: l.quantity, unit: l.unit, total: l.total, barcode: l.barcode ?? null,
        ...(l.kind === 'product' ? { product_id: l.product_id, location_id: l.location_id, printed_on: l.date_type === 'none' ? null : l.printed_on, date_type: l.date_type } : {}),
        ...(l.kind === 'product' && !l.product_id && l.fresh ? { new_product: { ...l.fresh, name: l.name, unit: l.unit, default_location_id: l.location_id, date_type: l.date_type } } : {}),
      })),
    }), `${plural(goods.length, 'Produkt', 'Produkte')} eingebucht`, (e: ApiError) => e.code === 'receipt_duplicate' && (void confirm({ title: 'Schon eingebucht', text: e.message, action: 'Verstanden' }), true))
    if (!done) return
    onBooked?.()
    void navigate(`/wareneingang/einkauf/${done.id}`, { replace: true })
    if (on('labels') && done.lot_ids.length && (await confirm({ title: 'Etiketten drucken?', text: `Für ${plural(done.lot_ids.length, 'neuen Bestand', 'neue Bestände')} aus diesem Einkauf.`, action: 'Etiketten' }))) stock.labels({ lots: done.lot_ids })
  }
  const line = lines.find((l) => l.key === open)
  return (
    <div className="space-y-6">
      <Card className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-[1fr_12rem_10rem]">
        <Field label="Händler" className="col-span-2 sm:col-span-1">{(p) => <><Input {...p} list="kauf-haendler" placeholder="Wo gekauft?" value={draft.supplier} onChange={(e) => onChange({ ...draft, supplier: e.target.value })} /><datalist id="kauf-haendler">{meta?.suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></>}</Field>
        <Field label="Gekauft am">{(p) => <DateInput {...p} max={today()} value={draft.purchased_on} onChange={(purchased_on) => onChange({ ...draft, purchased_on })} />}</Field>
        <Field label="Summe">{(p) => <NumberInput {...p} placeholder={sum ? num(sum) : '0,00'} value={draft.total} onChange={(total) => onChange({ ...draft, total })} />}</Field>
      </Card>
      <section>
        <div className="mb-2.5 flex items-center justify-between"><h2 className="text-lg font-bold">{plural(goods.length, 'Produkt', 'Produkte')}</h2>{allowAdd && lines.length > 0 && <Button size="sm" variant="soft" icon={Plus} onClick={() => setAdding(true)}>Hinzufügen</Button>}</div>
        {lines.length > 0 ? (
          <Card className="divide-y divide-line">
            {lines.map((l) => (
              <div key={l.key} className={cn('relative flex items-center gap-3 px-3.5 py-3', l.skip && 'opacity-50')}>
                {l.kind === 'product' ? <Thumb image={l.image_id} icon={l.icon} /> : <span className="grid size-12 shrink-0 place-items-center text-sm font-semibold text-faint">{KINDS[l.kind].slice(0, 5)}</span>}
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => setOpen(l.key)} className={cn('block max-w-full truncate text-left font-semibold after:absolute after:inset-0', l.skip && 'line-through')}>{l.name || l.text}</button>
                  {l.kind === 'product' ? (
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted">
                      <span className="num">{qty(l.quantity, l.unit)}</span>
                      <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden />{meta?.locations.find((x) => x.id === l.location_id)?.name ?? 'Kein Ort'}</span>
                      {l.date_type !== 'none' && <span className={cn('num inline-flex items-center gap-1', !l.printed_on && 'text-faint')}><CalendarDays className="size-3.5" aria-hidden />{l.printed_on ? day(l.printed_on) : 'kein Datum'}</span>}
                    </p>
                  ) : <p className="text-sm text-muted">{KINDS[l.kind]}</p>}
                  {!l.skip && l.kind === 'product' && (!l.product_id || l.unsure) && <div className="mt-1.5 flex flex-wrap gap-1.5">{!l.product_id && <Badge tone={l.fresh ? 'accent' : 'soon'} icon={l.fresh ? Plus : TriangleAlert}>{l.fresh ? 'Wird neu angelegt' : 'Produkt wählen'}</Badge>}{l.unsure && <Badge tone="soon" icon={TriangleAlert}>{l.unsure}</Badge>}</div>}
                </div>
                <span className="num shrink-0 font-semibold">{l.total !== null ? money(l.total) : ''}</span>
                <button type="button" aria-label={l.skip ? `${l.name} wieder aufnehmen` : `${l.name} weglassen`} onClick={() => (allowAdd && !receiptId && !l.skip ? onChange({ ...draft, lines: lines.filter((x) => x !== l) }) : set(l.key, { skip: !l.skip }))} className="relative z-1 -mr-1.5 grid size-10 place-items-center rounded-full text-faint hover:bg-sunken hover:text-ink">{l.skip ? <Undo2 className="size-4.5" aria-hidden /> : <Trash2 className="size-4.5" aria-hidden />}</button>
              </div>
            ))}
          </Card>
        ) : allowAdd && <button type="button" onClick={() => setAdding(true)} className="flex w-full flex-col items-center gap-2 rounded-card border-2 border-dashed border-line-strong/60 px-4 py-10 text-muted hover:border-accent hover:text-accent-strong"><Package className="size-8" strokeWidth={1.6} aria-hidden /><span className="font-semibold">Erstes Produkt hinzufügen</span></button>}
      </section>
      {active.length > 0 && (
        <div className="space-y-3">
          <dl className="num flex items-baseline justify-between px-1 text-lg"><dt className="font-semibold">Summe der Positionen</dt><dd className="font-bold">{money(sum)}</dd></dl>
          {Math.abs(gap) >= 0.01 && <Note tone="soon" icon={TriangleAlert}>Zur eingetragenen Summe fehlen {money(gap)}.</Note>}
          {unassigned.length > 0 && <Note tone="soon" icon={TriangleAlert} title={plural(unassigned.length, 'Position ist noch offen', 'Positionen sind noch offen')}>Ordne ein Produkt zu, lege es neu an oder lass die Position weg.</Note>}
          <Button variant="primary" size="lg" className="w-full" busy={busy} disabled={!goods.length || unassigned.length > 0} onClick={() => void book()}>Alles einbuchen<ArrowRight className="size-5" aria-hidden /></Button>
          <p className="text-center text-sm text-muted">Gebucht wird alles oder nichts. Der Einkauf lässt sich danach vollständig stornieren.</p>
        </div>
      )}
      {line && <LineSheet line={line} set={(patch) => set(line.key, patch)} onClose={() => setOpen(null)} next={() => { const i = active.findIndex((l) => l.key === line.key); setOpen(active[i + 1]?.key ?? null) }} last={active.at(-1)?.key === line.key} />}
      {adding && <ProductPicker open title="Was hast du gekauft?" onClose={() => setAdding(false)}
        onPick={(p) => { const l = lineFrom(p); onChange({ ...draft, lines: [...lines, l] }); setAdding(false); setOpen(l.key) }}
        onCreate={(name) => { const l: EditLine = { key: lineKey(), kind: 'product', text: name, name, product_id: null, fresh: { kind: 'food', category_id: null }, quantity: 1, unit: 'Stk', total: null, location_id: null, printed_on: null, date_type: 'best_before' }; onChange({ ...draft, lines: [...lines, l] }); setAdding(false); setOpen(l.key) }} />}
    </div>
  )
}

function LineSheet({ line: l, set, onClose, next, last }: { line: EditLine; set: (p: Partial<EditLine>) => void; onClose: () => void; next: () => void; last: boolean }) {
  const pick = (p: Product) => set({ product_id: p.id, name: p.name, image_id: p.image_id, icon: p.category_icon, unit: p.unit, fresh: undefined, unsure: null, date_type: p.date_type, location_id: p.default_location_id ?? l.location_id })
  const create = (name: string) => set({ product_id: null, name, fresh: l.fresh ?? { kind: 'food', category_id: null }, image_id: l.fresh?.image_id ?? null, unsure: null })
  return (
    <Modal open onClose={onClose} title={l.kind === 'product' ? 'Position' : KINDS[l.kind]} description={l.text !== l.name && l.text ? `Auf dem Bon: ${l.text}` : undefined} footer={<><Button size="lg" onClick={onClose}>Fertig</Button>{!last && <Button size="lg" variant="primary" onClick={next}>Nächste</Button>}</>}>
      <div key={l.key} className="space-y-5">
        <Field label="Art">{(p) => <Select {...p} value={l.kind} onChange={(e) => set({ kind: e.target.value as EditLine['kind'] })}>{Object.entries(KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select>}</Field>
        {l.kind === 'product' && (
          <>
            <Field label="Produkt">{(p) => <ProductField {...p} value={l.product_id} name={l.product_id || l.fresh ? l.name : null} placeholder={l.name || 'Produkt wählen'} onPick={pick} onCreate={create} />}</Field>
            {!l.product_id && !l.fresh && <Button variant="soft" icon={Plus} onClick={() => create(l.name || l.text)}>„{l.name || l.text}“ neu anlegen</Button>}
            {l.alternatives && l.alternatives.filter((a) => a.product_id !== l.product_id).length > 0 && <div><p className="mb-1.5 text-sm font-semibold text-muted">Oder meintest du</p><div className="flex flex-wrap gap-2">{l.alternatives.filter((a) => a.product_id !== l.product_id).slice(0, 4).map((a) => <Button key={a.product_id} size="sm" onClick={() => void api.get<Product>(`/products/${a.product_id}`).then(pick)}>{a.name}</Button>)}</div></div>}
            {!l.product_id && l.fresh && (
              <div className="grid grid-cols-1 gap-4 rounded-field bg-sunken p-3.5 sm:grid-cols-2">
                <Field label="Name" className="sm:col-span-2">{(p) => <Input {...p} value={l.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
                <Field label="Art">{(p) => <Select {...p} value={l.fresh!.kind} onChange={(e) => set({ fresh: { ...l.fresh!, kind: e.target.value as 'food', category_id: null }, date_type: e.target.value === 'food' ? 'best_before' : 'none' })}><option value="food">Lebensmittel</option><option value="household">Haushalt</option></Select>}</Field>
                <Field label="Kategorie">{(p) => <CategorySelect {...p} kind={l.fresh!.kind} value={l.fresh!.category_id} onChange={(category_id) => set({ fresh: { ...l.fresh!, category_id } })} />}</Field>
              </div>
            )}
          </>
        )}
        <div className="flex flex-wrap items-end gap-4"><Stepper className="min-w-48 flex-1" value={l.quantity} unit={l.unit} min={0} step={l.unit === 'kg' || l.unit === 'l' ? 0.1 : 1} onChange={(quantity) => set({ quantity: quantity || 1 })} />
          <Field label={l.quantity === 1 ? 'Preis' : `Preis für ${num(l.quantity)} ${unitName(l.unit, l.quantity)}`} className="w-36">{(p) => <NumberInput {...p} placeholder="0,00" value={l.total} onChange={(total) => set({ total })} />}</Field></div>
        {l.kind === 'product' && (
          <>
            <Field label="Lagerort">{(p) => <LocationSelect {...p} value={l.location_id} onChange={(location_id) => set({ location_id })} />}</Field>
            <Segmented className="w-full" label="Art des Datums" value={l.date_type} onChange={(date_type) => set({ date_type })} options={[{ value: 'best_before', label: 'MHD' }, { value: 'use_by', label: 'Verbrauchsdatum' }, { value: 'none', label: 'Ohne' }]} />
            {l.date_type !== 'none' && <Field label={dateLabel(l.date_type)}>{(p) => <div className="flex gap-2.5"><div className="min-w-0 flex-1"><DateInput {...p} value={l.printed_on} onChange={(printed_on) => set({ printed_on })} quick={[{ label: '+3 Tage', days: 3 }, { label: '+1 Woche', days: 7 }, { label: '+1 Monat', days: 30 }, { label: '+1 Jahr', days: 365 }]} /></div><DateScanButton onDate={(d, kind) => set({ printed_on: d, ...(kind !== 'unknown' ? { date_type: kind } : {}) })} /></div>}</Field>}
          </>
        )}
      </div>
    </Modal>
  )
}
