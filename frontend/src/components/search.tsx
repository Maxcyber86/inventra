import { Command } from 'cmdk'
import { Camera, Clock, FileText, MapPin, PackageMinus, PackagePlus, Plus, Printer, Receipt, ScanBarcode, Search, ShoppingBasket, Snowflake, Sparkles, Tag, Hash, Sofa, Moon, ChefHat, type LucideIcon } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useDeferredValue, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { cn } from '@/lib/cn'
import { useApi, useAi, useSession } from '@/lib/data'
import { applyTheme } from '@/lib/pwa'
import type { SearchHit } from '@/lib/types'
import { Thumb } from './domain'
import { useDestinations } from './shell'

let show: (open: boolean) => void = () => {}
export const openSearch = () => show(true)

const KIND: Record<string, { label: string; icon: LucideIcon }> = {
  product: { label: 'Produkte', icon: Tag }, unit: { label: 'Inventarnummern', icon: Hash }, item: { label: 'Gegenstände', icon: Sofa }, location: { label: 'Lagerorte', icon: MapPin },
  category: { label: 'Kategorien', icon: Tag }, recipe: { label: 'Rezepte', icon: ChefHat }, purchase: { label: 'Einkäufe', icon: Receipt },
}
const RECENT = 'inventra-suche'
const readRecent = (): SearchHit[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]') as SearchHit[]
  } catch {
    return []
  }
}

