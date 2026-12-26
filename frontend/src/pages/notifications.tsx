import { Bell, BellOff, Bot, CalendarClock, CheckCheck, PackageMinus, Trash2, Settings2, ShieldQuestion, ShieldCheck, Workflow, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction } from '@/lib/data'
import { ago, plural } from '@/lib/format'
import type { Notice } from '@/lib/types'
import { Button, Card, Empty, IconButton, LoadError, Note, Rows } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { isIos, isStandalone, pushState } from '@/lib/pwa'
import { Page, useNotices } from '@/components/shell'

const KIND: Record<string, LucideIcon> = { expiry: CalendarClock, stock: PackageMinus, warranty: ShieldCheck, automation: Workflow, approval: ShieldQuestion, system: Bot }

export function Notifications() {
  const { data, error, refetch } = useNotices()
  const navigate = useNavigate()
  const { busy, run } = useAction()
  const confirm = useConfirm()
  const [silent, setSilent] = useState(false)
  useEffect(() => { pushState().then((s) => setSilent(s === 'off' && (!isIos() || isStandalone()))).catch(() => {}) }, [])
  const remove = (ids: string[] | null) => run(() => api.post('/notifications/delete', { ids }), ids ? undefined : 'Mitteilungen gelöscht')
  const removeAll = () => void confirm({ title: 'Alle Mitteilungen löschen?', action: 'Alle löschen', danger: true }).then((ok) => { if (ok) void remove(null) })
  const open = (n: Notice) => {
    if (!n.read) void api.post('/notifications/read', { ids: [n.id] }).catch(() => {})
    // Nur Pfade dieser App, niemals fremde Adressen
    if (/^\/(?!\/)/.test(n.link)) void navigate(n.link)
  }
  return (
    <Page title="Mitteilungen" back="/" width="max-w-3xl" actions={<IconButton icon={Settings2} label="Mitteilungen einstellen" onClick={() => void navigate('/einstellungen/mitteilungen')} />}>
      {Boolean(data?.approvals) && <Note tone="accent" icon={ShieldQuestion} className="mb-5" title={`${plural(data!.approvals, 'Änderung wartet', 'Änderungen warten')} auf deine Freigabe`} action={<Button size="sm" asChild><Link to="/freigaben">Ansehen</Link></Button>} />}
      {silent && <Note icon={Bell} className="mb-5" title="Push ist auf diesem Gerät aus" action={<Button size="sm" asChild><Link to="/einstellungen/mitteilungen">Einschalten</Link></Button>}>Mitteilungen siehst du bisher nur, wenn du Inventra öffnest.</Note>}
      {error && !data ? <LoadError error={error} retry={() => void refetch()} /> : !data ? <Rows /> : data.items.length ? (
        <>
        <div className="mb-2 flex justify-end gap-1">
          {data.unread > 0 && <Button variant="quiet" icon={CheckCheck} busy={busy} onClick={() => void run(() => api.post('/notifications/read', { ids: null }))}>Alle gelesen</Button>}
          <Button variant="quiet" icon={Trash2} disabled={busy} className="-mr-2" onClick={removeAll}>Alle löschen</Button>
        </div>
        <Card className="divide-y divide-line">{data.items.map((n) => {
          const Icon = KIND[n.kind] ?? Bot
          return (
            <div key={n.id} className="flex items-start pr-1.5 first:rounded-t-card last:rounded-b-card hover:bg-sunken/50">
            <button type="button" onClick={() => open(n)} className="flex min-w-0 flex-1 items-start gap-3.5 rounded-card py-3.5 pr-1 pl-4 text-left">
              <span className={cn('mt-0.5 grid size-9 shrink-0 place-items-center rounded-full', n.read ? 'bg-sunken text-faint' : 'bg-accent-soft text-accent-strong')}><Icon className="size-5" aria-hidden /></span>
              <span className="min-w-0 flex-1"><span className={cn('block', n.read ? 'font-medium' : 'font-bold')}>{n.title}{!n.read && <span className="sr-only"> (ungelesen)</span>}</span>{n.body && <span className="line-clamp-4 block text-[0.9375rem] whitespace-pre-line text-muted">{n.body}</span>}<span className="mt-0.5 block text-sm text-faint">{ago(n.created_at)}</span></span>
              {!n.read && <i className="mt-2 size-2.5 shrink-0 rounded-full bg-accent" />}
            </button>
            <IconButton icon={Trash2} label={`„${n.title}“ löschen`} disabled={busy} className="mt-2 text-faint" onClick={() => void remove([n.id])} />
            </div>
          )
        })}</Card>
        </>
      ) : <Empty icon={BellOff} title="Keine Mitteilungen">Inventra meldet sich, wenn etwas abläuft, zur Neige geht oder deine Freigabe braucht.</Empty>}
    </Page>
  )
}
