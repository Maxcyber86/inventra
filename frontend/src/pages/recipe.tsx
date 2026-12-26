import { CalendarPlus, Check, ChefHat, CircleHelp, Clock, ExternalLink, Heart, Leaf, Maximize2, PackageX, Pencil, ShoppingBasket, Star, Trash2, TriangleAlert, WandSparkles, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useAi, useApi, useSession } from '@/lib/data'
import { num, plural, qty, relativeDay, daysBetween, today, unitName } from '@/lib/format'
import type { Ingredient, Operation, Recipe, RecipeNutrition } from '@/lib/types'
import { Badge, Button, Card, Checkbox, Empty, Field, IconButton, LoadError, Menu, Note, NumberInput, Rows, Stepper } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { Thumb } from '@/components/domain'
import { MealForm } from '@/components/meal-form'
import { RecipeForm } from '@/components/recipe-form'
import { amount, FoodSearch, Method } from '@/components/nutrition'
import { Page } from '@/components/shell'

export function RecipePage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const { canWrite, on } = useSession()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const wanted = Number(params.get('portionen')) || undefined
  const plan = params.get('plan')
  const { data: r, error, refetch } = useApi<Recipe>(`/recipes/${id}`, ['recipes', 'stock'], { servings: wanted }, { placeholderData: (p) => p })
  const [sheet, setSheet] = useState<'edit' | 'cook' | 'plan' | 'focus' | null>(null)
  if (error && !r) return <Page title="Rezept" back="/rezepte">{error.status === 404 ? <Empty icon={PackageX} title="Dieses Rezept gibt es nicht mehr" /> : <LoadError error={error} retry={() => void refetch()} />}</Page>
  if (!r) return <Page title=" " back="/rezepte"><Rows /></Page>
  const servings = wanted ?? r.servings
  const lacking = r.ingredients.filter((i) => i.status === 'missing' || i.status === 'partial' || i.status === 'unknown')
  const patch = (body: Partial<Recipe>) => void run(() => api.patch(`/recipes/${id}`, body))
  const minutes = (r.prep_minutes ?? 0) + (r.cook_minutes ?? 0)
  return (
    <Page title={r.title} back="/rezepte" sub={r.category || undefined} actions={canWrite && <>
      <IconButton icon={Heart} label={r.favorite ? 'Kein Favorit mehr' : 'Als Favorit merken'} aria-pressed={r.favorite} className={cn(r.favorite && '[&_svg]:fill-unsafe-mark [&_svg]:text-unsafe-mark')} onClick={() => patch({ favorite: !r.favorite })} />
      <Menu trigger={<IconButton icon={Pencil} label="Rezept bearbeiten" />} items={[{ label: 'Bearbeiten', icon: Pencil, onSelect: () => setSheet('edit') }, { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void confirm({ title: `„${r.title}“ löschen?`, text: 'Das Rezept verschwindet auch aus dem Wochenplan.', action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/recipes/${id}`), 'Rezept gelöscht').then((done) => done && navigate('/rezepte', { replace: true })) }) }]} />
    </>}>
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[23rem_minmax(0,1fr)] lg:gap-10">
        <div className="space-y-5">
          {r.image_id && <Thumb image={r.image_id} fit="cover" className="aspect-[3/2] h-auto w-full rounded-card" />}
          {r.description && <p className="text-[1.0625rem] leading-relaxed text-muted">{r.description}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted">
            {minutes > 0 && <span className="num inline-flex items-center gap-1.5"><Clock className="size-4.5" aria-hidden />{minutes} min</span>}
            {canWrite && <span role="radiogroup" aria-label="Bewertung" className="-mx-2.5 inline-flex">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={r.rating === n} aria-label={plural(n, 'Stern', 'Sterne')} onClick={() => patch({ rating: r.rating === n ? null : n })} className="grid size-10 place-items-center"><Star className={cn('size-5', (r.rating ?? 0) >= n ? 'fill-soon-mark text-soon-mark' : 'text-line-strong')} aria-hidden /></button>)}</span>}
            {r.source_url && <a href={r.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 underline underline-offset-3"><ExternalLink className="size-4" aria-hidden />{new URL(r.source_url).hostname.replace(/^www\./, '')}</a>}
            {r.source === 'ai' && <Badge>KI-Vorschlag</Badge>}
          </div>
          {canWrite && <div className="grid gap-2.5"><Button variant="primary" size="lg" icon={ChefHat} onClick={() => setSheet('cook')}>Gekocht, Verbrauch buchen</Button><div className="grid grid-cols-2 gap-2.5">{on('mealplan') && <Button icon={CalendarPlus} onClick={() => setSheet('plan')}>Einplanen</Button>}{on('shopping') && <Button icon={ShoppingBasket} busy={busy} disabled={!lacking.length} onClick={() => void run(() => api.post<{ added: number }>(`/recipes/${id}/shop`, { servings }), (x) => (x.added ? `${plural(x.added, 'Zutat', 'Zutaten')} auf der Einkaufsliste` : 'Steht schon alles auf der Liste'))}>Fehlendes kaufen</Button>}</div></div>}
          <RecipeNutritionCard r={r} canWrite={canWrite} />
          {(r.allergens.length > 0 || !r.allergens_complete) && <div className="text-sm text-muted">{r.allergens.length > 0 && <p><span className="font-semibold text-ink">Enthält laut Produktdaten:</span> {r.allergens.join(', ')}</p>}{!r.allergens_complete && <p>Nicht alle Zutaten haben Allergenangaben. Prüfe die Packungen.</p>}</div>}
        </div>
        <div className="space-y-8">
          <section aria-labelledby="zutaten">
            <div className="mb-3 flex items-center justify-between gap-4"><h2 id="zutaten" className="text-xl font-bold">Zutaten</h2><Stepper className="w-52" label="Portionen" min={1} max={100} value={servings} unit={servings === 1 ? 'Portion' : 'Port.'} onChange={(n) => setParams((p) => (p.set('portionen', String(Math.round(n) || 1)), p), { replace: true })} /></div>
            <Card className="divide-y divide-line">{r.ingredients.map((i) => <IngredientRow key={i.id} i={i} />)}{!r.ingredients.length && <p className="p-4 text-muted">Keine Zutaten hinterlegt.</p>}</Card>
          </section>
          {r.steps.length > 0 && (
            <section aria-labelledby="schritte"><div className="mb-3 flex items-center justify-between"><h2 id="schritte" className="text-xl font-bold">Zubereitung</h2><Button size="sm" variant="soft" icon={Maximize2} onClick={() => setSheet('focus')}>Kochansicht</Button></div>
              <ol className="space-y-5">{r.steps.map((s, n) => <li key={n} className="flex gap-4"><span className="num w-7 shrink-0 text-right text-2xl leading-tight font-bold text-accent">{n + 1}</span><p className="max-w-prose pt-0.5 text-[1.0625rem] leading-relaxed whitespace-pre-line">{s}</p></li>)}</ol></section>
          )}
          {r.notes && <section><h2 className="mb-2 text-xl font-bold">Notizen</h2><p className="max-w-prose whitespace-pre-line text-muted">{r.notes}</p></section>}
        </div>
      </div>
      {sheet === 'edit' && <RecipeForm recipe={r} onClose={() => setSheet(null)} onSaved={() => setSheet(null)} />}
      {sheet === 'plan' && <MealForm recipe={{ id: r.id, title: r.title, servings }} onClose={() => setSheet(null)} />}
      {sheet === 'cook' && <Cook r={r} plan={plan} onClose={() => setSheet(null)} />}
      {sheet === 'focus' && <Focus r={r} onClose={() => setSheet(null)} onDone={() => setSheet(canWrite ? 'cook' : null)} />}
    </Page>
  )
}

const LINE = { available: { icon: Check, tone: 'text-fresh', label: 'Vorhanden' }, partial: { icon: TriangleAlert, tone: 'text-soon', label: 'Reicht nicht' }, missing: { icon: X, tone: 'text-unsafe', label: 'Fehlt' }, unclear: { icon: CircleHelp, tone: 'text-faint', label: 'Menge nicht vergleichbar' }, unknown: { icon: CircleHelp, tone: 'text-faint', label: 'Nicht verknüpft' } }
function IngredientRow({ i }: { i: Ingredient }) {
  const s = LINE[i.status ?? 'unknown']
  const soon = i.next_expiry && daysBetween(today(), i.next_expiry) <= 5
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <s.icon className={cn('size-5 shrink-0', s.tone)} aria-label={s.label} />
      <span className="num w-20 shrink-0 font-bold">{i.quantity ? qty(i.quantity, i.unit) : i.unit}</span>
      <span className="min-w-0 flex-1"><span className="font-medium">{i.name}</span>{i.note && <span className="text-muted">, {i.note}</span>}
        <span className="block text-sm text-muted">{i.status === 'missing' ? 'Nicht auf Lager' : i.status === 'partial' ? `Nur ${qty(i.available, i.stock_unit ?? '')} da` : i.status === 'available' || i.status === 'unclear' ? `${qty(i.available, i.stock_unit ?? '')} da` : ''}{soon && i.status !== 'missing' && <span className="text-soon"><Leaf className="mr-0.5 ml-2 inline size-3.5" aria-hidden />{relativeDay(i.next_expiry!)} fällig</span>}</span></span>
    </div>
  )
}

/** Berechnet, nicht geraten: jede Zahl kommt aus den Mengen und den hinterlegten Nährwerten. */
function RecipeNutritionCard({ r, canWrite }: { r: Recipe; canWrite: boolean }) {
  const ai = useAi()
  const { data } = useApi<RecipeNutrition>(r.ingredients.length ? `/recipes/${r.id}/nutrition` : null, ['recipes', 'products'])
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<Ingredient | null>(null)
  const [weigh, setWeigh] = useState<RecipeNutrition['lines'][number] | null>(null)
  const { busy, run } = useAction()
  if (!data) return null
  const lacking = data.lines.filter((l) => l.status === 'unknown'), vague = data.lines.filter((l) => l.status === 'unmeasured')
  const find = (key: string) => data.per_serving.find((x) => x.key === key)
  const energy = find('kcal')
  const macros = data.per_serving.filter((x) => x.group === 'macro' && ['protein', 'carbohydrates', 'fat', 'fiber'].includes(x.key))
  const more = data.per_serving.filter((x) => !macros.includes(x) && x.key !== 'kcal')
  const named = r.ingredients.filter((i) => lacking.some((l) => l.id === i.id))
  const heavy = vague.filter((l) => l.measurable), taste = vague.filter((l) => !l.measurable)
  const link = (name: string, body: { code: string | null; grams: number | null; unit: string }) => run(() => api.put(`/recipes/${r.id}/nutrition`, { links: { [name]: body } }), 'Gespeichert')
  return (
    <Card className="p-4">
      <h2 className="font-bold">Nährwerte je Portion</h2>
      {energy ? <>
        <p className="num mt-1 text-2xl font-bold">{energy.known < 0.95 && <span className="text-base font-semibold text-muted">mindestens </span>}{num(energy.value, 0)} <span className="text-base font-semibold text-muted">kcal</span></p>
        <dl className="num mt-2 grid grid-cols-2 gap-x-6 text-[0.9375rem]">{macros.map((x) => <div key={x.key} className="flex justify-between gap-2 border-t border-line py-1.5"><dt className="text-muted">{x.label}</dt><dd className="font-medium">{amount(x.value, x.unit)}</dd></div>)}</dl>
        {open ? <dl className="num text-[0.9375rem]">{more.map((x) => <div key={x.key} className="flex justify-between gap-2 border-t border-line py-1.5"><dt className="text-muted">{x.label}{x.known < 0.8 && <span className="block text-sm text-faint">Nicht für alle Zutaten bekannt</span>}</dt><dd className="font-medium">{amount(x.value, x.unit)}</dd></div>)}</dl> : more.length > 0 && <Button size="sm" variant="quiet" className="-ml-3" onClick={() => setOpen(true)}>Alle Nährstoffe</Button>}
      </> : <p className="mt-1 text-[0.9375rem] text-muted">Den Zutaten fehlen noch Nährwerte.</p>}
      {(named.length > 0 || heavy.length > 0) && <div className="mt-2 border-t border-line pt-3">{named.length > 0 && <p className="text-sm text-muted">Ohne Nährwerte: {named.map((i, n) => <span key={i.id}>{n > 0 && ', '}{canWrite ? <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setPick(i)}>{i.name}</button> : i.name}</span>)}</p>}
        {heavy.length > 0 && <p className="mt-1 text-sm text-muted">Gewicht fehlt: {heavy.map((l, n) => <span key={l.id}>{n > 0 && ', '}{canWrite ? <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setWeigh(l)}>{l.name}</button> : l.name}</span>)}</p>}
        {canWrite && ai.ready && <Button size="sm" variant="soft" className="mt-2.5" icon={WandSparkles} busy={busy} onClick={() => void run(() => api.post<RecipeNutrition>(`/recipes/${r.id}/nutrition/match`), (x) => (x.open ? 'Zugeordnet, was eindeutig war' : 'Alle Zutaten zugeordnet, Stückgewichte sind geschätzt'))}>Automatisch zuordnen</Button>}</div>}
      {taste.length > 0 && <p className="mt-2 text-sm text-muted">Ohne Mengenangabe und nicht mitgerechnet: {taste.map((l) => l.name).join(', ')}</p>}
      {open && <div className="mt-3"><Method recipe /></div>}
      {pick && <FoodSearch start={pick.name} onClose={() => setPick(null)} onPick={(f) => { const i = pick; setPick(null); void link(i.name, { code: f.code, grams: data.lines.find((l) => l.id === i.id)?.grams ?? null, unit: i.unit }) }} />}
      {weigh && <Weight line={weigh} onClose={() => setWeigh(null)} onSave={(grams) => { const l = weigh; setWeigh(null); void link(l.name, { code: l.food?.code ?? null, grams, unit: l.unit }) }} />}
    </Card>
  )
}

function Weight({ line, onSave, onClose }: { line: RecipeNutrition['lines'][number]; onSave: (grams: number) => void; onClose: () => void }) {
  const [grams, setGrams] = useState<number | null>(line.grams)
  return (
    <Modal open size="sm" onClose={onClose} title={line.name} description={`Wie viel wiegt 1 ${unitName(line.unit || 'Stk')} ohne Schale und Kern?`} footer={<Button size="lg" variant="primary" disabled={!grams || grams > 5000} onClick={() => onSave(grams!)}>Speichern</Button>}>
      <Field label="Gewicht in Gramm">{(p) => <NumberInput {...p} autoFocus placeholder="150" value={grams} onChange={setGrams} />}</Field>
    </Modal>
  )
}

/** Gebucht wird, was wirklich verbraucht wurde: Mengen sind vorausgefüllt und änderbar. */
function Cook({ r, plan, onClose }: { r: Recipe; plan: string | null; onClose: () => void }) {
  const [lines, setLines] = useState(() => r.ingredients.filter((i) => i.product_id).map((i) => ({ i, on: Boolean(i.available && i.available > 0 && i.status !== 'unclear'), quantity: Math.min(i.stock_quantity ?? 1, i.available ?? 0) || (i.stock_quantity ?? 1) })))
  const { busy, run } = useAction()
  const chosen = lines.filter((l) => l.on && l.quantity > 0)
  const other = r.ingredients.filter((i) => !i.product_id)
  return (
    <Modal open onClose={onClose} title="Verbrauch buchen" description="Passe an, was du anders gemacht hast." footer={<Button size="lg" variant="primary" busy={busy} disabled={!chosen.length && !plan} onClick={() => void run(() => api.post<Operation>('/recipes/cook', { recipe_id: r.id, plan_id: plan, lines: chosen.map((l) => ({ product_id: l.i.product_id, quantity: l.quantity, unit: l.i.stock_unit })) }), 'Guten Appetit! Verbrauch gebucht').then((ok) => ok && onClose())}>{chosen.length ? `${plural(chosen.length, 'Zutat', 'Zutaten')} abbuchen` : 'Nur als gekocht markieren'}</Button>}>
      {lines.length > 0 ? <ul className="divide-y divide-line">{lines.map((l, n) => {
        const set = (p: Partial<typeof l>) => setLines((x) => x.map((y, j) => (j === n ? { ...y, ...p } : y)))
        const have = l.i.available ?? 0
        return <li key={l.i.id} className="flex items-center gap-3 py-2.5"><Checkbox checked={l.on} disabled={have <= 0} aria-label={l.i.name} onCheckedChange={(on) => set({ on: on === true })} /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{l.i.product_name ?? l.i.name}</p><p className="num text-sm text-muted">{l.i.quantity ? `Rezept ${qty(l.i.quantity, l.i.unit)}, ` : ''}{have > 0 ? `${qty(have, l.i.stock_unit ?? '')} da` : 'nicht auf Lager'}</p>{l.on && l.quantity > have + 1e-6 && <p className="text-sm font-semibold text-unsafe">So viel ist nicht da.</p>}</div><div className="flex items-center gap-2"><NumberInput aria-label={`Menge ${l.i.name}`} className="w-22 text-right" disabled={!l.on} value={Math.round(l.quantity * 1000) / 1000} onChange={(q) => set({ quantity: q ?? 0 })} /><span className="w-9 text-sm text-muted">{unitName(l.i.stock_unit ?? '', 2)}</span></div></li>
      })}</ul> : <Note>Keine Zutat ist mit einem Produkt verknüpft. Bearbeite das Rezept, um den Verbrauch automatisch zu buchen.</Note>}
      {other.length > 0 && lines.length > 0 && <p className="mt-4 text-sm text-muted">Ohne Bestandsbuchung: {other.map((i) => i.name).join(', ')}.</p>}
    </Modal>
  )
}

/** Große Schrift, ein Schritt nach dem anderen; das Display bleibt an. */
function Focus({ r, onClose, onDone }: { r: Recipe; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    const take = () => { if (!document.hidden) void navigator.wakeLock?.request('screen').then((l) => { lock = l }).catch(() => {}) }
    take()
    document.addEventListener('visibilitychange', take)
    return () => { document.removeEventListener('visibilitychange', take); void lock?.release() }
  }, [])
  const last = n === r.steps.length - 1
  return (
    <Modal open full size="lg" onClose={onClose} title={r.title} footer={<><Button size="lg" disabled={n === 0} onClick={() => setN(n - 1)}>Zurück</Button><Button size="lg" variant="primary" onClick={() => (last ? onDone() : setN(n + 1))}>{last ? 'Fertig gekocht' : 'Weiter'}</Button></>}>
      <div className="mb-6 flex gap-1" role="progressbar" aria-label="Schritt" aria-valuenow={n + 1} aria-valuemin={1} aria-valuemax={r.steps.length}>{r.steps.map((_, i) => <i key={i} className={cn('h-1.5 flex-1 rounded-full', i <= n ? 'bg-accent' : 'bg-sunken')} />)}</div>
      <p className="num mb-3 font-bold text-accent" aria-live="polite">Schritt {num(n + 1)} von {r.steps.length}</p>
      <p className="text-2xl leading-relaxed font-medium whitespace-pre-line sm:text-3xl sm:leading-relaxed">{r.steps[n]}</p>
      <details className="mt-10 rounded-card bg-sunken p-4"><summary className="cursor-pointer font-semibold">Zutaten für {plural(r.scaled_servings, 'Portion', 'Portionen')}</summary><ul className="mt-3 space-y-1.5 text-lg">{r.ingredients.map((i) => <li key={i.id}><span className="num font-bold">{i.quantity ? qty(i.quantity, i.unit) : i.unit}</span> {i.name}</li>)}</ul></details>
    </Modal>
  )
}
