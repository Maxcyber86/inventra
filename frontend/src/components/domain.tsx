import {
  Apple, Baby, Bath, Battery, Beef, CakeSlice, CalendarOff, Camera, CheckCheck, Coffee, Cookie, Croissant, CupSoda, FileText, Fish, FlaskConical, Hourglass, Milk, Monitor, OctagonAlert, Package, PawPrint,
  Refrigerator, Scroll, Shirt, Snowflake, Sofa, Soup, SprayCan, TriangleAlert, Utensils, Warehouse, Wheat, Wine, Wrench, DoorOpen, type LucideIcon,
} from 'lucide-react'
import { useRef, type ComponentProps, type ReactNode } from 'react'
import { fileUrl, shrink } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useMeta } from '@/lib/data'
import { addDays, day, daysBetween, duration, today } from '@/lib/format'
import type { DateType, Day, ExpiryStatus, Location, Lot, Product } from '@/lib/types'
import { Badge, Button, Input, Select, type ButtonProps } from '@/ui/kit'

function Cheese(props: ComponentProps<'svg'>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M3 11 16 4c3 0 5 3 5 7v8H3z" /><path d="M3 11h18" /><path d="M9 15h.01M16 15.5h.01" strokeWidth="2.6" /></svg>
}
export const ICONS: Record<string, LucideIcon> = {
  apple: Apple, croissant: Croissant, beef: Beef, fish: Fish, milk: Milk, cheese: Cheese as unknown as LucideIcon, snowflake: Snowflake, wheat: Wheat, soup: Soup, cake: CakeSlice, flask: FlaskConical, coffee: Coffee,
  cookie: Cookie, cup: CupSoda, utensils: Utensils, paw: PawPrint, baby: Baby, spray: SprayCan, scroll: Scroll, bath: Bath, battery: Battery, monitor: Monitor, wrench: Wrench, sofa: Sofa, file: FileText,
  shirt: Shirt, package: Package,
}
export const PLACE: Record<Location['kind'], { icon: LucideIcon; label: string }> = {
  fridge: { icon: Refrigerator, label: 'Kühlen' }, freezer: { icon: Snowflake, label: 'Gefrieren' }, pantry: { icon: Warehouse, label: 'Vorrat' }, drinks: { icon: Wine, label: 'Getränke' }, room: { icon: DoorOpen, label: 'Raum' },
}

export function Thumb({ image, icon, src, className, fit = 'contain' }: { image?: string | null; src?: string | null; icon?: string | null; className?: string; fit?: 'contain' | 'cover' }) {
  const Icon = ICONS[icon ?? ''] ?? Package
  const url = src ?? (image ? fileUrl(image, true) : null)
  return (
    <span className={cn('grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl', url && fit === 'contain' ? 'bg-white' : 'bg-sunken text-muted', className)}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} className={cn('size-full', fit === 'contain' ? 'object-contain p-0.5' : 'object-cover')} /> : <Icon className="size-[46%]" strokeWidth={1.7} aria-hidden />}
    </span>
  )
}

const BAND: Record<ExpiryStatus | 'frozen', string> = { fresh: 'bg-fresh', soon: 'bg-soon-mark', expired: 'bg-expired-mark', unsafe: 'bg-unsafe-mark', none: 'bg-line-strong', frozen: 'bg-frozen' }

/**
 * Das Frischeband: Länge = verbleibende Zeit bis zum maßgeblichen Datum (logarithmisch, ein Jahr = voll),
 * Farbe = Status. Der Text daneben nennt immer dasselbe in Worten.
 */
export function FreshBand({ expires, status, frozen, className }: { expires: Day | null; status: ExpiryStatus; frozen?: boolean; className?: string }) {
  if (!expires) return null
  const left = daysBetween(today(), expires)
  const share = left <= 0 ? 1 : Math.min(1, Math.log1p(left) / Math.log1p(365))
  return (
    <span data-band aria-hidden className={cn('block h-1 overflow-hidden rounded-full bg-sunken', className)}>
      <span className={cn('block h-full rounded-full', BAND[frozen && status === 'fresh' ? 'frozen' : status])} style={{ width: `${Math.max(share * 100, 5)}%` }} />
    </span>
  )
}

export function expiryText(expires: Day | null, status: ExpiryStatus, type: DateType, basis = 'printed'): string {
  if (!expires) return ''
  const left = daysBetween(today(), expires)
  const what = basis === 'opened' ? 'Geöffnet, ' : basis === 'thawed' ? 'Aufgetaut, ' : ''
  if (status === 'unsafe') return basis === 'thawed' ? 'Aufgetaut, nicht mehr verzehren' : 'Verbrauchsdatum überschritten'
  if (left < 0) return `${what || (type === 'best_before' ? 'MHD ' : '')}seit ${duration(left)}${left === -1 ? '' : left > -60 ? 'n' : ''} ${what ? 'fällig' : 'überschritten'}`
  if (left === 0) return `${what}${what ? 'heute' : 'Heute'} ${type === 'use_by' ? 'verbrauchen' : 'letzter Tag'}`
  return `${what}${what ? 'noch' : 'Noch'} ${duration(left)}`
}
const STATUS_ICON: Record<ExpiryStatus, LucideIcon> = { fresh: CheckCheck, soon: Hourglass, expired: TriangleAlert, unsafe: OctagonAlert, none: CalendarOff }
export function ExpiryBadge({ expires, status, type, basis, frozen, className }: { expires: Day | null; status: ExpiryStatus; type: DateType; basis?: string; frozen?: boolean; className?: string }) {
  if (!expires) return frozen ? <Badge tone="frozen" icon={Snowflake} className={className}>Eingefroren</Badge> : null
  const tone = status === 'none' ? 'neutral' : frozen && status === 'fresh' ? 'frozen' : status
  return <Badge tone={tone} icon={frozen && status === 'fresh' ? Snowflake : STATUS_ICON[status]} className={className}>{expiryText(expires, status, type, basis)}</Badge>
}
export const STATUS_TEXT: Record<ExpiryStatus, string> = { fresh: 'text-muted', soon: 'text-soon', expired: 'text-expired', unsafe: 'text-unsafe', none: 'text-faint' }

