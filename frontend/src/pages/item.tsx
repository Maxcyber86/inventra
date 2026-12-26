import { FileText, HandHelping, PackageX, Pencil, Plus, Printer, ReceiptText, Recycle, RotateCcw, ShieldCheck, Trash2, Wrench, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, fileUrl } from '@/lib/api'
import { useAction, useApi, useSession } from '@/lib/data'
import { bytes, day, daysBetween, money, plural, relativeDay, today } from '@/lib/format'
import type { ItemDetail } from '@/lib/types'
import { Badge, Button, Card, Empty, Field, IconButton, Input, LoadError, Menu, Rows, Section } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { PhotoButton, Thumb } from '@/components/domain'
import { CONDITION, ItemForm } from '@/components/item-form'
import { Page } from '@/components/shell'
import { useStock } from '@/components/stock'

export function ItemPage() {
  const { id = '' } = useParams()
  const { canWrite, on } = useSession()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const stock = useStock()
  const { busy, run } = useAction()
  const { data: i, error, refetch } = useApi<ItemDetail>(`/items/${id}`, ['items'])
  const [sheet, setSheet] = useState<'edit' | 'lend' | null>(null)
  if (error && !i) return <Page title="Gegenstand" back="/gegenstaende">{error.status === 404 ? <Empty icon={PackageX} title="Diesen Gegenstand gibt es nicht mehr" /> : <LoadError error={error} retry={() => void refetch()} />}</Page>
  if (!i) return <Page title=" " back="/gegenstaende"><Rows /></Page>
  const patch = (body: Partial<ItemDetail>, text: string) => void run(() => api.patch(`/items/${id}`, body), text)
  const attach = (kind: 'photo' | 'receipt' | 'document') => (file: Blob, original: File) => void run(() => api.upload(`/items/${id}/files?kind=${kind}`, file, original.name), 'Angehängt')
  const photos = i.assets.filter((a) => a.kind === 'photo')
  const docs = i.assets.filter((a) => a.kind !== 'photo')
  const left = i.warranty_until ? daysBetween(today(), i.warranty_until) : null
  const row = (k: string, v: ReactNode) => v ? <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="num min-w-0 text-right font-medium break-words">{v}</dd></div> : null
  return (
    <Page title={i.name} back="/gegenstaende" sub={<span className="num">{i.number}</span>} actions={canWrite && <Menu trigger={<IconButton icon={Pencil} label="Gegenstand bearbeiten" />} items={[
      { label: 'Bearbeiten', icon: Pencil, onSelect: () => setSheet('edit') },
      i.status === 'lent' ? { label: 'Zurück erhalten', icon: RotateCcw, onSelect: () => patch({ status: 'active', lent_to: '' }, 'Wieder da') } : { label: 'Verleihen', icon: HandHelping, hidden: i.status === 'disposed', onSelect: () => setSheet('lend') },
      i.status === 'disposed' ? { label: 'Wieder aufnehmen', icon: RotateCcw, onSelect: () => patch({ status: 'active' }, 'Wieder aufgenommen') } : { label: 'Ausmustern', icon: Recycle, onSelect: () => patch({ status: 'disposed' }, 'Ausgemustert') },
      { label: 'Endgültig löschen', icon: Trash2, danger: true, separator: true, hidden: i.status !== 'disposed', onSelect: () => void confirm({ title: `„${i.name}“ löschen?`, text: 'Belege und Fotos werden mit gelöscht. Das lässt sich nicht rückgängig machen.', action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/items/${id}`), 'Gelöscht').then((d) => d && navigate('/gegenstaende', { replace: true })) }) },
    ]} />}>
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-10">
        <div className="space-y-7">
          <div className="flex gap-5"><Thumb image={i.image_id} icon={i.category_icon ?? 'package'} fit="cover" className="size-32 rounded-card sm:size-44" /><div className="flex min-w-0 flex-col justify-center gap-2.5"><p className="text-lg text-muted">{[i.manufacturer, i.model].filter(Boolean).join(' ') || i.category}</p><div className="flex flex-wrap gap-2"><Badge tone={i.condition === 'defective' ? 'unsafe' : 'neutral'}>{CONDITION[i.condition]}</Badge>{i.status === 'lent' && <Badge tone="accent" icon={HandHelping}>Verliehen{i.lent_to && ` an ${i.lent_to}`}</Badge>}{i.status === 'disposed' && <Badge>Ausgemustert</Badge>}{left !== null && <Badge tone={left < 0 ? 'neutral' : left <= 60 ? 'soon' : 'fresh'} icon={ShieldCheck}>{left < 0 ? 'Garantie abgelaufen' : `Garantie ${relativeDay(i.warranty_until!)}`}</Badge>}</div>{on('labels') && <Button icon={Printer} className="self-start" onClick={() => stock.labels({ items: [i.id] })}>Etikett</Button>}</div></div>
          {i.maintenance_days && <Card className="flex flex-wrap items-center gap-4 p-4"><Wrench className="size-6 text-accent" aria-hidden /><div className="flex-1"><p className="font-semibold">{i.next_maintenance ? `Nächste Wartung ${relativeDay(i.next_maintenance)}` : 'Noch nie gewartet'}</p><p className="text-sm text-muted">Alle {plural(i.maintenance_days, 'Tag', 'Tage')}{i.maintained_on && `, zuletzt am ${day(i.maintained_on)}`}</p></div>{canWrite && <Button variant="soft" busy={busy} onClick={() => patch({ maintained_on: today() }, 'Wartung eingetragen')}>Heute erledigt</Button>}</Card>}
          <Section title="Fotos" action={canWrite && <PhotoButton size="sm" variant="soft" icon={Plus} multiple onPhoto={attach('photo')}>Foto</PhotoButton>}>
            {photos.length ? <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">{photos.map((a) => <li key={a.id} className="group relative"><a href={fileUrl(a.id)} target="_blank" rel="noreferrer"><img src={fileUrl(a.id, true)} alt={a.filename || 'Foto'} loading="lazy" className="aspect-square w-full rounded-field object-cover" /></a>{canWrite && <button type="button" aria-label="Foto entfernen" onClick={() => void run(() => api.del(`/items/${id}/files/${a.id}`), 'Foto entfernt')} className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-full bg-black/55 text-white"><X className="size-4" aria-hidden /></button>}</li>)}</ul> : <p className="text-muted">Noch keine Fotos.</p>}
          </Section>
          <Section title="Belege und Dokumente" action={canWrite && <span className="flex gap-2"><PhotoButton size="sm" variant="soft" icon={ReceiptText} accept="image/*,application/pdf" onPhoto={attach('receipt')}>Beleg</PhotoButton><PhotoButton size="sm" variant="soft" icon={FileText} accept="image/*,application/pdf" onPhoto={attach('document')}>Dokument</PhotoButton></span>}>
            {docs.length ? <Card className="divide-y divide-line">{docs.map((a) => <div key={a.id} className="relative flex items-center gap-3 px-4 py-2.5"><span className="text-muted">{a.kind === 'receipt' ? <ReceiptText className="size-5" aria-hidden /> : <FileText className="size-5" aria-hidden />}</span><a href={fileUrl(a.id)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 after:absolute after:inset-0"><span className="block truncate font-semibold">{a.filename || (a.kind === 'receipt' ? 'Beleg' : 'Dokument')}</span><span className="num block text-sm text-muted">{day(a.created_at)} · {bytes(a.size)}</span></a>{canWrite && <IconButton size="sm" icon={X} label="Entfernen" className="relative z-1" onClick={() => void confirm({ title: 'Anhang löschen?', action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/items/${id}/files/${a.id}`), 'Gelöscht') })} />}</div>)}</Card> : <p className="text-muted">Kassenbon, Anleitung oder Garantiekarte sind hier sicher abgelegt.</p>}
          </Section>
        </div>
        <aside className="space-y-5"><Card className="px-4 py-1.5"><dl className="divide-y divide-line">{[row('Ort', i.location ?? 'Nicht zugeordnet'), row('Kategorie', i.category), row('Seriennummer', i.serial), row('Gekauft', [i.purchased_on && day(i.purchased_on), i.supplier].filter(Boolean).join(', ')), row('Preis', i.price !== null && money(i.price)), row('Garantie bis', i.warranty_until && day(i.warranty_until)), ...Object.entries(i.custom).map(([k, v]) => row(k, v))]}</dl></Card>{i.notes && <Card className="p-4"><h2 className="font-bold">Notizen</h2><p className="mt-1.5 whitespace-pre-line text-muted">{i.notes}</p></Card>}</aside>
      </div>
      {sheet === 'edit' && <ItemForm item={i} onClose={() => setSheet(null)} onSaved={() => setSheet(null)} />}
      {sheet === 'lend' && <Lend onClose={() => setSheet(null)} onLend={(lent_to) => { patch({ status: 'lent', lent_to }, 'Verliehen'); setSheet(null) }} />}
    </Page>
  )
}
function Lend({ onClose, onLend }: { onClose: () => void; onLend: (to: string) => void }) {
  const [to, setTo] = useState('')
  return <Modal open size="sm" onClose={onClose} title="Verleihen" footer={<Button size="lg" variant="primary" disabled={!to.trim()} onClick={() => onLend(to.trim())}>Verleihen</Button>}><Field label="An wen?">{(p) => <Input {...p} autoFocus value={to} onChange={(e) => setTo(e.target.value)} />}</Field></Modal>
}
