import { Archive, ArrowRight, CalendarSync, ChevronDown, CircleAlert, CornerUpLeft, ListPlus, MoreHorizontal, PackagePlus, Pencil, Plus, ShoppingBasket, Sparkles, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { queryClient, showError, useAction, useApi, useMeta, useSession } from '@/lib/data'
import { num, parseNumber, plural, qty, today } from '@/lib/format'
import { sendOrQueue } from '@/lib/offline'
import type { Day, Page as PageOf, Product, ShoppingItem, ShoppingListRow, Suggestion } from '@/lib/types'
import { Button, Card, Checkbox, Empty, Field, IconButton, Input, LoadError, Menu, NumberInput, Rows, Select, Stepper, SwitchRow } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { CategorySelect, DateInput, LocationSelect, Thumb, UnitSelect } from '@/components/domain'
import { ProductField } from '@/components/picker'
import { Page } from '@/components/shell'

const UNITS = 'stk|stück|g|kg|ml|cl|l|packung|packungen|pkg|flaschen?|dosen?|gläser|glas|bund|beutel|becher|rollen?|tafeln?'
const UNIT_NAME: Record<string, string> = { 'stück': 'Stk', stk: 'Stk', packung: 'Packung', packungen: 'Packung', pkg: 'Packung', flasche: 'Flasche', flaschen: 'Flasche', dose: 'Dose', dosen: 'Dose', glas: 'Glas', 'gläser': 'Glas', bund: 'Bund', beutel: 'Beutel', becher: 'Becher', rolle: 'Rolle', rollen: 'Rolle', tafel: 'Tafel', tafeln: 'Tafel' }
/** „2 kg Kartoffeln“, „6x Eier“ oder „Milch 3“ werden in Menge, Einheit und Name zerlegt. */
export function parseEntry(text: string): { name: string; quantity: number; unit: string | null } {
  const clean = text.trim().replace(/\s+/g, ' ')
  const lead = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(?:x|×)?\\s*(?:(${UNITS})\\b\\.?)?\\s+(.+)$`, 'iu').exec(clean)
  if (lead) return { quantity: parseNumber(lead[1]!) || 1, unit: lead[2] ? (UNIT_NAME[lead[2].toLowerCase()] ?? lead[2].toLowerCase()) : null, name: lead[3]! }
  const tail = new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*(?:(${UNITS})\\.?)?$`, 'iu').exec(clean)
  if (tail && !/\d$/.test(tail[1]!)) return { quantity: parseNumber(tail[2]!) || 1, unit: tail[3] ? (UNIT_NAME[tail[3].toLowerCase()] ?? tail[3].toLowerCase()) : null, name: tail[1]! }
  return { name: clean, quantity: 1, unit: null }
}

