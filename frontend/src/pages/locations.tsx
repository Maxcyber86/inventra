import { ArrowRightLeft, ClipboardCheck, MapPinned, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useSession } from '@/lib/data'
import { money, plural } from '@/lib/format'
import type { Item, Location, LocationUse, Lot, Page as PageOf } from '@/lib/types'
import { Button, Card, Empty, Field, IconButton, Input, LoadError, Menu, Rows, Section, Select, Textarea } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { PLACE, Thumb } from '@/components/domain'
import { Page } from '@/components/shell'
import { LotRow } from '@/components/stock'

export function Locations() {
  const [params, setParams] = useSearchParams()
  const { canWrite } = useSession()
  const { data, error, refetch } = useApi<LocationUse[]>('/locations', ['stock', 'settings', 'items'])
  const [edit, setEdit] = useState<LocationUse | 'new' | null>(null)
  const chosen = params.get('ort')
  const place = data?.find((l) => (l.id ?? 'ohne') === chosen)
  const tree = (parent: string | null, depth = 0): { l: LocationUse; depth: number }[] => (data ?? []).filter((l) => l.parent_id === parent).flatMap((l) => [{ l, depth }, ...(l.id ? tree(l.id, depth + 1) : [])])
  if (place) return <PlacePage place={place} all={data!} edit={edit} setEdit={setEdit} />
  return (
    <Page title="Lagerorte" actions={canWrite && <Button variant="primary" icon={Plus} aria-label="Neuer Lagerort" className="px-3.5" onClick={() => setEdit('new')}><span className="hidden sm:inline">Neuer Lagerort</span></Button>}>
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Rows />}
      {data && !data.length && <Empty icon={MapPinned} title="Noch keine Lagerorte" action={canWrite && <Button variant="primary" onClick={() => setEdit('new')}>Lagerort anlegen</Button>}>Kühlschrank, Vorratsschrank, Keller: Lege an, wo du etwas aufbewahrst.</Empty>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {tree(null).map(({ l, depth }) => {
          const { icon: Icon, label } = PLACE[l.kind]
          const parent = data!.find((x) => x.id === l.parent_id)
          return (
            <li key={l.id ?? 'ohne'}>
              <button type="button" onClick={() => setParams({ ort: l.id ?? 'ohne' })} className="flex w-full items-center gap-4 rounded-card border border-line bg-surface p-4 text-left transition-colors hover:border-line-strong">
                <span className={cn('grid size-13 shrink-0 place-items-center rounded-2xl', l.kind === 'freezer' ? 'bg-frozen-soft text-frozen' : 'bg-accent-soft text-accent-strong')}><Icon className="size-6.5" strokeWidth={1.8} aria-hidden /></span>
                <span className="min-w-0 flex-1"><span className="block truncate text-lg leading-tight font-bold">{l.name}</span><span className="block truncate text-sm text-muted">{depth > 0 && parent ? `in ${parent.name}` : label}</span>
                  <span className="num mt-1 block text-sm font-medium">{l.products || l.items ? [l.products && plural(l.products, 'Produkt', 'Produkte'), l.items && plural(l.items, 'Gegenstand', 'Gegenstände')].filter(Boolean).join(', ') : <span className="font-normal text-faint">Leer</span>}{l.expiring > 0 && <span className="text-soon"> · {l.expiring} bald fällig</span>}</span></span>
              </button>
            </li>
          )
        })}
      </ul>
      {edit && <PlaceForm place={edit === 'new' ? null : edit} all={data ?? []} onClose={() => setEdit(null)} />}
    </Page>
  )
}

