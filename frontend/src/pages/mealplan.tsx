import { CalendarDays, ChefHat, Check, ChevronLeft, ChevronRight, CookingPot, GripVertical, MoreHorizontal, Pencil, Plus, ShoppingBasket, Trash2, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { queryClient, useAction, useAi, useApi, useSession } from '@/lib/data'
import { addDays, dayShort, monday, plural, qty, today, weekday } from '@/lib/format'
import type { Day, Ingredient, Meal, Slot, WeekBalance } from '@/lib/types'
import { Badge, Button, Card, IconButton, LoadError, Menu, Rows, Section } from '@/ui/kit'
import { Thumb } from '@/components/domain'
import { MealForm, SLOTS } from '@/components/meal-form'
import { Balance, Method, Sources } from '@/components/nutrition'
import { PersonsDialog, usePersons } from '@/components/persons'
import { Page } from '@/components/shell'
import { WeekPlanner } from '@/components/week-planner'


export function Mealplan() {
  const [params, setParams] = useSearchParams()
  const { canWrite, on } = useSession()
  const ai = useAi()
  const start = params.get('woche') ?? monday(today())
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const query = { start, days: 7 }
  const { data, error, refetch } = useApi<Meal[]>('/mealplan', ['mealplan', 'recipes'], query, { placeholderData: (p) => p })
  const { data: missing } = useApi<Ingredient[]>('/mealplan/missing', ['mealplan', 'recipes', 'stock'], query)
  const [form, setForm] = useState<{ meal?: Meal; day?: Day; slot?: Slot } | null>(null)
  const [who, setWho] = useState(false)
  const planning = params.has('planen')
  const setPlanning = (on: boolean) => setParams((p) => { if (on) p.set('planen', '1'); else p.delete('planen'); return p }, { replace: true })
  const [over, setOver] = useState<Day | null>(null)
  const { busy, run } = useAction()
  const go = (n: number) => setParams({ woche: addDays(start, n * 7) }, { replace: true })
  const move = (id: string, day: Day) => {
    const meal = data?.find((m) => m.id === id)
    if (!meal || meal.day === day || meal.cooked) return
    queryClient.setQueriesData<Meal[]>({ predicate: (q) => String(q.queryKey[0]).startsWith('/mealplan?') }, (x) => x?.map((m) => (m.id === id ? { ...m, day } : m)))
    void run(() => api.patch(`/mealplan/${id}`, { day }), `${meal.title}: ${weekday(day)}`)
  }
  const current = start === monday(today())
  return (
    <Page title="Essensplan" sub={`${dayShort(start)} bis ${dayShort(days[6]!)}`} width="max-w-[86rem]" actions={<>
      {ai.ready && canWrite && <Button icon={ChefHat} className="hidden sm:inline-flex" onClick={() => setPlanning(true)}>Woche planen</Button>}
      <div className="flex"><IconButton icon={ChevronLeft} label="Vorige Woche" onClick={() => go(-1)} />{!current && <IconButton icon={CalendarDays} label="Diese Woche" onClick={() => setParams({}, { replace: true })} />}<IconButton icon={ChevronRight} label="Nächste Woche" onClick={() => go(1)} /></div>
    </>}>
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Rows />}
      {data && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-7 lg:gap-2.5">
          {days.map((d) => {
            const meals = data.filter((m) => m.day === d).sort((a, b) => SLOTS.findIndex((s) => s.value === a.slot) - SLOTS.findIndex((s) => s.value === b.slot))
            const now = d === today()
            return (
              <section key={d} aria-label={`${weekday(d)}, ${dayShort(d)}`} onDragOver={(e) => { if (canWrite) { e.preventDefault(); setOver(d) } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null) }} onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData('text/plain'), d) }}
                className={cn('rounded-card border p-3 transition-colors lg:flex lg:min-h-96 lg:flex-col lg:p-2.5', over === d ? 'border-accent bg-accent-soft' : now ? 'border-accent/50 bg-surface' : 'border-line bg-surface', d < today() && 'lg:bg-transparent', d < today() && current && !meals.length && 'max-lg:hidden')}>
                <div className="flex items-center justify-between lg:mb-2"><h2 className={cn('flex items-baseline gap-2 px-1 font-bold lg:flex-col lg:gap-0', now && 'text-accent-strong')}><span>{weekday(d)}</span><span className="num text-sm font-medium text-muted">{now ? 'Heute' : dayShort(d)}</span></h2>{canWrite && <IconButton size="sm" icon={Plus} label={`Mahlzeit am ${weekday(d)} planen`} onClick={() => setForm({ day: d })} />}</div>
                {meals.length > 0 && <ul className="mt-2 space-y-2 lg:mt-0">{meals.map((m) => <MealCard key={m.id} meal={m} days={days} canWrite={canWrite} edit={() => setForm({ meal: m })} move={(to) => move(m.id, to)} remove={() => void run(() => api.del(`/mealplan/${m.id}`), 'Aus dem Plan entfernt')} />)}</ul>}
                {!meals.length && canWrite && <button type="button" onClick={() => setForm({ day: d })} className="mt-1 hidden flex-1 place-items-center rounded-field text-sm text-muted hover:bg-sunken lg:grid">Noch frei</button>}
              </section>
            )
          })}
        </div>
      )}
      {ai.ready && canWrite && <Button size="lg" icon={ChefHat} className="mt-4 w-full sm:hidden" onClick={() => setPlanning(true)}>Woche planen</Button>}
      {missing && missing.length > 0 && (
        <Section className="mt-8" title={`${plural(missing.length, 'Zutat fehlt', 'Zutaten fehlen')} für diese Woche`} action={on('shopping') && canWrite && <Button size="sm" variant="primary" icon={ShoppingBasket} busy={busy} onClick={() => void run(() => api.post<{ added: number }>('/mealplan/shop', { start, days: 7 }), (r) => (r.added ? `${plural(r.added, 'Zutat', 'Zutaten')} auf der Einkaufsliste` : 'Steht schon alles auf der Liste'))}>Auf die Liste</Button>}>
          <Card className="grid grid-cols-1 gap-x-8 px-4 py-1.5 sm:grid-cols-2 lg:grid-cols-3">{missing.map((i) => <div key={i.id} className="flex justify-between gap-3 border-b border-line py-2 last:border-0"><span className="truncate">{i.name}</span><span className="num shrink-0 font-semibold">{i.missing_quantity ? qty(i.missing_quantity, i.unit) : ''}</span></div>)}</Card>
        </Section>
      )}
      {canWrite && data && data.length > 0 && <WeekNutrition start={start} edit={() => setWho(true)} />}
      {who && <PersonsDialog onClose={() => setWho(false)} />}
      {form && <MealForm {...form} onClose={() => setForm(null)} />}
      {planning && ai.ready && canWrite && <WeekPlanner week={start} onClose={() => setPlanning(false)} />}
    </Page>
  )
}