export function Shopping() {
  const [params, setParams] = useSearchParams()
  const { canWrite } = useSession()
  const confirm = useConfirm()
  const { run } = useAction()
  const { data: lists, error, refetch } = useApi<ShoppingListRow[]>('/shopping/lists', ['shopping'])
  const list = lists?.find((l) => l.id === params.get('liste')) ?? lists?.[0]
  const path = list ? `/shopping/lists/${list.id}/items` : null
  const { data: items } = useApi<ShoppingItem[]>(path, ['shopping', 'products'])
  const [edit, setEdit] = useState<ShoppingItem | null>(null)
  const [form, setForm] = useState<ShoppingListRow | 'new' | null>(null)
  const [checkout, setCheckout] = useState(false)
  const [doneOpen, setDoneOpen] = useState(true)
  const change = (f: (x: ShoppingItem[]) => ShoppingItem[]) => queryClient.setQueryData<ShoppingItem[]>([path], (x) => f(x ?? []))
  /** Abhaken wirkt sofort und wird ohne Empfang nachgereicht. */
  const toggle = async (i: ShoppingItem) => {
    const checked = !i.checked
    navigator.vibrate?.(12)
    await queryClient.cancelQueries({ queryKey: [path] })
    change((x) => x.map((y) => (y.id === i.id ? { ...y, checked, checked_at: checked ? new Date().toISOString() : null } : y)))
    try {
      await sendOrQueue({ method: 'patch', path: `/shopping/items/${i.id}`, body: { checked } })
    } catch (e) {
      showError(e)
      void queryClient.invalidateQueries({ queryKey: [path] })
    }
  }
  const remove = async (i: ShoppingItem) => {
    change((x) => x.filter((y) => y.id !== i.id))
    try {
      await sendOrQueue({ method: 'delete', path: `/shopping/items/${i.id}` })
      toast.success(`${i.name} entfernt`, { action: { label: 'Rückgängig', onClick: () => void api.post(path!, { name: i.name, product_id: i.product_id, quantity: i.quantity, unit: i.unit, note: i.note, priority: i.priority, category_id: i.product_id ? null : i.category_id, recur_days: i.recur_days }).catch(showError) } })
    } catch (e) {
      showError(e)
      void queryClient.invalidateQueries({ queryKey: [path] })
    }
  }
  const open = items?.filter((i) => !i.checked) ?? []
  const done = items?.filter((i) => i.checked) ?? []
  const aisles = useMemo(() => {
    const map = new Map<string, { order: number; items: ShoppingItem[] }>()
    for (const i of open) {
      const key = i.category ?? 'Sonstiges'
      const g = map.get(key) ?? { order: i.aisle_order, items: [] }
      g.items.push(i)
      map.set(key, g)
    }
    return [...map].sort((a, b) => a[1].order - b[1].order)
  }, [items]) // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !lists) return <Page title="Einkaufen"><LoadError error={error} retry={() => void refetch()} /></Page>
  const total = open.length + done.length
  return (
    <Page title={list?.name ?? 'Einkaufen'} width="max-w-3xl" sub={items && (total ? `${done.length} von ${total} erledigt` : undefined)} actions={list && canWrite && <Menu trigger={<IconButton icon={MoreHorizontal} label="Liste verwalten" />} items={[
      { label: 'Neue Liste', icon: ListPlus, onSelect: () => setForm('new') }, { label: 'Liste bearbeiten', icon: Pencil, onSelect: () => setForm(list) },
      { label: 'Liste archivieren', icon: Archive, danger: true, disabled: (lists?.length ?? 0) < 2, onSelect: () => void confirm({ title: `„${list.name}“ archivieren?`, text: 'Die Liste verschwindet für alle im Haushalt.', action: 'Archivieren' }).then((ok) => ok && run(() => api.put(`/shopping/lists/${list.id}`, { name: list.name, supplier_id: list.supplier_id, sort: list.sort, archived: true }), 'Liste archiviert').then(() => { setParams({}); return true })) },
    ]} />}>
      {lists && lists.length > 1 && <div role="tablist" aria-label="Einkaufslisten" className="rail -mx-4 mb-4 gap-2 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">{lists.map((l) => <button key={l.id} type="button" role="tab" aria-selected={l.id === list?.id} onClick={() => setParams({ liste: l.id }, { replace: true })} className={cn('h-10 shrink-0 rounded-full px-4 font-semibold', l.id === list?.id ? 'bg-ink text-bg' : 'bg-sunken text-muted hover:text-ink')}>{l.name}{l.open > 0 && <span className="num ml-2 font-medium opacity-70">{l.open}</span>}</button>)}</div>}
      {total > 0 && <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Fortschritt" aria-valuenow={done.length} aria-valuemin={0} aria-valuemax={total}><div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(done.length / total) * 100}%` }} /></div>}
      {canWrite && list && <AddRow key={list.id} listId={list.id} auto={Boolean(params.get('neu'))} />}
      {!items ? <Rows /> : (
        <div className="space-y-6">
          {!total && <Empty icon={ShoppingBasket} title="Nichts zu besorgen">Tippe oben ein, was fehlt. „2 kg Kartoffeln“ wird richtig verstanden.</Empty>}
          {total > 0 && !open.length && <div className="rounded-card bg-accent-soft p-5 text-center"><p className="text-lg font-bold text-accent-strong">Alles im Korb</p><p className="text-muted">Buche den Einkauf jetzt ein, dann stimmt auch der Bestand.</p></div>}
          {aisles.map(([name, { items: rows }]) => (
            <section key={name} aria-label={name}>
              {(aisles.length > 1 || name !== 'Sonstiges') && <h2 className="mb-2 px-1 text-sm font-bold text-muted">{name}</h2>}
              <Card className="divide-y divide-line overflow-hidden"><AnimatePresence initial={false}>{rows.map((i) => <Entry key={i.id} item={i} canWrite={canWrite} toggle={() => void toggle(i)} edit={() => setEdit(i)} />)}</AnimatePresence></Card>
            </section>
          ))}
          {done.length > 0 && (
            <section aria-label="Erledigt">
              <div className="mb-2 flex items-center justify-between"><button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)} className="flex h-10 items-center gap-1.5 px-1 text-sm font-bold text-muted">Im Korb ({done.length})<ChevronDown className={cn('size-4 transition-transform', !doneOpen && '-rotate-90')} aria-hidden /></button>
                {canWrite && <Button size="sm" variant="quiet" onClick={() => void confirm({ title: 'Ohne Einbuchen abschließen?', text: `${plural(done.length, 'Eintrag verschwindet', 'Einträge verschwinden')} von der Liste. Der Bestand ändert sich nicht.`, action: 'Abschließen' }).then((ok) => ok && run(() => api.post(`/shopping/lists/${list!.id}/clear`), 'Aufgeräumt'))}>Nur aufräumen</Button>}</div>
              {doneOpen && <Card className="divide-y divide-line overflow-hidden">{done.map((i) => <Entry key={i.id} item={i} canWrite={canWrite} toggle={() => void toggle(i)} edit={() => setEdit(i)} />)}</Card>}
              {canWrite && <Button variant="primary" size="lg" icon={PackagePlus} className="mt-4 w-full" onClick={() => setCheckout(true)}>{plural(done.length, 'Eintrag', 'Einträge')} einbuchen</Button>}
            </section>
          )}
          {canWrite && list && <Suggestions listId={list.id} present={items} />}
        </div>
      )}
      {edit && <ItemSheet item={edit} lists={lists ?? []} onClose={() => setEdit(null)} remove={() => { void remove(edit); setEdit(null) }} />}
      {form && <ListForm list={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); setParams({ liste: id }) }} />}
      {checkout && list && <Checkout list={list} items={done} onClose={() => setCheckout(false)} />}
    </Page>
  )
}

