import { ChefHat, RefreshCw, TriangleAlert, UsersRound, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { useAction } from '@/lib/data'
import { addDays, dayShort, monday, num, plural, qty, today, weekday } from '@/lib/format'
import type { Day, PersonBalance, PlannedDay, PlannedMeal, Slot, Source } from '@/lib/types'
import { Badge, Button, Card, Checkbox, Chip, Field, IconButton, Note, Rows, Segmented, Skeleton, Stepper, Textarea } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { SLOTS } from './meal-form'
import { Balance, Method, Sources } from './nutrition'
import { PersonsDialog, usePersons } from './persons'

interface DayState { day: Day; status: 'waiting' | 'busy' | 'done' | 'failed'; meals: PlannedMeal[]; variant: number; error?: string; dropped?: boolean }

const previous = (days: DayState[], except?: Day) => days.filter((d) => d.day !== except).flatMap((d) => d.meals.map((m) => ({
  day: m.day, slot: m.slot, title: m.title, servings: m.servings, recipe_id: m.recipe_id,
  ingredients: (m.new_recipe?.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity || null, unit: i.unit, product_id: i.product_id, link: i.link ?? null })),
})))

/** Plant Tag für Tag. Jeder Tag kennt die vorigen, dadurch gleicht der Plan aus, was bisher knapp ist. */
export function WeekPlanner({ week, onClose }: { week: Day; onClose: () => void }) {
  const next = addDays(monday(today()), 7)
  const [start, setStart] = useState(week <= today() ? today() : week)
  const days = 7
  const { data: household } = usePersons()
  const people = household?.persons ?? []
  const [off, setOff] = useState<Set<string>>(new Set())
  const [slots, setSlots] = useState<Slot[]>(['breakfast', 'lunch', 'dinner'])
  const [servings, setServings] = useState(2)
  const [wish, setWish] = useState('')
  const [who, setWho] = useState(false)
  const [plan, setPlan] = useState<DayState[] | null>(null)
  const [balance, setBalance] = useState<PersonBalance[]>([])
  const [edited, setEdited] = useState(false)
  const latest = useRef<DayState[]>([])
  const alive = useRef(true)
  const [working, setWorking] = useState(false)
  const { busy, run } = useAction()
  const confirm = useConfirm()
  const eating = people.filter((p) => !off.has(p.id))
  const end = addDays(start, days - 1)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const put = (day: Day, patch: Partial<DayState>) => {
    latest.current = latest.current.map((d) => (d.day === day ? { ...d, ...patch } : d))
    setPlan(latest.current)
  }
  const planDay = async (d: DayState) => {
    put(d.day, { status: 'busy', error: undefined })
    try {
      const r = await api.post<PlannedDay>('/ai/nutrition-plan', { day: d.day, start, end, slots, person_ids: people.length ? eating.map((p) => p.id) : null, servings, wish, previous: previous(latest.current, d.day), variant: d.variant })
      if (!alive.current) return false
      put(d.day, { status: 'done', meals: r.meals })
      if (r.meals.length) { setBalance(r.persons); setEdited(false) }
      return true
    } catch (e) {
      if (!alive.current) return false
      put(d.day, { status: 'failed', error: e instanceof ApiError ? e.message : 'Der Vorschlag ist unterwegs verloren gegangen.' })
      return false
    }
  }
  /** Plant die offenen Tage nacheinander und hält beim ersten Fehler an, damit nichts doppelt kostet. */
  const go = async () => {
    setWorking(true)
    for (const d of latest.current.filter((x) => x.status !== 'done')) if (!(await planDay(d))) break
    if (alive.current) setWorking(false)
  }
  const begin = () => {
    latest.current = Array.from({ length: days }, (_, i) => ({ day: addDays(start, i), status: 'waiting', meals: [], variant: 0 }))
    setPlan(latest.current)
    setBalance([])
    void go()
  }
  const again = async (d: DayState) => {
    setWorking(true)
    const old = d.meals
    if (!(await planDay({ ...d, variant: d.variant + 1 })) && alive.current && old.length) put(d.day, { status: 'done', meals: old })
    else put(d.day, { variant: d.variant + 1 })
    if (alive.current) setWorking(false)
  }
  const drop = (m: PlannedMeal) => { put(m.day, { dropped: true, meals: latest.current.find((d) => d.day === m.day)!.meals.filter((x) => x !== m) }); setEdited(true) }
  const meals = plan?.flatMap((d) => d.meals) ?? []
  const close = () => {
    if (!meals.length && !working) return onClose()
    void confirm({ title: 'Vorschlag verwerfen?', text: 'Noch nicht übernommene Gerichte gehen verloren.', action: 'Verwerfen', danger: true }).then((ok) => { if (ok) onClose() })
  }
  const accept = () => void run(() => api.post('/nutrition/plan', { meals: meals.map(({ day, slot, title, servings: n, recipe_id, new_recipe }) => ({ day, slot, title, servings: n, recipe_id, new_recipe: recipe_id ? null : new_recipe && { ...new_recipe, ingredients: new_recipe.ingredients.map((i) => ({ ...i, quantity: i.quantity || null })) } })) }), `${plural(meals.length, 'Mahlzeit', 'Mahlzeiten')} eingeplant`).then((ok) => ok && onClose())
  const failed = plan?.find((d) => d.status === 'failed')
  const done = plan?.filter((d) => d.status === 'done').length ?? 0
  const free = plan && !working && !failed && !meals.length

  if (!plan) return (
    <>
      <Modal open onClose={onClose} title="Woche planen" description={`${dayShort(start)} bis ${dayShort(end)}, ausgewogen und möglichst aus dem Vorrat.`} footer={<Button size="lg" variant="primary" icon={ChefHat} disabled={!household || !slots.length || (people.length > 0 && !eating.length)} onClick={begin}>Planen</Button>}>
        {!household ? <Rows n={3} /> : (
          <div className="space-y-6">
            {week <= next && today() !== next && <Segmented className="w-full" label="Zeitraum" value={start} onChange={setStart} options={[{ value: today(), label: 'Ab heute' }, { value: next, label: 'Nächste Woche' }]} />}
            <section><div className="mb-2 flex items-center justify-between gap-3"><h3 className="font-bold">Wer isst mit?</h3>{people.length > 0 && <Button size="sm" variant="quiet" onClick={() => setWho(true)}>Bearbeiten</Button>}</div>
              {people.length ? <Card className="divide-y divide-line">{people.map((p) => <label key={p.id} className="flex min-h-13 items-center gap-3 px-4 py-2"><Checkbox checked={!off.has(p.id)} onCheckedChange={(on) => setOff((x) => { const next = new Set(x); if (on === true) next.delete(p.id); else next.add(p.id); return next })} /><span className="min-w-0 flex-1 truncate font-medium">{p.name}</span><span className="num text-sm text-muted">{p.facts.reference ? `${num(p.facts.reference.kcal!, 0)} kcal` : 'ohne Bilanz'}</span></label>)}</Card>
                : <Note tone="accent" icon={UsersRound} title="Für Kalorien und Nährstoffe" action={<Button size="sm" onClick={() => setWho(true)}>Personen anlegen</Button>}>Lege an, wer mitisst. Aus Alter und Geschlecht ergeben sich Mengen und Ziele, Allergien werden ausgeschlossen. Ohne diese Angaben plant Inventra nur nach Portionen.</Note>}
              {!people.length && <Stepper className="mt-4" label="Portionen" min={1} max={20} value={servings} onChange={setServings} unit={servings === 1 ? 'Portion' : 'Portionen'} />}
            </section>
            <section><h3 className="mb-2 font-bold">Welche Mahlzeiten?</h3><div className="flex flex-wrap gap-2">{SLOTS.map((s) => <Chip key={s.value} active={slots.includes(s.value)} onClick={() => setSlots((x) => (x.includes(s.value) ? x.filter((y) => y !== s.value) : [...x, s.value]))}>{s.label}</Chip>)}</div><p className="mt-2 text-sm text-muted">Bereits Geplantes bleibt stehen und zählt in der Bilanz mit.</p></section>
            <Field label="Wünsche" optional>{(p) => <Textarea {...p} maxLength={500} placeholder="Zweimal vegetarisch, Freitag Fisch, abends unter 40 Minuten" value={wish} onChange={(e) => setWish(e.target.value)} />}</Field>
          </div>
        )}
      </Modal>
      {who && <PersonsDialog onClose={() => setWho(false)} />}
    </>
  )
  return (
    <Modal open full size="lg" onClose={close} title="Dein Wochenplan" description={working ? `Tag ${Math.min(done + 1, days)} von ${days}. Du kannst schon lesen, lass das Fenster dabei offen.` : 'Tausche Tage aus oder entferne, was nicht passt.'} footer={<Button size="lg" variant="primary" busy={busy} disabled={working || !meals.length} onClick={accept}>{meals.length ? `${plural(meals.length, 'Mahlzeit', 'Mahlzeiten')} übernehmen` : 'Übernehmen'}</Button>}>
      <div className="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-6">
          {free && <p className="py-4 text-muted">In diesem Zeitraum sind die gewählten Mahlzeiten schon verplant.</p>}
          {!free && plan.map((d) => (
            <section key={d.day} aria-label={`${weekday(d.day)}, ${dayShort(d.day)}`}>
              <div className="flex min-h-10 items-center justify-between"><h3 className="font-bold">{weekday(d.day)} <span className="num ml-1 text-sm font-medium text-muted">{dayShort(d.day)}</span></h3>{d.status === 'done' && d.meals.length > 0 && !working && <Button size="sm" variant="quiet" icon={RefreshCw} aria-label={`${weekday(d.day)} neu vorschlagen`} onClick={() => void again(d)}>Neu</Button>}</div>
              {d.status === 'busy' && <div role="status" aria-label="Wird geplant" className="space-y-2">{slots.map((s) => <Skeleton key={s} className="h-14" />)}</div>}
              {d.status === 'waiting' && <p className="text-sm text-faint">Folgt gleich</p>}
              {d.status === 'failed' && <Note tone="soon" icon={TriangleAlert} title="Hier hat es gehakt" action={<Button size="sm" disabled={working} onClick={() => void go()}>Weiter planen</Button>}>{d.error}</Note>}
              {d.status === 'done' && (d.meals.length ? <Card className="divide-y divide-line">{d.meals.map((m) => <MealRow key={m.slot} m={m} onDrop={working ? undefined : () => drop(m)} />)}</Card> : <p className="text-sm text-muted">{d.dropped ? 'Alle Vorschläge entfernt.' : 'Nichts offen, dieser Tag ist schon geplant.'}</p>)}
            </section>
          ))}
        </div>
        <aside className="space-y-4">
          {balance.length > 0 && <section aria-label="Nährstoffbilanz"><h3 className="mb-3 text-lg font-bold">Bilanz</h3>{edited && <p className="mb-3 text-sm text-muted">Noch mit den entfernten Gerichten gerechnet. Nach dem Übernehmen steht die genaue Bilanz im Essensplan.</p>}<Balance persons={balance} /></section>}
          {balance.length > 0 && <><Method /><Sources sources={household?.sources ?? ([] as Source[])} /></>}
          {meals.length > 0 && <p className="text-sm text-muted">Vorschläge der KI. Prüfe bei Allergien immer die Packungen. Garzeiten von Fleisch, Fisch und Ei einhalten.</p>}
        </aside>
      </div>
    </Modal>
  )
}

