import { CirclePause, History, MoreHorizontal, Pencil, Plus, Trash2, Workflow } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useAi, useApi, useSession } from '@/lib/data'
import { ago, dateTime, plural } from '@/lib/format'
import type { Automation } from '@/lib/types'
import { Badge, Button, Card, Empty, Field, IconButton, Input, LoadError, Menu, Note, NumberInput, Rows, Select, Switch } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { CopyField } from '@/components/copy'
import { CategorySelect, LocationSelect } from '@/components/domain'
import { ProductField } from '@/components/picker'
import { Page } from '@/components/shell'

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const DAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
const MOVES = ['product_added', 'product_frozen', 'product_opened']
const DATES = ['best_before_near', 'use_by_near', 'warranty_expiring']
interface Data { automations: Automation[]; triggers: Record<string, string>; actions: Record<string, string> }

function describe(a: Automation) {
  const c = a.conditions as { days?: number; time?: string; weekdays?: number[] }
  if (a.trigger === 'schedule') return `${c.weekdays?.length && c.weekdays.length < 7 ? c.weekdays.map((d) => DAYS[d]).join(', ') : 'Täglich'} um ${c.time} Uhr`
  if (c.days !== undefined) return `${plural(c.days, 'Tag', 'Tage')} vorher`
  return null
}
export function Automations() {
  const { canWrite, isAdmin } = useSession()
  const { data, error, refetch } = useApi<Data>('/automations', ['automations'])
  const [edit, setEdit] = useState<Automation | 'new' | null>(null)
  const [runs, setRuns] = useState<Automation | null>(null)
  const { run } = useAction()
  const confirm = useConfirm()
  return (
    <Page title="Automatisierungen" width="max-w-4xl" actions={canWrite && <Button variant="primary" icon={Plus} aria-label="Neue Regel" className="px-3.5" onClick={() => setEdit('new')}><span className="hidden sm:inline">Neue Regel</span></Button>}>
      {error && !data ? <LoadError error={error} retry={() => void refetch()} /> : !data ? <Rows /> : data.automations.length ? (
        <Card className="divide-y divide-line">{data.automations.map((a) => (
          <div key={a.id} className="flex items-center gap-3 py-3 pr-2 pl-4">
            <div className={cn('min-w-0 flex-1', !a.active && 'opacity-60')}><p className="truncate font-semibold">{a.name}</p><p className="text-[0.9375rem] text-muted">{[data.triggers[a.trigger], describe(a)].filter(Boolean).join(', ')}. Dann: {data.actions[a.action]}.</p><p className="text-sm text-faint">{a.last_run_at ? `Zuletzt ausgelöst ${ago(a.last_run_at)}` : 'Noch nicht ausgelöst'}</p></div>
            {isAdmin ? <Switch aria-label={`${a.name} aktiv`} checked={a.active} onCheckedChange={(active) => void run(() => api.patch(`/automations/${a.id}`, { active }))} /> : !a.active && <Badge icon={CirclePause}>Pausiert</Badge>}
            <Menu trigger={<IconButton icon={MoreHorizontal} label={`${a.name}: Optionen`} />} items={[{ label: 'Bearbeiten', icon: Pencil, hidden: !isAdmin, onSelect: () => setEdit(a) }, { label: 'Verlauf', icon: History, onSelect: () => setRuns(a) }, { label: 'Löschen', icon: Trash2, danger: true, hidden: !isAdmin, onSelect: () => void confirm({ title: `„${a.name}“ löschen?`, action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/automations/${a.id}`), 'Regel gelöscht') }) }]} />
          </div>
        ))}</Card>
      ) : <Empty icon={Workflow} title="Keine Regeln" action={canWrite && <Button variant="primary" icon={Plus} onClick={() => setEdit('new')}>Regel anlegen</Button>}>Regeln erinnern dich, füllen die Einkaufsliste oder drucken Etiketten.</Empty>}
      {edit && data && <RuleForm rule={edit === 'new' ? undefined : edit} data={data} onClose={() => setEdit(null)} />}
      {runs && <Runs rule={runs} onClose={() => setRuns(null)} />}
    </Page>
  )
}

/** Entspricht der Prüfung auf dem Server, damit unzulässige Kombinationen gar nicht erst wählbar sind. */
export function actionAllowed(trigger: string, action: string) {
  if (action === 'print_label') return !['stock_low', 'warranty_expiring', 'maintenance_due', 'schedule'].includes(trigger)
  if (action === 'shopping_add') return !['warranty_expiring', 'maintenance_due'].includes(trigger)
  return true
}

function RuleForm({ rule, data, onClose }: { rule?: Automation; data: Data; onClose: () => void }) {
  const { isAdmin } = useSession()
  const ai = useAi()
  const { busy, run } = useAction()
  const [name, setName] = useState(rule?.name ?? '')
  const [trigger, setTrigger] = useState(rule?.trigger ?? 'best_before_near')
  const [action, setAction] = useState(rule?.action ?? 'notify')
  const [c, setC] = useState<{ kind?: string; category_id?: string | null; product_id?: string | null; location_id?: string | null; days?: number | null; time?: string; weekdays?: number[] }>(rule?.conditions ?? {})
  const [config, setConfig] = useState<{ name?: string; url?: string }>(rule?.config ?? {})
  const [productName, setProductName] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const schedule = trigger === 'schedule'
  const change = (t: string) => {
    setTrigger(t)
    setC(t === 'schedule' ? { time: '08:00', weekdays: [] } : {})
    if (!actionAllowed(t, action)) setAction('notify')
  }
  const save = async () => {
    const conditions = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null && v !== undefined && v !== ''))
    const body = { name: name.trim() || data.triggers[trigger]!, trigger, conditions, action, config: action === 'webhook' ? { url: config.url } : action === 'shopping_add' && schedule ? { name: config.name } : {} }
    const saved = await run(() => (rule ? api.patch<{ webhook_secret?: string | null }>(`/automations/${rule.id}`, body) : api.post<{ webhook_secret?: string | null }>('/automations', body)), 'Regel gespeichert')
    if (!saved) return
    if (saved.webhook_secret) setSecret(saved.webhook_secret)
    else onClose()
  }
  if (secret) return <Modal open onClose={onClose} title="Prüfschlüssel des Webhooks" footer={<Button variant="primary" size="lg" onClick={onClose}>Fertig</Button>}><p className="mb-4 text-muted">Damit prüft der Empfänger, dass ein Aufruf wirklich von Inventra kommt. Der Schlüssel wird nur jetzt angezeigt.</p><CopyField label="Prüfschlüssel" value={secret} /></Modal>
  const valid = (!schedule || c.time) && (action !== 'webhook' || /^https?:\/\/.+/.test(config.url ?? '')) && !(schedule && action === 'shopping_add' && !config.name?.trim())
  return (
    <Modal open onClose={onClose} title={rule ? 'Regel bearbeiten' : 'Neue Regel'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!valid} onClick={() => void save()}>Speichern</Button>}>
      <div className="space-y-5">
        <Field label="Wenn">{(p) => <Select {...p} value={trigger} onChange={(e) => change(e.target.value)}>{Object.entries(data.triggers).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
        {schedule && <>
          <Field label="Uhrzeit">{(p) => <Input {...p} type="time" value={c.time ?? ''} onChange={(e) => setC({ ...c, time: e.target.value })} />}</Field>
          <fieldset><legend className="mb-1.5 text-[0.9375rem] font-semibold">Wochentage</legend><div className="flex gap-1.5">{DAYS.map((d, i) => { const on = c.weekdays?.includes(i) ?? false; return <button key={d} type="button" aria-label={DAY_NAMES[i]} aria-pressed={on} onClick={() => setC({ ...c, weekdays: on ? c.weekdays!.filter((x) => x !== i) : [...(c.weekdays ?? []), i].sort() })} className={cn('h-11 flex-1 rounded-field border font-semibold', on ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line-strong bg-surface text-muted')}>{d}</button> })}</div><p className="mt-1.5 text-sm text-muted">Ohne Auswahl läuft die Regel täglich.</p></fieldset>
        </>}
        {DATES.includes(trigger) && <Field label="Tage vorher" optional hint={trigger === 'warranty_expiring' ? 'Ohne Angabe 30 Tage.' : 'Ohne Angabe gelten die Warnfristen von Produkt und Kategorie.'}>{(p) => <NumberInput {...p} value={c.days ?? null} onChange={(days) => setC({ ...c, days: days === null ? null : Math.round(days) })} />}</Field>}
        {(MOVES.includes(trigger) || trigger === 'stock_low' || trigger === 'best_before_near' || trigger === 'use_by_near') && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {(MOVES.includes(trigger) || trigger === 'stock_low') && <Field label="Nur Kategorie" optional>{(p) => <CategorySelect {...p} empty="Alle Kategorien" value={c.category_id} onChange={(category_id) => setC({ ...c, category_id })} />}</Field>}
          {trigger !== 'stock_low' && <Field label="Nur Lagerort" optional>{(p) => <LocationSelect {...p} empty="Alle Lagerorte" value={c.location_id} onChange={(location_id) => setC({ ...c, location_id })} />}</Field>}
          {trigger !== 'stock_low' && <Field label="Nur Produkt" optional>{(p) => <ProductField {...p} placeholder="Alle Produkte" value={c.product_id ?? null} name={productName ?? (c.product_id ? 'Ausgewähltes Produkt' : null)} onPick={(x) => { setC({ ...c, product_id: x?.id ?? null }); setProductName(x?.name ?? null) }} />}</Field>}
        </div>}
        <Field label="Dann">{(p) => <Select {...p} value={action} onChange={(e) => setAction(e.target.value)}>{Object.entries(data.actions).filter(([k]) => actionAllowed(trigger, k) && (k !== 'webhook' || isAdmin)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
        {action === 'shopping_add' && schedule && <Field label="Artikel">{(p) => <Input {...p} placeholder="z. B. Milch" value={config.name ?? ''} onChange={(e) => setConfig({ ...config, name: e.target.value })} />}</Field>}
        {action === 'webhook' && <Field label="Adresse" hint="Inventra sendet die Daten per POST und signiert sie.">{(p) => <Input {...p} type="url" autoCapitalize="none" spellCheck={false} placeholder="https://…" value={config.url ?? ''} onChange={(e) => setConfig({ ...config, url: e.target.value })} />}</Field>}
        {action === 'ai_analysis' && !ai.ready && <Note tone="soon">Diese Aktion läuft erst, wenn die KI eingerichtet ist.</Note>}
        <Field label="Name" optional>{(p) => <Input {...p} placeholder={data.triggers[trigger]} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />}</Field>
      </div>
    </Modal>
  )
}
const RUN: Record<string, string> = { ok: 'Ausgeführt', done: 'Ausgeführt', running: 'Läuft', failed: 'Fehlgeschlagen', skipped: 'Übersprungen' }
function Runs({ rule, onClose }: { rule: Automation; onClose: () => void }) {
  const { data } = useApi<{ id: string; status: string; detail: string; created_at: string }[]>(`/automations/${rule.id}/runs`, ['automations'])
  return <Modal open onClose={onClose} title={`Verlauf: ${rule.name}`}>{!data ? <Rows n={3} /> : data.length ? <ul className="divide-y divide-line">{data.map((r) => <li key={r.id} className="py-3"><p className="flex items-center justify-between gap-3"><span className="font-semibold">{RUN[r.status] ?? r.status}</span><span className="num text-sm text-muted">{dateTime(r.created_at)}</span></p>{r.detail && <p className="text-[0.9375rem] text-muted">{r.detail}</p>}</li>)}</ul> : <p className="py-4 text-muted">Die Regel wurde noch nicht ausgelöst.</p>}</Modal>
}
