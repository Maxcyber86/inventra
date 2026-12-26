import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { ArrowRightLeft, ArrowUpDown, Bookmark, Boxes, CheckSquare, Columns3, Heart, LayoutGrid, List, Minus, PackageMinus, Plus, Printer, Rows3, Search, ShoppingBasket, Snowflake, Trash2, X, Archive } from 'lucide-react'
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useMeta, useSavePrefs, useSession } from '@/lib/data'
import { money, num, plural, qty } from '@/lib/format'
import type { Lot, Operation, Page as PageOf, Product, ShoppingListRow } from '@/lib/types'
import { Button, Card, Checkbox, Chip, Empty, Field, IconButton, Input, LoadError, Menu, Rows, Select } from '@/ui/kit'
import { Modal, useConfirm, useDesktop } from '@/ui/modal'
import { contentText, FreshBand, LocationSelect, STATUS_TEXT, expiryText, Thumb } from '@/components/domain'
import { ProductForm } from '@/components/product-form'
import { Page } from '@/components/shell'
import { PlaceGrid, useStock } from '@/components/stock'

type View = 'cards' | 'list' | 'table'
const SORTS = { name: 'Name', expiry: 'Haltbarkeit', recent: 'Zuletzt verwendet', created: 'Neu hinzugefügt', quantity: 'Menge', value: 'Warenwert' }
const GROUPS = { '': 'Keine', category: 'Kategorie', location: 'Lagerort', expiry: 'Haltbarkeit' }
const STATUS_GROUP = { unsafe: 'Verbrauchsdatum überschritten', expired: 'MHD überschritten', soon: 'Bald fällig', fresh: 'Haltbar', none: 'Ohne Datum' }

