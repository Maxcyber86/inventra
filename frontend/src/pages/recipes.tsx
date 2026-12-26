import { ChefHat, Clock, Globe, Heart, Leaf, Loader2, PenLine, Plus, Search, Sparkles, WandSparkles } from 'lucide-react'
import { useDeferredValue, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useAi, useApi, useSession } from '@/lib/data'
import type { RecipeDraft, RecipeRow } from '@/lib/types'
import { Badge, Button, Chip, Empty, Field, Input, LoadError, Menu, Rows, Stepper, Textarea } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { Thumb } from '@/components/domain'
import { RecipeForm } from '@/components/recipe-form'
import { Page } from '@/components/shell'

type Sheet = 'new' | 'url' | 'ai' | null
export function CoverageBadge({ r }: { r: Pick<RecipeRow, 'coverage'> }) {
  const { total, available, missing, unlinked } = r.coverage
  if (!total || unlinked === total) return null
  return available === total ? <Badge tone="fresh">Alles da</Badge> : <Badge>{missing + unlinked === 1 ? '1 Zutat fehlt' : `${available} von ${total} da`}</Badge>
}

export function Recipes() {
  const [params, setParams] = useSearchParams()
  const { canWrite } = useSession()
  const ai = useAi()
  const navigate = useNavigate()
  const [term, setTerm] = useState('')
  const q = useDeferredValue(term.trim())
  const filter = params.get('filter')
  const [sheet, setSheet] = useState<Sheet>(params.get('neu') ? 'new' : null)
  const [draft, setDraft] = useState<RecipeDraft | null>(null)
  const { data, error, refetch } = useApi<RecipeRow[]>('/recipes', ['recipes', 'stock'], { q }, { placeholderData: (p) => p })
  const rows = data?.filter((r) => (filter === 'favoriten' ? r.favorite : filter === 'kochbar' ? r.coverage.total > 0 && r.coverage.available === r.coverage.total : filter === 'retten' ? r.uses_expiring : filter ? r.category === filter : true))
  const categories = [...new Set(data?.map((r) => r.category).filter(Boolean))].slice(0, 8)
  const pick = (f: string) => setParams(filter === f ? {} : { filter: f }, { replace: true })
  const saved = (id: string) => { setSheet(null); setDraft(null); void navigate(`/rezepte/${id}`) }
  return (
    <Page title="Rezepte" actions={canWrite && <>
      {ai.ready && <Button icon={Sparkles} className="px-3.5" aria-label="Ideen aus dem Bestand" onClick={() => setSheet('ai')}><span className="hidden sm:inline">Ideen aus dem Bestand</span></Button>}
      <Menu trigger={<Button variant="primary" icon={Plus} aria-label="Rezept hinzufügen" className="px-3.5"><span className="hidden sm:inline">Rezept</span></Button>} items={[{ label: 'Selbst schreiben', icon: PenLine, onSelect: () => setSheet('new') }, { label: 'Von einer Webseite', icon: Globe, onSelect: () => setSheet('url') }, { label: 'Ideen aus dem Bestand', icon: Sparkles, hidden: !ai.ready, onSelect: () => setSheet('ai') }]} />
    </>}>
      {data && (data.length > 0 || q) ? (
        <div className="mb-5 space-y-3">
          <div className="flex h-11 items-center gap-2.5 rounded-field border border-line-strong/80 bg-surface px-3.5 focus-within:border-accent"><Search className="size-5 text-faint" aria-hidden /><input type="search" aria-label="Rezepte durchsuchen" placeholder="Rezept oder Zutat" value={term} onChange={(e) => setTerm(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint" /></div>
          <div className="rail -mx-4 gap-2 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"><Chip active={filter === 'kochbar'} onClick={() => pick('kochbar')}>Alles da</Chip><Chip icon={Leaf} active={filter === 'retten'} onClick={() => pick('retten')}>Verwertet bald Fälliges</Chip><Chip icon={Heart} active={filter === 'favoriten'} onClick={() => pick('favoriten')}>Favoriten</Chip>{categories.map((c) => <Chip key={c} active={filter === c} onClick={() => pick(c)}>{c}</Chip>)}</div>
        </div>
      ) : null}
      {error && !data && <LoadError error={error} retry={() => void refetch()} />}
      {!data && !error && <Rows />}
      {data && !data.length && !q && <Empty icon={ChefHat} title="Noch keine Rezepte" action={canWrite && <><Button variant="primary" icon={Globe} onClick={() => setSheet('url')}>Von einer Webseite holen</Button><Button icon={PenLine} onClick={() => setSheet('new')}>Selbst schreiben</Button></>}>Inventra gleicht Zutaten mit deinem Bestand ab und bucht beim Kochen den Verbrauch.</Empty>}
      {rows && !rows.length && (q || filter) && <Empty icon={Search} title="Kein passendes Rezept" action={<Button onClick={() => { setTerm(''); setParams({}) }}>Alle zeigen</Button>} />}
      <ul className="grid grid-cols-1 gap-4 min-[430px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {rows?.map((r) => (
          <li key={r.id}><Link to={`/rezepte/${r.id}`} className="group block overflow-hidden rounded-card border border-line bg-surface hover:border-line-strong">
            <div className="relative"><Thumb image={r.image_id} icon="utensils" fit="cover" className={cn('h-auto w-full rounded-none', r.image_id ? 'aspect-[3/2]' : 'aspect-[4/1] min-[430px]:aspect-[3/2] [&>svg]:max-h-12')} />{r.favorite && <span className="absolute top-3 right-3 grid size-8 place-items-center rounded-full bg-surface/90"><Heart className="size-4.5 fill-unsafe-mark text-unsafe-mark" aria-label="Favorit" /></span>}</div>
            <div className="p-3.5"><h2 className="line-clamp-2 text-[1.0625rem] leading-snug font-bold">{r.title}</h2>
              <div className="mt-2.5 flex flex-wrap items-center gap-2"><CoverageBadge r={r} />{r.uses_expiring && <Badge tone="soon" icon={Leaf}>Rettet Vorrat</Badge>}{r.minutes && <span className="num inline-flex items-center gap-1 text-sm text-muted"><Clock className="size-4" aria-hidden />{r.minutes} min</span>}</div></div>
          </Link></li>
        ))}
      </ul>
      {sheet === 'new' && <RecipeForm onClose={() => setSheet(null)} onSaved={(r) => saved(r.id)} />}
      {sheet === 'url' && <FromUrl onClose={() => setSheet(null)} onDraft={(d) => { setSheet(null); setDraft(d) }} />}
      {sheet === 'ai' && <Ideas onClose={() => setSheet(null)} onDraft={(d) => { setSheet(null); setDraft({ ...d, source: 'ai' }) }} />}
      {draft && <RecipeForm draft={draft} notice={draft.source === 'ai' ? 'Vorschlag der KI. Prüfe Mengen, Garzeiten und Allergene, bevor du danach kochst.' : 'Von der Webseite gelesen. Prüfe kurz, ob alles stimmt.'} onClose={() => setDraft(null)} onSaved={(r) => saved(r.id)} />}
    </Page>
  )
}

