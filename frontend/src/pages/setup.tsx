import { ArrowRight, Bell, Check, KeyRound, MapPin, Plus, Printer, Tags, UserRound, X, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { enter, useAction, useHousehold, useMe, useMeta, useSavePrefs } from '@/lib/data'
import { enablePush, isIos, isStandalone, pushSupported } from '@/lib/pwa'
import type { Location, Me, ModuleKey } from '@/lib/types'
import { Button, Field, IconButton, Input, Note, Select, SwitchRow } from '@/ui/kit'
import { ICONS, PLACE } from '@/components/domain'
import { PrinterForm } from '@/components/printer-form'

export const MODULES: { key: ModuleKey; label: string; hint: string }[] = [
  { key: 'food', label: 'Lebensmittel', hint: 'Haltbarkeit, Kühlen und Einfrieren' }, { key: 'items', label: 'Gegenstände', hint: 'Geräte, Garantien, Belege' }, { key: 'shopping', label: 'Einkaufslisten', hint: 'Gemeinsam und in Echtzeit' },
  { key: 'recipes', label: 'Rezepte', hint: 'Abgleich mit dem Vorrat' }, { key: 'mealplan', label: 'Essensplanung', hint: 'Woche planen und einkaufen' }, { key: 'labels', label: 'Etiketten', hint: 'Gestalten und drucken' },
  { key: 'analytics', label: 'Analysen', hint: 'Ausgaben, Verbrauch, Verschwendung' }, { key: 'assistant', label: 'KI-Assistent', hint: 'Fragen, Fotoerkennung, Vorschläge' }, { key: 'automations', label: 'Automatisierungen', hint: 'Regeln und Erinnerungen' },
]
export const TIMEZONES = ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Paris', 'Europe/Madrid', 'Europe/Rome', 'Europe/Warsaw', 'Europe/Athens', 'UTC', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney']
export const CURRENCIES = ['EUR', 'CHF', 'GBP', 'USD', 'PLN', 'SEK', 'DKK', 'CZK']

const STEPS: { title: string; icon: LucideIcon }[] = [
  { title: 'Konto', icon: UserRound }, { title: 'Lagerorte', icon: MapPin }, { title: 'Bereiche', icon: Tags }, { title: 'KI', icon: KeyRound }, { title: 'Mitteilungen', icon: Bell }, { title: 'Drucker', icon: Printer },
]

export function Setup() {
  const { data: me } = useMe()
  const [step, setStep] = useState(me ? 1 : 0)
  const navigate = useNavigate()
  const savePrefs = useSavePrefs()
  const next = () => {
    if (step < STEPS.length - 1) return setStep(step + 1)
    void savePrefs({ onboarded: true })
    void navigate('/', { replace: true })
  }
  const props = { next, back: () => setStep(Math.max(1, step - 1)), first: step === 1 }
  return (
    <div className="mx-auto min-h-dvh max-w-xl px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-14">
      <div className="mb-7 flex items-center gap-3"><img src="/icons/icon.svg" alt="" className="size-10" /><span className="text-xl font-bold">Inventra einrichten</span></div>
      <ol className="mb-9 flex gap-1.5" aria-label="Fortschritt">
        {STEPS.map((s, i) => <li key={s.title} aria-current={i === step ? 'step' : undefined} className="flex-1"><span className={cn('block h-1.5 rounded-full', i <= step ? 'bg-accent' : 'bg-line')} /><span className={cn('mt-2 hidden text-xs font-semibold sm:block', i === step ? 'text-ink' : 'text-faint')}>{s.title}</span></li>)}
      </ol>
      <main>
        {step === 0 && <Account done={() => { void navigate('/einrichtung', { replace: true }); setStep(1) }} />}
        {step === 1 && <Places {...props} />}
        {step === 2 && <Areas {...props} />}
        {step === 3 && <Ai {...props} />}
        {step === 4 && <Notify {...props} />}
        {step === 5 && <PrinterStep {...props} />}
      </main>
    </div>
  )
}
const Title = ({ title, children }: { title: string; children?: ReactNode }) => <div className="mb-6"><h1 className="text-3xl leading-tight font-bold">{title}</h1>{children && <p className="mt-2 text-muted">{children}</p>}</div>
interface StepProps { next: () => void; back: () => void; first: boolean }
function Foot({ next, back, first, label = 'Weiter', busy, disabled }: StepProps & { label?: string; busy?: boolean; disabled?: boolean }) {
  return <div className="mt-8 flex justify-between gap-3">{first ? <span /> : <Button size="lg" variant="quiet" onClick={back}>Zurück</Button>}<Button size="lg" variant="primary" busy={busy} disabled={disabled} onClick={next}>{label}<ArrowRight className="size-4.5" aria-hidden /></Button></div>
}

