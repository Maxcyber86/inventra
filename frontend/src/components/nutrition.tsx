import { Camera, CircleHelp, Leaf, Pencil, Search, TriangleAlert, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useAi, useApi } from '@/lib/data'
import { num, percent } from '@/lib/format'
import type { BalanceRow, Food, Nutrient, NutrientValue, PersonBalance, ProductDetail, Source } from '@/lib/types'
import { Badge, Button, Card, Field, IconButton, Input, Note, NumberInput, Rows, Segmented } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { PhotoButton } from './domain'

const GROUPS = [{ key: 'macro', label: 'Hauptnährstoffe' }, { key: 'mineral', label: 'Mineralstoffe' }, { key: 'vitamin', label: 'Vitamine' }] as const
const ORIGIN: Record<string, string> = { manual: 'Von Hand eingetragen', label: 'Vom Foto der Packung', openfoodfacts: 'Open Food Facts', bls: 'Vergleichswert aus dem Bundeslebensmittelschlüssel' }
export const amount = (value: number, unit: string) => `${num(value, value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${unit}`
const macro = (group: Nutrient['group']) => group === 'energy' || group === 'macro'

/** Nährwerte mit Herkunft. Vergleichswerte sind gekennzeichnet, fehlende Werte erscheinen nicht als Null. */
export function NutritionCard({ p, onEdit }: { p: ProductDetail; onEdit?: () => void }) {
  const [all, setAll] = useState(false)
  const { values, food } = p.nutrients
  const main = values.filter((v) => macro(v.group)), more = values.filter((v) => !macro(v.group))
  const origins = [...new Set(values.map((v) => v.source))]
  if (!values.length && !onEdit) return null
  return (
    <Card className="p-4">
      <div className="flex min-h-9 items-center justify-between gap-2"><h3 className="font-bold">Nährwerte{values.length > 0 && ` je 100 ${p.content_unit === 'ml' || p.content_unit === 'l' ? 'ml' : 'g'}`}</h3><span className="flex items-center gap-1.5">{p.nutriscore && <Badge>Nutri-Score {p.nutriscore.toUpperCase()}</Badge>}{onEdit && values.length > 0 && <IconButton size="sm" icon={Pencil} label="Nährwerte bearbeiten" className="-mr-2" onClick={onEdit} />}</span></div>
      {!values.length && onEdit && <><p className="mt-1 text-[0.9375rem] text-muted">Noch keine hinterlegt. Fotografiere die Tabelle auf der Packung oder wähle ein Vergleichslebensmittel.</p><Button className="mt-3" icon={Leaf} onClick={onEdit}>Nährwerte erfassen</Button></>}
      {main.length > 0 && <Values rows={main} />}
      {more.length > 0 && (all ? GROUPS.slice(1).map((g) => {
        const rows = more.filter((v) => v.group === g.key)
        return rows.length > 0 && <div key={g.key} className="mt-3"><h4 className="text-sm font-semibold text-muted">{g.label}</h4><Values rows={rows} /></div>
      }) : <Button variant="quiet" size="sm" className="mt-1 -ml-3" onClick={() => setAll(true)}>{more.length === 1 ? `Auch ${more[0]!.label}` : `${more.length} Mineralstoffe und Vitamine`}</Button>)}
      {origins.length > 0 && <p className="mt-2.5 text-sm text-faint">{origins.includes('bls') && origins.length > 1 ? <>Mit <span aria-hidden>≈</span><span className="sr-only">Ungefähr-Zeichen</span> markierte Werte sind Vergleichswerte für „{food?.name}“ (Bundeslebensmittelschlüssel). Übrige: {origins.filter((o) => o !== 'bls').map((o) => ORIGIN[o] ?? o).join(', ')}.</> : origins[0] === 'bls' ? `Vergleichswerte für „${food?.name}“ aus dem Bundeslebensmittelschlüssel, nicht von dieser Packung.` : `${origins.map((o) => ORIGIN[o] ?? o).join(', ')}.`}</p>}
    </Card>
  )
}
const Values = ({ rows }: { rows: NutrientValue[] }) => (
  <dl className="mt-1 divide-y divide-line">{rows.map((v) => <div key={v.key} className="flex justify-between gap-4 py-2" title={ORIGIN[v.source]}><dt className="text-muted">{v.label}</dt><dd className="num text-right font-medium">{v.source === 'bls' && <span className="text-faint"><span aria-hidden>≈ </span><span className="sr-only">ungefähr </span></span>}{amount(v.value, v.unit)}</dd></div>)}</dl>
)

