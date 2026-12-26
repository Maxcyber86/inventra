import { Bot, ChevronRight, CircleAlert, CircleCheck, Database, HardDriveDownload, House, Link2, Monitor, Plug, Printer, UserPlus, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router'
import { cn } from '@/lib/cn'
import { useApi, useHousehold, useSession } from '@/lib/data'
import { ago, plural } from '@/lib/format'
import { Badge, Button, Card, Rows, Section } from '@/ui/kit'
import { Avatar, Page } from '@/components/shell'
import { ROLES, type MembersData } from './settings/household'
import type { SystemState } from './settings/system'

const usd = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`

/** Einstieg für Personen mit Verwaltungsrechten: Nutzer, Zustand und alle Einstellungen des Haushalts auf einen Blick. */
export function Admin() {
  const { isAdmin, on } = useSession()
  const { data: people } = useApi<MembersData>(isAdmin ? '/members' : null, ['settings', 'me'])
  const { data: system } = useApi<SystemState>(isAdmin ? '/system' : null, [], undefined, { refetchInterval: 60_000 })
  const { data: household } = useHousehold()
  if (!isAdmin) return <Navigate to="/einstellungen" replace />
  const alive = system?.worker_seen_at ? Date.now() - new Date(system.worker_seen_at).getTime() < 120_000 : false
  const saved = system?.backup.finished_at
  const safe = Boolean(saved && system?.backup.ok !== false && Date.now() - new Date(saved).getTime() < 36 * 3_600_000)
  return (
    <Page title="Verwaltung" sub={household?.name} width="max-w-4xl">
      <div className="space-y-8">
        <Section title="Nutzer" action={<Link to="/einstellungen/mitglieder" className="font-semibold text-accent">Alle verwalten</Link>}>
          {!people ? <Rows n={2} /> : (
            <Card>
              <ul className="divide-y divide-line">{people.members.slice(0, 5).map((m) => <li key={m.user_id}><Link to="/einstellungen/mitglieder" className="flex items-center gap-3 px-4 py-3 hover:bg-sunken/60"><Avatar name={m.name} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{m.name}{m.you && <span className="font-normal text-muted"> (du)</span>}</span><span className="block truncate text-sm text-muted">{m.email}</span></span><Badge tone={!m.active ? 'expired' : m.role === 'admin' ? 'accent' : 'neutral'}>{m.active ? ROLES[m.role].label : 'Gesperrt'}</Badge></Link></li>)}</ul>
              {people.invitations.length > 0 && <p className="border-t border-line px-4 py-3 text-sm text-muted">{plural(people.invitations.length, 'offene Einladung', 'offene Einladungen')}</p>}
              <div className="grid gap-2.5 border-t border-line p-3 min-[26rem]:grid-cols-2">
                <Button variant="primary" asChild><Link to="/einstellungen/mitglieder?neu=1"><UserPlus className="size-5" aria-hidden />Nutzer anlegen</Link></Button>
                <Button asChild><Link to="/einstellungen/mitglieder?einladen=1"><Link2 className="size-5" aria-hidden />Einladungslink</Link></Button>
              </div>
            </Card>
          )}
        </Section>
        <Section title="Zustand">
          {!system || !household ? <Rows n={3} /> : (
            <Card className="divide-y divide-line">
              <Line to="/einstellungen/system" icon={HardDriveDownload} label="Datensicherung" value={saved ? ago(saved) : 'Noch keine'} ok={safe} />
              <Line to="/einstellungen/system" icon={Monitor} label="Dienste" value={alive ? 'Läuft' : 'Antwortet nicht'} ok={alive} />
              <Line to="/einstellungen/ki" icon={Bot} label="KI-Kosten" value={household.ai.configured ? `${usd(household.ai.spent_usd)} von ${usd(household.ai.budget_usd)}` : 'Nicht verbunden'} ok={household.ai.configured && household.ai.spent_usd >= household.ai.budget_usd ? false : null} />
              <Line to="/einstellungen/system" icon={CircleCheck} label="Version" value={system.version} ok={null} />
            </Card>
          )}
        </Section>
        <Section title="Einrichten">
          <Card className="divide-y divide-line">
            <Line to="/einstellungen/haushalt" icon={House} label="Haushalt und Bereiche" hint="Name, Region, Warnfristen, Bereiche ein und aus" />
            <Line to="/einstellungen/ki" icon={Bot} label="Künstliche Intelligenz" hint="Schlüssel, Budget, Modelle" />
            <Line to="/einstellungen/zugriff" icon={Plug} label="Verbundene Anwendungen" hint="MCP, API, Zugriffstokens" />
            {on('labels') && <Line to="/einstellungen/drucker" icon={Printer} label="Etikettendrucker" hint="Netzwerkdrucker verbinden" />}
            <Line to="/einstellungen/daten" icon={Database} label="Import und Export" hint="CSV, JSON, Grocy, Homebox" />
            <Line to="/einstellungen/system" icon={Monitor} label="System und Protokoll" hint="Wer hat wann was geändert" />
          </Card>
        </Section>
      </div>
    </Page>
  )
}
function Line({ to, icon: Icon, label, hint, value, ok }: { to: string; icon: LucideIcon; label: string; hint?: string; value?: ReactNode; ok?: boolean | null }) {
  return (
    <Link to={to} className="flex min-h-14 items-center gap-3.5 px-4 py-2.5 hover:bg-sunken/60">
      <Icon className="size-5.5 shrink-0 text-accent" strokeWidth={1.8} aria-hidden />
      <span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span>{hint && <span className="block truncate text-sm text-muted">{hint}</span>}</span>
      {value && <span className={cn('num flex items-center gap-1.5 text-right text-[0.9375rem]', ok === false ? 'font-semibold text-unsafe' : 'text-muted')}>{ok === true ? <CircleCheck className="size-4.5 text-fresh" aria-hidden /> : ok === false ? <CircleAlert className="size-4.5" aria-hidden /> : null}{value}</span>}
      <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
    </Link>
  )
}