function Entry({ item: i, toggle, edit, canWrite }: { item: ShoppingItem; toggle: () => void; edit: () => void; canWrite: boolean }) {
  return (
    <motion.div layout="position" exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="flex min-h-16 items-center bg-surface">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 self-stretch py-2 pl-4">
        <Checkbox round checked={i.checked} disabled={!canWrite} onCheckedChange={toggle} aria-label={`${i.name} ${i.checked ? 'zurücklegen' : 'abhaken'}`} />
        {(i.image_id || i.product_id) && <Thumb image={i.image_id} icon={i.category_icon} className={cn('size-11', i.checked && 'opacity-50')} />}
        <span className={cn('min-w-0 flex-1', i.checked && 'text-faint')}>
          <span className={cn('flex items-center gap-1.5 text-[1.0625rem] leading-snug font-semibold', i.checked && 'line-through decoration-1')}>{i.priority && !i.checked && <CircleAlert className="size-4.5 shrink-0 text-soon" aria-label="Wichtig" />}<span className="truncate">{i.name}</span></span>
          {(i.note || i.recur_days || i.quantity !== 1 || i.unit !== 'Stk') && <span className="flex items-center gap-1.5 truncate text-sm text-muted">{(i.quantity !== 1 || i.unit !== 'Stk') && <span className="num font-semibold">{qty(i.quantity, i.unit)}</span>}{i.recur_days && <CalendarSync className="size-3.5" aria-label={`Alle ${i.recur_days} Tage`} />}{i.note && <span className="truncate">{i.note}</span>}</span>}
        </span>
      </label>
      {canWrite && <IconButton icon={MoreHorizontal} label={`${i.name} bearbeiten`} className="mr-1.5 text-faint" onClick={edit} />}
    </motion.div>
  )
}