export interface LabelReading { image_id: string; values: Record<string, number>; per: '100g' | '100ml'; confidence: 'high' | 'medium' | 'low'; warnings: string[] }
/** Liest die Tabelle vom Foto. Die Werte landen erst nach einem Blick darauf und dem Speichern am Produkt. */
export function LabelPhoto({ onRead, size, children = 'Tabelle fotografieren' }: { onRead: (r: LabelReading) => void; size?: 'sm' | 'lg'; children?: string }) {
  const ai = useAi()
  const { busy, run } = useAction()
  if (!ai.ready) return null
  return <PhotoButton capture size={size} icon={Camera} variant="soft" busy={busy} onPhoto={(file) => void run(() => api.upload<LabelReading>('/ai/nutrition', file)).then((r) => r && onRead(r))}>{children}</PhotoButton>
}
export const LabelNotes = ({ r }: { r: LabelReading }) => (
  <Note tone={r.confidence !== 'high' || r.warnings.length ? 'soon' : 'accent'} icon={TriangleAlert} title={`${Object.keys(r.values).length} Werte vom Foto gelesen`}>Vergleiche sie vor dem Speichern mit der Packung.{r.confidence !== 'high' && ' Das Foto war nicht überall gut lesbar.'}{r.warnings.length > 0 && ` ${r.warnings.join(' ')}`}</Note>
)

/** Zum Vergleichen mit der Packung, bevor das neue Produkt gespeichert wird. */
export function LabelValues({ values }: { values: Record<string, number> }) {
  const { data: ref } = useNutrients()
  const rows = (ref?.nutrients ?? []).filter((n) => values[n.key] !== undefined).map((n) => ({ ...n, value: values[n.key]!, source: 'label' }))
  return <Values rows={rows} />
}
const useNutrients = () => useApi<{ nutrients: Nutrient[]; sources: Source[] }>('/nutrition/reference', [], undefined, { staleTime: Infinity })

