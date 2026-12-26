import { Bell, Bot, ChevronRight, Database, Hash, House, Monitor, Palette, Plug, Printer, Tags, UserRound, UsersRound, type LucideIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { cn } from '@/lib/cn'
import { useSession } from '@/lib/data'
import type { ModuleKey } from '@/lib/types'
import { Card, Rows } from '@/ui/kit'
import { useDesktop } from '@/ui/modal'
import { Page } from '@/components/shell'

const personal = (name: 'Account' | 'Look' | 'NotifySettings') => lazy(async () => ({ default: (await import('./settings/personal'))[name] }))
const household = (name: 'HouseholdSettings' | 'Members' | 'Categories' | 'Numbers' | 'Printers') => lazy(async () => ({ default: (await import('./settings/household'))[name] }))
const access = (name: 'AiSettings' | 'Access' | 'DataSettings' | 'SystemSettings') => lazy(async () => ({ default: (await import('./settings/system'))[name] }))

interface Entry { key: string; label: string; hint: string; icon: LucideIcon; body: React.ComponentType; admin?: boolean; module?: ModuleKey }
const GROUPS: { title: string; entries: Entry[] }[] = [
  { title: 'Für dich', entries: [
    { key: 'konto', label: 'Konto und Sicherheit', hint: 'Name, Passwort, Passkeys, Geräte', icon: UserRound, body: personal('Account') },
    { key: 'darstellung', label: 'Darstellung und Scanner', hint: 'Hell, dunkel, Ton, Vibration', icon: Palette, body: personal('Look') },
    { key: 'mitteilungen', label: 'Mitteilungen', hint: 'Push, E-Mail, Ruhezeiten', icon: Bell, body: personal('NotifySettings') },
  ] },
  { title: 'Haushalt', entries: [
    { key: 'haushalt', label: 'Haushalt und Bereiche', hint: 'Name, Region, Warnfristen', icon: House, body: household('HouseholdSettings') },
    { key: 'mitglieder', label: 'Nutzer und Rechte', hint: 'Anlegen, einladen, sperren, Passwörter', icon: UsersRound, body: household('Members') },
    { key: 'kategorien', label: 'Kategorien', hint: 'Reihenfolge im Laden, Warnfristen', icon: Tags, body: household('Categories') },
    { key: 'nummernkreise', label: 'Inventarnummern', hint: 'Präfixe und Stellen', icon: Hash, body: household('Numbers'), admin: true },
    { key: 'drucker', label: 'Etikettendrucker', hint: 'Netzwerkdrucker verbinden', icon: Printer, body: household('Printers'), module: 'labels' },
  ] },
  { title: 'Technik', entries: [
    { key: 'ki', label: 'Künstliche Intelligenz', hint: 'Schlüssel, Budget, Modelle', icon: Bot, body: access('AiSettings') },
    { key: 'zugriff', label: 'Verbundene Anwendungen', hint: 'MCP, API, Zugriffstokens', icon: Plug, body: access('Access') },
    { key: 'daten', label: 'Import und Export', hint: 'CSV, JSON, Grocy, Homebox', icon: Database, body: access('DataSettings') },
    { key: 'system', label: 'System', hint: 'Sicherung, Hintergrunddienst, Protokoll', icon: Monitor, body: access('SystemSettings'), admin: true },
  ] },
]

export function Settings() {
  const { section } = useParams()
  const { isAdmin, on } = useSession()
  const desktop = useDesktop()
  const groups = GROUPS.map((g) => ({ ...g, entries: g.entries.filter((e) => (!e.admin || isAdmin) && (!e.module || on(e.module))) }))
  const all = groups.flatMap((g) => g.entries)
  const active = all.find((e) => e.key === section)
  if (section && !active) return <Navigate to="/einstellungen" replace />
  if (!section && desktop) return <Navigate to="/einstellungen/konto" replace />
  const Body = active?.body
  if (!Body) return (
    <Page title="Einstellungen">
      <div className="space-y-7">{groups.map((g) => <section key={g.title}><h2 className="mb-2.5 text-sm font-semibold text-muted">{g.title}</h2><Card className="divide-y divide-line">{g.entries.map(({ key, label, hint, icon: Icon }) => <Link key={key} to={`/einstellungen/${key}`} className="flex min-h-16 items-center gap-3.5 px-4 py-2.5"><Icon className="size-5.5 text-accent" strokeWidth={1.8} aria-hidden /><span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span><span className="block truncate text-sm text-muted">{hint}</span></span><ChevronRight className="size-5 text-faint" aria-hidden /></Link>)}</Card></section>)}</div>
    </Page>
  )
  return (
    <Page title={desktop ? 'Einstellungen' : active.label} back={desktop ? undefined : '/einstellungen'}>
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[15rem_minmax(0,40rem)]">
        <nav aria-label="Einstellungen" className="hidden space-y-5 lg:sticky lg:top-24 lg:block lg:self-start">{groups.map((g) => <div key={g.title}><p className="mb-1 px-3 text-sm font-semibold text-faint">{g.title}</p><ul>{g.entries.map(({ key, label }) => <li key={key}><Link to={`/einstellungen/${key}`} aria-current={key === section ? 'page' : undefined} className={cn('flex h-9 items-center rounded-lg px-3 text-[0.9375rem] font-medium', key === section ? 'bg-accent-soft font-semibold text-accent-strong' : 'text-muted hover:bg-sunken hover:text-ink')}>{label}</Link></li>)}</ul></div>)}</nav>
        <div>{desktop && <h2 className="mb-6 text-2xl font-bold">{active.label}</h2>}<Suspense fallback={<Rows n={4} />}><Body /></Suspense></div>
      </div>
    </Page>
  )
}