function AddRow({ listId, auto }: { listId: string; auto?: boolean }) {
  const [text, setText] = useState('')
  const [index, setIndex] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const entry = parseEntry(text)
  const q = useDeferredValue(entry.name.length > 1 ? entry.name : '')
  const { data } = useApi<PageOf<Product>>(q ? '/products' : null, ['products'], { q, limit: 5, sort: 'name' })
  const hits = q && text ? (data?.items ?? []) : []
  const { run } = useAction()
  const add = (product?: Product) => {
    if (!product && !entry.name) return
    const exact = product ?? hits.find((h) => h.name.toLowerCase() === entry.name.toLowerCase())
    const body = { name: exact ? exact.name : entry.name, product_id: exact?.id ?? null, quantity: entry.quantity, unit: entry.unit ?? exact?.unit ?? null }
    setText('')
    setIndex(-1)
    input.current?.focus()
    void run(async () => { await sendOrQueue({ method: 'post', path: `/shopping/lists/${listId}/items`, body }); return true })
  }
  return (
    <form className="relative mb-6" onSubmit={(e) => { e.preventDefault(); add(index >= 0 ? hits[index] : undefined) }}>
      <div className="flex h-13 items-center gap-2 rounded-field border border-line-strong/80 bg-surface pr-1.5 pl-4 focus-within:border-accent">
        <Plus className="size-5 text-accent" aria-hidden />
        <input ref={input} autoFocus={auto} role="combobox" aria-expanded={hits.length > 0} aria-controls="einkauf-vorschlaege" aria-label="Zur Liste hinzufügen" autoComplete="off" enterKeyHint="done" placeholder="Was fehlt?" value={text} onChange={(e) => { setText(e.target.value); setIndex(-1) }}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(-1, Math.min(hits.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))) } else if (e.key === 'Escape') setText('') }} className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint" />
        {text && <Button type="submit" size="sm" variant="primary">Hinzufügen</Button>}
      </div>
      {hits.length > 0 && <ul id="einkauf-vorschlaege" role="listbox" className="absolute inset-x-0 top-full z-20 mt-1.5 overflow-hidden rounded-field border border-line bg-surface py-1 shadow-pop">{hits.map((p, n) => <li key={p.id} role="option" aria-selected={n === index}><button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => add(p)} className={cn('flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-sunken', n === index && 'bg-sunken')}><Thumb image={p.image_id} icon={p.category_icon} className="size-10" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block truncate text-sm text-muted">{p.out ? 'Nicht auf Lager' : `Noch ${qty(p.quantity, p.unit)}`}</span></span>{(entry.quantity !== 1 || entry.unit) && <span className="num text-sm font-semibold">{qty(entry.quantity, entry.unit ?? p.unit)}</span>}</button></li>)}</ul>}
    </form>
  )
}

function Suggestions({ listId, present }: { listId: string; present: ShoppingItem[] }) {
  const { data } = useApi<Suggestion[]>('/shopping/suggestions', ['shopping', 'stock'])
  const { busy, run } = useAction()
  const rows = data?.filter((s) => !present.some((i) => i.product_id === s.product_id)) ?? []
  if (!rows.length) return null
  return (
    <section>
      <div className="mb-2 flex items-center justify-between"><h2 className="flex items-center gap-2 px-1 text-sm font-bold text-muted"><Sparkles className="size-4" aria-hidden />Könnte bald fehlen</h2>{rows.length > 1 && <Button size="sm" variant="quiet" busy={busy} onClick={() => void run(async () => { for (const s of rows) await api.post(`/shopping/lists/${listId}/items`, { product_id: s.product_id, quantity: s.quantity, unit: s.unit }); return true }, `${rows.length} Vorschläge übernommen`)}>Alle übernehmen</Button>}</div>
      <Card className="divide-y divide-line">{rows.slice(0, 12).map((s) => <div key={s.product_id} className="flex items-center gap-3 px-4 py-2.5"><Thumb image={s.image_id} className="size-10" /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{s.name}</p><p className="truncate text-sm text-muted">{s.reason}</p></div><Button size="sm" variant="soft" icon={Plus} disabled={busy} aria-label={`${qty(s.quantity, s.unit)} ${s.name} auf die Liste`} onClick={() => void run(() => api.post(`/shopping/lists/${listId}/items`, { product_id: s.product_id, quantity: s.quantity, unit: s.unit }))}>{qty(s.quantity, s.unit)}</Button></div>)}</Card>
    </section>
  )
}

