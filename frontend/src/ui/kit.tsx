import { Loader2, Minus, Plus, X, type LucideIcon } from 'lucide-react'
import { Checkbox as RCheckbox, DropdownMenu, Slot, Switch as RSwitch, ToggleGroup } from 'radix-ui'
import { useEffect, useId, useState, type ButtonHTMLAttributes, type ComponentProps, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { num, parseNumber, unitName } from '@/lib/format'

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'soft' | 'plain'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-strong',
  secondary: 'bg-surface text-ink border border-line-strong/70 hover:bg-sunken',
  soft: 'bg-accent-soft text-accent-strong hover:brightness-95 dark:hover:brightness-110',
  plain: '',
  quiet: 'text-muted hover:bg-sunken hover:text-ink',
  danger: 'bg-unsafe-soft text-unsafe hover:brightness-95 dark:hover:brightness-110',
}
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; size?: 'sm' | 'md' | 'lg'; busy?: boolean; icon?: LucideIcon; asChild?: boolean }
export function Button({ variant = 'secondary', size = 'md', busy, icon: Icon, asChild, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  const cls = cn(
    'inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-field font-semibold whitespace-nowrap transition-[background-color,filter,opacity,scale] duration-150 active:scale-[0.98] disabled:opacity-55 disabled:active:scale-100',
    size === 'sm' ? 'h-9 px-3 text-sm touch:h-10' : size === 'lg' ? 'h-13 px-5 text-base' : 'h-11 px-4 text-[0.9375rem]',
    VARIANT[variant], className)
  if (asChild) return <Slot.Root className={cls} aria-label={rest['aria-label']}>{children}</Slot.Root>
  return (
    <button type={type} className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Loader2 className="size-4.5 animate-spin" aria-hidden /> : Icon && <Icon className="size-4.5" aria-hidden />}
      {children}
    </button>
  )
}
export function IconButton({ icon: Icon, label, active, className, size = 'md', ...rest }: { icon: LucideIcon; label: string; active?: boolean; size?: 'sm' | 'md' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}
      className={cn('inline-grid shrink-0 place-items-center rounded-field text-muted transition-colors hover:bg-sunken hover:text-ink disabled:opacity-45', size === 'sm' ? 'size-9 touch:size-10' : 'size-11', active && 'bg-accent-soft text-accent-strong', className)}>
      <Icon className={size === 'sm' ? 'size-4.5' : 'size-5'} aria-hidden />
    </button>
  )
}

const FIELD = 'w-full min-w-0 rounded-field border border-line-strong/80 bg-surface px-3.5 text-base text-ink placeholder:text-faint transition-colors hover:border-line-strong focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/35 aria-invalid:border-unsafe-mark disabled:opacity-60'
export const Input = ({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) => <input className={cn(FIELD, 'h-11', className)} {...rest} />
export const Textarea = ({ className, ...rest }: ComponentProps<'textarea'>) => <textarea className={cn(FIELD, 'min-h-24 py-2.5 leading-normal', className)} {...rest} />
export function Select({ className, children, ...rest }: ComponentProps<'select'>) {
  return (
    <select className={cn(FIELD, 'h-11 appearance-none bg-no-repeat pr-9', className)}
      style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' fill='none' stroke='%23738a80' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 7 4 4 4-4'/%3E%3C/svg%3E")`, backgroundPosition: 'right .7rem center' }} {...rest}>
      {children}
    </select>
  )
}

export function Field({ label, hint, error, children, className, optional }: { label: ReactNode; hint?: ReactNode; error?: string | null; optional?: boolean; className?: string; children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId()
  const note = error || hint
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-semibold text-muted">
        <span>{label}</span>
        {optional && <span className="text-xs font-normal text-faint">freiwillig</span>}
      </label>
      {children({ id, ...(note ? { 'aria-describedby': `${id}-n` } : {}), ...(error ? { 'aria-invalid': true as const } : {}) })}
      {note && <p id={`${id}-n`} role={error ? 'alert' : undefined} className={cn('mt-1.5 text-[0.8125rem] leading-snug', error ? 'font-medium text-unsafe' : 'text-faint')}>{note}</p>}
    </div>
  )
}

/** Zahlenfeld mit deutscher Schreibweise. */
export function NumberInput({ value, onChange, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: number | null | undefined; onChange: (n: number | null) => void }) {
  const [text, setText] = useState(value == null ? '' : num(value, 4).replace(/\./g, ''))
  useEffect(() => {
    setText((current) => (parseNumber(current) === (value ?? null) ? current : value == null ? '' : num(value, 4).replace(/\./g, '')))
  }, [value])
  return <Input inputMode="decimal" autoComplete="off" {...rest} className={cn('num', className)} value={text} onChange={(e) => {
    setText(e.target.value)
    const parsed = parseNumber(e.target.value)
    if (parsed !== null || !e.target.value.trim()) onChange(parsed)
  }} />
}

/** Menge mit großen Plus-/Minus-Flächen; die Zahl lässt sich direkt überschreiben. */
export function Stepper({ value, onChange, min = 0, max = 100_000, step = 1, unit, label = 'Menge', className }: { value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number; unit?: string; label?: string; className?: string }) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, Math.round(n * 1000) / 1000)))
  return (
    <div className={cn('inline-flex h-12 items-stretch rounded-field border border-line-strong/80 bg-surface', className)} role="group" aria-label={label}>
      <button type="button" aria-label="Weniger" disabled={value <= min} onClick={() => set(value - step)} className="grid w-12 place-items-center rounded-l-field text-muted hover:bg-sunken disabled:opacity-35"><Minus className="size-5" aria-hidden /></button>
      <div className="flex min-w-16 flex-1 items-center justify-center gap-1.5 border-x border-line px-1">
        <NumberInput aria-label={label} value={value} onChange={(n) => n !== null && onChange(Math.min(max, n))} onFocus={(e) => e.target.select()} className="h-full w-14 border-0 bg-transparent px-0 text-center text-lg font-semibold hover:border-0 focus:outline-0" />
        {unit && <span className="pr-1.5 text-sm text-muted">{unitName(unit, value)}</span>}
      </div>
      <button type="button" aria-label="Mehr" disabled={value >= max} onClick={() => set(value + step)} className="grid w-12 place-items-center rounded-r-field text-muted hover:bg-sunken disabled:opacity-35"><Plus className="size-5" aria-hidden /></button>
    </div>
  )
}

