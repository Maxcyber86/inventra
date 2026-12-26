import { Box, Plus, Search, ShieldCheck, Wrench } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useApi, useMeta, useSession } from '@/lib/data'
import { daysBetween, plural, relativeDay, today } from '@/lib/format'
import type { Item, Page as PageOf } from '@/lib/types'
import { Badge, Button, Card, Chip, Empty, LoadError, Rows } from '@/ui/kit'
import { Thumb } from '@/components/domain'
import { ItemForm } from '@/components/item-form'
import { Page } from '@/components/shell'

export function Items() {
  const [params, setParams] = useSearchParams()
  const { canWrite } = useSession()
  const { data: meta } = useMeta()
  const navigate = useNavigate()
  const [term, setTerm] = useState('')
  const q = useDeferredValue(term.trim())
  const [creating, setCreating] = useState(Boolean(params.get('neu')))
  const status = params.get('status')
  const due = params.get('faellig')
  const category = params.get('kategorie')
  const { data, error, refetch } = useApi<PageOf<Item>>('/items', ['items'], { q, status, due, category_id: category, limit: 500 }, { placeholderData: (p) => p })
  const set = (k: string, v: string) => setParams(params.get(k) === v ? {} : { [k]: v }, { replace: true })
  const filtered = Boolean(q || status || due || category)
  return (
    <Page title="Gegenstände" sub={data && plural(data.total, 'Gegenstand', 'Gegenstände')} actions={canWrite && <Button variant="primary" icon={Plus} aria-label="Neuer Gegenstand" className="px-3.5" onClick={() => setCreating(true)}><span className="hidden sm:inline">Neuer Gegenstand</span></Button>}>
      {(data?.items.length || filtered) ? <div className="mb-5 space-y-3">
        <div className="flex h-11 items-center gap-2.5 rounded-field border border-line-strong/80 bg-surface px-3.5 focus-within:border-accent"><Search className="size-5 text-faint" aria-hidden /><input type="search" aria-label="Gegenstände durchsuchen" placeholder="Name, Nummer, Seriennummer" value={term} onChange={(e) => setTerm(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" /></div>
        <div className="rail -mx-4 gap-2 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"><Chip icon={ShieldCheck} active={due === 'warranty'} onClick={() => set('faellig', 'warranty')}>Garantie läuft aus</Chip><Chip icon={Wrench} active={due === 'maintenance'} onClick={() => set('faellig', 'maintenance')}>Wartung fällig</Chip><Chip active={status === 'lent'} onClick={() => set('status', 'lent')}>Verliehen</Chip><Chip active={status === 'disposed'} onClick={() => set('status', 'disposed')}>Ausgemustert</Chip>{meta?.categories.filter((c) => c.kind === 'item').map((c) => <Chip key={c.id} active={category === c.id} onClick={() => set('kategorie', c.id)}>{c.name}</Chip>)}</div></div> : null}
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Rows />}
      {data && !data.items.length && (filtered ? <Empty icon={Search} title="Nichts gefunden" action={<Button onClick={() => { setTerm(''); setParams({}) }}>Filter zurücksetzen</Button>} /> : <Empty icon={Box} title="Noch keine Gegenstände" action={canWrite && <Button variant="primary" onClick={() => setCreating(true)}>Ersten Gegenstand anlegen</Button>}>Geräte, Werkzeug, Möbel: mit Beleg, Garantie und eigener Inventarnummer.</Empty>)}
      {data && data.items.length > 0 && <Card className="divide-y divide-line">{data.items.map((i) => {
        const warranty = i.warranty_until ? daysBetween(today(), i.warranty_until) : null
        const maintenance = i.next_maintenance ? daysBetween(today(), i.next_maintenance) : null
        return <Link key={i.id} to={`/gegenstaende/${i.id}`} className="flex items-center gap-3.5 px-4 py-3 hover:bg-sunken/50"><Thumb image={i.image_id} icon={i.category_icon ?? 'package'} fit="cover" className="size-14" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{i.name}</span><span className="block truncate text-sm text-muted">{[[i.manufacturer, i.model].filter(Boolean).join(' '), i.location].filter(Boolean).join(' · ')}</span><span className="num block text-sm text-faint">{i.number}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1.5">{i.status === 'lent' && <Badge tone="accent">Verliehen</Badge>}{i.status === 'disposed' && <Badge>Ausgemustert</Badge>}{i.condition === 'defective' && <Badge tone="unsafe">Defekt</Badge>}{maintenance !== null && maintenance <= 14 && <Badge tone="soon" icon={Wrench}>{relativeDay(i.next_maintenance!)}</Badge>}{warranty !== null && warranty >= 0 && warranty <= 60 && <Badge tone="soon" icon={ShieldCheck}>{relativeDay(i.warranty_until!)}</Badge>}</span></Link>
      })}</Card>}
      {creating && <ItemForm onClose={() => setCreating(false)} onSaved={(i) => void navigate(`/gegenstaende/${i.id}`)} />}
    </Page>
  )
}