function ItemSheet({ item, lists, onClose, remove }: { item: ShoppingItem; lists: ShoppingListRow[]; onClose: () => void; remove: () => void }) {
  const [v, setV] = useState({ name: item.name, quantity: item.quantity, unit: item.unit, note: item.note, priority: item.priority, category_id: item.category_id, recur_days: item.recur_days, list_id: item.list_id })
  const { busy, run } = useAction()
  const save = () => {
    const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== (item as unknown as Record<string, unknown>)[k]))
    if (!Object.keys(changed).length) return onClose()
    void run(async () => { await sendOrQueue({ method: 'patch', path: `/shopping/items/${item.id}`, body: changed }); return true }).then((ok) => ok && onClose())
  }
  return (
    <Modal open onClose={onClose} title="Eintrag bearbeiten" footer={<><Button size="lg" variant="danger" icon={Trash2} onClick={remove}>Entfernen</Button><Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim()} onClick={save}>Speichern</Button></>}>
      <div className="space-y-5">
        <Field label="Name">{(p) => <Input {...p} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <div className="flex gap-3"><Stepper className="flex-1" min={0} step={['g', 'ml'].includes(v.unit) ? 50 : 1} value={v.quantity} onChange={(quantity) => setV({ ...v, quantity: quantity || 1 })} /><UnitSelect aria-label="Einheit" className="w-32" value={v.unit} onChange={(unit) => setV({ ...v, unit })} /></div>
        <Field label="Notiz" optional>{(p) => <Input {...p} placeholder="Sorte, Marke, Angebot" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Abteilung">{(p) => <CategorySelect {...p} value={v.category_id} onChange={(category_id) => setV({ ...v, category_id })} empty="Sonstiges" />}</Field>
          <Field label="Wiederholen">{(p) => <Select {...p} value={v.recur_days ?? ''} onChange={(e) => setV({ ...v, recur_days: e.target.value ? Number(e.target.value) : null })}><option value="">Nie</option>{[[7, 'Jede Woche'], [14, 'Alle 2 Wochen'], [30, 'Jeden Monat'], [90, 'Alle 3 Monate']].map(([d, l]) => <option key={d} value={d}>{l}</option>)}{v.recur_days && ![7, 14, 30, 90].includes(v.recur_days) && <option value={v.recur_days}>Alle {v.recur_days} Tage</option>}</Select>}</Field>
        </div>
        {lists.length > 1 && <Field label="Liste">{(p) => <Select {...p} value={v.list_id} onChange={(e) => setV({ ...v, list_id: e.target.value })}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>}</Field>}
        <SwitchRow title="Wichtig" hint="Steht in seiner Abteilung ganz oben." checked={v.priority} onCheckedChange={(priority) => setV({ ...v, priority })} />
      </div>
    </Modal>
  )
}

