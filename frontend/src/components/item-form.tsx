import { ImagePlus, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { useAction, useMeta } from '@/lib/data'
import type { Item, ItemDetail } from '@/lib/types'
import { Button, Field, IconButton, Input, NumberInput, Segmented, Select, Textarea } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { CategorySelect, DateInput, LocationSelect, PhotoButton, Thumb } from './domain'

export const CONDITION: Record<Item['condition'], string> = { new: 'Neu', good: 'Gut', used: 'Gebraucht', defective: 'Defekt' }
export function ItemForm({ item, onClose, onSaved }: { item?: ItemDetail; onClose: () => void; onSaved: (i: ItemDetail) => void }) {
  const { data: meta } = useMeta()
  const [v, setV] = useState({
    name: item?.name ?? '', category_id: item?.category_id ?? null, location_id: item?.location_id ?? null, manufacturer: item?.manufacturer ?? '', model: item?.model ?? '', serial: item?.serial ?? '', purchased_on: item?.purchased_on ?? null, price: item?.price ?? null,
    supplier: item?.supplier ?? '', warranty_until: item?.warranty_until ?? null, condition: item?.condition ?? ('good' as Item['condition']), maintenance_days: item?.maintenance_days ?? null, maintained_on: item?.maintained_on ?? null, notes: item?.notes ?? '', image_id: item?.image_id ?? null,
  })
  const [range, setRange] = useState('')
  const [number, setNumber] = useState(item?.number ?? '')
  const [custom, setCustom] = useState<[string, string][]>(Object.entries(item?.custom ?? {}))
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const save = () => {
    const body = { ...v, serial: v.serial || null, supplier: v.supplier || null, custom: Object.fromEntries(custom.filter(([k]) => k.trim()).map(([k, x]) => [k.trim(), x])), ...(item ? (number !== item.number ? { number } : {}) : range ? { range_key: range } : {}) }
    void run(() => (item ? api.patch<ItemDetail>(`/items/${item.id}`, body) : api.post<ItemDetail>('/items', body)), 'Gespeichert', (e) => (setFault(e), true)).then((r) => r && onSaved(r))
  }
  return (
    <Modal open size="lg" onClose={onClose} title={item ? 'Gegenstand bearbeiten' : 'Neuer Gegenstand'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim()} onClick={save}>{item ? 'Speichern' : 'Anlegen'}</Button>}>
      <div className="space-y-5">
        <div className="flex items-center gap-4"><Thumb image={v.image_id} icon="package" fit="cover" className="size-20 rounded-2xl" /><PhotoButton size="sm" icon={ImagePlus} onPhoto={(file) => void run(async () => { const { id } = await api.upload<{ id: string }>('/files?purpose=item', file); setV((x) => ({ ...x, image_id: id })); return true })}>Foto</PhotoButton></div>
        <Field label="Name" error={!fault?.field || fault.field === 'name' ? fault?.message : null}>{(p) => <Input {...p} autoFocus={!item} placeholder="z. B. Akkuschrauber" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Kategorie">{(p) => <CategorySelect {...p} kind="item" value={v.category_id} onChange={(category_id) => setV({ ...v, category_id })} />}</Field>
          <Field label="Ort">{(p) => <LocationSelect {...p} value={v.location_id} onChange={(location_id) => setV({ ...v, location_id })} />}</Field>
          {item ? <Field label="Inventarnummer" error={fault?.field === 'number' ? fault.message : null}>{(p) => <Input {...p} className="num" value={number} onChange={(e) => setNumber(e.target.value)} />}</Field>
            : <Field label="Nummernkreis" hint="Leer: passend zur Kategorie">{(p) => <Select {...p} value={range} onChange={(e) => setRange(e.target.value)}><option value="">Automatisch</option>{meta?.number_ranges.map((r) => <option key={r.key} value={r.key}>{r.prefix} {r.label}</option>)}</Select>}</Field>}
          <Field label="Hersteller">{(p) => <Input {...p} value={v.manufacturer} onChange={(e) => setV({ ...v, manufacturer: e.target.value })} />}</Field>
          <Field label="Modell">{(p) => <Input {...p} value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} />}</Field>
          <Field label="Seriennummer" error={fault?.field === 'serial' ? fault.message : null}>{(p) => <Input {...p} className="num" value={v.serial} onChange={(e) => setV({ ...v, serial: e.target.value })} />}</Field>
        </div>
        <div className="border-t border-line pt-4"><h3 className="mb-3 font-bold">Kauf und Garantie</h3><div className="grid grid-cols-1 min-[22.5rem]:grid-cols-2 gap-4">
          <Field label="Gekauft am">{(p) => <DateInput {...p} value={v.purchased_on} onChange={(purchased_on) => setV({ ...v, purchased_on })} />}</Field>
          <Field label="Garantie bis">{(p) => <DateInput {...p} value={v.warranty_until} onChange={(warranty_until) => setV({ ...v, warranty_until })} />}</Field>
          <Field label="Preis">{(p) => <NumberInput {...p} placeholder="0,00" value={v.price} onChange={(price) => setV({ ...v, price })} />}</Field>
          <Field label="Händler">{(p) => <Input {...p} value={v.supplier} onChange={(e) => setV({ ...v, supplier: e.target.value })} />}</Field></div></div>
        <div className="border-t border-line pt-4"><h3 className="mb-3 font-bold">Zustand und Wartung</h3><Segmented className="w-full" label="Zustand" value={v.condition} onChange={(condition) => setV({ ...v, condition })} options={(Object.entries(CONDITION) as [Item['condition'], string][]).map(([value, label]) => ({ value, label }))} />
          <div className="mt-4 grid grid-cols-1 min-[22.5rem]:grid-cols-2 gap-4"><Field label="Warten alle (Tage)">{(p) => <NumberInput {...p} placeholder="Nie" value={v.maintenance_days} onChange={(n) => setV({ ...v, maintenance_days: n ? Math.round(n) : null })} />}</Field><Field label="Zuletzt gewartet">{(p) => <DateInput {...p} value={v.maintained_on} onChange={(maintained_on) => setV({ ...v, maintained_on })} />}</Field></div></div>
        <fieldset className="border-t border-line pt-4"><legend className="sr-only">Eigene Felder</legend><h3 className="mb-3 font-bold">Eigene Felder</h3>
          <ul className="space-y-2">{custom.map(([k, x], i) => <li key={i} className="flex gap-2"><Input aria-label={`Feldname ${i + 1}`} placeholder="Feld" value={k} onChange={(e) => setCustom(custom.map((c, j) => (j === i ? [e.target.value, c[1]] : c)))} /><Input aria-label={`Wert ${i + 1}`} placeholder="Wert" value={x} onChange={(e) => setCustom(custom.map((c, j) => (j === i ? [c[0], e.target.value] : c)))} /><IconButton icon={X} label="Feld entfernen" onClick={() => setCustom(custom.filter((_, j) => j !== i))} /></li>)}</ul>
          <Button size="sm" variant="soft" icon={Plus} className="mt-2" onClick={() => setCustom([...custom, ['', '']])}>Feld</Button></fieldset>
        <Field label="Notizen" optional>{(p) => <Textarea {...p} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />}</Field>
      </div>
    </Modal>
  )
}
