import { Camera, ChevronRight, FileText, Images, ListPlus, Loader2, PackageX, ReceiptText, ScanBarcode, Sparkles, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { api, ApiError, fileUrl } from '@/lib/api'
import { useAction, useAi, useApi, useSession } from '@/lib/data'
import { ago, day, money, plural, qty, today } from '@/lib/format'
import type { PurchaseDetail, PurchaseRow, Receipt, SeenProduct } from '@/lib/types'
import { Badge, Button, Card, Empty, LoadError, Note, Rows, Section } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { PhotoButton } from '@/components/domain'
import { lineKey, PurchaseEditor, type Draft } from '@/components/purchase-editor'
import { Page } from '@/components/shell'

const empty = (): Draft => ({ supplier: '', purchased_on: today(), total: null, note: '', lines: [] })
const KEY = 'inventra-einkauf'
const stored = (): Draft | null => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Draft | null
  } catch {
    return null
  }
}

export function Receive() {
  const [params, setParams] = useSearchParams()
  const { canWrite } = useSession()
  const ai = useAi()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { data: receipts } = useApi<Receipt[]>('/receipts', ['receipts'])
  const { data: purchases, error, refetch } = useApi<PurchaseRow[]>('/purchases', ['purchases'], { limit: 30 })
  const [draft, setDraft] = useState<Draft | null>(stored)
  const receipt = useAction()
  const photo = useAction()
  // Ein angefangener Einkauf übersteht das Neuladen der Seite.
  useEffect(() => { if (draft) sessionStorage.setItem(KEY, JSON.stringify(draft)); else sessionStorage.removeItem(KEY) }, [draft])
  const upload = (file: Blob, original: File, force = false): Promise<unknown> => receipt.run(async () => {
    const r = await api.upload<Receipt>(`/receipts${force ? '?force=true' : ''}`, file, original.name)
    await navigate(`/wareneingang/bon/${r.id}`)
    return true
  }, undefined, (e: ApiError) => {
    if (e.code !== 'receipt_duplicate') return false
    void confirm({ title: 'Schon eingebucht', text: `${e.message} Trotzdem noch einmal auslesen?`, action: 'Trotzdem auslesen' }).then((ok) => ok && upload(file, original, true))
    return true
  })
  const recognise = (file: Blob, original: File) => photo.run(async () => {
    const r = await api.upload<{ image_id: string; products: SeenProduct[] }>('/ai/products', file, original.name)
    if (!r.products.length) return void toast('Auf dem Foto war kein Produkt sicher zu erkennen.')
    setDraft((d) => ({ ...(d ?? empty()), lines: [...(d?.lines ?? []), ...r.products.map((p) => ({
      key: lineKey(), kind: 'product' as const, text: p.name, name: p.match.product_name && p.match.confidence >= 0.8 ? p.match.product_name : p.name, product_id: p.match.confidence >= 0.8 ? p.match.product_id : null,
      fresh: p.match.confidence >= 0.8 && p.match.product_id ? undefined : { kind: p.kind, category_id: p.category_id, brand: p.brand, content_amount: p.content_amount, content_unit: p.content_unit }, barcode: p.barcode,
      quantity: p.quantity || 1, unit: 'Stk', total: null, location_id: p.location_id, printed_on: null, date_type: p.kind === 'food' ? ('best_before' as const) : ('none' as const), alternatives: p.match.alternatives,
      unsure: p.uncertainty ?? (p.confidence !== 'high' ? 'Bitte prüfen' : null),
    }))] }))
    return true
  })
  if (draft)
    return (
      <Page title="Einkauf erfassen" width="max-w-3xl" back={true} actions={<>{ai.ready && <PhotoButton icon={Camera} busy={photo.busy} aria-label="Weitere Produkte fotografieren" className="px-3.5" onPhoto={(f, o) => void recognise(f, o)}><span className="hidden sm:inline">Produkte fotografieren</span></PhotoButton>}<Button variant="quiet" onClick={() => void (draft.lines.length ? confirm({ title: 'Einkauf verwerfen?', text: 'Die erfassten Positionen gehen verloren.', action: 'Verwerfen', danger: true }) : Promise.resolve(true)).then((ok) => ok && setDraft(null))}>Verwerfen</Button></>}>
        {draft.lines.some((l) => l.unsure || l.fresh) && <Note tone="accent" icon={Sparkles} className="mb-5">Prüfe die Vorschläge, bevor du buchst. Bis dahin ändert sich am Bestand nichts.</Note>}
        <PurchaseEditor draft={draft} onChange={setDraft} onBooked={() => { sessionStorage.removeItem(KEY); setDraft(null) }} />
      </Page>
    )
  const hint = params.get('bon') ? 'bon' : params.get('foto') ? 'foto' : null
  return (
    <Page title="Wareneingang" width="max-w-5xl">
      {canWrite && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Way icon={ScanBarcode} title="Scannen" text="Barcode für Barcode, auch als Serie."><Button variant="primary" asChild><Link to="/scan?modus=wareneingang">Scanner öffnen</Link></Button></Way>
          <Way icon={ListPlus} title="Einkauf eintippen" text="Mehrere Produkte mit Preisen in einem Schritt."><Button onClick={() => { setParams({}); setDraft(empty()) }}>Einkauf erfassen</Button></Way>
          <Way icon={ReceiptText} title="Kassenzettel" text={ai.ready ? 'Foto oder PDF. Positionen und Preise werden gelesen und du prüfst sie.' : undefined} active={hint === 'bon'} off={!ai.ready && ai.configured === false}>
            <PhotoButton capture icon={Camera} busy={receipt.busy} disabled={!ai.ready} onPhoto={(f, o) => void upload(f, o)}>Fotografieren</PhotoButton>
            <PhotoButton icon={FileText} disabled={!ai.ready || receipt.busy} accept="image/*,application/pdf" onPhoto={(f, o) => void upload(f, o)}>Datei</PhotoButton>
          </Way>
          <Way icon={Camera} title="Produkte fotografieren" text={ai.ready ? 'Ein Foto vom Einkauf auf dem Tisch genügt.' : undefined} active={hint === 'foto'} off={!ai.ready && ai.configured === false}>
            <PhotoButton capture icon={Camera} busy={photo.busy} disabled={!ai.ready} onPhoto={(f, o) => void recognise(f, o)}>Fotografieren</PhotoButton>
            <PhotoButton icon={Images} disabled={!ai.ready || photo.busy} onPhoto={(f, o) => void recognise(f, o)}>Bild wählen</PhotoButton>
          </Way>
        </div>
      )}
      <div className="mt-8 space-y-8">
        {receipts && receipts.length > 0 && (
          <Section title="Offene Kassenzettel"><Card className="divide-y divide-line">{receipts.map((r) => (
            <Link key={r.id} to={`/wareneingang/bon/${r.id}`} className="flex items-center gap-3.5 px-4 py-3 hover:bg-sunken/50">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sunken text-muted">{r.status === 'pending' ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ReceiptText className="size-5" aria-hidden />}</span>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.parsed.merchant ?? 'Kassenzettel'}</span><span className="block text-sm text-muted">{ago(r.created_at)}{r.parsed.total ? `, ${money(r.parsed.total)}` : ''}</span></span>
              <Badge tone={r.status === 'failed' ? 'expired' : r.status === 'ready' ? 'accent' : 'neutral'}>{{ pending: 'Wird gelesen', ready: 'Bitte prüfen', failed: 'Nicht lesbar', booked: 'Gebucht' }[r.status]}</Badge><ChevronRight className="size-4.5 text-faint" aria-hidden />
            </Link>))}</Card></Section>
        )}
        <Section title="Letzte Einkäufe">
          {error && !purchases ? <LoadError error={error} retry={() => void refetch()} /> : !purchases ? <Rows n={3} /> : purchases.length ? <Card className="divide-y divide-line">{purchases.map((p) => (
            <Link key={p.id} to={`/wareneingang/einkauf/${p.id}`} className="flex items-center gap-3 px-4 py-3.5 hover:bg-sunken/50"><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.supplier ?? 'Einkauf'}</span><span className="num block text-sm text-muted">{day(p.purchased_on)} · {plural(p.lines, 'Produkt', 'Produkte')}{p.has_receipt && ' · mit Bon'}</span></span><span className="num font-semibold">{money(p.total)}</span><ChevronRight className="size-4.5 text-faint" aria-hidden /></Link>))}</Card>
            : <p className="text-muted">Einkäufe, die du mit Preisen oder Kassenzettel erfasst, stehen hier zum Nachschlagen.</p>}
        </Section>
      </div>
    </Page>
  )
}
function Way({ icon: Icon, title, text, children, active, off }: { icon: typeof Camera; title: string; text?: string; children: ReactNode; active?: boolean; off?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'center' }) }, [active])
  return (
    <Card ref={ref} className={active ? 'border-accent p-4 ring-1 ring-accent' : 'p-4'}>
      <div className="flex gap-3.5"><Icon className="mt-0.5 size-6 shrink-0 text-accent" strokeWidth={1.8} aria-hidden /><div><h2 className="text-lg leading-tight font-bold">{title}</h2><p className="mt-0.5 text-muted">{off ? <>Braucht einen Anthropic-Schlüssel. <Link to="/einstellungen/ki" className="font-semibold text-accent-strong underline underline-offset-3">Jetzt einrichten</Link></> : (text ?? 'Die KI ist für diesen Haushalt ausgeschaltet.')}</p></div></div>
      {!off && <div className="mt-3.5 flex flex-wrap gap-2 pl-9.5">{children}</div>}
    </Card>
  )
}