function MealRow({ m, onDrop }: { m: PlannedMeal; onDrop?: () => void }) {
  const dish = m.new_recipe
  const minutes = (dish?.prep_minutes ?? 0) + (dish?.cook_minutes ?? 0)
  const label = SLOTS.find((s) => s.value === m.slot)!.label
  return (
    <div className="flex items-start gap-1 py-3 pr-1.5 pl-4">
      <div className="min-w-0 flex-1">
        <p className="num flex flex-wrap items-center gap-x-2 text-sm text-muted"><span className="font-semibold">{label}</span>{m.kcal !== null && <span>etwa {num(m.kcal, 0)} kcal je Person</span>}{minutes > 0 && <span>{minutes} min</span>}</p>
        <p className="mt-0.5 leading-snug font-semibold">{m.title}{dish && <Badge tone="accent" className="ml-2 align-middle">Neu</Badge>}</p>
        <p className="mt-0.5 text-[0.9375rem] leading-snug text-muted">{m.reason}</p>
        {m.conflicts.length > 0 && <Note tone="unsafe" icon={TriangleAlert} className="mt-2" title="Könnte Ausgeschlossenes enthalten">{m.conflicts.join('; ')}. Prüfe die Packung oder entferne das Gericht.</Note>}
        {dish && <details className="mt-1.5 text-[0.9375rem]"><summary className="cursor-pointer font-semibold text-accent-strong">Zutaten und Zubereitung</summary>
          <ul className="num mt-2 space-y-1">{dish.ingredients.map((i, n) => <li key={n} className="flex gap-3"><span className="w-20 shrink-0 font-semibold">{i.quantity ? qty(i.quantity, i.unit) : i.unit}</span><span>{i.name}</span></li>)}</ul>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 marker:font-semibold marker:text-muted">{dish.steps.map((s, n) => <li key={n}>{s}</li>)}</ol></details>}
      </div>
      {onDrop && <IconButton size="sm" icon={X} label={`${label} am ${weekday(m.day)} entfernen`} onClick={onDrop} />}
    </div>
  )
}
