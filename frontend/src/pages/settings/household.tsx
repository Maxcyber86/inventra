import { ChevronRight, KeyRound, Link2, Lock, LockOpen, LogOut, Mail, MoreHorizontal, Pencil, Plus, Printer as PrinterIcon, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, type ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useHousehold, useMeta, useSession } from '@/lib/data'
import { ago, dateTime, day, plural } from '@/lib/format'
import { forgetEverything } from '@/lib/offline'
import type { Category, HouseholdFull, NumberRange, Printer, Role } from '@/lib/types'
import { Badge, Button, Card, Empty, Field, IconButton, Input, Menu, Note, NumberInput, Rows, Section, Segmented, Select, SwitchRow, Textarea } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { CopyField } from '@/components/copy'
import { ICONS } from '@/components/domain'
import { PrinterForm } from '@/components/printer-form'
import { Avatar } from '@/components/shell'
import { CURRENCIES, MODULES, TIMEZONES } from '../setup'

export function HouseholdSettings() {
  const { data } = useHousehold()
  const { isAdmin } = useSession()
  const [params, setParams] = useSearchParams()
  if (!data) return <Rows n={4} />
  return <><fieldset disabled={!isAdmin} className="space-y-9">{!isAdmin && <Note>Nur Personen mit Verwaltungsrechten können diese Angaben ändern.</Note>}<HouseholdForm key={data.id} data={data} /></fieldset><div className="mt-9"><Button icon={Plus} onClick={() => setParams({ neu: '1' }, { replace: true })}>Weiteren Haushalt anlegen</Button></div>{params.get('neu') && <NewHousehold onClose={() => setParams({}, { replace: true })} />}</>
}
function HouseholdForm({ data }: { data: HouseholdFull }) {
  const { busy, run } = useAction()
  const s = data.settings as { warn_best_before?: number; warn_use_by?: number; dashboard_days?: number; food_preferences?: string; default_printer_auto?: boolean }
  const { on } = useSession()
  const [v, setV] = useState({ name: data.name, timezone: data.timezone, currency: data.currency, locale: data.locale })
  const [w, setW] = useState({ warn_best_before: s.warn_best_before ?? 7, warn_use_by: s.warn_use_by ?? 2, dashboard_days: s.dashboard_days ?? 7, food_preferences: s.food_preferences ?? '' })
  const zones = TIMEZONES.includes(v.timezone) ? TIMEZONES : [v.timezone, ...TIMEZONES]
  return (
    <>
      <Card className="p-4 sm:p-5"><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(() => api.patch('/household', { ...v, settings: w }), 'Gespeichert') }}>
        <Field label="Name des Haushalts">{(p) => <Input {...p} required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Region">{(p) => <Select {...p} value={v.locale} onChange={(e) => setV({ ...v, locale: e.target.value })}><option value="de-DE">Deutschland</option><option value="de-AT">Österreich</option><option value="de-CH">Schweiz</option></Select>}</Field>
          <Field label="Zeitzone">{(p) => <Select {...p} value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })}>{zones.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Währung">{(p) => <Select {...p} value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value })}>{CURRENCIES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
        </div>
        {on('food') && <><div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Tage Vorlauf beim MHD">{(p) => <NumberInput {...p} value={w.warn_best_before} onChange={(n) => setW({ ...w, warn_best_before: Math.min(365, Math.round(n ?? 0)) })} />}</Field>
          <Field label="Tage beim Verbrauchsdatum">{(p) => <NumberInput {...p} value={w.warn_use_by} onChange={(n) => setW({ ...w, warn_use_by: Math.min(60, Math.round(n ?? 0)) })} />}</Field>
          <Field label="Tage auf der Startseite">{(p) => <NumberInput {...p} value={w.dashboard_days} onChange={(n) => setW({ ...w, dashboard_days: Math.max(1, Math.min(90, Math.round(n ?? 7))) })} />}</Field>
        </div>
        <Field label="Ernährung und Vorlieben" optional hint="Berücksichtigt die KI bei Rezepten und Wochenplänen. Sie ersetzt keine Prüfung auf Allergene.">{(p) => <Textarea {...p} maxLength={1500} placeholder="z. B. vegetarisch, keine Haselnüsse" value={w.food_preferences} onChange={(e) => setW({ ...w, food_preferences: e.target.value })} />}</Field></>}
        <Button type="submit" variant="primary" busy={busy}>Speichern</Button>
      </form></Card>
      <Section title="Bereiche"><p className="mb-3 text-muted">Ausgeschaltete Bereiche verschwinden aus der Navigation. Daten bleiben erhalten.</p><Card className="divide-y divide-line px-4">{MODULES.map((m) => <SwitchRow key={m.key} title={m.label} hint={m.hint} checked={data.modules[m.key] !== false} onCheckedChange={(v) => void run(() => api.patch('/household', { modules: { [m.key]: v } }))} />)}</Card></Section>
      {on('labels') && <Section title="Etiketten"><Card className="px-4"><SwitchRow title="Nach dem Wareneingang automatisch drucken" hint="Braucht einen Standarddrucker." checked={Boolean(s.default_printer_auto)} onCheckedChange={(v) => void run(() => api.patch('/household', { settings: { default_printer_auto: v } }))} /></Card></Section>}
    </>
  )
}
function NewHousehold({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const { busy, run } = useAction()
  const save = () => void run(async () => { await api.post('/auth/households', { name }); await forgetEverything(); location.assign('/') })
  return <Modal open onClose={onClose} title="Haushalt anlegen" description="Bestände, Mitglieder und Einstellungen sind je Haushalt getrennt." footer={<Button size="lg" variant="primary" busy={busy} disabled={!name.trim()} onClick={save}>Anlegen und wechseln</Button>}><Field label="Name">{(p) => <Input {...p} autoFocus placeholder="z. B. Ferienhaus" value={name} onChange={(e) => setName(e.target.value)} />}</Field></Modal>
}

export const ROLES: Record<Role, { label: string; hint: string }> = { admin: { label: 'Verwaltung', hint: 'Alles, auch Nutzer und Einstellungen' }, member: { label: 'Mitglied', hint: 'Bestand, Einkauf und Rezepte bearbeiten' }, viewer: { label: 'Nur ansehen', hint: 'Keine Änderungen' } }
interface Member { user_id: string; name: string; email: string; role: Role; you: boolean; since: string; active: boolean; has_password?: boolean; sso?: boolean; last_seen_at?: string | null; devices?: number; passkeys?: number; manageable?: boolean }
export interface MembersData { members: Member[]; invitations: { id: string; email: string | null; role: Role; expires_at: string }[] }
interface OneTimeLink { url: string; expires_at: string }

export function Members() {
  const [params, setParams] = useSearchParams()
  const { isAdmin } = useSession()
  const { data } = useApi<MembersData>('/members', ['settings', 'me'])
  const [dialog, setDialog] = useState<'new' | 'invite' | null>(params.has('neu') ? 'new' : params.has('einladen') ? 'invite' : null)
  const [open, setOpen] = useState<string | null>(null)
  const { run } = useAction()
  if (!data) return <Rows n={3} />
  const person = data.members.find((m) => m.user_id === open)
  return (
    <div className="space-y-8">
      <Card className="divide-y divide-line">{data.members.map((m) => {
        const usable = isAdmin || m.you
        const body = <><Avatar name={m.name} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{m.name}{m.you && <span className="font-normal text-muted"> (du)</span>}</span><span className="block truncate text-sm text-muted">{isAdmin ? activity(m) : m.email}</span></span>{!m.active && <Badge tone="expired">Gesperrt</Badge>}<Badge tone={m.role === 'admin' ? 'accent' : 'neutral'}>{ROLES[m.role].label}</Badge></>
        return usable
          ? <button key={m.user_id} type="button" onClick={() => setOpen(m.user_id)} className="flex w-full items-center gap-3 px-4 py-3 text-left first:rounded-t-card last:rounded-b-card hover:bg-sunken">{body}<ChevronRight className="size-5 shrink-0 text-faint" aria-hidden /></button>
          : <div key={m.user_id} className="flex items-center gap-3 px-4 py-3">{body}</div>
      })}</Card>
      {isAdmin && <div className="flex flex-wrap gap-2.5"><Button variant="primary" icon={UserPlus} onClick={() => setDialog('new')}>Nutzer anlegen</Button><Button icon={Link2} onClick={() => setDialog('invite')}>Einladungslink</Button></div>}
      {data.invitations.length > 0 && <Section title="Offene Einladungen"><Card className="divide-y divide-line">{data.invitations.map((i) => <div key={i.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4"><Mail className="size-5 text-muted" aria-hidden /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{i.email ?? 'Offener Link'}</p><p className="text-sm text-muted">{ROLES[i.role].label}, gültig bis {dateTime(i.expires_at)}</p></div><IconButton icon={Trash2} label="Einladung zurückziehen" onClick={() => void run(() => api.del(`/members/invitations/${i.id}`), 'Einladung zurückgezogen')} /></div>)}</Card></Section>}
      {dialog && <AddPerson invite={dialog === 'invite'} onClose={() => { setDialog(null); setParams({}, { replace: true }) }} />}
      {person && <PersonSheet person={person} onClose={() => setOpen(null)} />}
    </div>
  )
}
const activity = (m: Member) => m.last_seen_at ? `Aktiv ${ago(m.last_seen_at)}` : m.has_password || m.passkeys || m.sso ? 'Nicht angemeldet' : 'Noch nie angemeldet'

function RolePicker({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  return <fieldset disabled={disabled}><legend className="mb-2 text-[0.9375rem] font-semibold">Rechte</legend><div className="space-y-2">{(Object.keys(ROLES) as Role[]).map((r) => <label key={r} className={cn('flex cursor-pointer items-center gap-3 rounded-field border px-4 py-3', r === value ? 'border-accent bg-accent-soft' : 'border-line-strong')}><input type="radio" name="role" className="size-4.5 accent-(--accent)" checked={r === value} onChange={() => onChange(r)} /><span><span className="block font-semibold">{ROLES[r].label}</span><span className="block text-sm text-muted">{ROLES[r].hint}</span></span></label>)}</div></fieldset>
}
function ShareLink({ label, link, text }: { label: string; link: OneTimeLink; text: string }) {
  return <div className="space-y-4"><p className="text-muted">{text} Er gilt einmal und bis {dateTime(link.expires_at)}. Danach siehst du ihn nicht noch einmal.</p><CopyField label={label} value={link.url} />{'share' in navigator && <Button onClick={() => void navigator.share({ title: 'Inventra', url: link.url }).catch(() => {})}>Teilen</Button>}</div>
}

function AddPerson({ invite, onClose }: { invite: boolean; onClose: () => void }) {
  const [role, setRole] = useState<Role>('member')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [link, setLink] = useState<OneTimeLink | null>(null)
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const save = () => {
    setFault(null)
    void run(() => (invite ? api.post<OneTimeLink>('/members/invitations', { role, email: email.trim() || null }) : api.post<OneTimeLink>('/members', { name, email: email.trim(), role })), undefined, (e) => (setFault(e), Boolean(e.field))).then((r) => r && setLink(r))
  }
  return (
    <Modal open onClose={onClose} title={link && !invite ? `${name} ist angelegt` : invite ? 'Einladungslink' : 'Nutzer anlegen'}
      footer={link ? <Button size="lg" variant="primary" onClick={onClose}>Fertig</Button> : <Button size="lg" variant="primary" icon={invite ? Link2 : UserPlus} busy={busy} disabled={!invite && !(name.trim() && email.includes('@'))} onClick={save}>{invite ? 'Link erzeugen' : 'Anlegen'}</Button>}>
      {link ? <ShareLink label={invite ? 'Einladungslink' : 'Link zum Festlegen des Passworts'} link={link} text={invite ? 'Schicke diesen Link an die Person.' : `Schicke ${name} diesen Link. Darüber wird das eigene Passwort festgelegt.`} /> : <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save() }}>
        {!invite && <Field label="Name">{(p) => <Input {...p} autoFocus autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
        <Field label="E-Mail-Adresse" optional={invite} error={fault?.field === 'email' ? `${fault.message}${invite ? '' : ' Schicke stattdessen einen Einladungslink.'}` : null} hint={invite ? 'Dann kann nur diese Adresse den Link verwenden.' : 'Damit meldet sich die Person an.'}>{(p) => <Input {...p} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <RolePicker value={role} onChange={setRole} />
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>}
    </Modal>
  )
}

function PersonSheet({ person: m, onClose }: { person: Member; onClose: () => void }) {
  const { isAdmin } = useSession()
  const [link, setLink] = useState<OneTimeLink | null>(null)
  const { busy, run } = useAction()
  const confirm = useConfirm()
  const leave = async () => {
    if (!(await confirm({ title: m.you ? 'Haushalt verlassen?' : `${m.name} entfernen?`, text: 'Der Zugriff auf diesen Haushalt endet sofort. Buchungen bleiben im Verlauf erhalten.', action: m.you ? 'Verlassen' : 'Entfernen', danger: true }))) return
    if (!(await run(() => api.del(`/members/${m.user_id}`), m.you ? undefined : `${m.name} entfernt`))) return
    if (m.you) location.assign('/')
    else onClose()
  }
  const lock = async () => {
    if (m.active && !(await confirm({ title: `${m.name} sperren?`, text: 'Alle Geräte und verbundenen Anwendungen verlieren sofort den Zugriff. Du kannst das Konto jederzeit entsperren.', action: 'Sperren', danger: true }))) return
    await run(() => api.put(`/members/${m.user_id}/active`, { active: !m.active }), m.active ? 'Konto gesperrt' : 'Konto entsperrt')
  }
  if (link) return <Modal open onClose={onClose} title="Neues Passwort" footer={<Button size="lg" variant="primary" onClick={onClose}>Fertig</Button>}><ShareLink label="Link zum Festlegen des Passworts" link={link} text={`Schicke ${m.name} diesen Link.`} /></Modal>
  const facts: [string, string][] = [['E-Mail-Adresse', m.email], ['Dabei seit', day(m.since)]]
  if (isAdmin) facts.push(['Aktivität', activity(m)], ['Angemeldete Geräte', String(m.devices ?? 0)], ['Anmeldung', [m.has_password && 'Passwort', m.passkeys ? plural(m.passkeys, 'Passkey', 'Passkeys') : '', m.sso && 'Single Sign-on'].filter(Boolean).join(', ') || 'Noch nicht eingerichtet'])
  return (
    <Modal open onClose={onClose} title={m.name} description={m.you ? 'Das bist du.' : undefined}>
      <div className="space-y-6">
        {!m.active && <Note tone="expired" title="Dieses Konto ist gesperrt">Eine Anmeldung ist nicht möglich.</Note>}
        <dl className="divide-y divide-line">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-semibold wrap-anywhere">{v}</dd></div>)}</dl>
        {isAdmin && <RolePicker value={m.role} disabled={busy} onChange={(role) => void run(() => api.patch(`/members/${m.user_id}`, { role }), 'Rechte geändert')} />}
        {isAdmin && !m.you && !m.manageable && <Note>{m.name} gehört auch zu einem Haushalt, den du nicht verwaltest. Passwort und Sperre lassen sich deshalb hier nicht ändern.</Note>}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {m.manageable && m.active && <Button icon={KeyRound} busy={busy} onClick={() => void run(() => api.post<OneTimeLink>(`/members/${m.user_id}/password-link`)).then((r) => r && setLink(r))}>{m.has_password ? 'Passwort zurücksetzen' : 'Neuer Passwort-Link'}</Button>}
          {m.manageable && m.active && Boolean(m.devices) && <Button icon={LogOut} onClick={() => void run(() => api.post(`/members/${m.user_id}/sign-out`), 'Auf allen Geräten abgemeldet')}>Überall abmelden</Button>}
          {m.manageable && <Button icon={m.active ? Lock : LockOpen} onClick={() => void lock()}>{m.active ? 'Konto sperren' : 'Konto entsperren'}</Button>}
          <Button icon={UserMinus} variant="danger" onClick={() => void leave()}>{m.you ? 'Haushalt verlassen' : 'Entfernen'}</Button>
        </div>
      </div>
    </Modal>
  )
}

const KIND_LABEL = { food: 'Lebensmittel', household: 'Haushalt', item: 'Gegenstände' } as const
export function Categories() {
  const { canWrite } = useSession()
  const { data } = useMeta()
  const [kind, setKind] = useState<Category['kind']>('food')
  const [edit, setEdit] = useState<Category | 'new' | null>(null)
  if (!data) return <Rows />
  const rows = data.categories.filter((c) => c.kind === kind).sort((a, b) => a.aisle_order - b.aisle_order || a.name.localeCompare(b.name))
  return (
    <div className="space-y-5">
      <Segmented className="w-full" label="Art" value={kind} onChange={setKind} options={(Object.keys(KIND_LABEL) as Category['kind'][]).map((value) => ({ value, label: KIND_LABEL[value] }))} />
      <Card className="divide-y divide-line">{rows.map((c) => { const Icon = ICONS[c.icon] ?? ICONS.package!; return <div key={c.id} className="flex min-h-14 items-center gap-3 py-1.5 pr-2 pl-4"><Icon className="size-5 text-accent" aria-hidden /><p className="flex-1 font-semibold">{c.name}</p>{c.warn_days !== null && <span className="num text-sm text-muted">{plural(c.warn_days, 'Tag', 'Tage')} vorher</span>}{canWrite && <IconButton icon={Pencil} label={`${c.name} bearbeiten`} onClick={() => setEdit(c)} />}</div> })}</Card>
      {canWrite && <Button icon={Plus} onClick={() => setEdit('new')}>Kategorie hinzufügen</Button>}
      {edit && <CategoryForm category={edit === 'new' ? undefined : edit} kind={kind} onClose={() => setEdit(null)} />}
    </div>
  )
}
function CategoryForm({ category, kind, onClose }: { category?: Category; kind: Category['kind']; onClose: () => void }) {
  const [v, setV] = useState({ name: category?.name ?? '', kind: category?.kind ?? kind, icon: category?.icon ?? 'package', aisle_order: category?.aisle_order ?? 100, warn_days: category?.warn_days ?? null })
  const { busy, run } = useAction()
  const confirm = useConfirm()
  return (
    <Modal open onClose={onClose} title={category ? 'Kategorie bearbeiten' : 'Neue Kategorie'} footer={<>{category && <Button size="lg" variant="danger" onClick={() => void confirm({ title: `„${category.name}“ löschen?`, text: 'Produkte bleiben erhalten und stehen danach ohne Kategorie.', action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/categories/${category.id}`), 'Kategorie gelöscht').then((d) => d && onClose()) })}>Löschen</Button>}<Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim()} onClick={() => void run(() => (category ? api.put(`/categories/${category.id}`, v) : api.post('/categories', v)), 'Kategorie gespeichert').then((d) => d && onClose())}>Speichern</Button></>}>
      <div className="space-y-5">
        <Field label="Name">{(p) => <Input {...p} maxLength={80} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
        <fieldset><legend className="mb-2 text-[0.9375rem] font-semibold">Symbol</legend><div className="grid grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1.5">{Object.entries(ICONS).map(([k, Icon]) => <button key={k} type="button" aria-label={k} aria-pressed={v.icon === k} onClick={() => setV({ ...v, icon: k })} className={cn('grid h-11 place-items-center rounded-field', v.icon === k ? 'bg-accent text-on-accent' : 'bg-sunken text-muted hover:text-ink')}><Icon className="size-5" aria-hidden /></button>)}</div></fieldset>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Reihenfolge im Laden" hint="Kleine Zahlen stehen oben.">{(p) => <NumberInput {...p} value={v.aisle_order} onChange={(n) => setV({ ...v, aisle_order: Math.max(0, Math.round(n ?? 100)) })} />}</Field>
          {v.kind === 'food' && <Field label="Warnfrist in Tagen" hint="Leer: wie im Haushalt.">{(p) => <NumberInput {...p} value={v.warn_days} onChange={(n) => setV({ ...v, warn_days: n === null ? null : Math.round(n) })} />}</Field>}
        </div>
      </div>
    </Modal>
  )
}

const sample = (r: { prefix: string; digits: number; next_value: number }) => `${r.prefix}${String(r.next_value).padStart(r.digits, '0')}`
export function Numbers() {
  const { data } = useMeta()
  const [edit, setEdit] = useState<NumberRange | 'new' | null>(null)
  if (!data) return <Rows n={4} />
  return (
    <div className="space-y-5">
      <p className="text-muted">Jede Einheit und jeder Gegenstand erhält eine eindeutige Nummer. Sie steht auf dem Etikett und öffnet beim Scannen genau diesen Eintrag.</p>
      <Card className="divide-y divide-line">{data.number_ranges.map((r) => <div key={r.id} className="flex min-h-16 items-center gap-3 py-2 pr-2 pl-4"><div className="min-w-0 flex-1"><p className="font-semibold">{r.label}</p><p className="num text-sm text-muted">Nächste Nummer {sample(r)}</p></div><IconButton icon={Pencil} label={`${r.label} bearbeiten`} onClick={() => setEdit(r)} /></div>)}</Card>
      <Button icon={Plus} onClick={() => setEdit('new')}>Nummernkreis hinzufügen</Button>
      {edit && <RangeForm range={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}
function RangeForm({ range, onClose }: { range?: NumberRange; onClose: () => void }) {
  const [v, setV] = useState({ label: range?.label ?? '', prefix: range?.prefix ?? '', digits: range?.digits ?? 8, next_value: range?.next_value ?? 1 })
  const { busy, run } = useAction()
  const key = range?.key ?? (v.label.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, 30))
  const ok = v.label.trim() && key && /^[A-Z0-9]+[-.]?$/.test(v.prefix)
  return (
    <Modal open onClose={onClose} title={range ? 'Nummernkreis bearbeiten' : 'Neuer Nummernkreis'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!ok} onClick={() => void run(() => api.put(`/number-ranges/${key}`, v), 'Nummernkreis gespeichert').then((d) => d && onClose())}>Speichern</Button>}>
      <div className="space-y-5">
        <Field label="Bezeichnung">{(p) => <Input {...p} value={v.label} placeholder="z. B. Fotoausrüstung" onChange={(e) => setV({ ...v, label: e.target.value })} />}</Field>
        <div className="grid grid-cols-3 gap-3"><Field label="Präfix">{(p) => <Input {...p} value={v.prefix} placeholder="FO-" maxLength={10} autoCapitalize="characters" onChange={(e) => setV({ ...v, prefix: e.target.value.toUpperCase() })} />}</Field><Field label="Stellen">{(p) => <NumberInput {...p} value={v.digits} onChange={(n) => setV({ ...v, digits: Math.max(3, Math.min(9, Math.round(n ?? 8))) })} />}</Field><Field label="Nächste">{(p) => <NumberInput {...p} value={v.next_value} onChange={(n) => setV({ ...v, next_value: Math.max(1, Math.round(n ?? 1)) })} />}</Field></div>
        <p className="num rounded-field bg-sunken px-4 py-3 text-center text-xl font-bold">{sample(v)}</p>
        {range && <p className="text-sm text-muted">Bereits vergebene Nummern ändern sich nicht.</p>}
      </div>
    </Modal>
  )
}

export function Printers() {
  const { isAdmin } = useSession()
  const { data } = useApi<Printer[]>('/printers', ['labels'])
  const [edit, setEdit] = useState<Printer | 'new' | null>(null)
  const { busy, run } = useAction()
  const confirm = useConfirm()
  if (!data) return <Rows n={2} />
  return (
    <div className="space-y-5">
      {data.length ? <Card className="divide-y divide-line">{data.map((p) => <div key={p.id} className="flex items-center gap-3 py-3 pr-2 pl-4"><PrinterIcon className="size-5.5 text-accent" aria-hidden /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{p.name}</p><p className="num truncate text-sm text-muted">{p.kind === 'zpl' ? 'ZPL' : 'IPP'}, {p.dpi} dpi, {p.uri}</p></div>{p.is_default && <Badge tone="accent">Standard</Badge>}{!p.active && <Badge>Aus</Badge>}{isAdmin && <><Button size="sm" disabled={busy} onClick={() => void run(() => api.post(`/printers/${p.id}/test`), 'Testetikett gesendet')}>Testen</Button><Menu trigger={<IconButton icon={MoreHorizontal} label={`${p.name}: Optionen`} />} items={[{ label: 'Bearbeiten', icon: Pencil, onSelect: () => setEdit(p) }, { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void confirm({ title: `„${p.name}“ löschen?`, action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/printers/${p.id}`), 'Drucker gelöscht') }) }]} /></>}</div>)}</Card>
        : <Empty icon={PrinterIcon} title="Kein Netzwerkdrucker">Ohne Drucker erstellt Inventra PDF-Dateien, die sich auf jedem Drucker und auf Etikettenbögen ausgeben lassen.</Empty>}
      {isAdmin && <Button icon={Plus} onClick={() => setEdit('new')}>Drucker hinzufügen</Button>}
      {edit && <PrinterForm printer={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}
