import { CheckCircle2, CircleAlert, Download, FileUp, KeyRound, Plug, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { api, saveBlob } from '@/lib/api'
import { useAction, useApi, useHousehold, useSession } from '@/lib/data'
import { ago, bytes, dateTime, isoDay, monthName, num, percent, plural, usd } from '@/lib/format'
import { Badge, Button, Card, Checkbox, Field, IconButton, Input, Note, NumberInput, Rows, Section, Segmented, Select, SwitchRow } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { CopyField } from '@/components/copy'
import { KeyForm } from '../setup'

// --- KI --------------------------------------------------------------------------------------------

type Tier = 'fast' | 'vision' | 'chat' | 'expert'
const TIERS: [Tier, string, string][] = [['fast', 'Kurze Aufgaben', 'Vorschläge und Zuordnungen'], ['vision', 'Fotos und Kassenzettel', 'Erkennung und Ablesen'], ['chat', 'Assistent, Rezepte, Auswertungen', 'Alltag'], ['expert', 'Gründlich nachdenken', 'Nur auf Wunsch im Assistenten']]
const MODELS: [string, string][] = [['claude-haiku-5-5', 'Claude Haiku 5.5, sehr günstig'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6, ausgewogen'], ['claude-opus-5-6', 'Claude Opus 5.6, am gründlichsten']]
const TASKS: Record<string, string> = { chat: 'Assistent', date: 'Datum vom Foto', products: 'Produkte auf Fotos', receipt: 'Kassenzettel', recipes: 'Rezeptideen', week_plan: 'Wochenplan', insight: 'Auswertungen', product_draft: 'Produktdaten', match: 'Zuordnung' }
export interface Usage { budget_usd: number; spent_usd: number; tasks: { task: string; model: string; calls: number; input_tokens: number; output_tokens: number; cost_usd: number }[]; months: { month: string; cost_usd: number }[] }

export function AiSettings() {
  const { data } = useHousehold()
  const { isAdmin } = useSession()
  const { data: usage } = useApi<Usage>('/ai/usage', ['ai', 'settings'])
  const { busy, run } = useAction()
  const confirm = useConfirm()
  const [replace, setReplace] = useState(false)
  const [budget, setBudget] = useState<number | null>()
  if (!data) return <Rows n={4} />
  const ai = data.ai
  const limit = budget === undefined ? ai.budget_usd : budget
  const share = usage?.budget_usd ? usage.spent_usd / usage.budget_usd : 0
  return (
    <div className="space-y-9">
      <Section title="Verbindung"><Card className="p-4 sm:p-5">
        {ai.configured ? <div className="flex flex-wrap items-center gap-3"><CheckCircle2 className="size-5.5 text-fresh" aria-hidden /><p className="min-w-40 flex-1 font-semibold">Anthropic ist verbunden<span className="block text-sm font-normal text-muted">{ai.key_source === 'server' ? 'Schlüssel aus der Serverkonfiguration' : 'Eigener Schlüssel dieses Haushalts, verschlüsselt gespeichert'}</span></p>{isAdmin && <><Button size="sm" busy={busy} onClick={() => void run(() => api.post<{ model: string }>('/ai/check'), 'Verbindung funktioniert')}>Prüfen</Button><Button size="sm" onClick={() => setReplace(!replace)}>Ersetzen</Button>{ai.key_source === 'household' && <Button size="sm" variant="quiet" onClick={() => void confirm({ title: 'Schlüssel entfernen?', text: 'KI-Funktionen sind danach aus. Alles andere läuft weiter.', action: 'Entfernen', danger: true }).then((ok) => { if (ok) void run(() => api.patch('/household', { anthropic_api_key: '' }), 'Schlüssel entfernt') })}>Entfernen</Button>}</>}</div>
          : isAdmin ? <><p className="mb-4 text-muted">Inventra funktioniert vollständig ohne KI. Mit einem eigenen Schlüssel aus der Anthropic Console kommen Assistent, Fotoerkennung und Vorschläge dazu.</p><KeyForm label="Verbinden" /></> : <p className="text-muted">Noch nicht eingerichtet.</p>}
        {replace && ai.configured && <div className="mt-5 border-t border-line pt-5"><KeyForm onDone={() => setReplace(false)} /></div>}
      </Card></Section>
      <Card className="px-4"><SwitchRow title="KI-Funktionen anzeigen" hint="Ausgeschaltet werden keine Daten an Anthropic übertragen." disabled={!isAdmin} checked={data.settings.ai_enabled !== false} onCheckedChange={(v) => void run(() => api.patch('/household', { settings: { ai_enabled: v } }))} /></Card>
      <Section title="Budget"><Card className="p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-4"><p className="num text-3xl font-bold">{usd(usage?.spent_usd ?? ai.spent_usd)}</p><p className="num text-muted">von {usd(ai.budget_usd)} in diesem Monat</p></div>
        <div role="meter" aria-label="Verbrauchtes Budget" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(share, 1) * 100)} className="mt-3 h-2.5 overflow-hidden rounded-full bg-sunken"><div className={share >= 1 ? 'h-full bg-unsafe-mark' : share > 0.8 ? 'h-full bg-soon-mark' : 'h-full bg-accent'} style={{ width: percent(Math.min(share, 1)).replace(/\s/g, '').replace(',', '.') }} /></div>
        {isAdmin && <form className="mt-5 flex items-end gap-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => api.patch('/household', { settings: { ai_budget_usd: limit ?? 0 } }), 'Budget gespeichert').then(() => setBudget(undefined)) }}><Field label="Obergrenze je Monat in US-Dollar" className="flex-1">{(p) => <NumberInput {...p} value={limit} onChange={setBudget} />}</Field><Button type="submit" disabled={limit === null || limit === ai.budget_usd}>Speichern</Button></form>}
        {isAdmin && <p className="mt-1.5 text-sm text-muted">Ist sie erreicht, lehnt Inventra weitere KI-Aufrufe bis zum Monatsende ab. Setze zusätzlich ein Limit in der Anthropic Console.</p>}
        {Boolean(usage?.tasks.length) && <div className="mt-5 overflow-x-auto border-t border-line pt-4"><table className="num w-full text-[0.9375rem]"><thead><tr className="text-left text-sm text-muted"><th className="pb-2 font-semibold">Aufgabe</th><th className="pb-2 text-right font-semibold">Aufrufe</th><th className="hidden pb-2 text-right font-semibold sm:table-cell">Tokens</th><th className="pb-2 text-right font-semibold">Kosten</th></tr></thead><tbody className="divide-y divide-line">{usage!.tasks.map((t) => <tr key={t.task + t.model}><td className="py-2 pr-3">{TASKS[t.task] ?? t.task}<span className="block text-sm text-faint">{t.model}</span></td><td className="py-2 text-right">{num(t.calls)}</td><td className="hidden py-2 text-right sm:table-cell">{num(t.input_tokens + t.output_tokens)}</td><td className="py-2 text-right font-semibold">{usd(t.cost_usd)}</td></tr>)}</tbody></table></div>}
        {(usage?.months.length ?? 0) > 1 && <p className="num mt-4 text-sm text-muted">Zuvor: {usage!.months.slice(1, 4).map((m) => `${monthName(m.month, 'long')} ${usd(m.cost_usd)}`).join(', ')}</p>}
      </Card></Section>
      <Section title="Modelle"><Card className="space-y-4 p-4 sm:p-5">{TIERS.map(([tier, label, hint]) => <Field key={tier} label={label} hint={hint}>{(p) => <Select {...p} disabled={!isAdmin || busy} value={ai.models[tier]} onChange={(e) => void run(() => api.patch('/household', { settings: { ai_models: { ...ai.models, [tier]: e.target.value } } }), 'Modell gespeichert')}>{!MODELS.some(([m]) => m === ai.models[tier]) && <option>{ai.models[tier]}</option>}{MODELS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</Select>}</Field>)}</Card></Section>
      <Section title="Aufbewahrung"><Retention key={JSON.stringify(data.retention)} /></Section>
    </div>
  )
}
function Retention() {
  const { data } = useHousehold()
  const { isAdmin } = useSession()
  const [v, setV] = useState(data!.retention)
  const { busy, run } = useAction()
  return (
    <Card className="p-4 sm:p-5"><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => api.patch('/household', { settings: { retention: v } }), 'Gespeichert') }}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{([['conversation_days', 'Gespräche (Tage)', 1], ['receipt_days', 'Kassenzettel (Tage)', 7], ['capture_days', 'Erkennungsfotos (Tage)', 1]] as const).map(([k, l, min]) => <Field key={k} label={l}>{(p) => <NumberInput {...p} disabled={!isAdmin} value={v[k]} onChange={(n) => setV({ ...v, [k]: Math.max(min, Math.round(n ?? min)) })} />}</Field>)}</div>
      <p className="text-sm text-muted">Danach löscht Inventra die Daten automatisch. Belege an Gegenständen bleiben erhalten.</p>
      {isAdmin && <Button type="submit" busy={busy}>Speichern</Button>}
    </form></Card>
  )
}