export function PurchasePage() {
  const { id = '' } = useParams()
  const { canWrite } = useSession()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const { data: p, error } = useApi<PurchaseDetail>(`/purchases/${id}`, ['purchases'])
  if (error) return <Page title="Einkauf" back="/wareneingang"><Empty icon={PackageX} title="Diesen Einkauf gibt es nicht mehr" action={<Button asChild><Link to="/wareneingang">Zum Wareneingang</Link></Button>} /></Page>
  if (!p) return <Page title="Einkauf" back="/wareneingang"><Rows /></Page>
  const cancel = async () => {
    if (await confirm({ title: 'Einkauf stornieren?', text: 'Alle eingebuchten Mengen werden zurückgenommen. Das geht nur, solange nichts davon verbraucht wurde.', action: 'Stornieren', danger: true }))
      void run(() => api.post(`/purchases/${id}/reverse`), 'Einkauf storniert').then((ok) => ok && navigate('/wareneingang', { replace: true }))
  }
  return (
    <Page title={p.supplier ?? 'Einkauf'} back="/wareneingang" width="max-w-3xl" sub={day(p.purchased_on)} actions={canWrite && <Button variant="quiet" icon={Undo2} busy={busy} onClick={() => void cancel()}>Stornieren</Button>}>
      <div className="space-y-6">
        <Card className="divide-y divide-line">
          {p.lines.map((l) => <div key={l.id} className="flex items-baseline gap-3 px-4 py-3"><div className="min-w-0 flex-1">{l.product_id ? <Link to={`/inventar/${l.product_id}`} className="font-semibold hover:underline">{l.product_name}</Link> : <span className="text-muted">{l.text}</span>}{l.product_id && l.text && l.text !== l.product_name && <p className="truncate text-sm text-faint">{l.text}</p>}</div>{l.kind === 'product' && <span className="num text-sm text-muted">{qty(l.quantity, l.unit ?? '')}</span>}<span className="num w-20 text-right font-medium">{l.total !== null ? money(l.total) : ''}</span></div>)}
          <div className="num flex justify-between px-4 py-3.5 text-lg font-bold"><span>Summe</span><span>{money(p.total)}</span></div>
        </Card>
        {p.note && <p className="text-muted">{p.note}</p>}
        {p.receipt_asset_id && <Button asChild><a href={fileUrl(p.receipt_asset_id)} target="_blank" rel="noreferrer"><ReceiptText className="size-4.5" aria-hidden />Kassenzettel ansehen</a></Button>}
      </div>
    </Page>
  )
}