export function Inventory({ food }: { food?: boolean }) {
  const [params, setParams] = useSearchParams()
  const { user, canWrite } = useSession()
  const { data: filters } = useApi<{ id: string; name: string; query: Record<string, string> }[]>('/filters', ['settings'])
  const navigate = useNavigate()
  const savePrefs = useSavePrefs()
  const desktop = useDesktop()
  const confirm = useConfirm()
  const { run } = useAction()
  const get = (key: string) => params.get(key) ?? ''
  const set = (patch: Record<string, string | null>) => setParams((p) => {
    for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k)
    return p
  }, { replace: true })
  const [term, setTerm] = useState(get('q'))
  const q = useDeferredValue(term.trim())
  const freezing = get('aktion') === 'einfrieren'
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const saved = (user.prefs.view as View | undefined) ?? (desktop ? 'table' : 'list')
  const view: View = saved === 'table' && !desktop ? 'list' : saved
  const status = get('status')
  const sort = get('sort') || (food ? 'expiry' : 'name')
  const query = {
    q, sort, kind: food || freezing ? 'food' : get('art'), category_id: get('kategorie'), location_id: get('ort'), limit: 500,
    state: status === 'bald' ? 'soon' : status === 'niedrig' ? 'low' : ['low', 'soon', 'expired'].includes(status) ? status : '',
    favorite: get('favoriten') ? true : null, in_stock: freezing ? true : get('bestand') === 'alle' || q || status || get('archiv') ? null : get('bestand') === 'leer' ? false : true, archived: Boolean(get('archiv')),
  }
  const { data, error, refetch, isPlaceholderData } = useApi<PageOf<Product>>('/products', ['products', 'stock'], query, { placeholderData: (p) => p })
  const active = Boolean(status || get('kategorie') || get('ort') || get('art') || get('favoriten') || get('archiv') || get('bestand'))
  const items = useMemo(() => data?.items ?? [], [data])
  const grouping = get('gruppe')
  const groups = useMemo(() => group(items, grouping), [items, grouping])
  const stock = useStock()
  const open = (p: Product) => {
    if (picked) return setPicked((s) => { const n = new Set(s); if (!n.delete(p.id)) n.add(p.id); return n })
    void navigate(`/inventar/${p.id}`)
  }
  const chips = <>
    <Chip active={status === 'soon' || status === 'bald'} onClick={() => set({ status: status === 'soon' || status === 'bald' ? null : 'soon' })}>Bald fällig</Chip>
    <Chip active={status === 'expired'} onClick={() => set({ status: status === 'expired' ? null : 'expired' })}>Überschritten</Chip>
    <Chip active={status === 'low' || status === 'niedrig'} onClick={() => set({ status: status === 'low' || status === 'niedrig' ? null : 'low' })}>Unter Mindestbestand</Chip>
    <Chip icon={Heart} active={Boolean(get('favoriten'))} onClick={() => set({ favoriten: get('favoriten') ? null : '1' })}>Favoriten</Chip>
    {filters?.map((f) => <Chip key={f.id} icon={Bookmark} active={Object.entries(f.query).every(([k, v]) => get(k) === v)} onClick={() => setParams(f.query)} onClear={() => void confirm({ title: `Filter „${f.name}“ löschen?`, action: 'Löschen', danger: true }).then((ok) => ok && run(() => api.del(`/filters/${f.id}`)))}>{f.name}</Chip>)}
  </>
  return (
    <Page title={freezing ? 'Was wird eingefroren?' : food ? 'Lebensmittel' : 'Inventar'} back={freezing ? '/' : undefined} sub={data && plural(data.total, 'Produkt', 'Produkte')} actions={<>
      {canWrite && <Button variant="primary" icon={Plus} className="hidden lg:inline-flex" onClick={() => set({ neu: '1' })}>Neues Produkt</Button>}
      <Menu trigger={<IconButton icon={Columns3} label="Ansicht" />} items={[
        { label: 'Karten', icon: LayoutGrid, onSelect: () => void savePrefs({ view: 'cards' }) }, { label: 'Liste', icon: List, onSelect: () => void savePrefs({ view: 'list' }) }, { label: 'Tabelle', icon: Rows3, hidden: !desktop, onSelect: () => void savePrefs({ view: 'table' }) },
        { label: picked ? 'Auswahl beenden' : 'Mehrere auswählen', icon: CheckSquare, separator: true, hidden: !canWrite, onSelect: () => setPicked(picked ? null : new Set()) },
        { label: 'Filter speichern', icon: Bookmark, disabled: !active, onSelect: () => set({ merken: '1' }) },
        { label: get('archiv') ? 'Archiv verlassen' : 'Archivierte anzeigen', icon: Archive, onSelect: () => set({ archiv: get('archiv') ? null : '1' }) },
        { label: 'Neues Produkt', icon: Plus, hidden: !canWrite || desktop, separator: true, onSelect: () => set({ neu: '1' }) },
      ]} />
    </>}>
      <div className="mb-3 flex gap-2">
        <div className="flex h-11 flex-1 items-center gap-2.5 rounded-field border border-line-strong/80 bg-surface px-3.5 focus-within:border-accent"><Search className="size-5 shrink-0 text-faint" aria-hidden /><input type="search" aria-label="Inventar durchsuchen" placeholder="Name, Marke, Barcode, Nummer" value={term} onChange={(e) => setTerm(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" />{term && <button type="button" aria-label="Suche leeren" onClick={() => setTerm('')}><X className="size-5 text-muted" aria-hidden /></button>}</div>
        <FilterButton get={get} set={set} active={active} food={food || freezing} />
      </div>
      {!freezing && <div className="rail -mx-4 mb-4 gap-2 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">{chips}</div>}
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Rows n={7} />}
      {data && !items.length && (q || active ? <Empty icon={Search} title="Nichts gefunden" action={<Button onClick={() => { setTerm(''); setParams({}) }}>Filter zurücksetzen</Button>}>{q ? `Zu „${q}“ gibt es hier kein Produkt.` : 'Mit diesen Filtern bleibt nichts übrig.'}</Empty>
        : <Empty icon={Boxes} title="Noch nichts auf Lager" action={canWrite && <><Button variant="primary" asChild><Link to="/scan">Barcode scannen</Link></Button><Button asChild><Link to="/inventar?bestand=alle">Alle Produkte zeigen</Link></Button></>}>Scanne ein Produkt oder lege es von Hand an.</Empty>)}
      <div className={cn('space-y-7 transition-opacity', isPlaceholderData && 'opacity-60')}>
        {groups.map(([name, rows]) => (
          <section key={name} aria-label={name || 'Produkte'}>
            {name && <h2 className="mb-2.5 flex items-baseline gap-2 text-lg font-bold">{name}<span className="num text-sm font-medium text-faint">{rows.length}</span></h2>}
            {view === 'cards' ? <Cards rows={rows} open={open} picked={picked} /> : view === 'table' ? <Table rows={rows} open={open} picked={picked} sort={sort} onSort={(s) => set({ sort: s })} /> : <Compact rows={rows} open={open} picked={picked} freezing={freezing} />}
          </section>
        ))}
      </div>
      {data && data.total > items.length && <p className="mt-6 text-center text-muted">Die ersten {num(items.length)} von {num(data.total)}. Grenze die Suche ein, um den Rest zu sehen.</p>}
      {picked && <Bulk picked={picked} items={items} onDone={() => setPicked(null)} all={() => setPicked(new Set(items.map((i) => i.id)))} />}
      {get('neu') && canWrite && <ProductForm onClose={() => set({ neu: null })} onSaved={(p, { booked, quantity, hints }) => { set({ neu: null }); if (!booked && quantity) stock.intake(p, { quantity, hints }) }} initial={food ? { kind: 'food' } : undefined} />}
      {get('merken') && <SaveFilter query={Object.fromEntries([...params].filter(([k]) => !['neu', 'merken', 'aktion', 'q'].includes(k)))} onClose={() => set({ merken: null })} />}
    </Page>
  )
}

