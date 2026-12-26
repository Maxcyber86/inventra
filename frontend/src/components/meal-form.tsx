import { BookOpen, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/lib/api'
import { useAction, useApi } from '@/lib/data'
import { today } from '@/lib/format'
import type { Day, Meal, RecipeRow, Slot } from '@/lib/types'
import { Button, Field, IconButton, Input, Segmented, Stepper } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { DateInput, Thumb } from './domain'

export const SLOTS: { value: Slot; label: string }[] = [{ value: 'breakfast', label: 'Frühstück' }, { value: 'lunch', label: 'Mittag' }, { value: 'dinner', label: 'Abend' }, { value: 'snack', label: 'Snack' }]

export function MealForm({ meal, recipe, day, slot, onClose }: { meal?: Meal; recipe?: { id: string; title: string; servings: number }; day?: Day; slot?: Slot; onClose: () => void }) {
  const [v, setV] = useState({ day: meal?.day ?? day ?? today(), slot: meal?.slot ?? slot ?? ('dinner' as Slot), recipe_id: meal?.recipe_id ?? recipe?.id ?? null, title: meal?.title ?? recipe?.title ?? '', servings: meal?.servings ?? recipe?.servings ?? 2, note: meal?.note ?? '' })
  const { data: recipes } = useApi<RecipeRow[]>('/recipes', ['recipes', 'stock'])
  const { busy, run } = useAction()
  const term = v.title.trim().toLowerCase()
  const hits = v.recipe_id ? [] : (recipes ?? []).filter((r) => !term || r.title.toLowerCase().includes(term)).sort((a, b) => Number(b.uses_expiring) - Number(a.uses_expiring)).slice(0, 6)
  return (
    <Modal open onClose={onClose} title={meal ? 'Mahlzeit ändern' : 'Einplanen'} footer={<>{meal && <Button size="lg" variant="danger" icon={Trash2} onClick={() => void run(() => api.del(`/mealplan/${meal.id}`), 'Aus dem Plan entfernt').then((ok) => ok && onClose())}>Entfernen</Button>}<Button size="lg" variant="primary" busy={busy} disabled={!v.title.trim() && !v.recipe_id} onClick={() => void run(() => (meal ? api.patch(`/mealplan/${meal.id}`, v) : api.post('/mealplan', v)), 'Eingeplant').then((ok) => ok && onClose())}>Speichern</Button></>}>
      <div className="space-y-5">
        {v.recipe_id ? <div className="flex items-center gap-3 rounded-field bg-accent-soft p-3"><BookOpen className="size-5 text-accent" aria-hidden /><span className="min-w-0 flex-1 truncate font-semibold">{v.title}</span>{!recipe && <IconButton size="sm" icon={X} label="Anderes Gericht" onClick={() => setV({ ...v, recipe_id: null, title: '' })} />}</div> : (
          <div><Field label="Gericht">{(p) => <Input {...p} autoFocus placeholder="Rezept suchen oder frei eintragen" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />}</Field>
            {hits.length > 0 && <ul className="mt-2 divide-y divide-line rounded-field border border-line">{hits.map((r) => <li key={r.id}><button type="button" onClick={() => setV({ ...v, recipe_id: r.id, title: r.title, servings: meal?.servings ?? r.servings })} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-sunken"><Thumb image={r.image_id} icon="utensils" fit="cover" className="size-10" /><span className="min-w-0 flex-1 truncate font-medium">{r.title}</span>{r.uses_expiring && <span className="text-sm text-soon">verwertet Vorrat</span>}</button></li>)}</ul>}</div>
        )}
        <Field label="Tag">{(p) => <DateInput {...p} value={v.day} onChange={(d) => d && setV({ ...v, day: d })} />}</Field>
        <Segmented className="w-full" label="Mahlzeit" value={v.slot} onChange={(s) => setV({ ...v, slot: s })} options={SLOTS} />
        <Stepper label="Portionen" min={1} max={100} value={v.servings} onChange={(n) => setV({ ...v, servings: Math.round(n) || 1 })} unit={v.servings === 1 ? 'Portion' : 'Portionen'} />
        <Field label="Notiz" optional>{(p) => <Input {...p} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}</Field>
      </div>
    </Modal>
  )
}