function Account({ done }: { done: () => void }) {
  const [params] = useSearchParams()
  const [v, setV] = useState({ name: '', email: '', password: '', household: '', timezone: 'Europe/Berlin', currency: 'EUR', locale: 'de-DE' })
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const set = (key: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [key]: e.target.value })
  const err = (field: string) => (fault?.field === field ? fault.message : null)
  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      setFault(null)
      void run(async () => {
        const me = await api.post<Me>('/setup', { ...v, token: params.get('token') ?? '' })
        enter(me)
        done()
      }, undefined, (x) => (setFault(x), true))
    }}>
      <Title title="Zuerst du und dein Haushalt">Dieses Konto verwaltet Inventra. Weitere Personen lädst du später ein.</Title>
      {fault && !fault.field && <Note tone="expired" className="mb-5"><span role="alert">{fault.message}</span></Note>}
      <div className="space-y-4">
        <Field label="Dein Name">{(p) => <Input {...p} required autoComplete="name" value={v.name} onChange={set('name')} />}</Field>
        <Field label="E-Mail-Adresse" error={err('email')}>{(p) => <Input {...p} type="email" required autoComplete="username" value={v.email} onChange={set('email')} />}</Field>
        <Field label="Passwort" hint="Mindestens 12 Zeichen. Einen Passkey kannst du danach ergänzen." error={err('password')}>{(p) => <Input {...p} type="password" required minLength={12} autoComplete="new-password" value={v.password} onChange={set('password')} />}</Field>
        <Field label="Name des Haushalts">{(p) => <Input {...p} required placeholder="z. B. Zuhause" value={v.household} onChange={set('household')} />}</Field>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Sprache" className="col-span-2 sm:col-span-1">{(p) => <Select {...p} value={v.locale} onChange={set('locale')}><option value="de-DE">Deutsch</option><option value="de-AT">Deutsch (Österreich)</option><option value="de-CH">Deutsch (Schweiz)</option></Select>}</Field>
          <Field label="Zeitzone">{(p) => <Select {...p} value={v.timezone} onChange={set('timezone')}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Währung">{(p) => <Select {...p} value={v.currency} onChange={set('currency')}>{CURRENCIES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
        </div>
      </div>
      <Button type="submit" size="lg" variant="primary" busy={busy} className="mt-8 w-full">Konto anlegen</Button>
    </form>
  )
}

function Places(props: StepProps) {
  const { data } = useMeta()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Location['kind']>('pantry')
  const { busy, run } = useAction()
  return (
    <>
      <Title title="Wo bewahrst du Dinge auf?">Entferne, was es bei dir nicht gibt, und ergänze eigene Orte. Das geht auch später jederzeit.</Title>
      <ul className="divide-y divide-line rounded-card border border-line bg-surface">
        {data?.locations.map((l) => {
          const Icon = PLACE[l.kind].icon
          return <li key={l.id} className="flex h-14 items-center gap-3 pr-2 pl-4"><Icon className="size-5 text-accent" aria-hidden /><span className="flex-1 font-semibold">{l.name}</span><span className="text-sm text-muted">{PLACE[l.kind].label}</span><IconButton icon={X} size="sm" label={`${l.name} entfernen`} disabled={busy} onClick={() => void run(() => api.del(`/locations/${l.id}`))} /></li>
        })}
      </ul>
      <form className="mt-4 flex gap-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => api.post('/locations', { name, kind, sort: 80 })).then((ok) => ok && setName('')) }}>
        <Input aria-label="Neuer Lagerort" placeholder="Weiterer Ort" value={name} onChange={(e) => setName(e.target.value)} />
        <Select aria-label="Art" value={kind} onChange={(e) => setKind(e.target.value as Location['kind'])} className="w-32 shrink-0">{Object.entries(PLACE).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}</Select>
        <Button type="submit" icon={Plus} disabled={!name.trim()} aria-label="Hinzufügen" className="w-11 px-0" />
      </form>
      <Foot {...props} disabled={!data?.locations.length} />
    </>
  )
}

