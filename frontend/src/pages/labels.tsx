import { Copy, Download, LayoutTemplate, MoreHorizontal, Pencil, Plus, Printer, RotateCcw, Star, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/lib/api'
import { useAction, useApi, useSession } from '@/lib/data'
import { ago, num, plural } from '@/lib/format'
import type { LabelTemplate, Lot, Printer as PrinterRow, PrintJob } from '@/lib/types'
import { Badge, Button, Card, Checkbox, Empty, IconButton, LoadError, Menu, Rows, Section, Segmented, Skeleton } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { Thumb } from '@/components/domain'
import { jobUrl, openPdf, useLabelPreview } from '@/components/label-sheet'
import { Page } from '@/components/shell'
import { useStock } from '@/components/stock'

const STATUS: Record<string, { label: string; tone: 'neutral' | 'accent' | 'fresh' | 'unsafe' }> = { created: { label: 'PDF erstellt', tone: 'neutral' }, ready: { label: 'PDF erstellt', tone: 'neutral' }, queued: { label: 'Wartet auf Drucker', tone: 'accent' }, printing: { label: 'Druckt', tone: 'accent' }, done: { label: 'Gedruckt', tone: 'fresh' }, printed: { label: 'Gedruckt', tone: 'fresh' }, failed: { label: 'Fehlgeschlagen', tone: 'unsafe' } }

export function Labels() {
  const { canWrite } = useSession()
  const [view, setView] = useState<'templates' | 'print' | 'history'>('templates')
  return (
    <Page title="Etiketten" actions={canWrite && <Button variant="primary" icon={Plus} aria-label="Neue Vorlage" className="px-3.5" asChild><Link to="/etiketten/vorlage/neu"><Plus className="size-4.5" aria-hidden /><span className="hidden sm:inline">Neue Vorlage</span></Link></Button>}>
      <Segmented className="mb-6 w-full sm:w-auto" label="Ansicht" value={view} onChange={setView} options={[{ value: 'templates', label: 'Vorlagen' }, { value: 'print', label: 'Drucken' }, { value: 'history', label: 'Verlauf' }]} />
      {view === 'templates' ? <Templates /> : view === 'print' ? <PrintStock /> : <History />}
    </Page>
  )
}

function Templates() {
  const { data, error, refetch } = useApi<{ templates: LabelTemplate[] }>('/labels/templates', ['labels'])
  if (error && !data) return <LoadError error={error} retry={() => void refetch()} />
  if (!data) return <Rows />
  return <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.templates.map((t) => <TemplateCard key={t.id} t={t} />)}</ul>
}
function TemplateCard({ t }: { t: LabelTemplate }) {
  const { canWrite } = useSession()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { run } = useAction()
  const preview = useLabelPreview(t, {})
  const body = { name: t.name, width_mm: t.width_mm, height_mm: t.height_mm, sheet: t.sheet, elements: t.elements, is_default: t.is_default }
  return (
    <li className="relative rounded-card border border-line bg-surface hover:border-line-strong">
      <div className="flex h-44 items-center justify-center rounded-t-card bg-sunken p-5">{preview.url ? <img src={preview.url} alt="" className="max-h-full max-w-full bg-white shadow-md" /> : <Skeleton className="h-24 w-40 bg-line" />}</div>
      <div className="flex items-center gap-2 py-3 pr-2 pl-4"><div className="min-w-0 flex-1"><Link to={`/etiketten/vorlage/${t.id}`} className="block truncate font-semibold after:absolute after:inset-0">{t.name}</Link><p className="num text-sm text-muted">{num(t.width_mm)} × {num(t.height_mm)} mm{t.sheet && `, ${t.sheet.cols * t.sheet.rows} je A4-Bogen`}</p></div>{t.is_default && <Badge tone="accent">Standard</Badge>}
        {canWrite && <div className="relative z-1"><Menu trigger={<IconButton icon={MoreHorizontal} label={`${t.name}: Optionen`} />} items={[
          { label: 'Bearbeiten', icon: Pencil, onSelect: () => void navigate(`/etiketten/vorlage/${t.id}`) }, { label: 'Als Standard', icon: Star, disabled: t.is_default, onSelect: () => void run(() => api.put(`/labels/templates/${t.id}`, { ...body, is_default: true }), `${t.name} ist jetzt Standard`) },
          { label: 'Duplizieren', icon: Copy, onSelect: () => void run(() => api.post('/labels/templates', { ...body, name: `${t.name} Kopie`.slice(0, 80), is_default: false }), 'Kopie angelegt') },
          { label: 'Löschen', icon: Trash2, danger: true, disabled: t.is_default, onSelect: () => void confirm({ title: `„${t.name}“ löschen?`, action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/labels/templates/${t.id}`), 'Vorlage gelöscht') }) },
        ]} /></div>}</div>
    </li>
  )
}

/** Stapeldruck: Bestände auswählen, dann ein Dokument für alle. */
function PrintStock() {
  const stock = useStock()
  const { data } = useApi<Lot[]>('/stock/lots', ['stock'], { limit: 500 })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [only, setOnly] = useState<'new' | 'frozen' | 'all'>('new')
  if (!data) return <Rows />
  const recent = Date.now() - 7 * 86_400_000
  const rows = [...data].filter((l) => (only === 'all' ? true : only === 'frozen' ? l.frozen : new Date(l.created_at).getTime() > recent)).sort((a, b) => b.created_at.localeCompare(a.created_at))
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const visible = rows.filter((r) => picked.has(r.id)).length
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><Segmented label="Bestände" value={only} onChange={setOnly} options={[{ value: 'new', label: 'Letzte 7 Tage' }, { value: 'frozen', label: 'Eingefroren' }, { value: 'all', label: 'Alle' }]} />{rows.length > 0 && <Button size="sm" variant="quiet" onClick={() => setPicked(visible === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}>{visible === rows.length ? 'Keine' : 'Alle auswählen'}</Button>}</div>
      {rows.length ? <Card className="divide-y divide-line">{rows.map((l) => <label key={l.id} className="flex cursor-pointer items-center gap-3.5 px-4 py-2.5"><Checkbox checked={picked.has(l.id)} onCheckedChange={() => toggle(l.id)} /><Thumb image={l.product_image_id} icon={l.category_icon} className="size-11" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{l.product_name}</span><span className="num block truncate text-sm text-muted">{[l.number, l.location, ago(l.created_at)].filter(Boolean).join(' · ')}</span></span></label>)}</Card> : <Empty icon={Printer} title="Hier gibt es nichts zu drucken">Sobald du Ware einbuchst, erscheint sie in dieser Auswahl.</Empty>}
      {picked.size > 0 && <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 lg:bottom-6"><Button size="lg" variant="primary" icon={Printer} className="w-full shadow-pop" onClick={() => stock.labels({ lots: [...picked] })}>{plural(picked.size, 'Etikett', 'Etiketten')} drucken</Button></div>}
    </div>
  )
}

function History() {
  const { data } = useApi<PrintJob[]>('/labels/jobs', ['printjobs', 'labels'])
  const { data: printers } = useApi<PrinterRow[]>('/printers', ['labels'])
  const { busy, run } = useAction()
  if (!data) return <Rows />
  if (!data.length) return <Empty icon={LayoutTemplate} title="Noch nichts gedruckt">Jeder Druck bleibt hier abrufbar und lässt sich wiederholen.</Empty>
  return (
    <Section title="Letzte Drucke"><Card className="divide-y divide-line">{data.map((j) => {
      const s = STATUS[j.status] ?? { label: j.status, tone: 'neutral' as const }
      return <div key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3"><div className="min-w-0 flex-1 basis-52"><p className="truncate font-semibold">{j.title}</p><p className="num text-sm text-muted">{ago(j.created_at)} · {plural(j.count * j.copies, 'Etikett', 'Etiketten')}{j.printer_id && ` · ${printers?.find((p) => p.id === j.printer_id)?.name ?? 'Drucker'}`}</p>{j.error && <p className="text-sm text-unsafe">{j.error}</p>}</div><Badge tone={s.tone}>{s.label}</Badge><div className="flex"><IconButton icon={Download} label="PDF öffnen" onClick={() => void openPdf(async () => jobUrl(j.id))} /><IconButton icon={RotateCcw} label="Nachdrucken" disabled={busy} onClick={() => (j.printer_id ? void run(() => api.post(`/labels/jobs/${j.id}/reprint`, { printer_id: j.printer_id }), 'Erneut gesendet') : void openPdf(async () => jobUrl(j.id)))} /></div></div>
    })}</Card></Section>
  )
}
