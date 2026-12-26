import { KeyRound, LogIn, Plug, ShieldCheck } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import type { SetupState } from '@/app'
import { api, ApiError, BASE } from '@/lib/api'
import { enter, showError, useAction, useApi, useMe } from '@/lib/data'
import { passkeyLogin, passkeySupported } from '@/lib/pwa'
import type { Me } from '@/lib/types'
import { Button, Field, Input, Note, SwitchRow } from '@/ui/kit'

export function Frame({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <main className="w-full max-w-sm">
        <img src="/icons/icon.svg" alt="Inventra" className="mb-6 size-14" />
        <h1 className="text-3xl leading-tight font-bold">{title}</h1>
        {sub && <p className="mt-2 text-muted">{sub}</p>}
        <div className="mt-7">{children}</div>
      </main>
    </div>
  )
}

export function Login({ setup }: { setup?: SetupState }) {
  const [params] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(params.get('fehler') ?? '')
  const { busy, run } = useAction()
  const [waiting, setWaiting] = useState(false)
  const withPasskey = async () => {
    setWaiting(true)
    setError('')
    try {
      enter(await passkeyLogin<Me>())
    } catch (e) {
      if (e instanceof ApiError) setError(e.message)
      else if (!(e instanceof DOMException)) showError(e)
    } finally {
      setWaiting(false)
    }
  }
  return (
    <Frame title="Willkommen zurück" sub="Melde dich bei Inventra an.">
      {error && <Note tone="expired" className="mb-5"><span role="alert">{error}</span></Note>}
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault()
        setError('')
        void run(async () => enter(await api.post<Me>('/auth/login', { email, password })), undefined, (x) => (setError(x.message), true))
      }}>
        <Field label="E-Mail-Adresse">{(p) => <Input {...p} type="email" name="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label="Passwort">{(p) => <Input {...p} type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} icon={LogIn}>Anmelden</Button>
        <p className="text-sm text-muted">Passwort vergessen? Wer deinen Haushalt verwaltet, kann dir unter „Nutzer und Rechte“ einen neuen Link schicken.</p>
      </form>
      {(passkeySupported() || setup?.oidc) && (
        <div className="mt-6 space-y-2.5 border-t border-line pt-6">
          {passkeySupported() && <Button size="lg" className="w-full" icon={KeyRound} busy={waiting} onClick={() => void withPasskey()}>Mit Passkey anmelden</Button>}
          {setup?.oidc && <Button size="lg" asChild className="w-full"><a href={`${BASE}/auth/oidc/start`}>{setup.oidc}</a></Button>}
        </div>
      )}
    </Frame>
  )
}

const ROLE = { admin: 'Verwaltung', member: 'Mitglied', viewer: 'nur Lesen' }
export function Invitation() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const { data, error } = useApi<{ household: string; role: keyof typeof ROLE; email: string | null }>(`/auth/invitations/${token}`, [], undefined, { retry: false })
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  if (error) return <Frame title="Einladung ungültig" sub={error.message}><Button onClick={() => void navigate('/')}>Zur Anmeldung</Button></Frame>
  if (!data) return null
  const accept = () => run(async () => {
    enter(await api.post<Me>(`/auth/invitations/${token}`, me ? {} : { ...form, email: data.email ?? form.email }))
    void navigate('/')
  }, `Willkommen bei ${data.household}`, (e) => (setFault(e), true))
  return (
    <Frame title={`Einladung zu „${data.household}“`} sub={`Du bekommst die Rolle ${ROLE[data.role]}.`}>
      {fault && !fault.field && <Note tone="expired" className="mb-5"><span role="alert">{fault.message}</span></Note>}
      {me ? <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void accept()}>Als {me.user.name} beitreten</Button> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void accept() }}>
          <Field label="Name">{(p) => <Input {...p} autoComplete="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
          <Field label="E-Mail-Adresse" error={fault?.field === 'email' ? fault.message : null}>{(p) => <Input {...p} type="email" autoComplete="username" required disabled={Boolean(data.email)} value={data.email ?? form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
          <Field label="Passwort" hint="Mindestens 12 Zeichen." error={fault?.field === 'password' ? fault.message : null}>{(p) => <Input {...p} type="password" autoComplete="new-password" minLength={12} required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
          <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>Konto anlegen und beitreten</Button>
        </form>
      )}
    </Frame>
  )
}