function FromUrl({ onClose, onDraft }: { onClose: () => void; onDraft: (d: RecipeDraft) => void }) {
  const [url, setUrl] = useState('')
  const [fault, setFault] = useState<string | null>(null)
  const { busy, run } = useAction()
  return (
    <Modal open size="sm" onClose={onClose} title="Von einer Webseite">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setFault(null); void run(() => api.post<RecipeDraft>('/recipes/import-url', { url: /^https?:\/\//.test(url) ? url : `https://${url}` }), undefined, (x) => (setFault(x.message), true)).then((d) => d && onDraft({ ...d, source: 'import' })) }}>
        <Field label="Adresse des Rezepts" error={fault} hint="Funktioniert mit den meisten Rezeptseiten und Kochblogs.">{(p) => <Input {...p} autoFocus type="text" inputMode="url" autoCapitalize="none" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
        <Button type="submit" size="lg" variant="primary" className="w-full" busy={busy} disabled={url.trim().length < 6}>Rezept lesen</Button>
      </form>
    </Modal>
  )
}

export function Ideas({ onClose, onDraft }: { onClose: () => void; onDraft: (d: RecipeDraft) => void }) {
  const [wish, setWish] = useState('')
  const [servings, setServings] = useState(2)
  const [ideas, setIdeas] = useState<RecipeDraft[] | null>(null)
  const { busy, run } = useAction()
  const ask = () => void run(() => api.post<RecipeDraft[]>('/ai/recipes', { count: 3, servings, wish })).then((r) => r && setIdeas(r))
  return (
    <Modal open onClose={onClose} title="Ideen aus dem Bestand" description="Was bald abläuft, wird zuerst verplant.">
      <div className="space-y-5">
        <Field label="Worauf hast du Lust?" optional>{(p) => <Textarea {...p} className="min-h-18" placeholder="Schnell, vegetarisch, etwas mit den Zucchini" value={wish} onChange={(e) => setWish(e.target.value)} />}</Field>
        <Stepper label="Portionen" value={servings} min={1} max={20} onChange={setServings} unit={servings === 1 ? 'Portion' : 'Portionen'} />
        <Button variant="primary" size="lg" className="w-full" icon={WandSparkles} busy={busy} onClick={ask}>{ideas ? 'Andere Ideen' : 'Vorschlagen'}</Button>
        {busy && <p role="status" className="flex items-center justify-center gap-2 text-muted"><Loader2 className="size-4 animate-spin" aria-hidden />Der Vorrat wird durchgesehen, das dauert einen Moment.</p>}
        {ideas?.map((r, i) => {
          const linked = r.ingredients.filter((x) => x.product_id).length
          return <article key={i} className={cn('rounded-card border border-line p-4', busy && 'opacity-50')}><h3 className="text-lg leading-tight font-bold">{r.title}</h3><p className="mt-1 text-muted">{r.reason || r.description}</p><div className="mt-3 flex items-center justify-between gap-3"><span className="num text-sm text-muted">{(r.prep_minutes ?? 0) + (r.cook_minutes ?? 0) || '?'} min · {linked} von {r.ingredients.length} Zutaten aus dem Bestand</span><Button size="sm" variant="soft" onClick={() => onDraft(r)}>Ansehen</Button></div></article>
        })}
        {ideas && !ideas.length && <p className="text-muted">Dazu ist mir mit dem jetzigen Bestand nichts Passendes eingefallen. Ändere den Wunsch.</p>}
      </div>
    </Modal>
  )
}