function ListForm({ list, onClose, onSaved }: { list: ShoppingListRow | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { data: meta } = useMeta()
  const [name, setName] = useState(list?.name ?? '')
  const [supplier, setSupplier] = useState(list?.supplier_id ?? '')
  const { busy, run } = useAction()
  const body = { name: name.trim(), supplier_id: supplier || null, sort: list?.sort ?? 100 }
  return (
    <Modal open size="sm" onClose={onClose} title={list ? 'Liste bearbeiten' : 'Neue Liste'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!body.name} onClick={() => void run(() => (list ? api.put<{ id: string }>(`/shopping/lists/${list.id}`, body) : api.post<{ id: string }>('/shopping/lists', body)), 'Gespeichert').then((r) => r && onSaved(r.id))}>Speichern</Button>}>
      <div className="space-y-5"><Field label="Name">{(p) => <Input {...p} autoFocus placeholder="z. B. Drogerie" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        {meta && meta.suppliers.length > 0 && <Field label="Händler" optional>{(p) => <Select {...p} value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">Beliebig</option>{meta.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>}</div>
    </Modal>
  )
}

interface Line { item: ShoppingItem; product_id: string | null; name: string; quantity: number; unit: string; total: number | null; location_id: string | null; printed_on: Day | null; skip: boolean; food: boolean }
/** Aus Abgehaktem wird Bestand: Ort und Datum ergänzen, Rest ist vorausgefüllt. */
function Checkout({ list, items, onClose }: { list: ShoppingListRow; items: ShoppingItem[]; onClose: () => void }) {
  const { data: meta } = useMeta()
  const { data: known } = useApi<PageOf<Product>>('/products', ['products'], { limit: 500, sort: 'recent' })
  const [lines, setLines] = useState<Line[]>(() => items.map((i) => ({ item: i, product_id: i.product_id, name: i.name, quantity: i.quantity, unit: i.unit, total: null, location_id: null, printed_on: null, skip: false, food: true })))
  const [supplier, setSupplier] = useState<string | null>(null)
  const [date, setDate] = useState<Day | null>(today())
  const { busy, run } = useAction()
  const store = supplier ?? meta?.suppliers.find((s) => s.id === list.supplier_id)?.name ?? ''
  const set = (n: number, patch: Partial<Line>) => setLines((l) => l.map((x, i) => (i === n ? { ...x, ...patch } : x)))
  const place = (l: Line) => l.location_id ?? known?.items.find((p) => p.id === l.product_id)?.default_location_id ?? null
  const create = (n: number, name: string) => void run(() => api.post<Product>('/products', { name, unit: lines[n]!.unit || 'Stk', category_id: lines[n]!.item.category_id })).then((p) => p && set(n, { product_id: p.id, name: p.name, unit: p.unit }))
  const active = lines.filter((l) => !l.skip)
  const open = active.filter((l) => !l.product_id)
  const book = () => void run(() => api.post<{ operation_id: string | null; booked: number }>(`/shopping/lists/${list.id}/checkout`, { supplier: store || null, purchased_on: date, lines: lines.map((l) => ({ item_id: l.item.id, skip: l.skip, product_id: l.product_id, quantity: l.quantity, unit: l.unit, total: l.total, location_id: place(l), printed_on: l.printed_on })) }), (r) => `${plural(r.booked, 'Produkt', 'Produkte')} eingebucht`).then((ok) => ok && onClose())
  return (
    <Modal open full size="lg" onClose={onClose} title="Einkauf einbuchen" footer={<Button size="lg" variant="primary" busy={busy} disabled={open.length > 0} onClick={book}>{active.length ? `${plural(active.length, 'Produkt', 'Produkte')} einbuchen` : 'Ohne Bestand abschließen'}<ArrowRight className="size-5" aria-hidden /></Button>}>
      <div className="mb-5 grid grid-cols-2 gap-4"><Field label="Händler">{(p) => <><Input {...p} list="co-haendler" value={store} onChange={(e) => setSupplier(e.target.value)} /><datalist id="co-haendler">{meta?.suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></>}</Field><Field label="Gekauft am">{(p) => <DateInput {...p} max={today()} value={date} onChange={setDate} />}</Field></div>
      <ul className="space-y-3">
        {lines.map((l, n) => (
          <li key={l.item.id} className={cn('rounded-card border border-line p-3.5', l.skip && 'opacity-55')}>
            <div className="flex items-center gap-3"><Thumb image={l.item.image_id} icon={l.item.category_icon} className="size-11" /><div className="min-w-0 flex-1"><p className={cn('truncate font-semibold', l.skip && 'line-through')}>{l.name}</p>{!l.product_id && !l.skip && <p className="text-sm font-medium text-soon">Noch keinem Produkt zugeordnet</p>}</div><Button size="sm" variant="quiet" icon={l.skip ? CornerUpLeft : undefined} onClick={() => set(n, { skip: !l.skip })}>{l.skip ? 'Doch' : 'Nicht einbuchen'}</Button></div>
            {!l.skip && (l.product_id ? (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[8rem_7rem_1fr_10rem]">
                <Field label={`Menge (${l.unit})`}>{(p) => <NumberInput {...p} value={l.quantity} onChange={(q) => set(n, { quantity: q ?? 1 })} />}</Field>
                <Field label="Preis">{(p) => <NumberInput {...p} placeholder="0,00" value={l.total} onChange={(total) => set(n, { total })} />}</Field>
                <Field label="Lagerort">{(p) => <LocationSelect {...p} value={place(l)} onChange={(location_id) => set(n, { location_id })} />}</Field>
                <Field label="Haltbar bis">{(p) => <DateInput {...p} value={l.printed_on} onChange={(printed_on) => set(n, { printed_on })} />}</Field>
              </div>
            ) : <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="soft" icon={Plus} busy={busy} onClick={() => create(n, l.name)}>Als Produkt anlegen</Button><div className="min-w-52 flex-1"><ProductField value={null} name={null} placeholder="Vorhandenes wählen" onPick={(p) => set(n, { product_id: p.id, name: p.name, unit: l.unit === 'Stk' ? p.unit : l.unit })} /></div></div>)}
          </li>
        ))}
      </ul>
      <p className="num mt-4 text-right font-semibold">{lines.some((l) => l.total) && `Summe ${num(active.reduce((s, l) => s + (l.total ?? 0), 0))}`}</p>
    </Modal>
  )
}