function MealCard({ meal: m, days, canWrite, edit, move, remove }: { meal: Meal; days: Day[]; canWrite: boolean; edit: () => void; move: (d: Day) => void; remove: () => void }) {
  const navigate = useNavigate()
  const link = m.recipe_id ? `/rezepte/${m.recipe_id}?portionen=${m.servings}${m.cooked ? '' : `&plan=${m.id}`}` : null
  return (
    <li draggable={canWrite && !m.cooked} onDragStart={(e) => { e.dataTransfer.setData('text/plain', m.id); e.dataTransfer.effectAllowed = 'move' }} className={cn('group relative flex items-center gap-3 rounded-field bg-bg p-2 lg:flex-col lg:items-stretch lg:gap-2 lg:p-1.5 lg:pb-2', canWrite && !m.cooked && 'lg:cursor-grab lg:active:cursor-grabbing')}>
      <Thumb image={m.image_id} icon="utensils" fit="cover" className="size-14 lg:h-20 lg:w-full lg:rounded-lg" />
      <div className="min-w-0 flex-1 lg:px-1"><p className="text-xs font-semibold text-muted">{SLOTS.find((s) => s.value === m.slot)!.label}</p>{link ? <Link to={link} draggable={false} className="line-clamp-2 leading-snug font-semibold after:absolute after:inset-0">{m.title}</Link> : <p className="line-clamp-2 leading-snug font-semibold">{m.title}</p>}<p className="num text-sm text-muted">{m.cooked ? <Badge tone="fresh" icon={Check} className="mt-1">Gekocht</Badge> : plural(m.servings, 'Portion', 'Portionen')}</p></div>
      {canWrite && <div className="relative z-1 lg:absolute lg:top-2.5 lg:right-2.5"><Menu trigger={<IconButton size="sm" icon={MoreHorizontal} label={`${m.title}: Optionen`} className="lg:bg-surface/90" />} items={[
        { label: 'Kochen', icon: CookingPot, hidden: !link || m.cooked, onSelect: () => void navigate(link!) }, { label: 'Ändern', icon: Pencil, hidden: m.cooked, onSelect: edit },
        ...days.filter((d) => d !== m.day).map((d, i) => ({ label: `Auf ${weekday(d)} schieben`, icon: GripVertical, hidden: m.cooked, separator: i === 0, onSelect: () => move(d) })),
        { label: 'Entfernen', icon: Trash2, danger: true, separator: true, onSelect: remove },
      ]} /></div>}
    </li>
  )
}

function WeekNutrition({ start, edit }: { start: Day; edit: () => void }) {
  const { data: persons } = usePersons()
  const { data } = useApi<WeekBalance>(persons?.persons.length ? '/nutrition/balance' : null, ['nutrition', 'mealplan', 'recipes', 'products'], { start, days: 7 }, { placeholderData: (p) => p })
  if (!persons) return null
  return (
    <Section className="mt-8 max-w-3xl" title="Nährstoffe dieser Woche" action={<Button size="sm" variant="quiet" icon={UsersRound} onClick={edit}>Personen</Button>}>
      <Card className="space-y-5 p-4 sm:p-5">
        {!persons.persons.length ? <p className="text-muted">Lege an, wer mitisst, dann vergleicht Inventra den Plan mit den Empfehlungen für Alter und Geschlecht.</p>
          : !data ? <Rows n={3} /> : !data.meals ? <p className="text-muted">Für die geplanten Gerichte sind noch keine Nährwerte bekannt. Öffne ein Rezept und ordne seine Zutaten zu.</p> : <>
            <p className="text-muted">Gerechnet mit {plural(data.meals, 'geplanter Mahlzeit', 'geplanten Mahlzeiten')}, verglichen wird je Tag.{data.skipped.length > 0 && ` Ohne Nährwerte und deshalb nicht dabei: ${[...new Set(data.skipped)].join(', ')}.`}{data.unmeasured > 0 && ` ${plural(data.unmeasured, 'Zutat hat', 'Zutaten haben')} kein bestimmbares Gewicht.`}</p>
            <Balance persons={data.persons} /><Method /><Sources sources={data.sources} /></>}
      </Card>
    </Section>
  )
}
