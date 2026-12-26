import { ChevronDown, ImagePlus, Sparkles, Trash2, WandSparkles } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { useAction, useAi } from '@/lib/data'
import type { Day, External, Hints, Operation, Product, ProductDetail } from '@/lib/types'
import { plural, qty } from '@/lib/format'
import { Button, Field, IconButton, Input, Note, NumberInput, Segmented, Select, Stepper, SwitchRow, Textarea } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { CategorySelect, dateLabel, DateInput, LocationSelect, PhotoButton, Thumb, UnitSelect } from './domain'
import { LabelNotes, LabelValues, LabelPhoto, type LabelReading } from './nutrition'
import { DateScanButton } from './photo'
import { QUICK } from './stock'

type Values = Partial<Omit<ProductDetail, 'barcodes'>>
const TRACKING = [
  { value: 'quantity', label: 'Nach Menge', hint: 'Einfachste Art. Chargen mit eigenem Datum bleiben getrennt.' }, { value: 'lot', label: 'Nach Charge', hint: 'Für Waren mit Chargennummer.' },
  { value: 'unit', label: 'Jede Packung einzeln', hint: 'Jedes Stück bekommt eine Inventarnummer und ein Etikett.' }, { value: 'serial', label: 'Mit Seriennummer', hint: 'Beim Einbuchen ist je Stück eine Seriennummer nötig.' },
] as const

/** Was nach dem Speichern noch fehlt: `booked` ist die erledigte Buchung, sonst öffnet der Aufrufer mit `quantity` und `hints` das Einbuchen. */
export interface Saved { booked?: Operation; quantity: number; hints: Hints }