export const dateLabel = (type: DateType) => (type === 'use_by' ? 'Zu verbrauchen bis' : 'Mindestens haltbar bis')
export function lotDate(lot: Lot) {
  if (!lot.expires_on) return lot.frozen ? `Eingefroren am ${day(lot.frozen_on)}` : 'Ohne Datum'
  if (lot.expires_basis === 'printed') return `${lot.date_type === 'use_by' ? 'Verbrauchen bis' : 'MHD'} ${day(lot.expires_on)}`
  return `Empfohlen bis ${day(lot.expires_on)}`
}
export const contentText = (p: Pick<Product, 'content_amount' | 'content_unit'>) => (p.content_amount ? `${p.content_amount.toLocaleString('de-DE')} ${p.content_unit ?? ''}`.trim() : null)

// --- Eingaben --------------------------------------------------------------------------------------

export function LocationSelect({ value, onChange, empty = 'Kein Lagerort', kinds, ...rest }: { value: string | null | undefined; onChange: (id: string | null) => void; empty?: string; kinds?: string[] } & Omit<ComponentProps<typeof Select>, 'value' | 'onChange'>) {
  const { data } = useMeta()
  const all = data?.locations ?? []
  const depth = (l: Location): number => {
    const parent = all.find((x) => x.id === l.parent_id)
    return parent ? 1 + depth(parent) : 0
  }
  const sorted = all.filter((l) => !kinds || kinds.includes(l.kind))
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} {...rest}>
      <option value="">{empty}</option>
      {sorted.map((l) => <option key={l.id} value={l.id}>{'\u2003'.repeat(depth(l))}{l.name}</option>)}
    </Select>
  )
}
export function CategorySelect({ value, onChange, kind, empty = 'Ohne Kategorie', ...rest }: { value: string | null | undefined; onChange: (id: string | null) => void; kind?: string; empty?: string } & Omit<ComponentProps<typeof Select>, 'value' | 'onChange'>) {
  const { data } = useMeta()
  const list = (data?.categories ?? []).filter((c) => (kind === 'item' ? c.kind === 'item' : kind ? c.kind === kind : c.kind !== 'item'))
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} {...rest}>
      <option value="">{empty}</option>
      {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </Select>
  )
}
export function UnitSelect({ value, onChange, ...rest }: { value: string; onChange: (u: string) => void } & Omit<ComponentProps<typeof Select>, 'value' | 'onChange'>) {
  const { data } = useMeta()
  const units = data?.units ?? ['Stk']
  return <Select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>{(units.includes(value) || !value ? units : [value, ...units]).map((u) => <option key={u} value={u}>{u === 'Stk' ? 'Stück' : u}</option>)}</Select>
}

export function DateInput({ value, onChange, quick, className, ...rest }: { value: Day | null | undefined; onChange: (d: Day | null) => void; quick?: { label: string; days: number }[] } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  return (
    <div className="min-w-0">
      <div className="relative min-w-0"><Input type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} min="1990-01-01" max="2099-12-31" className={cn('num', className)} {...rest} />
        {/* Safari auf iPhone und iPad zeigt ein leeres Datumsfeld ohne jeden Hinweis */}
        {!value && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 hidden items-center text-faint supports-[-webkit-touch-callout:none]:flex">Datum wählen</span>}</div>
      {quick && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {quick.map((q) => <button key={q.label} type="button" onClick={() => onChange(addDays(today(), q.days))} className="h-9 rounded-lg bg-sunken px-2.5 text-sm font-semibold text-muted hover:text-ink">{q.label}</button>)}
        </div>
      )}
    </div>
  )
}

/** Öffnet Kamera oder Mediathek und liefert ein verkleinertes Bild. */
export function PhotoButton({ onPhoto, children = 'Foto', icon = Camera, accept = 'image/*', capture, multiple, ...rest }: { onPhoto: (file: Blob, original: File) => void; children?: ReactNode; accept?: string; capture?: boolean; multiple?: boolean } & Omit<ButtonProps, 'onClick'>) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button icon={icon} {...rest} onClick={() => input.current?.click()}>{children}</Button>
      <input ref={input} type="file" accept={accept} multiple={multiple} {...(capture ? { capture: 'environment' } : {})} className="sr-only" tabIndex={-1} aria-hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          for (const file of files) onPhoto(await shrink(file), file)
        }} />
    </>
  )
}