export const Switch = ({ className, ...rest }: ComponentProps<typeof RSwitch.Root>) => (
  <RSwitch.Root className={cn('relative h-7.5 w-12.5 shrink-0 rounded-full after:absolute after:-inset-2 bg-line-strong transition-colors data-[state=checked]:bg-accent disabled:opacity-50', className)} {...rest}>
    <RSwitch.Thumb className="block size-6 translate-x-[3px] rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-[23px] dark:data-[state=checked]:bg-on-accent" />
  </RSwitch.Root>
)
export function SwitchRow({ title, hint, ...rest }: { title: ReactNode; hint?: ReactNode } & Omit<ComponentProps<typeof RSwitch.Root>, 'title'>) {
  const id = useId()
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 py-2">
      <div className="min-w-0"><label htmlFor={id} className="font-medium">{title}</label>{hint && <p id={`${id}-h`} className="text-sm text-muted">{hint}</p>}</div>
      <Switch id={id} aria-describedby={hint ? `${id}-h` : undefined} {...rest} />
    </div>
  )
}
export const Checkbox = ({ className, round, ...rest }: ComponentProps<typeof RCheckbox.Root> & { round?: boolean }) => (
  <RCheckbox.Root className={cn('grid size-6 shrink-0 place-items-center border-2 after:absolute after:-inset-2.5 border-line-strong bg-surface text-on-accent transition-colors hover:border-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent', round ? 'rounded-full' : 'rounded-md', !className?.includes('absolute') && 'relative', className)} {...rest}>
    <RCheckbox.Indicator><svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m3.5 8.5 3 3 6-7" /></svg></RCheckbox.Indicator>
  </RCheckbox.Root>
)