/** Anlegen und Bearbeiten eines Produkts. Pflicht ist nur der Name; Details bleiben eingeklappt. Beim Anlegen wird die erste Packung gleich mitgebucht. */
export function ProductForm({ product, initial, code, external, hints = {}, onClose, onSaved }: { product?: ProductDetail; initial?: Values; code?: string; external?: External | null; hints?: Hints; onClose: () => void; onSaved: (p: ProductDetail, saved: Saved) => void }) {
  const start: Values = product ?? {
    kind: 'food', unit: 'Stk', tracking: 'quantity', date_type: hints.date_type ?? 'best_before', min_stock: 0, name: external?.name ?? '', brand: external?.brand ?? '', content_amount: external?.content_amount ? Number(external.content_amount) : null, content_unit: external?.content_unit ?? null, ...initial,
  }
  const [v, setV] = useState<Values>(start)
  const [touched, setTouched] = useState<Set<string>>(new Set([...Object.keys(initial ?? {}), ...(hints.date_type ? ['date_type'] : [])]))
  const [codes, setCodes] = useState(code ?? '')
  const [more, setMore] = useState(Boolean(product))
  const [amount, setAmount] = useState(1)
  const [date, setDate] = useState<Day | null>(hints.printed_on ?? null)
  const [lotNumber, setLotNumber] = useState(hints.lot_number ?? '')
  const [label, setLabel] = useState<LabelReading | null>(null)
  const [suggested, setSuggested] = useState(false)
  const [fault, setFault] = useState<ApiError | null>(null)
  const ai = useAi()
  const { busy, run } = useAction()
  const draft = useAction()
  const set = (patch: Values) => {
    setV((x) => ({ ...x, ...patch }))
    setTouched((t) => new Set([...t, ...Object.keys(patch)]))
  }
  const kind = (k: 'food' | 'household') => set({ kind: k, category_id: null, ...(k === 'household' ? { date_type: 'none' } : { date_type: 'best_before' }) })
  const suggest = () => draft.run(async () => {
    const d = await api.post<Values>('/ai/product-draft', { text: [v.brand, v.name].filter(Boolean).join(' '), image_id: v.image_id ?? null })
    // Nur leere Felder füllen. Eigene Eingaben haben immer Vorrang.
    const open = Object.fromEntries(Object.entries(d).filter(([k, x]) => x !== null && x !== '' && (!touched.has(k) || !v[k as keyof Values]))) as Values
    if (v.name) delete open.name
    set(open)
    setMore(true)
    setSuggested(true)
  })
  /** Einzeln geführte Ware braucht Nummern oder Seriennummern, das erledigt das Einbuchen-Fenster. */
  const direct = v.tracking === 'quantity' || v.tracking === 'lot'
  const finish = async (p: ProductDetail) => {
    const pack: Hints = { ...hints, printed_on: p.date_type === 'none' ? undefined : (date ?? undefined), date_type: p.date_type, lot_number: lotNumber || undefined }
    if (product || !amount || !direct) return onSaved(p, { quantity: product ? 0 : amount, hints: pack })
    // Das Produkt gibt es jetzt. Scheitert nur die Buchung, geht es im Einbuchen-Fenster mit denselben Angaben weiter.
    const booked = await run(() => api.post<Operation>('/stock/intake', { product_id: p.id, quantity: amount, location_id: p.default_location_id, printed_on: pack.printed_on ?? null, date_type: p.date_type, lot_number: pack.lot_number ?? null, produced_on: hints.produced_on ?? null }), `${qty(amount, p.unit)} ${p.name} eingebucht`)
    onSaved(p, { booked: booked ?? undefined, quantity: amount, hints: pack })
  }
  const save = () => {
    setFault(null)
    void run(async () => {
      if (product) {
        const changed = Object.fromEntries([...touched].filter((k) => v[k as keyof Values] !== product[k as keyof ProductDetail]).map((k) => [k, v[k as keyof Values]]))
        return api.patch<ProductDetail>(`/products/${product.id}`, changed)
      }
      const body = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== null && x !== '' && (!external || touched.has(k))))
      if (label && v.kind === 'food') Object.assign(body, { nutrition: { ...external?.nutrition, ...label.values }, nutrition_from_label: Object.keys(label.values) })
      return api.post<ProductDetail>('/products', { ...body, name: v.name, ...(external ? { external_code: codes } : { barcodes: codes.trim() ? [codes.trim()] : [] }) })
    }, product ? 'Gespeichert' : undefined, (e) => (setFault(e), e.field !== undefined)).then((p) => { if (p) void finish(p) })
  }
  return (
    <Modal open onClose={onClose} title={product ? 'Produkt bearbeiten' : 'Neues Produkt'} footer={<Button variant="primary" size="lg" busy={busy} disabled={!v.name?.trim()} onClick={save}>{product ? 'Speichern' : amount ? 'Anlegen und einbuchen' : 'Nur anlegen'}</Button>}>
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <Thumb image={v.image_id} src={!v.image_id ? external?.image_url : null} className="size-20 rounded-2xl" />
          <div className="flex flex-wrap gap-2">
            <PhotoButton size="sm" icon={ImagePlus} onPhoto={(file) => void run(async () => set({ image_id: (await api.upload<{ id: string }>('/files?purpose=product', file)).id }))}>Bild</PhotoButton>
            {v.image_id && <IconButton size="sm" icon={Trash2} label="Bild entfernen" onClick={() => set({ image_id: null })} />}
            {ai.ready && <Button size="sm" variant="soft" icon={WandSparkles} busy={draft.busy} disabled={!v.name?.trim() && !v.image_id} onClick={() => void suggest()}>Ausfüllen lassen</Button>}
          </div>
        </div>
        {external && <Note>Daten von {external.source_label}. Sie stammen aus einer offenen Datenbank, bitte kurz prüfen.</Note>}
        {suggested && <Note tone="soon" icon={Sparkles}>Vorschläge der KI. Vor allem Haltbarkeiten sind Schätzwerte, das aufgedruckte Datum gilt immer.</Note>}
        {!product && <Segmented className="w-full" label="Art" value={v.kind ?? 'food'} onChange={kind} options={[{ value: 'food', label: 'Lebensmittel' }, { value: 'household', label: 'Haushalt' }]} />}
        <Field label="Name" error={fault?.field === 'name' ? fault.message : null}>{(p) => <Input {...p} autoFocus={!product && !v.name} value={v.name ?? ''} onChange={(e) => set({ name: e.target.value })} />}</Field>
        {!product && (
          <fieldset className="space-y-4 rounded-card bg-sunken/60 p-4"><legend className="sr-only">Diese Packung</legend>
            <h3 aria-hidden className="font-bold">Diese Packung</h3>
            {v.kind === 'food' && <>
              <Segmented className="w-full" label="Art des Datums" value={v.date_type ?? 'best_before'} onChange={(date_type) => set({ date_type })} options={DATE_TYPES} />
              {v.date_type !== 'none' && <Field label={dateLabel(v.date_type ?? 'best_before')} hint="Das aufgedruckte Datum. Du kannst es eintippen oder fotografieren.">{(p) => (
                <div className="flex gap-2.5"><div className="min-w-0 flex-1"><DateInput {...p} value={date} onChange={setDate} quick={QUICK} /></div><DateScanButton onDate={(d, type, number) => { setDate(d); if (type !== 'unknown') set({ date_type: type }); if (number && !lotNumber) setLotNumber(number) }} /></div>
              )}</Field>}
            </>}
            <Stepper label="Anzahl" value={amount} onChange={setAmount} min={0} unit={v.unit ?? 'Stk'} className="w-full" />
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Field label="Marke">{(p) => <Input {...p} value={v.brand ?? ''} onChange={(e) => set({ brand: e.target.value })} />}</Field>
          <Field label="Kategorie">{(p) => <CategorySelect {...p} kind={v.kind} value={v.category_id} onChange={(category_id) => set({ category_id })} empty={external?.category ?? 'Ohne Kategorie'} />}</Field>
          <Field label="Inhalt je Packung">{(p) => <div className="flex gap-2"><NumberInput {...p} placeholder="500" value={v.content_amount} onChange={(content_amount) => set({ content_amount })} /><Select aria-label="Einheit des Inhalts" className="w-22 shrink-0 pr-6" value={v.content_unit ?? ''} onChange={(e) => set({ content_unit: e.target.value || null })}><option value="">–</option>{['g', 'kg', 'ml', 'l', 'Stk'].map((u) => <option key={u}>{u}</option>)}</Select></div>}</Field>
          <Field label="Üblicher Lagerort">{(p) => <LocationSelect {...p} value={v.default_location_id} onChange={(default_location_id) => set({ default_location_id })} />}</Field>
        </div>
        {!product && v.kind === 'food' && <section className="space-y-3"><div><h3 className="font-bold">Nährwerte <span className="text-sm font-normal text-faint">freiwillig</span></h3><p className="mt-0.5 text-sm text-muted">{Object.keys(external?.nutrition ?? {}).length ? `${plural(Object.keys(external!.nutrition).length, 'Wert', 'Werte')} aus ${external!.source_label} vorhanden.` : 'Später jederzeit am Produkt nachtragbar.'}</p></div><LabelPhoto size="sm" onRead={setLabel} />
          {label && <><LabelNotes r={label} /><LabelValues values={label.values} /></>}</section>}
        {!product && <Field label="Barcode" optional>{(p) => <Input {...p} className="num" inputMode="numeric" value={codes} disabled={Boolean(external)} onChange={(e) => setCodes(e.target.value)} />}</Field>}
        {!more ? <Button variant="quiet" className="-ml-3" icon={ChevronDown} onClick={() => setMore(true)}>Mindestbestand, Haltbarkeitsregeln und mehr</Button> : (
          <>
            <fieldset className="border-t border-line pt-4"><legend className="sr-only">Bestand</legend>
              <h3 className="mb-3 font-bold">Bestand</h3>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Field label="Gezählt in">{(p) => <UnitSelect {...p} value={v.unit ?? 'Stk'} onChange={(unit) => set({ unit })} disabled={Boolean(product && product.lots > 0)} />}</Field>
                <Field label="Mindestbestand">{(p) => <NumberInput {...p} value={v.min_stock} onChange={(n) => set({ min_stock: n ?? 0 })} />}</Field>
                <Field label="Zielbestand">{(p) => <NumberInput {...p} value={v.target_stock} onChange={(target_stock) => set({ target_stock })} />}</Field>
              </div>
              <Field label="Führung" className="mt-4" hint={TRACKING.find((t) => t.value === v.tracking)?.hint}>{(p) => <Select {...p} value={v.tracking} onChange={(e) => set({ tracking: e.target.value as Product['tracking'] })}>{TRACKING.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select>}</Field>
            </fieldset>
            {v.kind === 'food' && (
              <fieldset className="border-t border-line pt-4"><legend className="sr-only">Haltbarkeit</legend>
                <h3 className="font-bold">Haltbarkeitsregeln</h3>
                <p className="mt-1 mb-3 text-sm text-muted">{product ? 'Gelten für jede Packung. Das Datum einer einzelnen Packung änderst du im Bestand.' : 'Freiwillig. Gelten für jede Packung dieses Produkts.'}</p>
                {product && <Segmented className="w-full" label="Art des Datums" value={v.date_type ?? 'best_before'} onChange={(date_type) => set({ date_type })} options={DATE_TYPES} />}
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <Field label="Warnen vorher">{(p) => <Days {...p} value={v.warn_days} onChange={(warn_days) => set({ warn_days })} />}</Field>
                  <Field label="Nach dem Öffnen">{(p) => <Days {...p} value={v.days_after_open} onChange={(days_after_open) => set({ days_after_open })} />}</Field>
                  <Field label="Eingefroren">{(p) => <Days {...p} value={v.days_after_freeze} onChange={(days_after_freeze) => set({ days_after_freeze })} />}</Field>
                  <Field label="Nach dem Auftauen">{(p) => <Days {...p} value={v.days_after_thaw} onChange={(days_after_thaw) => set({ days_after_thaw })} />}</Field>
                  <Field label="Ohne Aufdruck">{(p) => <Days {...p} value={v.default_shelf_days} onChange={(default_shelf_days) => set({ default_shelf_days })} />}</Field>
                </div>
              </fieldset>
            )}
            <fieldset className="space-y-4 border-t border-line pt-4"><legend className="sr-only">Weiteres</legend>
              <Field label="Andere Namen" hint="Kommagetrennt, damit die Suche und Kassenzettel das Produkt finden.">{(p) => <Input {...p} value={v.synonyms ?? ''} onChange={(e) => set({ synonyms: e.target.value })} />}</Field>
              {v.kind === 'food' && <Field label="Allergene">{(p) => <Input {...p} placeholder="Gluten, Milch" value={(v.allergens ?? []).join(', ')} onChange={(e) => set({ allergens: e.target.value.split(',').map((x) => x.trimStart()).filter(Boolean) })} />}</Field>}
              <Field label="Notizen">{(p) => <Textarea {...p} value={v.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />}</Field>
              <SwitchRow title="Favorit" checked={v.favorite ?? false} onCheckedChange={(favorite) => set({ favorite })} />
            </fieldset>
          </>
        )}
        {fault && !fault.field && <p role="alert" className="font-medium text-unsafe">{fault.message}</p>}
      </div>
    </Modal>
  )
}
const DATE_TYPES: { value: Product['date_type']; label: string }[] = [{ value: 'best_before', label: 'MHD' }, { value: 'use_by', label: 'Verbrauchsdatum' }, { value: 'none', label: 'Ohne' }]
const Days = ({ value, onChange, ...p }: { value: number | null | undefined; onChange: (n: number | null) => void; id: string }) => (
  <div className="relative"><NumberInput {...p} className="pr-13" value={value} onChange={(n) => onChange(n === null ? null : Math.max(0, Math.round(n)))} /><span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-faint">Tage</span></div>
)