function PlacePage({ place, all, edit, setEdit }: { place: LocationUse; all: LocationUse[]; edit: LocationUse | 'new' | null; setEdit: (l: LocationUse | null) => void }) {
  const { canWrite, on } = useSession()
  const [, setParams] = useSearchParams()
  const confirm = useConfirm()
  const { run } = useAction()
  const { data: rows } = useApi<Lot[]>('/stock/lots', ['stock'], { location_id: place.id, limit: 500 })
  const { data: items } = useApi<PageOf<Item>>(on('items') && place.id ? '/items' : null, ['items'], { location_id: place.id, limit: 200 })
  const lots = place.id ? rows : rows?.filter((l) => !l.location_id)
  return (
    <Page title={place.name} back="/lagerorte" sub={[PLACE[place.kind].label, place.value ? `Warenwert ${money(place.value)}` : null].filter(Boolean).join(' · ')} actions={canWrite && place.id && <Menu trigger={<IconButton icon={Pencil} label="Lagerort bearbeiten" />} items={[
      { label: 'Bearbeiten', icon: Pencil, onSelect: () => setEdit(place) },
      { label: 'Löschen', icon: Trash2, danger: true, disabled: place.products + place.items > 0, onSelect: () => void confirm({ title: `„${place.name}“ löschen?`, action: 'Löschen', danger: true }).then((ok) => ok && run(() => api.del(`/locations/${place.id}`), 'Lagerort gelöscht').then((done) => done && setParams({}))) },
    ]} />}>
      {place.note && <p className="mb-4 text-muted">{place.note}</p>}
      {canWrite && place.id && <div className="mb-5 flex gap-2.5"><Button icon={ClipboardCheck} asChild><Link to="/scan?modus=inventur"><ClipboardCheck className="size-4.5" aria-hidden />Inventur</Link></Button><Button asChild><Link to="/scan?modus=umlagern"><ArrowRightLeft className="size-4.5" aria-hidden />Hierher umlagern</Link></Button></div>}
      <div className="space-y-7">
        {!lots ? <Rows /> : lots.length ? <Section title="Bestand"><Card className="divide-y divide-line">{lots.map((l) => <LotRow key={l.id} lot={l} />)}</Card></Section> : !items?.items.length && <Empty icon={PLACE[place.kind].icon} title="Hier liegt nichts">Beim Einbuchen oder Umlagern wählst du diesen Ort aus.</Empty>}
        {items && items.items.length > 0 && <Section title="Gegenstände"><Card className="divide-y divide-line">{items.items.map((i) => <Link key={i.id} to={`/gegenstaende/${i.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-sunken/50"><Thumb image={i.image_id} icon={i.category_icon} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{i.name}</span><span className="num block truncate text-sm text-muted">{i.number}</span></span></Link>)}</Card></Section>}
      </div>
      {edit && edit !== 'new' && <PlaceForm place={edit} all={all} onClose={() => setEdit(null)} />}
    </Page>
  )
}

export function PlaceForm({ place, all, onClose }: { place: LocationUse | null; all: LocationUse[]; onClose: () => void }) {
  const [v, setV] = useState({ name: place?.name ?? '', kind: place?.kind ?? ('pantry' as Location['kind']), parent_id: place?.parent_id ?? null, note: place?.note ?? '', sort: place?.sort ?? 100 })
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const save = () => void run(() => (place ? api.put(`/locations/${place.id}`, v) : api.post('/locations', v)), 'Gespeichert', (e) => (setFault(e), true)).then((ok) => ok && onClose())
  return (
    <Modal open onClose={onClose} title={place ? 'Lagerort bearbeiten' : 'Neuer Lagerort'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim()} onClick={save}>Speichern</Button>}>
      <div className="space-y-5">
        <Field label="Name" error={fault?.message}>{(p) => <Input {...p} autoFocus value={v.name} placeholder="z. B. Vorratsschrank" onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <div role="radiogroup" aria-label="Art" className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {(Object.entries(PLACE) as [Location['kind'], (typeof PLACE)['fridge']][]).map(([k, { icon: Icon, label }]) => <button key={k} type="button" role="radio" aria-checked={v.kind === k} onClick={() => setV({ ...v, kind: k })} className={cn('flex h-21 flex-col items-center justify-center gap-1.5 rounded-field border px-1 text-center text-[0.8rem] leading-tight font-semibold', v.kind === k ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line text-muted hover:border-line-strong')}><Icon className="size-6" strokeWidth={1.8} aria-hidden />{label}</button>)}
        </div>
        {v.kind === 'freezer' && <p className="text-sm text-muted">Was hier eingebucht wird, gilt automatisch als eingefroren.</p>}
        <div className="grid grid-cols-[1fr_7rem] gap-4">
          <Field label="Liegt in" optional>{(p) => <Select {...p} value={v.parent_id ?? ''} onChange={(e) => setV({ ...v, parent_id: e.target.value || null })}><option value="">Eigenständig</option>{all.filter((l) => l.id && l.id !== place?.id).map((l) => <option key={l.id} value={l.id!}>{l.name}</option>)}</Select>}</Field>
          <Field label="Reihenfolge">{(p) => <Input {...p} type="number" inputMode="numeric" min={0} value={v.sort} onChange={(e) => setV({ ...v, sort: Number(e.target.value) })} />}</Field>
        </div>
        <Field label="Notiz" optional>{(p) => <Textarea {...p} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
      </div>
    </Modal>
  )
}
