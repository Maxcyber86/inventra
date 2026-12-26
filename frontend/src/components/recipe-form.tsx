import { ImagePlus, Link2, Plus, Trash2, X } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { api, ApiError } from '@/lib/api'
import { useAction } from '@/lib/data'
import type { Ingredient, Recipe, RecipeDraft } from '@/lib/types'
import { Button, Field, IconButton, Input, Note, NumberInput, Textarea } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { PhotoButton, Thumb } from './domain'
import { ProductPicker } from './picker'

const blank = (): Ingredient => ({ name: '', quantity: null, unit: '', note: '', product_id: null })
type Line = Ingredient & { key: number; unlinked?: boolean }
let n = 0
/** Anlegen, Bearbeiten und Prüfen von Importen und KI-Vorschlägen in derselben Maske. */
export function RecipeForm({ recipe, draft, notice, onClose, onSaved }: { recipe?: Recipe; draft?: RecipeDraft; notice?: string; onClose: () => void; onSaved: (r: Recipe) => void }) {
  const from = recipe ?? draft
  const [v, setV] = useState({ title: from?.title ?? '', description: from?.description ?? '', servings: from?.servings ?? 2, prep_minutes: from?.prep_minutes ?? null, cook_minutes: from?.cook_minutes ?? null, category: from?.category ?? '', image_id: from?.image_id ?? null, notes: recipe?.notes ?? '' })
  const [lines, setLines] = useState<Line[]>(() => (from?.ingredients.length ? from.ingredients : [blank(), blank(), blank()]).map((x) => ({ ...x, key: ++n })))
  const [steps, setSteps] = useState<string[]>(from?.steps.length ? from.steps : [''])
  const [link, setLink] = useState<number | null>(null)
  const [fault, setFault] = useState<ApiError | null>(null)
  const { busy, run } = useAction()
  const set = (key: number, patch: Partial<Line>) => setLines((l) => l.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  const save = () => {
    const body = {
      ...v, title: v.title.trim(), steps: steps.map((s) => s.trim()).filter(Boolean),
      ingredients: lines.filter((l) => l.name.trim()).map((l) => ({ name: l.name.trim(), quantity: l.quantity || null, unit: l.unit, note: l.note, product_id: l.product_id, auto_link: !l.unlinked })),
      ...(draft ? { source: draft.source ?? 'manual', source_url: draft.source_url ?? null } : {}),
    }
    void run(() => (recipe ? api.patch<Recipe>(`/recipes/${recipe.id}`, body) : api.post<Recipe>('/recipes', body)), 'Rezept gespeichert', (e) => (setFault(e), true)).then((r) => r && onSaved(r))
  }
  return (
    <Modal open size="lg" onClose={onClose} title={recipe ? 'Rezept bearbeiten' : draft ? 'Rezept prüfen' : 'Neues Rezept'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!v.title.trim()} onClick={save}>Speichern</Button>}>
      <div className="space-y-6">
        {notice && <Note tone="accent">{notice}</Note>}
        <div className="flex items-start gap-4">
          <div className="flex flex-col justify-between self-stretch"><Thumb image={v.image_id} icon="utensils" fit="cover" className="size-24 rounded-2xl" /><PhotoButton icon={ImagePlus} className="w-24 px-0" onPhoto={(file) => void run(async () => { const { id } = await api.upload<{ id: string }>('/files?purpose=recipe', file); setV((x) => ({ ...x, image_id: id })); return true })}>Bild</PhotoButton></div>
          <div className="min-w-0 flex-1 space-y-4"><Field label="Titel" error={fault?.message}>{(p) => <Input {...p} autoFocus={!from} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}</Field><Field label="Kategorie" optional>{(p) => <Input {...p} placeholder="z. B. Schnelle Küche" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })} />}</Field></div>
        </div>
        <div className="grid grid-cols-3 gap-3 sm:gap-4">
          <Field label="Portionen">{(p) => <NumberInput {...p} value={v.servings} onChange={(x) => setV({ ...v, servings: Math.max(1, Math.round(x ?? 1)) })} />}</Field>
          <Field label="Vorbereiten">{(p) => <Minutes {...p} value={v.prep_minutes} onChange={(x) => setV({ ...v, prep_minutes: x === null ? null : Math.round(x) })} />}</Field>
          <Field label="Kochen">{(p) => <Minutes {...p} value={v.cook_minutes} onChange={(x) => setV({ ...v, cook_minutes: x === null ? null : Math.round(x) })} />}</Field>
        </div>
        <Field label="Beschreibung" optional>{(p) => <Textarea {...p} className="min-h-18" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}</Field>
        <fieldset><legend className="mb-1 text-lg font-bold">Zutaten</legend><p className="mb-3 text-sm text-muted">Mit einem Produkt verknüpft, prüft Inventra den Bestand und bucht beim Kochen ab. Eindeutige Namen werden beim Speichern von selbst verknüpft.</p>
          <ul className="space-y-2.5">{lines.map((l, i) => (
            <li key={l.key} className="grid grid-cols-[1fr_1fr_auto] gap-2 max-sm:rounded-field max-sm:bg-sunken/60 max-sm:p-2 sm:grid-cols-[4.5rem_4.5rem_1fr_auto]">
              <NumberInput aria-label={`Menge ${i + 1}`} placeholder="250" className="px-2.5" value={l.quantity} onChange={(quantity) => set(l.key, { quantity })} /><Input aria-label={`Einheit ${i + 1}`} list="koch-einheiten" placeholder="g" className="px-2.5" value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value })} /><Input aria-label={`Zutat ${i + 1}`} placeholder="Mehl" className="max-sm:order-first max-sm:col-span-3" value={l.name} onChange={(e) => set(l.key, { name: e.target.value })} />
              <div className="flex"><IconButton icon={Link2} label={l.product_id ? `Verknüpft mit ${l.product_name ?? 'Produkt'}` : 'Mit Produkt verknüpfen'} className={l.product_id ? 'text-accent' : 'text-faint'} onClick={() => setLink(l.key)} /><IconButton icon={X} label="Zutat entfernen" className="-mr-2 text-faint" onClick={() => setLines((x) => x.filter((y) => y !== l))} /></div>
              {l.product_id && <p className="col-span-full -mt-1 flex items-center gap-2 pl-1 text-sm text-muted">verknüpft mit {l.product_name}<button type="button" className="font-semibold text-accent-strong underline underline-offset-2" onClick={() => set(l.key, { product_id: null, product_name: null, unlinked: true })}>lösen</button></p>}
            </li>))}</ul>
          <datalist id="koch-einheiten">{['g', 'kg', 'ml', 'l', 'EL', 'TL', 'Stk', 'Prise', 'Bund', 'Dose', 'Packung', 'Zehe', 'Tasse'].map((u) => <option key={u} value={u} />)}</datalist>
          <Button variant="soft" size="sm" icon={Plus} className="mt-3" onClick={() => setLines((l) => [...l, { ...blank(), key: ++n }])}>Zutat</Button>
        </fieldset>
        <fieldset><legend className="mb-3 text-lg font-bold">Zubereitung</legend>
          <ol className="space-y-3">{steps.map((s, i) => <li key={i} className="flex gap-2.5"><span className="num mt-2.5 w-6 shrink-0 text-right font-bold text-accent">{i + 1}</span><Textarea aria-label={`Schritt ${i + 1}`} className="min-h-18" value={s} onChange={(e) => setSteps((x) => x.map((y, j) => (j === i ? e.target.value : y)))} /><IconButton icon={Trash2} label={`Schritt ${i + 1} entfernen`} className="-mr-2 text-faint" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))} /></li>)}</ol>
          <Button variant="soft" size="sm" icon={Plus} className="mt-3" onClick={() => setSteps((x) => [...x, ''])}>Schritt</Button>
        </fieldset>
        <Field label="Eigene Notizen" optional>{(p) => <Textarea {...p} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />}</Field>
      </div>
      {link !== null && <ProductPicker open title="Mit Produkt verknüpfen" initial={lines.find((l) => l.key === link)?.name} onClose={() => setLink(null)} onPick={(p) => { set(link, { product_id: p.id, product_name: p.name }); setLink(null) }} />}
    </Modal>
  )
}
const Minutes = (p: ComponentProps<typeof NumberInput>) => <div className="relative"><NumberInput {...p} className="pr-11" /><span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-sm text-faint">min</span></div>
