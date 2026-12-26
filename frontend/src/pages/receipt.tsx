import { Loader2, RotateCcw, Trash2, TriangleAlert, ZoomIn } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { api, fileUrl } from '@/lib/api'
import { useAction, useApi } from '@/lib/data'
import { today } from '@/lib/format'
import type { Receipt, ReceiptLine } from '@/lib/types'
import { Button, IconButton, LoadError, Note, Rows, Skeleton } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { lineKey, PurchaseEditor, type Draft, type EditLine } from '@/components/purchase-editor'
import { Page } from '@/components/shell'

const toLine = (l: ReceiptLine): EditLine => {
  const sure = Boolean(l.match?.product_id && l.match.confidence >= 0.75)
  return {
    key: lineKey(), kind: l.kind, text: l.text, name: sure ? l.match!.product_name! : l.name || l.text, product_id: sure ? l.match!.product_id : null, quantity: l.quantity || 1, unit: l.unit || 'Stk', total: l.total,
    fresh: sure || l.kind !== 'product' ? undefined : { kind: 'food', category_id: l.category_id ?? null }, location_id: l.location_id ?? null, printed_on: null, date_type: 'best_before',
    alternatives: [...(!sure && l.match?.product_id ? [{ product_id: l.match.product_id, name: l.match.product_name! }] : []), ...(l.match?.alternatives ?? [])], unsure: l.confidence !== 'high' ? 'Schlecht lesbar' : sure && l.match!.confidence < 0.9 ? 'Zuordnung prüfen' : null,
  }
}

export function ReceiptPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const { data: r, error, refetch } = useApi<Receipt>(`/receipts/${id}`, ['receipts'], undefined, { refetchInterval: (q) => (q.state.data?.status === 'pending' ? 4000 : false) })
  const [draft, setDraft] = useState<Draft | null>(null)
  useEffect(() => {
    if (r?.status === 'ready' && !draft) setDraft({ supplier: r.parsed.merchant ?? '', purchased_on: r.parsed.purchased_on ?? today(), total: r.parsed.total ?? null, note: '', lines: (r.parsed.lines ?? []).map(toLine) })
    if (r?.status === 'pending' && draft) setDraft(null)
  }, [r, draft])
  if (r?.status === 'booked') return <Navigate to="/wareneingang" replace />
  const discard = async () => {
    if (await confirm({ title: 'Kassenzettel verwerfen?', text: 'Foto und gelesene Daten werden gelöscht. Am Bestand ändert sich nichts.', action: 'Verwerfen', danger: true })) void run(() => api.del(`/receipts/${id}`), 'Verworfen').then((ok) => ok && navigate('/wareneingang', { replace: true }))
  }
  const image = r?.asset_id && <a href={fileUrl(r.asset_id)} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-card border border-line bg-sunken" aria-label="Kassenzettel groß ansehen"><img src={fileUrl(r.asset_id, true)} alt="Fotografierter Kassenzettel" className="mx-auto max-h-56 object-contain lg:max-h-[70dvh]" /><span className="absolute right-3 bottom-3 grid size-10 place-items-center rounded-full bg-black/55 text-white"><ZoomIn className="size-5" aria-hidden /></span></a>
  return (
    <Page title="Kassenzettel prüfen" back="/wareneingang" actions={r && <IconButton icon={Trash2} label="Verwerfen" disabled={busy} onClick={() => void discard()} />}>
      {error && !r && <LoadError error={error} retry={() => void refetch()} />}
      {!r && !error && <Rows />}
      {r && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-8">
          <div className="lg:sticky lg:top-20 lg:self-start">{image}</div>
          <div>
            {r.status === 'pending' && <div role="status"><p className="mb-4 flex items-center gap-3 text-lg font-semibold"><Loader2 className="size-5 animate-spin text-accent" aria-hidden />Der Kassenzettel wird gelesen</p><p className="mb-5 text-muted">Das dauert meist weniger als eine Minute. Du kannst die Seite verlassen, der Bon wartet unter Wareneingang.</p><div className="space-y-2.5">{[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-16" />)}</div></div>}
            {r.status === 'failed' && <Note tone="expired" icon={TriangleAlert} title="Das hat nicht geklappt" action={<Button icon={RotateCcw} busy={busy} onClick={() => void run(() => api.post(`/receipts/${id}/retry`))}>Erneut lesen</Button>}>{r.error || 'Der Bon war nicht lesbar. Ein helleres Foto ohne Knicke hilft oft.'}</Note>}
            {r.status === 'ready' && draft && <div className="space-y-5">{r.parsed.warnings?.map((w) => <Note key={w} tone="soon" icon={TriangleAlert}>{w}</Note>)}<PurchaseEditor draft={draft} onChange={setDraft} receiptId={id} /></div>}
          </div>
        </div>
      )}
    </Page>
  )
}
