import { Download, Pencil, Printer as PrinterIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, BASE, saveBlob } from '@/lib/api'
import { showError, useAction, useApi, useSession } from '@/lib/data'
import { plural } from '@/lib/format'
import type { LabelTemplate, Lot, Printer, PrintJob } from '@/lib/types'
import { Button, Field, Note, NumberInput, Select, Skeleton, Stepper } from '@/ui/kit'
import { Modal } from '@/ui/modal'

/** Öffnet das PDF in einem neuen Fenster. Das Fenster muss noch im Tipp-Ereignis entstehen, sonst blockiert es der Browser. */
export async function openPdf(make: () => Promise<string>) {
  const tab = window.open('', '_blank')
  try {
    const url = await make()
    if (tab) tab.location.href = url
    else saveBlob(await (await fetch(url)).blob(), 'Etiketten.pdf')
  } catch (error) {
    tab?.close()
    showError(error)
  }
}
export const jobUrl = (id: string, format = 'pdf') => `${BASE}/labels/jobs/${id}/output?format=${format}`

export function useLabelPreview(template: Omit<LabelTemplate, 'id'> | undefined, target: { lot_id?: string; item_id?: string }) {
  const [url, setUrl] = useState<string>()
  const [error, setError] = useState('')
  const key = JSON.stringify([template, target])
  useEffect(() => {
    if (!template) return
    let current = true
    let made: string | undefined
    const timer = setTimeout(async () => {
      try {
        const { name, width_mm, height_mm, elements, is_default } = template
        const blob = await api.blob('POST', '/labels/preview', { template: { name: name || 'Vorlage', width_mm, height_mm, elements, is_default, sheet: null }, format: 'png', ...target })
        if (!current) return
        made = URL.createObjectURL(blob)
        setUrl((old) => (old && URL.revokeObjectURL(old), made))
        setError('')
      } catch (e) {
        if (current) setError((e as Error).message)
      }
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- der Schlüssel fasst Vorlage und Ziel zusammen
  }, [key])
  return { url, error }
}

export function LabelSheet({ lots = [], items = [], onClose }: { lots?: string[]; items?: string[]; onClose: () => void }) {
  const { data } = useApi<{ templates: LabelTemplate[] }>('/labels/templates', ['labels'])
  const { data: printers } = useApi<Printer[]>('/printers', ['labels'])
  const { data: stock } = useApi<Lot[]>(lots.length ? '/stock/lots' : null, ['stock'], { limit: 500 })
  const undated = stock?.filter((l) => lots.includes(l.id) && l.kind === 'food' && !l.expires_on && !l.printed_on).length ?? 0
  const active = printers?.filter((p) => p.active) ?? []
  const [chosen, setTemplate] = useState<string>()
  const [copies, setCopies] = useState(1)
  const [skip, setSkip] = useState(0)
  const [printer, setPrinter] = useState<string>()
  const template = data?.templates.find((t) => t.id === chosen) ?? data?.templates.find((t) => t.is_default) ?? data?.templates[0]
  const preview = useLabelPreview(template, lots[0] ? { lot_id: lots[0] } : { item_id: items[0] })
  const { canWrite } = useSession()
  const { busy, run } = useAction()
  const printerId = printer ?? active.find((p) => p.is_default)?.id ?? active[0]?.id
  const count = (lots.length + items.length) * copies
  const create = (printer_id: string | null) => api.post<PrintJob>('/labels/jobs', { lot_ids: lots, item_ids: items, template_id: template?.id, printer_id, copies, skip: template?.sheet ? skip : 0 })
  return (
    <Modal open onClose={onClose} title="Etiketten" description={plural(count, 'Etikett', 'Etiketten')} footer={<>
      <Button size="lg" variant={active.length ? 'secondary' : 'primary'} icon={Download} disabled={!template} onClick={() => void openPdf(async () => jobUrl((await create(null)).id))}>PDF öffnen</Button>
      {active.length > 0 && <Button size="lg" variant="primary" icon={PrinterIcon} busy={busy} disabled={!template} onClick={() => void run(() => create(printerId!), 'An den Drucker gesendet').then((ok) => ok && onClose())}>Drucken</Button>}
    </>}>
      <div className="space-y-5">
        <div className="grid min-h-44 place-items-center rounded-field bg-sunken p-5">
          {preview.error ? <p className="text-unsafe">{preview.error}</p> : preview.url ? <img src={preview.url} alt="Vorschau des Etiketts" className="max-h-48 max-w-full bg-white shadow-md" style={{ width: Math.min(300, Number(template?.width_mm ?? 50) * 5) }} /> : <Skeleton className="h-36 w-60" />}
        </div>
        <Field label="Vorlage">{(p) => <Select {...p} value={template?.id ?? ''} onChange={(e) => setTemplate(e.target.value)}>{data?.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>
        {template && canWrite && <Button variant="quiet" className="-mt-3 -ml-3" asChild><Link to={`/etiketten/vorlage/${template.id}`} onClick={onClose}><Pencil className="size-4.5" aria-hidden />Inhalt dieser Vorlage ändern</Link></Button>}
        {undated > 0 && <Note>{lots.length === 1 ? 'Für diese Packung ist kein MHD erfasst, das Etikett bleibt dort leer.' : `Bei ${undated} von ${lots.length} Beständen ist kein MHD erfasst, dort fehlt es auf dem Etikett.`}</Note>}
        <Field label="Exemplare je Etikett">{() => <Stepper value={copies} onChange={(n) => setCopies(Math.max(1, Math.round(n)))} min={1} max={50} label="Exemplare" className="w-full" />}</Field>
        {template?.sheet && <Field label="Bereits benutzte Etiketten auf dem Bogen" hint="Der Druck beginnt danach, so bleibt ein angefangener Bogen brauchbar.">{(p) => <NumberInput {...p} value={skip} onChange={(n) => setSkip(Math.max(0, Math.round(n ?? 0)))} />}</Field>}
        {active.length > 1 && <Field label="Drucker">{(p) => <Select {...p} value={printerId} onChange={(e) => setPrinter(e.target.value)}>{active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>}
      </div>
    </Modal>
  )
}
