import { Bell, Fingerprint, LogOut, Mail, MonitorSmartphone, Moon, Smartphone, Sun, SunMoon, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { setMe, useAction, useApi, useHousehold, useSavePrefs, useSession } from '@/lib/data'
import { ago } from '@/lib/format'
import { applyTheme, createPasskey, disablePush, enablePush, getTheme, isIos, isStandalone, passkeySupported, pushState, syncPush, testPush } from '@/lib/pwa'
import type { Me, NotificationPrefs } from '@/lib/types'
import { Badge, Button, Card, Field, IconButton, Input, Note, Rows, Section, Segmented, SwitchRow } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { InstallHint } from '@/components/install'
import { signOut } from '@/components/shell'

export function Account() {
  const { user } = useSession()
  const [v, setV] = useState({ name: user.name, email: user.email })
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const changed = v.name.trim() !== user.name || v.email.trim() !== user.email
  return (
    <div className="space-y-9">
      <Card className="p-4 sm:p-5">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setFault(null); void run(async () => setMe(await api.patch<Me>('/auth/me', v)), 'Gespeichert', (x) => (setFault(x), true)) }}>
          <Field label="Name">{(p) => <Input {...p} required autoComplete="name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}</Field>
          <Field label="E-Mail-Adresse" error={fault?.message}>{(p) => <Input {...p} type="email" required autoComplete="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />}</Field>
          <Button type="submit" variant="primary" busy={busy} disabled={!changed}>Speichern</Button>
        </form>
      </Card>
      <Passkeys />
      <Password />
      <Devices />
      <Button icon={LogOut} onClick={() => void signOut()}>Abmelden</Button>
    </div>
  )
}
function Passkeys() {
  const { data, refetch } = useApi<{ id: string; name: string; created_at: string; last_used_at: string | null }[]>('/auth/passkeys', ['me'])
  const { busy, run } = useAction()
  const confirm = useConfirm()
  const add = () => void run(async () => {
    try {
      await createPasskey(`${/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer'}`)
      toast.success('Passkey gespeichert')
      void refetch()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'InvalidStateError') toast.error('Auf diesem Gerät gibt es bereits einen Passkey.')
      else if (!(e instanceof DOMException)) throw e
    }
  })
  return (
    <Section title="Passkeys">
      <Card className="divide-y divide-line">
        {data?.map((p) => <div key={p.id} className="flex items-center gap-3 py-2.5 pr-2 pl-4"><Fingerprint className="size-5.5 text-accent" aria-hidden /><div className="min-w-0 flex-1"><p className="font-semibold">{p.name}</p><p className="text-sm text-muted">{p.last_used_at ? `Zuletzt genutzt ${ago(p.last_used_at)}` : `Angelegt ${ago(p.created_at)}`}</p></div><IconButton icon={Trash2} label={`Passkey „${p.name}“ entfernen`} onClick={() => void confirm({ title: 'Passkey entfernen?', text: 'Danach meldest du dich auf diesem Gerät wieder mit Passwort an.', action: 'Entfernen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/auth/passkeys/${p.id}`)) })} /></div>)}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="max-w-sm text-[0.9375rem] text-muted">Melde dich mit Face ID, Touch ID oder Windows Hello an, ohne Passwort.</p>{passkeySupported() ? <Button icon={Fingerprint} busy={busy} onClick={add}>Passkey anlegen</Button> : <span className="text-sm text-faint">Dieser Browser unterstützt keine Passkeys.</span>}</div>
      </Card>
    </Section>
  )
}
function Password() {
  const { user } = useSession()
  const [open, setOpen] = useState(false)
  const [v, setV] = useState({ current_password: '', new_password: '' })
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  return (
    <Section title="Passwort">
      <Card className="p-4 sm:p-5">
        {open ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setFault(null); void run(() => api.patch('/auth/me', { ...(user.has_password ? { current_password: v.current_password } : {}), new_password: v.new_password }), 'Passwort geändert', (x) => (setFault(x), true)).then((ok) => { if (ok) { setOpen(false); setV({ current_password: '', new_password: '' }) } }) }}>
            <input type="email" autoComplete="username" value={user.email} readOnly hidden />
            {user.has_password && <Field label="Aktuelles Passwort" error={fault && fault.field !== 'new_password' ? fault.message : null}>{(p) => <Input {...p} type="password" required autoComplete="current-password" value={v.current_password} onChange={(e) => setV({ ...v, current_password: e.target.value })} />}</Field>}
            <Field label="Neues Passwort" hint="Mindestens 12 Zeichen. Andere Geräte werden abgemeldet." error={fault?.field === 'new_password' ? fault.message : null}>{(p) => <Input {...p} type="password" required minLength={12} autoComplete="new-password" value={v.new_password} onChange={(e) => setV({ ...v, new_password: e.target.value })} />}</Field>
            <div className="flex gap-2.5"><Button type="submit" variant="primary" busy={busy}>Passwort ändern</Button><Button variant="quiet" onClick={() => setOpen(false)}>Abbrechen</Button></div>
          </form>
        ) : <div className="flex items-center justify-between gap-3"><p className="text-muted">{user.has_password ? 'Ein Passwort ist gesetzt.' : 'Es ist kein Passwort gesetzt.'}</p><Button onClick={() => setOpen(true)}>{user.has_password ? 'Ändern' : 'Festlegen'}</Button></div>}
      </Card>
    </Section>
  )
}
function agent(ua: string) {
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Unbekanntes Gerät'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return [system, browser].filter(Boolean).join(', ')
}
function Devices() {
  const { data } = useApi<{ id: string; user_agent: string; created_at: string; last_seen_at: string; current: boolean }[]>('/auth/sessions', ['me'])
  const { run } = useAction()
  return (
    <Section title="Angemeldete Geräte">
      {!data ? <Rows n={2} /> : <Card className="divide-y divide-line">{data.map((s) => <div key={s.id} className="flex min-h-16 items-center gap-3 py-2 pr-2 pl-4"><MonitorSmartphone className="size-5.5 text-accent" aria-hidden /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{agent(s.user_agent)}</p><p className="text-sm text-muted">Zuletzt aktiv {ago(s.last_seen_at)}</p></div>{s.current ? <Badge tone="accent" className="mr-2">Dieses Gerät</Badge> : <Button size="sm" variant="quiet" onClick={() => void run(() => api.del(`/auth/sessions/${s.id}`), 'Gerät abgemeldet')}>Abmelden</Button>}</div>)}</Card>}
    </Section>
  )
}

export function Look() {
  const { user } = useSession()
  const save = useSavePrefs()
  const [theme, setTheme] = useState(getTheme)
  const scan = { sound: true, vibrate: true, ...user.prefs.scan }
  return (
    <div className="space-y-8">
      <InstallHint />
      <Section title="Farben"><Segmented className="w-full sm:w-auto" label="Farben" value={theme} onChange={(t) => { setTheme(t); applyTheme(t) }} options={[{ value: 'system', label: 'Automatisch', icon: SunMoon }, { value: 'light', label: 'Hell', icon: Sun }, { value: 'dark', label: 'Dunkel', icon: Moon }]} /><p className="mt-2.5 text-sm text-muted">Gilt nur für dieses Gerät.</p></Section>
      <Section title="Scanner"><Card className="divide-y divide-line px-4"><SwitchRow title="Ton nach dem Scannen" checked={scan.sound} onCheckedChange={(sound) => void save({ scan: { ...scan, sound } })} /><SwitchRow title="Vibration" hint="iPhones unterstützen das im Browser nicht." checked={scan.vibrate} onCheckedChange={(vibrate) => void save({ scan: { ...scan, vibrate } })} /></Card></Section>
    </div>
  )
}

const TOPICS = [['expiry', 'Haltbarkeit'], ['stock', 'Mindestbestand'], ['warranty', 'Garantie und Wartung'], ['automation', 'Automatisierungen'], ['approval', 'Freigaben'], ['system', 'System']] as const
export function NotifySettings() {
  const { user } = useSession()
  const { data: household } = useHousehold()
  const save = useSavePrefs()
  const { busy, run } = useAction()
  const [state, setState] = useState<Awaited<ReturnType<typeof pushState>> | null>(null)
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') pushState().then(setState).catch(() => setState('unsupported')) }
    look()
    void syncPush().catch(() => {})
    // Nach dem Umweg über die Systemeinstellungen sofort den neuen Stand zeigen
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  const prefs: NotificationPrefs = { push: true, email: false, muted: [], quiet: true, quiet_from: '22:00', quiet_to: '07:00', ...user.prefs.notifications }
  const set = (patch: Partial<NotificationPrefs>) => void save({ notifications: { ...prefs, ...patch } })
  const test = () => run(testPush, 'Testmitteilung gesendet. Sie erscheint in wenigen Sekunden.')
  const enable = () => void run(enablePush).then((ok) => {
    pushState().then(setState).catch(() => setState('unsupported'))
    if (ok !== true) return
    if (!prefs.push) set({ push: true })
    void test()
  })
  return (
    <div className="space-y-8">
      <Section title="Dieses Gerät">
        {state === 'on' ? <Card className="flex flex-wrap items-center gap-3 p-4"><Smartphone className="size-5.5 text-accent" aria-hidden /><p className="min-w-40 flex-1 font-semibold">Mitteilungen sind eingeschaltet</p><Button size="sm" busy={busy} onClick={() => void test()}>Testen</Button><Button size="sm" variant="quiet" onClick={() => void run(disablePush).then(() => setState('off'))}>Ausschalten</Button></Card>
          : isIos() && !isStandalone() ? <Note icon={Bell} title="Zuerst zum Home-Bildschirm hinzufügen">Apple erlaubt Mitteilungen nur für installierte Apps. Tippe in Safari auf Teilen, dann auf „Zum Home-Bildschirm“, und öffne Inventra von dort.</Note>
          : state === 'unsupported' ? <Note>Dieser Browser unterstützt keine Mitteilungen.</Note>
          : state === 'denied' ? <Note tone="soon" title="Für Inventra gesperrt">{isIos() ? 'Öffne auf dem Gerät Einstellungen, Mitteilungen, Inventra und schalte „Mitteilungen erlauben“ ein. Danach kannst du sie hier aktivieren.' : 'Erlaube Mitteilungen für Inventra in den Einstellungen des Browsers und lade die Seite neu.'}</Note>
          : state === 'off' ? <Card className="space-y-3 p-4"><p className="text-muted">Auf diesem Gerät sind Mitteilungen aus. Beim Einschalten fragt dich das Gerät nach der Erlaubnis.</p><Button size="lg" variant="primary" icon={Bell} busy={busy} onClick={enable}>Mitteilungen einschalten</Button></Card> : <Rows n={1} />}
      </Section>
      <Section title="Themen"><Card className="divide-y divide-line px-4">{TOPICS.map(([k, l]) => <SwitchRow key={k} title={l} checked={!prefs.muted.includes(k)} onCheckedChange={(on) => set({ muted: on ? prefs.muted.filter((m) => m !== k) : [...prefs.muted, k] })} />)}</Card></Section>
      <Section title="Ruhezeit und E-Mail"><Card className="divide-y divide-line px-4">
        <SwitchRow title={<span className="flex items-center gap-2"><Mail className="size-4.5 text-muted" aria-hidden />E-Mail</span>} hint={household?.email_enabled ? `An ${user.email}` : 'Auf dem Server ist kein Mailversand eingerichtet.'} disabled={!household?.email_enabled} checked={prefs.email && Boolean(household?.email_enabled)} onCheckedChange={(email) => set({ email })} />
        <SwitchRow title="Ruhezeit" hint="Push wartet bis zum Ende der Ruhezeit." checked={prefs.quiet} onCheckedChange={(quiet) => set({ quiet })} />
        {prefs.quiet && <div className="grid grid-cols-1 min-[22.5rem]:grid-cols-2 gap-4 py-4"><Field label="Von">{(p) => <Input {...p} type="time" value={prefs.quiet_from} onChange={(e) => e.target.value && set({ quiet_from: e.target.value })} />}</Field><Field label="Bis">{(p) => <Input {...p} type="time" value={prefs.quiet_to} onChange={(e) => e.target.value && set({ quiet_to: e.target.value })} />}</Field></div>}
      </Card></Section>
    </div>
  )
}
