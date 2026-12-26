import { Command } from 'cmdk'
import { Check, ChevronsUpDown, Plus, Search } from 'lucide-react'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useApi } from '@/lib/data'
import { qty } from '@/lib/format'
import type { Page, Product } from '@/lib/types'
import { Modal } from '@/ui/modal'
import { Thumb } from './domain'

/** Produktauswahl mit Suche; auf Wunsch lässt sich ein neuer Name direkt übernehmen. */
export function ProductPicker({ open, onClose, onPick, onCreate, title = 'Produkt wählen', initial = '', params, suggestions }: { open: boolean; onClose: () => void; onPick: (p: Product) => void; onCreate?: (name: string) => void; title?: string; initial?: string; params?: Record<string, string | boolean>; suggestions?: ReactNode }) {
  const [term, setTerm] = useState(initial)
  const q = useDeferredValue(term.trim())
  const { data, isFetching } = useApi<Page<Product>>(open ? '/products' : null, ['products', 'stock'], { q, limit: 40, sort: q ? 'name' : 'recent', ...params }, { placeholderData: (previous) => previous })
  return (
    <Modal open={open} onClose={onClose} title={title} full>
      <Command shouldFilter={false} label={title}>
        <div className="sticky top-0 z-10 bg-surface pb-3">
          <div className="flex h-12 items-center gap-2.5 rounded-field border border-line-strong/80 px-3.5 focus-within:border-accent">
            <Search className="size-5 text-faint" aria-hidden />
            <Command.Input value={term} onValueChange={setTerm} placeholder="Name, Marke oder Barcode" className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-faint" />
          </div>
        </div>
        {suggestions}
        <Command.List className={cn('transition-opacity', isFetching && 'opacity-70')}>
          {data?.items.map((p) => (
            <Command.Item key={p.id} value={p.id} onSelect={() => onPick(p)} className="flex min-h-15 cursor-pointer items-center gap-3 rounded-field px-2 py-1.5 data-[selected=true]:bg-sunken">
              <Thumb image={p.image_id} icon={p.category_icon} className="size-11" />
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.name}</span><span className="block truncate text-sm text-muted">{[p.brand, p.category].filter(Boolean).join(' · ')}</span></span>
              <span className="num shrink-0 text-sm text-muted">{p.out ? 'leer' : qty(p.quantity, p.unit)}</span>
            </Command.Item>
          ))}
          {onCreate && q.length > 1 && (
            <Command.Item value="__new" onSelect={() => onCreate(term.trim())} className="flex min-h-15 cursor-pointer items-center gap-3 rounded-field px-2 py-1.5 font-semibold text-accent-strong data-[selected=true]:bg-accent-soft">
              <span className="grid size-11 place-items-center rounded-xl bg-accent-soft"><Plus className="size-5" aria-hidden /></span>„{term.trim()}“ neu anlegen
            </Command.Item>
          )}
          {data && !data.items.length && !(onCreate && q.length > 1) && <p className="py-8 text-center text-muted">{q ? 'Nichts gefunden. Prüfe die Schreibweise.' : 'Noch keine Produkte angelegt.'}</p>}
        </Command.List>
      </Command>
    </Modal>
  )
}

export function ProductField({ value, name, onPick, onCreate, placeholder = 'Produkt wählen', id, params }: { value: string | null; name?: string | null; onPick: (p: Product) => void; onCreate?: (name: string) => void; placeholder?: string; id?: string; params?: Record<string, string | boolean> }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button id={id} type="button" onClick={() => setOpen(true)} className={cn('flex h-11 w-full items-center gap-2 rounded-field border border-line-strong/80 bg-surface px-3.5 text-left hover:border-line-strong', !name && 'text-faint')}>
        <span className="min-w-0 flex-1 truncate">{name || placeholder}</span>{value ? <Check className="size-4.5 text-accent" aria-label="zugeordnet" /> : <ChevronsUpDown className="size-4.5 text-faint" aria-hidden />}
      </button>
      {open && <ProductPicker open onClose={() => setOpen(false)} initial={value ? '' : (name ?? '')} params={params} onPick={(p) => { onPick(p); setOpen(false) }} onCreate={onCreate && ((n) => { onCreate(n); setOpen(false) })} />}
    </>
  )
}