/** Ziel des Einmallinks aus der Nutzerverwaltung: erstes oder neues Passwort. */
export function NewPassword() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { data, error } = useApi<{ name: string; email: string; first: boolean }>(`/auth/password/${token}`, [], undefined, { retry: false, staleTime: Infinity })
  const [password, setPassword] = useState('')
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  if (error) return <Frame title="Link ungültig" sub={error.message}><Button onClick={() => void navigate('/')}>Zur Anmeldung</Button></Frame>
  if (!data) return null
  const save = () => run(async () => {
    enter(await api.post<Me>(`/auth/password/${token}`, { password }))
    void navigate('/')
  }, data.first ? `Willkommen, ${data.name}` : 'Passwort geändert', (e) => (setFault(e), true))
  return (
    <Frame title={data.first ? `Willkommen, ${data.name}` : 'Neues Passwort'} sub={data.first ? 'Lege dein Passwort fest, dann geht es los.' : 'Danach bist du auf allen anderen Geräten abgemeldet.'}>
      {fault && !fault.field && <Note tone="expired" className="mb-5"><span role="alert">{fault.message}</span></Note>}
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="E-Mail-Adresse">{(p) => <Input {...p} type="email" autoComplete="username" readOnly value={data.email} />}</Field>
        <Field label="Neues Passwort" hint="Mindestens 12 Zeichen." error={fault?.field === 'password' ? fault.message : null}>{(p) => <Input {...p} type="password" autoComplete="new-password" minLength={12} required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>Speichern und anmelden</Button>
      </form>
    </Frame>
  )
}

/** Freigabe für MCP-Anwendungen (OAuth). */
export function Consent() {
  const [params] = useSearchParams()
  const id = params.get('anfrage') ?? ''
  const { data, error } = useApi<{ client_name: string; redirect_host: string; scopes: string[]; household: string; direct_writes: boolean; can_write: boolean }>(`/oauth/requests/${id}`, [], undefined, { retry: false, staleTime: Infinity })
  const [write, setWrite] = useState(false)
  const { busy, run } = useAction()
  const navigate = useNavigate()
  if (error) return <Frame title="Anfrage abgelaufen" sub={error.message}><Button onClick={() => void navigate('/')}>Zur Übersicht</Button></Frame>
  if (!data) return null
  const decide = (approve: boolean) => run(async () => { location.href = (await api.post<{ redirect: string }>(`/oauth/requests/${id}`, { approve, write })).redirect })
  const wantsWrite = data.scopes.some((s) => s.includes('write'))
  return (
    <Frame title={`„${data.client_name}“ möchte auf Inventra zugreifen`} sub={<>Haushalt {data.household}. Nach deiner Zustimmung geht es zurück zu <strong className="text-ink">{data.redirect_host}</strong>.</>}>
      <ul className="space-y-3 rounded-card border border-line bg-surface p-4 text-[0.9375rem]">
        <li className="flex gap-3"><Plug className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />Bestand, Haltbarkeit, Einkaufslisten, Rezepte, Pläne und Gegenstände lesen</li>
        <li className="flex gap-3"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />Kein Zugriff auf Passwörter, Mitglieder oder Schlüssel</li>
        {wantsWrite && data.can_write && <li className="border-t border-line pt-1"><SwitchRow title="Änderungen erlauben" hint={data.direct_writes ? 'Unkritische Änderungen wirken sofort, sensible brauchen deine Freigabe.' : 'Jede Änderung wartet auf deine Freigabe in Inventra.'} checked={write} onCheckedChange={setWrite} /></li>}
      </ul>
      <p className="mt-4 text-sm text-muted">Stimme nur zu, wenn du die Verbindung gerade selbst gestartet hast. Du kannst sie jederzeit in den Einstellungen trennen.</p>
      <div className="mt-6 flex gap-2.5 *:flex-1"><Button size="lg" disabled={busy} onClick={() => void decide(false)}>Ablehnen</Button><Button size="lg" variant="primary" busy={busy} onClick={() => void decide(true)}>Zulassen</Button></div>
    </Frame>
  )
}