export function NutritionEditor({ p, onClose }: { p: ProductDetail; onClose: () => void }) {
  const { data: ref } = useNutrients()
  const [v, setV] = useState<Record<string, number | null>>({ ...p.nutrition })
  const [read, setRead] = useState<LabelReading | null>(null)
  const [food, setFood] = useState<Food | null>(p.nutrients.food)
  const [searching, setSearching] = useState(false)
  const { busy, run } = useAction()
  const compare = Object.fromEntries(p.nutrients.values.filter((x) => x.source === 'bls').map((x) => [x.key, x.value]))
  const same = food?.code === p.nutrients.food?.code
  const save = () => void run(async () => {
    const values = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null))
    const from = read ? Object.keys(read.values).filter((k) => values[k] === read.values[k]) : []
    if (!same) await api.put(`/products/${p.id}/food`, { code: food?.code ?? null })
    return api.patch(`/products/${p.id}`, { nutrition: values, nutrition_from_label: from })
  }, 'Nährwerte gespeichert').then((ok) => ok && onClose())
  return (
    <Modal open onClose={onClose} title="Nährwerte" description={`${p.name}, je 100 g oder 100 ml`} footer={<Button size="lg" variant="primary" busy={busy} disabled={!ref} onClick={save}>Speichern</Button>}>
      <div className="space-y-5">
        <LabelPhoto onRead={(r) => { setRead(r); setV((x) => ({ ...x, ...r.values })) }} />
        {read && <LabelNotes r={read} />}
        <section className="rounded-card bg-sunken/60 p-4"><h3 className="font-bold">Vergleichslebensmittel</h3>
          <p className="mt-0.5 text-sm text-muted">Füllt nur Lücken, etwa Eisen oder Vitamine. Eigene Angaben gehen immer vor. Praktisch auch für lose Ware.</p>
          {food ? <div className="mt-3 flex items-center gap-2 rounded-field border border-line bg-surface py-1 pr-1 pl-3.5"><span className="min-w-0 flex-1 font-medium">{food.name}</span><IconButton size="sm" icon={Search} label="Anderes Lebensmittel wählen" onClick={() => setSearching(true)} /><IconButton size="sm" icon={X} label="Vergleichslebensmittel entfernen" onClick={() => setFood(null)} /></div>
            : <Button className="mt-3" icon={Search} onClick={() => setSearching(true)}>Lebensmittel suchen</Button>}
        </section>
        {!ref ? <Rows n={4} /> : GROUPS.map((g) => (
          <fieldset key={g.key}><legend className="mb-2.5 font-bold">{g.label}</legend>
            <div className="space-y-2">{ref.nutrients.filter((n) => n.group === g.key || (g.key === 'macro' && n.group === 'energy')).map((n) => (
              <div key={n.key} className="flex items-center gap-3"><label htmlFor={`n-${n.key}`} className={cn('min-w-0 flex-1 leading-tight', n.label.startsWith('davon') && 'pl-3 text-muted')}>{n.label}</label>
                <div className="relative w-36 shrink-0"><NumberInput id={`n-${n.key}`} className={cn('pr-12 text-right', read && v[n.key] !== null && v[n.key] === read.values[n.key] && 'border-accent bg-accent-soft/50')} placeholder={same && compare[n.key] !== undefined ? `≈ ${num(compare[n.key]!)}` : ''} value={v[n.key]} onChange={(x) => setV((y) => ({ ...y, [n.key]: x }))} /><span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-faint">{n.unit}</span></div></div>
            ))}</div></fieldset>
        ))}
        {ref && <Sources sources={ref.sources.slice(0, 1)} />}
      </div>
      {searching && <FoodSearch start={p.name} onClose={() => setSearching(false)} onPick={(f) => { setFood(f); setSearching(false) }} />}
    </Modal>
  )
}

