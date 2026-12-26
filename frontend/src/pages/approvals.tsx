import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useApi } from '@/lib/data'
import type { Action } from '@/lib/types'
import { Empty, LoadError, Rows, Segmented } from '@/ui/kit'
import { ActionCard } from '@/components/chat-parts'
import { Page } from '@/components/shell'

export function Approvals() {
  const [status, setStatus] = useState<'pending' | 'all'>('pending')
  const { data, error, refetch } = useApi<Action[]>('/approvals', ['approvals'], { status })
  return (
    <Page title="Freigaben" back="/" width="max-w-3xl">
      <p className="mb-5 text-muted">Änderungen, die der Assistent oder eine verbundene Anwendung vorschlägt. Ohne deine Bestätigung passiert nichts.</p>
      <Segmented className="mb-5 w-full sm:w-auto" label="Status" value={status} onChange={setStatus} options={[{ value: 'pending', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />
      {error && !data ? <LoadError error={error} retry={() => void refetch()} /> : !data ? <Rows /> : data.length ? <ul className="space-y-4">{data.map((a) => <li key={a.id}><ActionCard action={a} /></li>)}</ul> : <Empty icon={ShieldCheck} title={status === 'pending' ? 'Nichts zu bestätigen' : 'Noch keine Vorschläge'} />}
    </Page>
  )
}