function group(items: Product[], by: string): [string, Product[]][] {
  if (!by) return items.length ? [['', items]] : []
  const map = new Map<string, Product[]>()
  const add = (key: string, p: Product) => map.set(key, [...(map.get(key) ?? []), p])
  for (const p of items) {
    if (by === 'category') add(p.category ?? 'Ohne Kategorie', p)
    else if (by === 'expiry') add(STATUS_GROUP[p.expiry_status], p)
    else if (p.locations.length) p.locations.forEach((l) => add(l.name, p))
    else add('Nicht auf Lager', p)
  }
  const order = Object.values(STATUS_GROUP)
  return [...map].sort(([a], [b]) => (by === 'expiry' ? order.indexOf(a) - order.indexOf(b) : a.localeCompare(b, 'de')))
}

function FilterButton({ get, set, active, food }: { get: (k: string) => string; set: (p: Record<string, string | null>) => void; active: boolean; food?: boolean }) {
  const [open, setOpen] = useState(false)
  const { data: meta } = useMeta()
  return (
    <>
      <Button icon={ArrowUpDown} className={cn('px-3.5', active && 'border-accent text-accent-strong')} onClick={() => setOpen(true)} aria-label="Sortieren und filtern"><span className="hidden sm:inline">Sortieren und filtern</span></Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Sortieren und filtern" footer={<><Button size="lg" onClick={() => set({ sort: null, gruppe: null, kategorie: null, ort: null, art: null, bestand: null, status: null, favoriten: null, archiv: null })}>Zurücksetzen</Button><Button size="lg" variant="primary" onClick={() => setOpen(false)}>Anzeigen</Button></>}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Sortieren nach">{(p) => <Select {...p} value={get('sort') || (food ? 'expiry' : 'name')} onChange={(e) => set({ sort: e.target.value })}>{Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
          <Field label="Gruppieren nach">{(p) => <Select {...p} value={get('gruppe')} onChange={(e) => set({ gruppe: e.target.value })}>{Object.entries(GROUPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
          <Field label="Kategorie">{(p) => <Select {...p} value={get('kategorie')} onChange={(e) => set({ kategorie: e.target.value })}><option value="">Alle</option>{meta?.categories.filter((c) => c.kind !== 'item' && (!food || c.kind === 'food')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <Field label="Lagerort">{(p) => <LocationSelect {...p} empty="Alle" value={get('ort')} onChange={(ort) => set({ ort })} />}</Field>
          <Field label="Bestand">{(p) => <Select {...p} value={get('bestand')} onChange={(e) => set({ bestand: e.target.value })}><option value="">Auf Lager</option><option value="alle">Alle Produkte</option><option value="leer">Nicht auf Lager</option></Select>}</Field>
          {!food && <Field label="Art">{(p) => <Select {...p} value={get('art')} onChange={(e) => set({ art: e.target.value })}><option value="">Alle</option><option value="food">Lebensmittel</option><option value="household">Haushalt</option></Select>}</Field>}
        </div>
      </Modal>
    </>
  )
}

function SaveFilter({ query, onClose }: { query: Record<string, string>; onClose: () => void }) {
  const [name, setName] = useState('')
  const { busy, run } = useAction()
  return <Modal open size="sm" onClose={onClose} title="Filter speichern" footer={<Button size="lg" variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void run(() => api.post('/filters', { name, query }), 'Filter gespeichert').then((ok) => ok && onClose())}>Speichern</Button>}><Field label="Name" hint="Der Filter erscheint nur bei dir, oben in der Leiste.">{(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} />}</Field></Modal>
}

/** Rendert nur sichtbare Zeilen; bleibt auch bei tausenden Produkten flüssig. */
function Virtual({ count, size, children, columns = 1 }: { count: number; size: number; columns?: number; children: (i: number) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [margin, setMargin] = useState(0)
  useEffect(() => { if (box.current) setMargin(box.current.getBoundingClientRect().top + scrollY) }, [count])
  const rows = Math.ceil(count / columns)
  const v = useWindowVirtualizer({ count: rows, estimateSize: () => size, overscan: 8, scrollMargin: margin })
  if (rows < 40) return <>{Array.from({ length: count }, (_, i) => children(i))}</>
  const visible = v.getVirtualItems()
  return <div ref={box} style={{ height: v.getTotalSize(), position: 'relative' }}><div style={{ transform: `translateY(${(visible[0]?.start ?? 0) - margin}px)` }} className="absolute inset-x-0 divide-y divide-line">{visible.map((r) => <div key={r.key} data-index={r.index} ref={v.measureElement}>{children(r.index)}</div>)}</div></div>
}

export function QuickQty({ p }: { p: Product }) {
  const { canWrite } = useSession()
  const stock = useStock()
  const { busy, run } = useAction()
  if (!canWrite) return <span className="num font-semibold">{qty(p.quantity, p.unit)}</span>
  return (
    <span className="relative z-1 inline-flex h-10 items-center rounded-field bg-sunken">
      <button type="button" aria-label={`Eine Einheit ${p.name} verbrauchen`} disabled={busy || p.quantity <= 0} onClick={() => void run(() => api.post<Operation>('/stock/take', { lines: [{ product_id: p.id, quantity: Math.min(1, p.quantity) }] }), `${qty(Math.min(1, p.quantity), p.unit)} ${p.name} verbraucht`)} className="grid h-full w-10 place-items-center rounded-l-field text-muted hover:text-ink disabled:opacity-35"><Minus className="size-4.5" aria-hidden /></button>
      <button type="button" aria-label={`${qty(p.quantity, p.unit)}, Menge entnehmen`} disabled={p.quantity <= 0} onClick={() => stock.take(p)} className="num h-10 min-w-10 text-center font-bold">{num(p.quantity)}</button>
      <button type="button" aria-label={`${p.name} einbuchen`} onClick={() => stock.intake(p)} className="grid h-full w-10 place-items-center rounded-r-field text-muted hover:text-ink"><Plus className="size-4.5" aria-hidden /></button>
    </span>
  )
}

interface ViewProps { rows: Product[]; open: (p: Product) => void; picked: Set<string> | null }
const where = (p: Product) => p.locations.map((l) => l.name).join(', ') || (p.out ? 'Nicht auf Lager' : 'Ohne Lagerort')

function Compact({ rows, open, picked, freezing }: ViewProps & { freezing?: boolean }) {
  return (
    <Card className="divide-y divide-line">
      <Virtual count={rows.length} size={76}>{(i) => {
        const p = rows[i]!
        return (
          <div key={p.id} className={cn('relative flex items-center gap-3 px-3.5 py-2.5', picked?.has(p.id) && 'bg-accent-soft')}>
            {picked && <Checkbox checked={picked.has(p.id)} aria-label={`${p.name} auswählen`} className="relative z-1" onCheckedChange={() => open(p)} />}
            <Thumb image={p.image_id} icon={p.category_icon} />
            <div className="min-w-0 flex-1">
              <button type="button" onClick={() => open(p)} className="block max-w-full truncate text-left font-semibold after:absolute after:inset-0">{p.name}</button>
              <p className="line-clamp-2 text-sm leading-snug text-muted">{p.next_expiry && p.expiry_status !== 'fresh' ? <span className={cn('font-semibold', STATUS_TEXT[p.expiry_status])}>{expiryText(p.next_expiry, p.expiry_status, p.date_type)}</span> : where(p)}</p>
              <FreshBand expires={p.next_expiry} status={p.expiry_status} className="mt-1.5 max-w-44" />
            </div>
            {freezing ? <FreezeButton p={p} /> : !picked && <QuickQty p={p} />}
          </div>
        )
      }}</Virtual>
    </Card>
  )
}
function FreezeButton({ p }: { p: Product }) {
  const stock = useStock()
  const { busy, run } = useAction()
  return <Button size="sm" variant="soft" className="relative z-1" icon={Snowflake} busy={busy} onClick={() => void run(async () => {
    const lots = (await api.get<Lot[]>(`/products/${p.id}/lots`)).filter((l) => !l.frozen && l.expiry_status !== 'unsafe')
    if (lots[0]) stock.lot(lots[0].id, 'freeze')
  })}>Einfrieren</Button>
}

function Cards({ rows, open, picked }: ViewProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {rows.map((p) => (
        <article key={p.id} className={cn('relative flex flex-col rounded-card border bg-surface p-3 [contain-intrinsic-size:auto_16rem] [content-visibility:auto]', picked?.has(p.id) ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line-strong')}>
          <Thumb image={p.image_id} icon={p.category_icon} className="h-28 w-full rounded-xl" />
          {picked && <Checkbox checked={picked.has(p.id)} aria-label={`${p.name} auswählen`} className="absolute top-5 left-5 z-1" onCheckedChange={() => open(p)} />}
          {p.favorite && <Heart className="absolute top-5 right-5 size-4.5 fill-unsafe-mark text-unsafe-mark" aria-label="Favorit" />}
          <h3 className="mt-2.5 line-clamp-2 text-[0.9375rem] leading-tight font-semibold"><button type="button" onClick={() => open(p)} className="text-left after:absolute after:inset-0">{p.name}</button></h3>
          <p className="mt-0.5 truncate text-sm text-muted">{[p.brand, contentText(p)].filter(Boolean).join(' · ') || where(p)}</p>
          <div className="mt-auto pt-2.5">
            {p.next_expiry && <><p className={cn('num text-[0.8125rem] font-semibold', STATUS_TEXT[p.expiry_status])}>{expiryText(p.next_expiry, p.expiry_status, p.date_type)}</p><FreshBand expires={p.next_expiry} status={p.expiry_status} className="mt-1.5" /></>}
            <div className="mt-2.5">{picked ? <span className="num font-bold">{qty(p.quantity, p.unit)}</span> : <QuickQty p={p} />}</div>
          </div>
        </article>
      ))}
    </div>
  )
}

function Table({ rows, open, picked, sort, onSort }: ViewProps & { sort: string; onSort: (s: string) => void }) {
  const head = (label: string, key?: string, cls = '') => <th scope="col" aria-sort={key === sort ? 'ascending' : undefined} className={cn('h-11 px-3 text-left font-semibold', cls)}>{key ? <button type="button" className={cn('inline-flex items-center gap-1.5 hover:text-ink', key === sort && 'text-ink')} onClick={() => onSort(key)}>{label}{key === sort && <ArrowUpDown className="size-3.5" aria-hidden />}</button> : label}</th>
  return (
    <Card className="overflow-hidden">
      <table className="w-full table-fixed text-[0.9375rem]">
        <thead className="border-b border-line bg-sunken/50 text-sm text-muted"><tr>{picked && <th className="w-12"><span className="sr-only">Auswahl</span></th>}{head('Produkt', 'name', 'w-[36%] pl-4')}{head('Lagerort')}{head('Haltbarkeit', 'expiry', 'w-[22%]')}{head('Wert', 'value', 'w-24 text-right')}{head('Menge', 'quantity', 'w-38')}</tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((p) => (
            <tr key={p.id} className={cn('relative hover:bg-sunken/50', picked?.has(p.id) && 'bg-accent-soft')}>
              {picked && <td className="pl-4"><Checkbox checked={picked.has(p.id)} aria-label={`${p.name} auswählen`} className="relative z-1" onCheckedChange={() => open(p)} /></td>}
              <td className="py-2 pr-3 pl-4"><div className="flex items-center gap-3"><Thumb image={p.image_id} icon={p.category_icon} className="size-10" /><div className="min-w-0"><button type="button" onClick={() => open(p)} className="block max-w-full truncate text-left font-semibold after:absolute after:inset-0">{p.name}</button><p className="truncate text-sm text-muted">{[p.brand, contentText(p), p.category].filter(Boolean).join(' · ')}</p></div></div></td>
              <td className="truncate px-3 text-muted">{where(p)}</td>
              <td className="px-3">{p.next_expiry ? <div className="max-w-44"><p className={cn('num flex justify-between text-sm font-semibold', STATUS_TEXT[p.expiry_status])}><span className="leading-snug">{expiryText(p.next_expiry, p.expiry_status, p.date_type)}</span></p><FreshBand expires={p.next_expiry} status={p.expiry_status} className="mt-1.5" /></div> : <span className="text-faint">–</span>}</td>
              <td className="num px-3 text-right text-muted">{money(p.value)}</td>
              <td className="px-3">{picked ? qty(p.quantity, p.unit) : <QuickQty p={p} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function Bulk({ picked, items, onDone, all }: { picked: Set<string>; items: Product[]; onDone: () => void; all: () => void }) {
  const { on } = useSession()
  const { data: meta } = useMeta()
  const stock = useStock()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const [move, setMove] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const chosen = items.filter((i) => picked.has(i.id))
  const inStock = chosen.filter((p) => p.quantity > 0)
  const lots = async () => (await Promise.all(inStock.map((p) => api.get<Lot[]>(`/products/${p.id}/lots`)))).flat()
  const act = (work: () => Promise<unknown>, text: string) => void run(work, text).then((ok) => ok && onDone())
  const takeAll = async (kind: 'consume' | 'waste') => {
    if (await confirm({ title: `${plural(inStock.length, 'Produkt', 'Produkte')} vollständig ${kind === 'waste' ? 'entsorgen' : 'verbrauchen'}?`, text: 'Gebucht wird der gesamte Bestand. Du kannst das rückgängig machen.', action: kind === 'waste' ? 'Entsorgen' : 'Verbrauchen' }))
      act(() => api.post<Operation>('/stock/take', { kind, lines: inStock.map((p) => ({ product_id: p.id, quantity: p.quantity })) }), kind === 'waste' ? 'Entsorgt' : 'Verbraucht')
  }
  return (
    <div role="toolbar" aria-label="Aktionen für die Auswahl" className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-2xl items-center gap-1 rounded-card bg-ink p-2 pl-4 text-bg shadow-pop lg:bottom-6 lg:left-[18rem]">
      <button type="button" className="num mr-auto font-semibold" onClick={all}>{picked.size ? `${picked.size} gewählt` : 'Alle wählen'}</button>
      {([
        [PackageMinus, 'Verbrauchen', () => void takeAll('consume'), !inStock.length], [Trash2, 'Entsorgen', () => void takeAll('waste'), !inStock.length], [ArrowRightLeft, 'Umlagern', () => setMove(true), !inStock.length],
        ...(on('labels') ? [[Printer, 'Etiketten drucken', () => void run(async () => stock.labels({ lots: (await lots()).map((l) => l.id) })), !inStock.length] as const] : []),
        ...(on('shopping') ? [[ShoppingBasket, 'Auf die Einkaufsliste', () => act(async () => {
          const [list] = await api.get<ShoppingListRow[]>('/shopping/lists')
          for (const p of chosen) await api.post(`/shopping/lists/${list!.id}/items`, { product_id: p.id, quantity: Math.max((p.target_stock ?? p.min_stock) - p.quantity, 1), unit: p.unit })
          return true
        }, 'Auf der Einkaufsliste'), !chosen.length] as const] : []),
      ] as const).map(([Icon, label, onClick, off]) => <button key={label} type="button" aria-label={label} title={label} disabled={busy || off} onClick={onClick} className="grid size-11 place-items-center rounded-field hover:bg-bg/15 disabled:opacity-40"><Icon className="size-5" aria-hidden /></button>)}
      <button type="button" aria-label="Auswahl beenden" onClick={onDone} className="grid size-11 place-items-center rounded-field hover:bg-bg/15"><X className="size-5" aria-hidden /></button>
      {move && <Modal open onClose={() => setMove(false)} title="Umlagern" description={plural(inStock.length, 'Produkt', 'Produkte')} footer={<Button size="lg" variant="primary" busy={busy} disabled={!target} onClick={() => act(async () => {
        const ids = (await lots()).filter((l) => l.location_id !== target).map((l) => l.id)
        return ids.length ? api.post<Operation>('/stock/transfer', { lot_ids: ids, location_id: target }) : true
      }, 'Umgelagert')}>Umlagern</Button>}><PlaceGrid places={meta?.locations ?? []} value={target} onChange={setTarget} /></Modal>}
    </div>
  )
}