function Areas(props: StepProps) {
  const { data: household } = useHousehold()
  const { data: meta } = useMeta()
  const { run } = useAction()
  const [category, setCategory] = useState('')
  if (!household || !meta) return null
  return (
    <>
      <Title title="Was möchtest du nutzen?">Ausgeschaltete Bereiche verschwinden aus der Navigation. Daten bleiben erhalten.</Title>
      <div className="divide-y divide-line rounded-card border border-line bg-surface px-4">
        {MODULES.map((m) => <SwitchRow key={m.key} title={m.label} hint={m.hint} checked={household.modules[m.key] !== false} onCheckedChange={(on) => void run(() => api.patch('/household', { modules: { [m.key]: on } }))} />)}
      </div>
      <h2 className="mt-7 mb-3 text-lg font-bold">Produktgruppen</h2>
      <div className="flex flex-wrap gap-2">{meta.categories.filter((c) => c.kind !== 'item').map((c) => {
        const Icon = ICONS[c.icon] ?? Tags
        return <span key={c.id} className="flex h-9 items-center gap-1.5 rounded-full bg-sunken pr-1 pl-3 text-sm font-semibold"><Icon className="size-4 text-muted" aria-hidden />{c.name}<button type="button" aria-label={`${c.name} entfernen`} className="grid size-7 place-items-center rounded-full text-faint hover:text-ink" onClick={() => void run(() => api.del(`/categories/${c.id}`))}><X className="size-3.5" aria-hidden /></button></span>
      })}</div>
      <form className="mt-3 flex gap-2.5" onSubmit={(e) => { e.preventDefault(); void run(() => api.post('/categories', { name: category })).then((ok) => ok && setCategory('')) }}><Input aria-label="Neue Produktgruppe" placeholder="Weitere Gruppe" value={category} onChange={(e) => setCategory(e.target.value)} /><Button type="submit" icon={Plus} aria-label="Hinzufügen" className="w-11 px-0" disabled={!category.trim()} /></form>
      <h2 className="mt-7 mb-1 text-lg font-bold">Inventarnummern</h2>
      <p className="text-muted">Vergeben werden zum Beispiel {meta.number_ranges.map((r) => `${r.prefix}${String(r.next_value).padStart(r.digits, '0')}`).slice(0, 2).join(' und ')}. Kürzel und Stellen änderst du unter Einstellungen, Nummernkreise.</p>
      <Foot {...props} />
    </>
  )
}

export function KeyForm({ onDone, label = 'Schlüssel speichern' }: { onDone?: () => void; label?: string }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { busy, run } = useAction()
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault()
      setError(null)
      void run(async () => {
        await api.patch('/household', { anthropic_api_key: key })
        setKey('')
        return api.post<{ model: string }>('/ai/check')
      }, 'Schlüssel geprüft und gespeichert', (x) => (setError(x.message), true)).then((ok) => ok && onDone?.())
    }}>
      <Field label="Anthropic API-Schlüssel" error={error} hint="Wird verschlüsselt auf dem Server gespeichert und nie wieder angezeigt.">{(p) => <Input {...p} type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />}</Field>
      <Button type="submit" busy={busy} disabled={!key.trim()} icon={KeyRound}>{label}</Button>
    </form>
  )
}

function Ai(props: StepProps) {
  const { data } = useHousehold()
  return (
    <>
      <Title title="KI verbinden">Damit liest Inventra Haltbarkeitsdaten und Kassenzettel vom Foto, schlägt Rezepte vor und beantwortet Fragen. Ohne Schlüssel funktioniert alles andere trotzdem.</Title>
      {data?.ai.configured ? <Note tone="fresh" icon={Check} title="KI ist verbunden">Das Budget liegt bei {data.ai.budget_usd} US-Dollar im Monat und lässt sich in den Einstellungen ändern.</Note> : <div className="rounded-card border border-line bg-surface p-4"><KeyForm /></div>}
      <p className="mt-4 text-sm text-muted">Übertragen werden nur die Daten, die für die jeweilige Aufgabe nötig sind. Fotos werden vorher verkleinert und von Ortsangaben befreit.</p>
      <Foot {...props} label={data?.ai.configured ? 'Weiter' : 'Ohne KI weiter'} />
    </>
  )
}

function Notify(props: StepProps) {
  const [state, setState] = useState<'idle' | 'on' | 'no'>('idle')
  const { busy, run } = useAction()
  return (
    <>
      <Title title="Rechtzeitig Bescheid wissen">Inventra meldet sich, bevor etwas abläuft oder zur Neige geht. Zwischen 22 und 7 Uhr bleibt es still.</Title>
      {state === 'on' ? <Note tone="fresh" icon={Check} title="Mitteilungen sind eingeschaltet" /> : isIos() && !isStandalone() ? (
        <Note icon={Bell} title="Auf dem iPhone zuerst installieren">Tippe in Safari auf Teilen und dann auf „Zum Home-Bildschirm“. Öffne Inventra von dort und schalte Mitteilungen in den Einstellungen ein.</Note>
      ) : pushSupported() ? (
        <Button size="lg" icon={Bell} busy={busy} onClick={() => void run(async () => setState((await enablePush()) ? 'on' : 'no'))}>Auf diesem Gerät einschalten</Button>
      ) : <Note>Dieser Browser unterstützt keine Mitteilungen. In der App siehst du sie trotzdem.</Note>}
      {state === 'no' && <p className="mt-3 text-sm text-muted">Der Browser hat Mitteilungen nicht erlaubt. Du kannst das in den Einstellungen des Browsers ändern.</p>}
      <Foot {...props} label={state === 'on' ? 'Weiter' : 'Später'} />
    </>
  )
}
function PrinterStep(props: StepProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Title title="Etikettendrucker">Ein Drucker ist nicht nötig: Etiketten gibt es immer auch als PDF, zum Beispiel für A4-Bögen.</Title>
      <Button size="lg" icon={Printer} onClick={() => setOpen(true)}>Drucker hinzufügen</Button>
      {open && <PrinterForm onClose={() => setOpen(false)} />}
      <Foot {...props} label="Fertig" />
    </>
  )
}