// --- Zugriff ---------------------------------------------------------------------------------------

interface Tokens { tokens: { id: string; name: string; prefix: string; scopes: string[]; expires_at: string | null; last_used_at: string | null }[]; connections: { id: string; name: string; scopes: string[]; created_at: string; last_used_at: string | null }[] }
const writes = (scopes: string[]) => scopes.some((s) => s.includes('write'))
export function Access() {
  const { data } = useApi<Tokens>('/tokens', ['me', 'settings'])
  const { data: h } = useHousehold()
  const { isAdmin } = useSession()
  const { run } = useAction()
  const confirm = useConfirm()
  const [create, setCreate] = useState(false)
  if (!data || !h) return <Rows n={4} />
  const revoke = (id: string, name: string) => void confirm({ title: `Zugriff für „${name}“ beenden?`, text: 'Die Anwendung verliert sofort den Zugriff.', action: 'Beenden', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/tokens/${id}`), 'Zugriff beendet') })
  return (
    <div className="space-y-9">
      <Section title="Claude und andere KI-Anwendungen (MCP)">
        <Card className="p-4 sm:p-5"><CopyField label="Adresse des MCP-Servers" value={h.mcp_url} /><ol className="mt-4 list-decimal space-y-1 pl-5 text-[0.9375rem] text-muted marker:font-semibold"><li>In Claude unter „Connectors“ einen eigenen Connector mit dieser Adresse anlegen.</li><li>Bei Inventra anmelden und den Zugriff bestätigen.</li></ol></Card>
        {data.connections.length > 0 && <Card className="mt-3 divide-y divide-line">{data.connections.map((c) => <div key={c.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4"><Plug className="size-5 text-accent" aria-hidden /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{c.name}</p><p className="text-sm text-muted">{c.last_used_at ? `Zuletzt genutzt ${ago(c.last_used_at)}` : `Verbunden ${ago(c.created_at)}`}</p></div><Badge>{writes(c.scopes) ? 'Lesen und ändern' : 'Nur lesen'}</Badge><IconButton icon={Trash2} label={`${c.name} trennen`} onClick={() => revoke(c.id, c.name)} /></div>)}</Card>}
        <Card className="mt-3 px-4"><SwitchRow title="Einfache Änderungen ohne Rückfrage" hint="Gilt für verbundene Anwendungen mit Schreibrecht. Löschen, Sammeländerungen und andere sensible Schritte brauchen immer deine Freigabe." disabled={!isAdmin} checked={Boolean(h.settings.mcp_direct_writes)} onCheckedChange={(v) => void run(() => api.patch('/household', { settings: { mcp_direct_writes: v } }))} /></Card>
        <p className="mt-3"><Link to="/freigaben" className="font-semibold text-accent">Offene Freigaben ansehen</Link></p>
      </Section>
      <Section title="Zugriffstokens für die API">
        <p className="mb-3 text-muted">Für eigene Skripte und Hausautomation. <Link to="/api-doku" className="font-semibold text-accent">API-Dokumentation</Link></p>
        {data.tokens.length > 0 && <Card className="mb-3 divide-y divide-line">{data.tokens.map((t) => <div key={t.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4"><KeyRound className="size-5 text-accent" aria-hidden /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{t.name}</p><p className="num truncate text-sm text-muted">{t.prefix}…, {t.last_used_at ? `genutzt ${ago(t.last_used_at)}` : 'nie genutzt'}{t.expires_at && `, gültig bis ${dateTime(t.expires_at)}`}</p></div><Badge>{writes(t.scopes) ? 'Lesen und ändern' : 'Nur lesen'}</Badge><IconButton icon={Trash2} label={`${t.name} widerrufen`} onClick={() => revoke(t.id, t.name)} /></div>)}</Card>}
        <Button icon={Plus} onClick={() => setCreate(true)}>Token erzeugen</Button>
      </Section>
      {isAdmin && <Section title="Webhooks"><Card className="px-4"><SwitchRow title="Ziele im Heimnetz erlauben" hint="Nur nötig, wenn eine Automatisierung zum Beispiel Home Assistant im eigenen Netz aufruft." checked={Boolean(h.settings.webhook_private)} onCheckedChange={(v) => void run(() => api.patch('/household', { settings: { webhook_private: v } }))} /></Card></Section>}
      {create && <TokenForm onClose={() => setCreate(false)} />}
    </div>
  )
}
function TokenForm({ onClose }: { onClose: () => void }) {
  const { canWrite } = useSession()
  const [v, setV] = useState({ name: '', write: false, days: '365' })
  const [token, setToken] = useState<string | null>(null)
  const { busy, run } = useAction()
  return (
    <Modal open onClose={onClose} title="Zugriffstoken" footer={token ? <Button size="lg" variant="primary" onClick={onClose}>Fertig</Button> : <Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim()} onClick={() => void run(() => api.post<{ token: string }>('/tokens', { name: v.name, write: v.write, days: v.days ? Number(v.days) : null })).then((r) => r && setToken(r.token))}>Erzeugen</Button>}>
      {token ? <div className="space-y-4"><Note tone="soon">Kopiere das Token jetzt. Es wird nicht noch einmal angezeigt.</Note><CopyField label="Token" value={token} hint="Im Header: Authorization: Bearer …" /></div> : <div className="space-y-5"><Field label="Name">{(p) => <Input {...p} maxLength={80} placeholder="z. B. Home Assistant" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field><Field label="Gültigkeit">{(p) => <Select {...p} value={v.days} onChange={(e) => setV({ ...v, days: e.target.value })}><option value="30">30 Tage</option><option value="90">90 Tage</option><option value="365">1 Jahr</option><option value="">Unbegrenzt</option></Select>}</Field><SwitchRow title="Änderungen erlauben" hint="Ohne diese Option kann das Token nur lesen." disabled={!canWrite} checked={v.write} onCheckedChange={(write) => setV({ ...v, write })} /></div>}
    </Modal>
  )
}

// --- Import und Export -------------------------------------------------------------------------------

type Kind = 'stock' | 'products' | 'items' | 'recipes'
interface Preview { total: number; valid: number; errors: number; format: string; unknown_columns: string[]; new_locations: string[]; new_categories: string[]; rows: { row: number; ok: boolean; note: string; values: Record<string, unknown> }[] }
const KINDS: Record<Kind, { label: string; hint: string }> = {
  stock: { label: 'Bestand', hint: 'CSV oder JSON mit Name, Menge, Lagerort, MHD. Auch die Bestandsliste aus Grocy.' }, products: { label: 'Produkte', hint: 'CSV oder JSON mit Name, Marke, Barcode, Mindestbestand. Auch die Produktliste aus Grocy.' },
  items: { label: 'Gegenstände', hint: 'CSV oder JSON. Der CSV-Export aus Homebox wird erkannt.' }, recipes: { label: 'Rezepte', hint: 'JSON aus Inventra, Mealie, Tandoor oder im Format schema.org/Recipe.' },
}
const EXPORTS = [['stock', 'Bestand'], ['products', 'Produkte'], ['items', 'Gegenstände'], ['shopping', 'Einkaufslisten']] as const

export function DataSettings() {
  const { canWrite, isAdmin } = useSession()
  const [kind, setKind] = useState<Kind>('stock')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [skip, setSkip] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { busy, run } = useAction()
  const choose = (f: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!f) return
    void run(() => api.upload<Preview>(`/import/${kind}/preview`, f)).then((p) => { if (p) { setFile(f); setPreview(p); setSkip(false) } })
  }
  const commit = () => void run(() => api.upload<{ created: number; booked?: number; skipped?: number; failed: number }>(`/import/${kind}?skip_errors=${skip}`, file!)).then((r) => {
    if (!r) return
    toast.success([r.created && `${num(r.created)} angelegt`, r.booked && `${num(r.booked)} eingebucht`, r.skipped && `${num(r.skipped)} übersprungen`, r.failed && `${num(r.failed)} fehlerhaft`].filter(Boolean).join(', ') || 'Nichts zu übernehmen')
    setPreview(null)
    setFile(null)
  })
  const load = (path: string, name: string) => void run(async () => saveBlob(await api.blob('GET', path), name))
  const stamp = isoDay(new Date())
  return (
    <div className="space-y-9">
      {canWrite && <Section title="Importieren">
        <Card className="space-y-4 p-4 sm:p-5">
          <Segmented className="w-full" label="Was importieren?" value={kind} onChange={setKind} options={(Object.keys(KINDS) as Kind[]).map((value) => ({ value, label: KINDS[value].label }))} />
          <p className="text-muted">{KINDS[kind].hint} Vor dem Übernehmen siehst du eine Vorschau.</p>
          <Button variant="primary" icon={FileUp} busy={busy} onClick={() => input.current?.click()}>Datei wählen</Button>
          <input ref={input} type="file" accept=".csv,.json,.txt,text/csv,application/json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => choose(e.target.files?.[0])} />
        </Card>
      </Section>}
      <Section title="Exportieren"><Card className="divide-y divide-line">{EXPORTS.map(([k, l]) => <div key={k} className="flex min-h-14 items-center gap-3 py-1.5 pr-2 pl-4"><span className="flex-1 font-semibold">{l}</span><Button size="sm" variant="quiet" icon={Download} aria-label={`${l} als CSV herunterladen`} onClick={() => load(`/export/${k}`, `Inventra ${l} ${stamp}.csv`)}>CSV</Button></div>)}{isAdmin && <div className="flex flex-wrap items-center gap-3 p-4"><p className="min-w-52 flex-1"><span className="block font-semibold">Alles in einer Datei</span><span className="block text-sm text-muted">ZIP mit allen Daten als JSON sowie Fotos und Belegen. Schlüssel und Passwörter sind nicht enthalten.</span></p><Button icon={Download} busy={busy} onClick={() => load('/export/full', `Inventra Export ${stamp}.zip`)}>Herunterladen</Button></div>}</Card></Section>
      {preview && file && (
        <Modal open size="lg" onClose={() => setPreview(null)} title="Vorschau" description={file.name} footer={<><Button size="lg" onClick={() => setPreview(null)}>Abbrechen</Button><Button size="lg" variant="primary" busy={busy} disabled={!preview.valid || (preview.errors > 0 && !skip)} onClick={commit}>{plural(preview.valid, 'Zeile', 'Zeilen')} übernehmen</Button></>}>
          <div className="space-y-4">
            {preview.errors > 0 ? <Note tone="soon" icon={CircleAlert} title={`${plural(preview.errors, 'Zeile ist', 'Zeilen sind')} fehlerhaft`}><label className="mt-1 flex items-center gap-2.5"><Checkbox checked={skip} onCheckedChange={(v) => setSkip(v === true)} />Überspringen und den Rest übernehmen</label></Note> : <Note tone="fresh" icon={CheckCircle2}>Alle {num(preview.total)} Zeilen sind gültig.</Note>}
            {(preview.new_locations.length > 0 || preview.new_categories.length > 0) && <p className="text-[0.9375rem] text-muted">{preview.new_locations.length > 0 && <>Neue Lagerorte: {preview.new_locations.join(', ')}. </>}{preview.new_categories.length > 0 && <>Neue Kategorien: {preview.new_categories.join(', ')}.</>}</p>}
            {preview.unknown_columns.length > 0 && <p className="text-[0.9375rem] text-muted">Nicht übernommene Spalten: {preview.unknown_columns.join(', ')}</p>}
            <ul className="divide-y divide-line rounded-card border border-line">{preview.rows.slice(0, 100).map((r) => <li key={r.row} className="flex items-start gap-3 px-3.5 py-2.5"><span className="num w-9 shrink-0 text-sm text-faint">{r.row}</span><span className="min-w-0 flex-1"><span className="block truncate font-medium">{String(r.values.name ?? 'Ohne Namen')}{r.values.quantity != null && <span className="num text-muted">, {String(r.values.quantity)} {String(r.values.unit ?? '')}</span>}</span><span className={r.ok ? 'block text-sm text-muted' : 'block text-sm font-medium text-unsafe'}>{r.note}</span></span></li>)}</ul>
            {preview.total > 100 && <p className="text-sm text-muted">Gezeigt werden die ersten 100 von {num(preview.total)} Zeilen, fehlerhafte zuerst.</p>}
          </div>
        </Modal>
      )}
    </div>
  )
}

// --- System ----------------------------------------------------------------------------------------

export interface SystemState { version: string; backup: { available: boolean; finished_at?: string; ok?: boolean; bytes?: number; verified_at?: string; error?: string }; jobs: Record<string, number>; worker_seen_at: string | null; database_bytes: number }
interface AuditRow { id: string; action: string; entity: string; source: string; user: string | null; data: Record<string, unknown>; created_at: string }
const ACTIONS: Record<string, string> = {
  'automation.delete': 'Regel gelöscht', 'automation.save': 'Regel gespeichert', 'export.full': 'Alle Daten exportiert', 'household.ai_key': 'KI-Schlüssel geändert', 'household.update': 'Einstellungen geändert', import: 'Import übernommen', 'item.delete': 'Gegenstand gelöscht', 'item.number': 'Inventarnummer geändert', 'item.update': 'Gegenstand geändert',
  'location.delete': 'Lagerort gelöscht', 'member.invite': 'Person eingeladen', 'member.role': 'Rolle geändert', 'member.remove': 'Mitglied entfernt', 'member.create': 'Nutzer angelegt', 'member.password_link': 'Passwort-Link erzeugt', 'member.lock': 'Konto gesperrt', 'member.unlock': 'Konto entsperrt', 'member.signout': 'Auf allen Geräten abgemeldet', 'numberrange.save': 'Nummernkreis gespeichert', 'oauth.grant': 'Anwendung verbunden', 'printer.save': 'Drucker gespeichert', 'product.create': 'Produkt angelegt', 'product.merge': 'Produkte zusammengeführt', 'product.update': 'Produkt geändert',
  'purchase.book': 'Einkauf gebucht', 'purchase.reverse': 'Einkauf storniert', 'recipe.delete': 'Rezept gelöscht', 'stock.reverse': 'Buchung rückgängig', 'token.create': 'Token erzeugt', 'token.revoke': 'Zugriff beendet',
}
const SOURCES: Record<string, string> = { ui: 'App', api: 'API', mcp: 'MCP', ai: 'Assistent', system: 'System', automation: 'Automatisierung' }

export function SystemSettings() {
  const { data } = useApi<SystemState>('/system', [], undefined, { refetchInterval: 30_000 })
  const [source, setSource] = useState('')
  const [limit, setLimit] = useState(50)
  const { data: audit } = useApi<AuditRow[]>('/audit', ['settings'], { limit, source }, { placeholderData: (p) => p })
  if (!data) return <Rows n={4} />
  const alive = data.worker_seen_at !== null && Date.now() - new Date(data.worker_seen_at).getTime() < 120_000
  const backupOld = data.backup.finished_at ? Date.now() - new Date(data.backup.finished_at).getTime() > 36 * 3_600_000 : false
  const lines: [string, string, boolean | null][] = [
    ['Version', data.version, null], ['Hintergrunddienst', alive ? 'Läuft' : 'Antwortet nicht', alive], ['Wartende Aufgaben', num((data.jobs.todo ?? 0) + (data.jobs.doing ?? 0)), null], ['Fehlgeschlagene Aufgaben', num(data.jobs.failed ?? 0), data.jobs.failed ? false : null], ['Datenbank', bytes(data.database_bytes), null],
    ['Letzte Datensicherung', data.backup.available && data.backup.finished_at ? `${ago(data.backup.finished_at)}${data.backup.bytes ? `, ${bytes(data.backup.bytes)}` : ''}${data.backup.ok === false ? ', fehlgeschlagen' : ''}` : 'Noch keine', data.backup.available ? data.backup.ok !== false && !backupOld : false],
    ['Wiederherstellung geprüft', data.backup.verified_at ? ago(data.backup.verified_at) : 'Noch nicht', data.backup.verified_at ? true : null],
  ]
  return (
    <div className="space-y-9">
      <Card><dl className="divide-y divide-line">{lines.map(([k, v, ok]) => <div key={k} className="flex min-h-13 items-center justify-between gap-4 px-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="num flex items-center gap-2 text-right font-semibold">{ok === true ? <CheckCircle2 className="size-4.5 text-fresh" aria-hidden /> : ok === false ? <CircleAlert className="size-4.5 text-unsafe" aria-hidden /> : null}{v}</dd></div>)}</dl></Card>
      {data.backup.error && <Note tone="expired" title="Datensicherung">{data.backup.error}</Note>}
      <Section title="Protokoll" action={<Select aria-label="Herkunft" className="w-44" value={source} onChange={(e) => setSource(e.target.value)}><option value="">Alle Quellen</option>{Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}>
        {!audit ? <Rows n={4} /> : audit.length ? <Card className="divide-y divide-line">{audit.map((a) => <div key={a.id} className="px-4 py-2.5"><p className="flex justify-between gap-3"><span className="min-w-0 truncate font-semibold">{ACTIONS[a.action] ?? (a.action.startsWith('tool.') ? `Werkzeug ${a.action.slice(5)}` : a.action)}{typeof a.data.name === 'string' && <span className="font-normal text-muted">, {a.data.name}</span>}</span><span className="num shrink-0 text-sm text-faint">{dateTime(a.created_at)}</span></p><p className="text-sm text-muted">{[a.user, SOURCES[a.source] ?? a.source].filter(Boolean).join(', ')}</p></div>)}</Card> : <p className="text-muted">Keine Einträge.</p>}
        {audit?.length === limit && limit < 200 && <Button className="mt-3" onClick={() => setLimit(200)}>Mehr anzeigen</Button>}
      </Section>
    </div>
  )
}