export function Segmented<T extends string>({ value, onChange, options, label, className, compact }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: LucideIcon; count?: number }[]; label: string; className?: string; compact?: boolean }) {
  return (
    <ToggleGroup.Root type="single" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label} className={cn('no-scrollbar inline-flex max-w-full gap-0.5 overflow-x-auto rounded-field bg-sunken p-1', className)}>
      {options.map(({ value: v, label: text, icon: Icon, count }) => (
        <ToggleGroup.Item key={v} value={v} aria-label={compact ? text : undefined} title={compact ? text : undefined}
          className="inline-flex h-9 min-w-11 shrink-0 grow items-center justify-center gap-1.5 rounded-lg px-2 text-sm sm:px-3 font-semibold whitespace-nowrap text-muted transition-colors hover:text-ink data-[state=on]:bg-surface data-[state=on]:text-ink data-[state=on]:shadow-sm">
          {Icon && <Icon className="size-4.5" aria-hidden />}
          {!compact && text}
          {count !== undefined && count > 0 && <span className="num text-xs text-faint">{count}</span>}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  )
}
export function Chip({ active, icon: Icon, children, onClear, className, ...rest }: { active?: boolean; icon?: LucideIcon; onClear?: () => void } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <span className={cn('inline-flex h-10 shrink-0 snap-start items-center rounded-full border text-sm font-semibold transition-colors', active ? 'border-accent bg-accent-soft text-accent-strong' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink', className)}>
      <button type="button" aria-pressed={active} className={cn('inline-flex h-full items-center gap-1.5 rounded-full pl-3.5', onClear && active ? 'pr-1' : 'pr-3.5')} {...rest}>
        {Icon && <Icon className="size-4" aria-hidden />}{children}
      </button>
      {onClear && active && <button type="button" aria-label="Filter entfernen" onClick={onClear} className="grid h-full w-8 place-items-center rounded-full"><X className="size-4" aria-hidden /></button>}
    </span>
  )
}

type Tone = 'neutral' | 'accent' | 'fresh' | 'soon' | 'expired' | 'unsafe' | 'frozen'
const TONE: Record<Tone, string> = {
  neutral: 'bg-sunken text-muted', accent: 'bg-accent-soft text-accent-strong', fresh: 'bg-fresh-soft text-fresh', soon: 'bg-soon-soft text-soon',
  expired: 'bg-expired-soft text-expired', unsafe: 'bg-unsafe-soft text-unsafe', frozen: 'bg-frozen-soft text-frozen',
}
export const Badge = ({ tone = 'neutral', icon: Icon, children, className }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; className?: string }) => (
  <span className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[0.8125rem] font-semibold whitespace-nowrap', TONE[tone], className)}>{Icon && <Icon className="size-3.5" aria-hidden />}{children}</span>
)
export function Note({ tone = 'neutral', icon: Icon, title, children, action, className }: { tone?: Tone; icon?: LucideIcon; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex gap-3 rounded-field p-3.5 text-[0.9375rem]', TONE[tone], className)}>
      {Icon && <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div className={cn('leading-snug', title && 'mt-0.5', tone === 'neutral' ? 'text-muted' : 'opacity-95')}>{children}</div>}{action && <div className="mt-3">{action}</div>}</div>
    </div>
  )
}

export const Card = ({ className, ...rest }: ComponentProps<'div'>) => <div className={cn('rounded-card border border-line bg-surface', className)} {...rest} />
export function Section({ title, action, children, className, id }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const auto = useId()
  return (
    <section className={cn('min-w-0', className)} aria-labelledby={id ?? auto}>
      <div className="mb-2.5 flex min-h-9 items-center justify-between gap-3"><h2 id={id ?? auto} className="text-lg font-bold">{title}</h2><div className="flex shrink-0 items-center gap-2 [&>a]:inline-flex [&>a]:min-h-10 [&>a]:min-w-10 [&>a]:items-center [&>a]:justify-end">{action}</div></div>
      {children}
    </section>
  )
}
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse rounded-field bg-sunken', className)} />
export const Rows = ({ n = 5, className }: { n?: number; className?: string }) => <div role="status" aria-label="Wird geladen" className="space-y-2.5">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className={cn('h-18', className)} />)}</div>
export function Empty({ icon: Icon, title, children, action, className }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto flex max-w-sm flex-col items-center px-4 py-10 text-center', className)}>
      <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-sunken text-muted"><Icon className="size-6.5" aria-hidden /></span>
      <h3 className="text-lg font-bold">{title}</h3>
      {children && <p className="mt-1.5 text-muted">{children}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2.5">{action}</div>}
    </div>
  )
}
export function LoadError({ error, retry }: { error: { message: string } | null; retry: () => void }) {
  return <Note tone="expired" title="Das konnte nicht geladen werden" action={<Button size="sm" onClick={retry}>Erneut laden</Button>}>{error?.message}</Note>
}

export interface MenuEntry { label: string; icon?: LucideIcon; onSelect?: () => void; danger?: boolean; disabled?: boolean; hidden?: boolean; separator?: boolean }
export function Menu({ trigger, items, align = 'end' }: { trigger: ReactNode; items: MenuEntry[]; align?: 'start' | 'end' }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={6} collisionPadding={12} className="z-60 max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-pop">
          {items.filter((i) => !i.hidden).map(({ label, icon: Icon, onSelect, danger, disabled, separator }) => (
            <div key={label}>
              {separator && <DropdownMenu.Separator className="mx-2 my-1.5 h-px bg-line" />}
              <DropdownMenu.Item disabled={disabled} onSelect={onSelect} className={cn('flex h-11 cursor-pointer items-center gap-3 rounded-lg px-3 font-medium outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-sunken', danger ? 'text-unsafe' : 'text-ink')}>
                {Icon && <Icon className="size-4.5 opacity-80" aria-hidden />}{label}
              </DropdownMenu.Item>
            </div>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
