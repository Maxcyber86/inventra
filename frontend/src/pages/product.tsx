import { Archive, ArchiveRestore, Barcode, ChevronRight, CloudDownload, GitMerge, Heart, History, Leaf, LineChart, PackageMinus, PackagePlus, PackageX, Pencil, Plus, Printer, ShoppingBasket, Trash2, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useSession } from '@/lib/data'
import { day, duration, money, num, plural, qty, unitName } from '@/lib/format'
import type { Forecast, Lot, Movement, ProductDetail, ShoppingListRow } from '@/lib/types'
import { Badge, Button, Card, Empty, Field, IconButton, Input, LoadError, Menu, NumberInput, Rows, Section, Segmented } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { ChartFrame, Line } from '@/components/charts'
import { contentText, ExpiryBadge, FreshBand, Thumb } from '@/components/domain'
import { NutritionCard, NutritionEditor } from '@/components/nutrition'
import { ProductPicker } from '@/components/picker'
import { ProductForm } from '@/components/product-form'
import { Page } from '@/components/shell'
import { LotRow, Movements, useStock } from '@/components/stock'

interface Insights { prices: { date: string; price: number; supplier: string | null }[]; history: { date: string; quantity: number }[]; forecast: Forecast | null }

export function ProductPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const { canWrite, on } = useSession()
  const stock = useStock()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const { data: p, error, refetch } = useApi<ProductDetail>(`/products/${id}`, ['products', 'stock'])
  const { data: lots } = useApi<Lot[]>(`/products/${id}/lots`, ['stock', 'products'])
  const { data: moves } = useApi<Movement[]>('/stock/movements', ['stock'], { product_id: id, limit: 30 })
  const [sheet, setSheet] = useState<'edit' | 'merge' | 'codes' | 'nutrition' | null>(null)
  const linked = params.get('lot')
  useEffect(() => {
    if (!linked) return
    stock.lot(linked)
    setParams((x) => (x.delete('lot'), x), { replace: true })
  }, [linked]) // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !p) return <Page title="Produkt" back="/inventar">{error.status === 404 ? <Empty icon={PackageX} title="Dieses Produkt gibt es nicht mehr">Es wurde möglicherweise mit einem anderen zusammengeführt.</Empty> : <LoadError error={error} retry={() => void refetch()} />}</Page>
  if (!p) return <Page title=" " back="/inventar"><Rows /></Page>
  const patch = (body: Partial<ProductDetail>, text?: string) => void run(() => api.patch(`/products/${id}`, body), text)
  const toList = () => void run(async () => {
    const [list] = await api.get<ShoppingListRow[]>('/shopping/lists')
    await api.post(`/shopping/lists/${list!.id}/items`, { product_id: p.id, quantity: Math.max((p.target_stock ?? p.min_stock) - p.quantity, 1), unit: p.unit })
    return true
  }, 'Auf der Einkaufsliste')
  const content = contentText(p)
  return (
    <Page title={p.name} back="/inventar" sub={[p.brand, content, p.category].filter(Boolean).join(' · ')} actions={canWrite && <>
      <IconButton icon={Heart} label={p.favorite ? 'Kein Favorit mehr' : 'Als Favorit merken'} aria-pressed={p.favorite} className={cn('hidden sm:inline-grid', p.favorite && '[&_svg]:fill-unsafe-mark [&_svg]:text-unsafe-mark')} onClick={() => patch({ favorite: !p.favorite })} />
      <Menu trigger={<IconButton icon={Pencil} label="Produkt bearbeiten" />} items={[
        { label: 'Bearbeiten', icon: Pencil, onSelect: () => setSheet('edit') }, { label: 'Barcodes und Gebinde', icon: Barcode, onSelect: () => setSheet('codes') },
        { label: 'Nährwerte', icon: Leaf, hidden: p.kind !== 'food', onSelect: () => setSheet('nutrition') },
        { label: p.favorite ? 'Kein Favorit mehr' : 'Als Favorit merken', icon: Heart, onSelect: () => patch({ favorite: !p.favorite }) },
        { label: 'Produktdaten aktualisieren', icon: CloudDownload, disabled: !p.barcodes.length, onSelect: () => void run(() => api.post<{ changed: string[] | number | boolean }>(`/products/${id}/refresh`), (r) => ((Array.isArray(r.changed) ? r.changed.length : r.changed) ? 'Produktdaten ergänzt' : 'Alles ist aktuell')) },
        { label: 'Mit Doppeltem zusammenführen', icon: GitMerge, separator: true, onSelect: () => setSheet('merge') },
        p.archived ? { label: 'Aus dem Archiv holen', icon: ArchiveRestore, onSelect: () => patch({ archived: false }, 'Wieder im Inventar') } : { label: 'Archivieren', icon: Archive, danger: true, disabled: p.quantity > 0, onSelect: () => void confirm({ title: 'Produkt archivieren?', text: 'Es verschwindet aus Listen und Vorschlägen. Der Verlauf bleibt erhalten.', action: 'Archivieren' }).then((ok) => ok && patch({ archived: true }, 'Archiviert')) },
      ]} />
    </>}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8">
        <div className="space-y-8">
          <div className="flex gap-4 sm:gap-6">
            <Thumb image={p.image_id} icon={p.category_icon} className="size-28 rounded-card sm:size-40" />
            <div className="flex min-w-0 flex-1 flex-col justify-center">
              <p className="num text-[2.5rem] leading-none font-bold sm:text-5xl">{num(p.quantity)}<span className="ml-2 text-lg font-semibold text-muted">{unitName(p.unit, p.quantity)}</span></p>
              <p className="num mt-1.5 text-muted">{p.content_amount && p.content_unit && p.quantity !== 1 && p.quantity > 0 ? `entspricht ${qty(p.quantity * p.content_amount, p.content_unit)}` : p.locations.map((l) => l.name).join(', ')}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {p.next_expiry && <ExpiryBadge expires={p.next_expiry} status={p.expiry_status} type={p.date_type} />}
                {p.low && <Badge tone="soon" icon={TriangleAlert}>{p.out ? 'Ausverkauft' : `Unter Mindestbestand (${num(p.min_stock)})`}</Badge>}
                {p.archived && <Badge icon={Archive}>Archiviert</Badge>}
              </div>
            </div>
          </div>
          {p.next_expiry && <FreshBand expires={p.next_expiry} status={p.expiry_status} className="h-2.5" />}
          {canWrite && !p.archived && (
            <div className="grid grid-cols-2 gap-2.5 sm:flex">
              <Button size="lg" variant="primary" icon={PackagePlus} onClick={() => stock.intake(p)}>Einbuchen</Button>
              <Button size="lg" icon={PackageMinus} disabled={p.quantity <= 0} onClick={() => stock.take(p)}>Verbrauchen</Button>
              {on('shopping') && <Button size="lg" icon={ShoppingBasket} busy={busy} onClick={toList}>Einkaufsliste</Button>}
              {on('labels') && <Button size="lg" icon={Printer} disabled={!lots?.length} onClick={() => stock.labels({ lots: lots!.map((l) => l.id) })}>Etiketten</Button>}
            </div>
          )}
          <Section title="Bestand">
            {!lots ? <Rows n={2} /> : lots.length ? <Card className="divide-y divide-line">{lots.map((l) => <LotRow key={l.id} lot={l} showProduct={false} />)}</Card> : <Card className="px-4 py-5 text-muted">Zurzeit ist nichts davon da.</Card>}
          </Section>
          <Trend id={id} unit={p.unit} />
          <Section title={<span className="flex items-center gap-2"><History className="size-5 text-muted" aria-hidden />Verlauf</span>}>{moves?.length ? <Card className="px-4 py-1"><Movements rows={moves} /></Card> : <p className="text-muted">Noch keine Buchungen.</p>}</Section>
        </div>
        <Facts p={p} onCodes={() => setSheet('codes')} onNutrition={canWrite ? () => setSheet('nutrition') : undefined} />
      </div>
      {sheet === 'edit' && <ProductForm product={p} onClose={() => setSheet(null)} onSaved={() => setSheet(null)} />}
      {sheet === 'nutrition' && <NutritionEditor p={p} onClose={() => setSheet(null)} />}
      {sheet === 'codes' && <Codes p={p} onClose={() => setSheet(null)} />}
      {sheet === 'merge' && <ProductPicker open onClose={() => setSheet(null)} title="Welches Produkt ist doppelt?" onPick={(other) => {
        setSheet(null)
        if (other.id !== p.id) void confirm({ title: `„${other.name}“ auflösen?`, text: `Bestand, Barcodes, Verlauf und Rezepte gehen zu „${p.name}“ über. Das lässt sich nicht rückgängig machen.`, action: 'Zusammenführen', danger: true }).then((ok) => ok && run(() => api.post(`/products/${p.id}/merge`, { remove_id: other.id }), 'Zusammengeführt'))
      }} />}
    </Page>
  )
}