/** Globale Suche und Befehle (Strg/Cmd + K). Funktioniert vollständig ohne KI. */
export function SearchPalette() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    show = setOpen
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface pt-safe sm:inset-auto sm:top-[12vh] sm:left-1/2 sm:max-h-[70vh] sm:w-[40rem] sm:-translate-x-1/2 sm:rounded-card sm:border sm:border-line sm:pt-0 sm:shadow-pop">
          <Dialog.Title className="sr-only">Suchen und Befehle</Dialog.Title>
          <Palette close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Palette({ close }: { close: () => void }) {
  const [term, setTerm] = useState('')
  const q = useDeferredValue(term.trim())
  const navigate = useNavigate()
  const { canWrite, on } = useSession()
  const ai = useAi()
  const areas = useDestinations().flat()
  const { data: hits, isFetching } = useApi<SearchHit[]>(q.length > 1 ? '/search' : null, ['products', 'items'], { q }, { placeholderData: (p) => p })
  const go = (to: string, hit?: SearchHit) => {
    if (hit) {
      try {
        localStorage.setItem(RECENT, JSON.stringify([hit, ...readRecent().filter((r) => r.link !== hit.link)].slice(0, 6)))
      } catch {
        // Verlauf ist nur Komfort
      }
    }
    close()
    void navigate(to)
  }
  const commands: { label: string; icon: LucideIcon; to?: string; run?: () => void; hidden?: boolean; words?: string }[] = [
    { label: 'Produkt scannen', icon: ScanBarcode, to: '/scan' },
    { label: 'Einkauf erfassen', icon: PackagePlus, to: '/wareneingang', hidden: !canWrite, words: 'einbuchen wareneingang' },
    { label: 'Kassenzettel fotografieren', icon: Receipt, to: '/wareneingang?bon=1', hidden: !canWrite, words: 'bon rechnung' },
    { label: 'Produkte auf Foto erkennen', icon: Camera, to: '/wareneingang?foto=1', hidden: !canWrite || !ai.ready },
    { label: 'Produkt verbrauchen', icon: PackageMinus, to: '/scan?modus=verbrauch', hidden: !canWrite, words: 'entnehmen ausbuchen' },
    { label: 'Produkt einfrieren', icon: Snowflake, to: '/inventar?aktion=einfrieren', hidden: !canWrite },
    { label: 'Auf die Einkaufsliste', icon: ShoppingBasket, to: '/einkaufen?neu=1', hidden: !canWrite || !on('shopping') },
    { label: 'Etiketten drucken', icon: Printer, to: '/etiketten', hidden: !on('labels') },
    { label: 'Neues Produkt', icon: Plus, to: '/inventar?neu=1', hidden: !canWrite, words: 'anlegen' },
    { label: 'Rezept hinzufügen', icon: ChefHat, to: '/rezepte?neu=1', hidden: !canWrite || !on('recipes') },
    { label: 'Hell oder dunkel umschalten', icon: Moon, run: () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'), words: 'design theme' },
  ]
  const fits = (text: string) => !q || text.toLowerCase().includes(q.toLowerCase())
  const shownCommands = commands.filter((c) => !c.hidden && fits(`${c.label} ${c.words ?? ''}`)).slice(0, q ? 4 : 7)
  const shownAreas = q ? areas.filter((a) => fits(a.label)) : []
  const recent = q ? [] : readRecent()
  const groups = Object.entries(KIND).map(([type, meta]) => ({ type, ...meta, rows: (hits ?? []).filter((h) => h.type === type) })).filter((g) => g.rows.length && q.length > 1)
  // Der erste Treffer ist immer vorgewählt, auch wenn die Ergebnisse erst nach dem Tippen eintreffen
  const top = groups[0]?.rows[0]
  const first = top ? top.link + top.id : recent[0] ? `r${recent[0].link}` : (shownCommands[0]?.label ?? shownAreas[0]?.to ?? '')
  const [picked, setPicked] = useState(first)
  useEffect(() => setPicked(first), [first, q])
  return (
    <Command shouldFilter={false} loop value={picked} onValueChange={setPicked} label="Suchen und Befehle" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-15 shrink-0 items-center gap-3 border-b border-line px-4">
        <Search className={cn('size-5 text-faint', isFetching && 'animate-pulse')} aria-hidden />
        <Command.Input autoFocus value={term} onValueChange={setTerm} placeholder="Produkte, Nummern, Rezepte, Befehle" className="h-full min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-faint" />
        <button type="button" onClick={close} className="h-10 px-1 font-semibold text-accent sm:hidden">Abbrechen</button>
      </div>
      <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pb-safe">
        {recent.length > 0 && <Group title="Zuletzt geöffnet">{recent.map((h) => <Row key={h.link} id={`r${h.link}`} onSelect={() => go(h.link, h)} icon={Clock} title={h.title} sub={h.subtitle} />)}</Group>}
        {groups.map((g) => <Group key={g.type} title={g.label}>{g.rows.map((h) => <Row key={h.id} id={h.link + h.id} onSelect={() => go(h.link, h)} icon={g.icon} image={h.image_id} title={h.title} sub={h.subtitle} />)}</Group>)}
        {ai.ready && q.length > 2 && <Group title="Assistent"><Row id="ai" icon={Sparkles} title={`„${term.trim()}“ fragen`} onSelect={() => go(`/assistent?frage=${encodeURIComponent(term.trim())}`)} /></Group>}
        {shownCommands.length > 0 && <Group title="Befehle">{shownCommands.map((c) => <Row key={c.label} id={c.label} icon={c.icon} title={c.label} onSelect={() => (c.to ? go(c.to) : (c.run?.(), close()))} />)}</Group>}
        {shownAreas.length > 0 && <Group title="Bereiche">{shownAreas.map((a) => <Row key={a.to} id={a.to} icon={a.icon} title={a.label} onSelect={() => go(a.to)} />)}</Group>}
        {q.length > 1 && !isFetching && !groups.length && !shownCommands.length && !shownAreas.length && <p className="flex flex-col items-center gap-2 py-10 text-center text-muted"><FileText className="size-6" aria-hidden />Nichts gefunden zu „{q}“.</p>}
      </Command.List>
    </Command>
  )
}
const Group = ({ title, children }: { title: string; children: ReactNode }) => <Command.Group heading={title} className="mb-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-faint">{children}</Command.Group>
function Row({ id, icon: Icon, image, title, sub, onSelect }: { id: string; icon: LucideIcon; image?: string | null; title: string; sub?: string; onSelect: () => void }) {
  return (
    <Command.Item value={id} onSelect={onSelect} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-field px-3 py-1.5 data-[selected=true]:bg-sunken">
      {image ? <Thumb image={image} className="size-9" /> : <span className="grid size-9 shrink-0 place-items-center text-muted"><Icon className="size-5" aria-hidden /></span>}
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>{sub && <span className="num max-w-[45%] shrink-0 truncate text-sm text-muted">{sub}</span>}
    </Command.Item>
  )
}
