import { Plus, Trash2, UserRound } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/lib/api'
import { refreshTopics, useAction, useApi } from '@/lib/data'
import { num, today } from '@/lib/format'
import type { Person, PersonFacts, Source } from '@/lib/types'
import { Button, Card, Empty, Field, IconButton, Input, LoadError, NumberInput, Rows, Segmented, Select, SwitchRow } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'

export interface Persons { persons: (Person & { id: string; facts: PersonFacts })[]; sources: Source[] }
export const usePersons = (enabled = true) => useApi<Persons>(enabled ? '/nutrition/persons' : null, ['nutrition'])
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
type Draft = Omit<Person, 'birth_year' | 'birth_month' | 'avoid'> & { birth_year: number | null; birth_month: number | null; avoid: string }

/** Wer mitisst. Namen und Geburtsdaten bleiben auf dem eigenen Server, die KI bekommt nur Altersgruppe, Geschlecht und Ausschlüsse. */
export function PersonsDialog({ onClose }: { onClose: () => void }) {
  const { data, error, refetch } = usePersons()
  const [edit, setEdit] = useState<Draft | null>(null)
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const list = data?.persons ?? []
  const store = (persons: Partial<Person>[], text: string) => run(() => api.put('/nutrition/persons', { persons }), text).then((ok) => { if (ok) refreshTopics(['nutrition', 'mealplan']); return ok })
  const save = () => {
    if (!edit) return
    const person = { ...edit, avoid: edit.avoid.split(',').map((x) => x.trim()).filter(Boolean) } as Person
    void store(edit.id ? list.map((p) => (p.id === edit.id ? person : p)) : [...list, person], 'Gespeichert').then((ok) => ok && setEdit(null))
  }
  if (edit) {
    const year = Number(today().slice(0, 4))
    const set = (x: Partial<Draft>) => setEdit({ ...edit, ...x })
    const valid = edit.name.trim() && edit.birth_month && edit.birth_year && edit.birth_year > 1900 && edit.birth_year <= year
    return (
      <Modal open onClose={() => setEdit(null)} title={edit.id ? 'Person ändern' : 'Person hinzufügen'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!valid} onClick={save}>Speichern</Button>}>
        <div className="space-y-5">
          <Field label="Name oder Kürzel">{(p) => <Input {...p} autoFocus={!edit.id} maxLength={40} autoComplete="off" value={edit.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Geburtsmonat">{(p) => <Select {...p} value={edit.birth_month ?? ''} onChange={(e) => set({ birth_month: Number(e.target.value) || null })}><option value="">Wählen</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select>}</Field>
            <Field label="Geburtsjahr">{(p) => <NumberInput {...p} placeholder={String(year - 35)} value={edit.birth_year} onChange={(n) => set({ birth_year: n === null ? null : Math.round(n) })} />}</Field>
          </div>
          <div><p className="mb-1.5 text-sm font-semibold text-muted">Referenzwerte für</p><Segmented className="w-full" label="Referenzwerte für" value={edit.sex} onChange={(sex) => set({ sex })} options={[{ value: 'w', label: 'Weiblich' }, { value: 'm', label: 'Männlich' }]} /></div>
          <div><p className="mb-1.5 text-sm font-semibold text-muted">Bewegung im Alltag</p><Segmented className="w-full" label="Bewegung im Alltag" value={edit.activity} onChange={(activity) => set({ activity })} options={[{ value: 'low', label: 'Wenig' }, { value: 'medium', label: 'Mittel' }, { value: 'high', label: 'Viel' }]} /></div>
          <Field label="Allergien und Unverträglichkeiten" optional hint="Kommagetrennt. Werden bei jedem Vorschlag ausgeschlossen, die Packung bleibt trotzdem maßgeblich.">{(p) => <Input {...p} placeholder="Erdnüsse, Laktose" value={edit.avoid} onChange={(e) => set({ avoid: e.target.value })} />}</Field>
          <Field label="Vorlieben" optional>{(p) => <Input {...p} maxLength={300} placeholder="Mag keinen Fisch" value={edit.wishes} onChange={(e) => set({ wishes: e.target.value })} />}</Field>
          <SwitchRow title="Schwanger oder stillend" hint="Dafür gelten eigene Werte. Die Person zählt dann nicht in die Bilanz." checked={edit.special} onCheckedChange={(special) => set({ special })} />
        </div>
      </Modal>
    )
  }
  const add = () => setEdit({ name: '', birth_year: null, birth_month: null, sex: 'w', activity: 'medium', special: false, avoid: '', wishes: '' })
  return (
    <Modal open onClose={onClose} title="Wer isst mit?" description="Daraus ergeben sich Portionen, Kalorien und Nährstoffziele." footer={list.length ? <Button size="lg" icon={Plus} onClick={add}>Person hinzufügen</Button> : undefined}>
      {error && !data ? <LoadError error={error} retry={() => void refetch()} /> : !data ? <Rows n={2} /> : list.length ? (
        <Card className="divide-y divide-line">{list.map((p) => (
          <div key={p.id} className="flex items-center gap-2 py-2 pr-2 pl-4">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEdit({ ...p, avoid: p.avoid.join(', ') })}><span className="block truncate font-semibold">{p.name}</span><span className="num block text-sm text-muted">{p.facts.age_group}{p.facts.reference ? `, etwa ${num(p.facts.reference.kcal!, 0)} kcal am Tag` : ', ohne Bilanz'}{p.avoid.length > 0 && `, ohne ${p.avoid.join(', ')}`}</span></button>
            <IconButton icon={Trash2} label={`${p.name} entfernen`} onClick={() => void confirm({ title: `${p.name} entfernen?`, text: 'Die Angaben zu dieser Person werden gelöscht.', action: 'Entfernen', danger: true }).then((ok) => { if (ok) void store(list.filter((x) => x.id !== p.id), 'Entfernt') })} />
          </div>
        ))}</Card>
      ) : <Empty icon={UserRound} title="Noch niemand angelegt" action={<Button variant="primary" icon={Plus} onClick={add}>Person hinzufügen</Button>}>Mit Alter und Allergien plant Inventra passende Mengen für Erwachsene und Kinder.</Empty>}
      <p className="mt-4 text-sm text-muted">Namen und Geburtsdaten bleiben auf deinem Server. An die KI gehen nur Altersgruppe, Geschlecht, Energiebedarf, Allergien und Vorlieben.</p>
    </Modal>
  )
}