function Trend({ id, unit }: { id: string; unit: string }) {
  const [view, setView] = useState<'stock' | 'price'>('stock')
  const { data } = useApi<Insights>(`/products/${id}/insights`, ['stock'])
  if (!data || (data.history.length < 2 && data.prices.length < 1)) return null
  const f = data.forecast
  return (
    <Section title={<span className="flex items-center gap-2"><LineChart className="size-5 text-muted" aria-hidden />Entwicklung</span>} action={<Segmented label="Diagramm" value={view} onChange={setView} options={[{ value: 'stock', label: 'Bestand' }, { value: 'price', label: 'Preis' }]} />}>
      <Card className="p-4 sm:p-5">
        {f && view === 'stock' && <p className="mb-7"><span className="font-semibold">{f.quantity > 0 ? `Reicht noch etwa ${duration(f.days_left)}.` : 'Aufgebraucht.'}</span> <span className="text-muted">Verbrauch im Schnitt {qty(f.per_week, unit)} je Woche{f.reliable ? '.' : ', bisher aus wenigen Buchungen geschätzt.'}</span></p>}
        {view === 'stock' ? (data.history.length > 1 ? <ChartFrame columns={['Tag', 'Bestand']} rows={data.history.map((h) => [day(h.date), qty(h.quantity, unit)])}><Line step label="Bestandsverlauf" points={data.history.map((h) => ({ date: h.date, value: h.quantity }))} format={(n) => num(n)} /></ChartFrame> : <p className="py-4 text-muted">Der Verlauf erscheint, sobald es Buchungen an mehreren Tagen gibt.</p>)
          : data.prices.length ? <div className="pt-4"><ChartFrame columns={['Tag', 'Händler', `Preis je ${unitName(unit)}`]} rows={data.prices.map((x) => [day(x.date), x.supplier ?? '–', money(x.price)])}><Line label="Preisverlauf" points={data.prices.map((x) => ({ date: x.date, value: x.price, note: x.supplier }))} format={money} /></ChartFrame></div> : <p className="py-4 text-muted">Beim Einbuchen angegebene Preise erscheinen hier.</p>}
      </Card>
    </Section>
  )
}