export function FoodSearch({ start, onPick, onClose }: { start: string; onPick: (f: Food) => void; onClose: () => void }) {
  const [term, setTerm] = useState(start)
  const [q, setQ] = useState(start.trim())
  useEffect(() => {
    const t = setTimeout(() => setQ(term.trim()), 250)
    return () => clearTimeout(t)
  }, [term])
  const { data, isFetching } = useApi<Food[]>(q.length > 1 ? '/nutrition/foods' : null, [], { q: q.slice(0, 120) }, { placeholderData: (x) => x })
  return (
    <Modal open full onClose={onClose} title="Lebensmittel suchen" description="Bundeslebensmittelschlüssel des Max Rubner-Instituts">
      <Field label="Suche">{(p) => <Input {...p} type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Haferflocken" />}</Field>
      {data && data.length > 0 && <ul className="mt-3 divide-y divide-line">{data.map((f) => <li key={f.code}><button type="button" onClick={() => onPick(f)} className="flex min-h-13 w-full items-center justify-between gap-4 py-2 text-left hover:text-accent-strong"><span className="font-medium">{f.name}</span>{f.kcal != null && <span className="num shrink-0 text-sm text-muted">{num(f.kcal, 0)} kcal</span>}</button></li>)}</ul>}
      {data && !data.length && !isFetching && <p className="mt-4 text-muted">Nichts gefunden. Versuche den schlichten Namen, zum Beispiel „Tomate“ statt der Marke.</p>}
    </Modal>
  )
}

const STATE: Record<BalanceRow['status'], { label: string; bar: string; text: string }> = {
  ok: { label: 'Im Ziel', bar: 'bg-fresh', text: 'text-muted' }, over: { label: 'Darüber', bar: 'bg-soon-mark', text: 'text-soon' },
  low: { label: 'Knapp', bar: 'bg-soon-mark', text: 'text-soon' }, unknown: { label: 'Daten unvollständig', bar: 'bg-line-strong', text: 'text-muted' },
}
/** Bilanz je Person: zuerst, was knapp ist, danach der Rest. Lücken in den Daten heißen Lücken und nicht Mangel. */
export function Balance({ persons }: { persons: PersonBalance[] }) {
  const [id, setId] = useState(persons[0]?.id ?? '')
  const p = persons.find((x) => x.id === id) ?? persons[0]
  if (!p) return null
  const energy = p.rows.find((r) => r.key === 'kcal')
  const rows = p.rows.filter((r) => r.key !== 'kcal')
  const low = rows.filter((r) => r.status === 'low'), rest = rows.filter((r) => r.status !== 'low')
  return (
    <div>
      {persons.length > 1 && <Segmented className="mb-4 w-full" label="Person" value={p.id} onChange={setId} options={persons.map((x) => ({ value: x.id, label: x.name }))} />}
      {p.notice && <Note tone="soon" icon={TriangleAlert}>{p.notice}</Note>}
      {energy && <div className="mb-4"><p className="text-sm font-semibold text-muted">Energie im Schnitt je Tag</p><p className="num text-2xl font-bold">{num(energy.per_day, 0)} <span className="text-base font-semibold text-muted">von etwa {num(energy.reference, 0)} kcal{energy.status === 'unknown' && ', Daten unvollständig'}</span></p></div>}
      {low.length > 0 && <><h4 className="font-bold">Eher knapp</h4><Meters rows={low} notes /></>}
      {rest.length > 0 && <><h4 className={cn('font-bold', low.length > 0 && 'mt-5')}>{low.length ? 'Übrige Nährstoffe' : 'Nährstoffe'}</h4><Meters rows={rest} /></>}
    </div>
  )
}
const Meters = ({ rows, notes }: { rows: BalanceRow[]; notes?: boolean }) => (
  <ul className="mt-1.5 space-y-3">{rows.map((r) => (
    <li key={r.key}>
      <div className="flex items-baseline justify-between gap-3"><span className="font-medium">{r.label}</span><span className="num text-right text-sm"><span className="font-semibold">{r.percent} %</span> <span className={STATE[r.status].text}>{STATE[r.status].label}</span></span></div>
      <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken"><div className={cn('h-full rounded-full', STATE[r.status].bar)} style={{ width: `${Math.min(100, r.percent)}%` }} /></div>
      <p className="num mt-1 text-sm text-muted">{amount(r.per_day, r.unit)} von {amount(r.reference, r.unit)} je Tag{r.known < 0.95 && `, Werte für ${percent(r.known)} der Zutaten`}{notes && r.note && `. ${r.note}`}</p>
    </li>
  ))}</ul>
)

export const Sources = ({ sources }: { sources: Source[] }) => (
  <p className="text-sm text-faint">Quellen: {sources.map((s, i) => <span key={s.url}>{i > 0 && '; '}<a href={s.url} target="_blank" rel="noreferrer" title={s.citation} className="underline underline-offset-2">{s.label}</a>{s.license && ` (${s.license})`}</span>)}</p>
)
/** Rechenweg und Grenzen, überall gleich formuliert. */
export const Method = ({ recipe }: { recipe?: boolean }) => (
  <details className="text-sm text-muted"><summary className="flex cursor-pointer items-center gap-1.5 font-semibold"><CircleHelp className="size-4" aria-hidden />So wird gerechnet</summary>
    <p className="mt-2 leading-relaxed">{recipe ? 'Mengen der Zutaten mal Nährwerte je 100 g, geteilt durch die Portionen. Angaben der Packung gehen vor, sonst gelten Durchschnittswerte aus dem Bundeslebensmittelschlüssel 4.0 (Max Rubner-Institut, CC BY 4.0). Milliliter zählen wie Gramm. Verluste beim Kochen sind nicht abgezogen.'
      : 'Inventra rechnet mit den Mengen der geplanten Rezepte und den Referenzwerten der DGE. Gemeinsame Mahlzeiten werden nach dem Energiebedarf der Personen aufgeteilt. Sind nur einzelne Mahlzeiten geplant, wird mit deren Anteil am Tag verglichen: Frühstück 25, Mittag 30, Abend 30 und Snack 15 Prozent. Diese Aufteilung ist eine Annahme von Inventra. Verluste beim Kochen und alles, was außerhalb des Plans gegessen wird, bleiben unberücksichtigt. Die Bilanz ist eine Orientierung und ersetzt keine ärztliche oder ernährungsmedizinische Beratung.'}</p></details>
)