function Facts({ p, onCodes, onNutrition }: { p: ProductDetail; onCodes: () => void; onNutrition?: () => void }) {
  const row = (k: string, v: ReactNode) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted">{k}</dt><dd className="num text-right font-medium">{v}</dd></div>
  return (
    <aside className="space-y-5 lg:pt-1">
      <Card className="px-4 py-2"><dl className="divide-y divide-line">
        {row('Warenwert', money(p.value))}
        {row('Mindestbestand', p.min_stock ? qty(p.min_stock, p.unit) : 'Keiner')}
        {p.target_stock ? row('Zielbestand', qty(p.target_stock, p.unit)) : null}
        {p.kind === 'food' && row('Datum', p.date_type === 'use_by' ? 'Verbrauchsdatum' : p.date_type === 'best_before' ? 'MHD' : 'Ohne')}
        {p.days_after_open !== null && row('Nach dem Öffnen', plural(p.days_after_open, 'Tag', 'Tage'))}
        {p.days_after_freeze !== null && row('Eingefroren', duration(p.days_after_freeze))}
        {p.days_after_thaw !== null && row('Nach dem Auftauen', plural(p.days_after_thaw, 'Tag', 'Tage'))}
        <div className="py-2"><dt className="sr-only">Barcodes</dt><dd><button type="button" onClick={onCodes} className="flex w-full items-center justify-between gap-3 text-left"><span className="text-muted">Barcodes</span><span className="num flex min-w-0 items-center gap-1 font-medium"><span className="truncate">{p.barcodes.length ? p.barcodes.map((b) => b.code).join(', ') : 'Keiner'}</span><ChevronRight className="size-4 shrink-0 text-faint" aria-hidden /></span></button></dd></div>
      </dl></Card>
      {p.allergens.length > 0 && <Card className="p-4"><h3 className="font-bold">Allergene</h3><p className="mt-1">{p.allergens.join(', ')}</p><p className="mt-1.5 text-sm text-muted">Maßgeblich ist immer die Angabe auf der Packung.</p></Card>}
      {p.kind === 'food' && <NutritionCard p={p} onEdit={onNutrition} />}
      {p.ingredients && <Card className="p-4"><h3 className="font-bold">Zutaten</h3><p className="mt-1.5 text-[0.9375rem] leading-relaxed text-muted">{p.ingredients}</p></Card>}
      {p.notes && <Card className="p-4"><h3 className="font-bold">Notizen</h3><p className="mt-1.5 whitespace-pre-line">{p.notes}</p></Card>}
      {p.external_ref.url && <p className="px-1 text-sm text-faint">Produktdaten von <a href={p.external_ref.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{p.external_ref.label ?? 'Open Food Facts'}</a>{p.external_ref.license && ` (${p.external_ref.license})`}{p.image_attribution && `. Bild: ${p.image_attribution}`}</p>}
    </aside>
  )
}

function Codes({ p, onClose }: { p: ProductDetail; onClose: () => void }) {
  const { canWrite } = useSession()
  const [code, setCode] = useState('')
  const [variant, setVariant] = useState('')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState<number | null>(6)
  const { busy, run } = useAction()
  return (
    <Modal open onClose={onClose} title="Barcodes und Gebinde">
      <div className="space-y-6">
        <section><h3 className="mb-1 font-bold">Barcodes</h3>
          <ul className="divide-y divide-line">{p.barcodes.map((b) => <li key={b.id} className="flex min-h-12 items-center gap-3"><span className="num flex-1 font-medium break-all">{b.code}</span>{b.variant && <Badge>{b.variant}, {num(b.amount ?? 1)} {unitName(p.unit, b.amount ?? 1)}</Badge>}{canWrite && <IconButton size="sm" icon={X} label={`${b.code} entfernen`} onClick={() => void run(() => api.del(`/products/${p.id}/barcodes/${b.id}`))} />}</li>)}{!p.barcodes.length && <li className="py-2 text-muted">Noch keiner hinterlegt.</li>}</ul>
          {canWrite && <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/products/${p.id}/barcodes`, { code, variant_id: variant || null }), 'Barcode zugeordnet').then((ok) => ok && setCode('')) }}>
            <Input aria-label="Neuer Barcode" placeholder="Barcode" className="num" value={code} onChange={(e) => setCode(e.target.value)} />
            {p.variants.length > 0 && <select aria-label="Gebinde" value={variant} onChange={(e) => setVariant(e.target.value)} className="h-11 max-w-36 rounded-field border border-line-strong/80 bg-surface px-2"><option value="">Einzeln</option>{p.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
            <Button type="submit" icon={Plus} busy={busy} disabled={code.trim().length < 4}>Zuordnen</Button>
          </form>}
        </section>
        <section className="border-t border-line pt-4"><h3 className="font-bold">Gebinde</h3><p className="mb-1 text-sm text-muted">Hat der Sixpack einen eigenen Barcode, bucht ein Scan gleich sechs Stück.</p>
          <ul className="divide-y divide-line">{p.variants.map((v) => <li key={v.id} className="flex min-h-12 items-center gap-3"><span className="flex-1 font-medium">{v.name}</span><span className="num text-muted">{qty(v.amount, p.unit)}</span>{canWrite && <IconButton size="sm" icon={Trash2} label={`${v.name} entfernen`} onClick={() => void run(() => api.del(`/products/${p.id}/variants/${v.id}`))} />}</li>)}</ul>
          {canWrite && <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/products/${p.id}/variants`, { name, amount }), 'Gebinde angelegt').then((ok) => ok && setName('')) }}>
            <Field label="Name" className="flex-1">{(f) => <Input {...f} placeholder="Sixpack" value={name} onChange={(e) => setName(e.target.value)} />}</Field><Field label={unitName(p.unit, 2)} className="w-24">{(f) => <NumberInput {...f} value={amount} onChange={setAmount} />}</Field><Button type="submit" busy={busy} disabled={!name.trim() || !amount}>Anlegen</Button>
          </form>}
        </section>
      </div>
    </Modal>
  )
}
