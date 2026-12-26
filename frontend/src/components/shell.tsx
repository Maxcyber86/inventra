import {
  BarChart3, Bell, Boxes, CalendarDays, ChefHat, ChevronLeft, ChevronsUpDown, CircleCheckBig, CloudOff, House, LayoutGrid, LogOut, MapPin, PackagePlus, Printer, ScanBarcode, Search, Settings, ShieldCheck, ShoppingBasket, Sparkles, Sofa,
  Workflow, Carrot, type LucideIcon, Check, Plus,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { setMe, useApi, useSession } from '@/lib/data'
import { plural } from '@/lib/format'
import { flush, forgetEverything, forgetOutbox, useOnline, usePending } from '@/lib/offline'
import { setAppBadge } from '@/lib/pwa'
import { onWedge } from '@/lib/wedge'
import type { Me, ModuleKey, Notice } from '@/lib/types'
import { ErrorBoundary } from './boundary'
import { openSearch, SearchPalette } from './search'
import { StockProvider } from './stock'
import { IconButton, Menu } from '@/ui/kit'
import { Modal } from '@/ui/modal'

export interface Destination { to: string; label: string; icon: LucideIcon; module?: ModuleKey; end?: boolean; admin?: boolean }
export const DESTINATIONS: Destination[][] = [
  [
    { to: '/', label: 'Übersicht', icon: House, end: true },
    { to: '/inventar', label: 'Inventar', icon: Boxes },
    { to: '/lebensmittel', label: 'Lebensmittel', icon: Carrot, module: 'food' },
    { to: '/gegenstaende', label: 'Gegenstände', icon: Sofa, module: 'items' },
    { to: '/lagerorte', label: 'Lagerorte', icon: MapPin },
  ],
  [
    { to: '/wareneingang', label: 'Wareneingang', icon: PackagePlus },
    { to: '/einkaufen', label: 'Einkaufen', icon: ShoppingBasket, module: 'shopping' },
    { to: '/rezepte', label: 'Rezepte', icon: ChefHat, module: 'recipes' },
    { to: '/essensplan', label: 'Essensplanung', icon: CalendarDays, module: 'mealplan' },
  ],
  [
    { to: '/etiketten', label: 'Etiketten', icon: Printer, module: 'labels' },
    { to: '/analysen', label: 'Analysen', icon: BarChart3, module: 'analytics' },
    { to: '/assistent', label: 'KI-Assistent', icon: Sparkles, module: 'assistant' },
    { to: '/automatisierungen', label: 'Automatisierungen', icon: Workflow, module: 'automations' },
    { to: '/verwaltung', label: 'Verwaltung', icon: ShieldCheck, admin: true },
    { to: '/einstellungen', label: 'Einstellungen', icon: Settings },
  ],
]
export const useDestinations = () => {
  const { on, isAdmin } = useSession()
  return DESTINATIONS.map((group) => group.filter((d) => (!d.module || on(d.module)) && (!d.admin || isAdmin)))
}
export const useNotices = () => useApi<{ unread: number; approvals: number; items: Notice[] }>('/notifications', ['notifications', 'approvals'], { limit: 50 })

export async function signOut() {
  await api.post('/auth/logout').catch(() => {})
  forgetOutbox()
  await forgetEverything()
  setMe(null)
  location.assign('/')
}
async function switchHousehold(id: string) {
  const me = await api.post<Me>(`/auth/households/${id}/select`)
  await forgetEverything()
  setMe(me)
  location.assign('/')
}

export function Shell({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { data: notices } = useNotices()
  const count = (notices?.unread ?? 0) + (notices?.approvals ?? 0)
  useEffect(() => setAppBadge(count), [count])
  // Handscanner melden sich als Tastatur: Auf jeder Seite scannen, ohne vorher ein Feld anzutippen
  useEffect(() => onWedge((code) => {
    if (!location.pathname.startsWith('/scan')) void navigate(`/scan?code=${encodeURIComponent(code)}`)
  }), [navigate])
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return (
    <StockProvider>
    <div className="lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)]">
      <a href="#inhalt" className="sr-only z-80 rounded-field bg-accent px-4 py-2 font-semibold text-on-accent focus:not-sr-only focus:fixed focus:top-3 focus:left-3">Zum Inhalt springen</a>
      <Sidebar count={count} />
      <div className="min-w-0">
        <Connection />
        <main id="inhalt" tabIndex={-1} className="outline-none"><ErrorBoundary key={pathname} inline>{children}</ErrorBoundary></main>
      </div>
      <BottomNav />
      <SearchPalette />
    </div>
    </StockProvider>
  )
}

function Connection() {
  const online = useOnline()
  const pending = usePending()
  if (online && !pending) return null
  return (
    <div role="status" className="relative z-30 flex items-center justify-center gap-2 bg-soon-soft px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-sm font-semibold text-soon">
      <CloudOff className="size-4 shrink-0" aria-hidden />
      {online ? <button type="button" onClick={() => void flush()}>{plural(pending, 'Änderung wird', 'Änderungen werden')} übertragen</button>
        : <span>Offline. Du siehst den letzten Stand{pending ? `, ${plural(pending, 'Änderung', 'Änderungen')} warten` : ''}.</span>}
    </div>
  )
}

function Sidebar({ count }: { count: number }) {
  const groups = useDestinations()
  const { user, household } = useSession()
  return (
    <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line px-3 py-4 lg:flex">
      <Link to="/" className="mb-4 flex items-center gap-2.5 px-2.5 text-xl font-bold tracking-tight"><img src="/icons/icon.svg" alt="" className="size-8" />Inventra</Link>
      <button type="button" onClick={openSearch} className="mb-4 flex h-11 items-center gap-2.5 rounded-field border border-line bg-surface px-3 text-faint hover:border-line-strong">
        <Search className="size-4.5" aria-hidden /><span className="flex-1 text-left">Suchen</span><kbd className="rounded-md bg-sunken px-1.5 py-0.5 font-sans text-xs font-semibold text-muted">{/Mac|iP/.test(navigator.platform) ? '⌘ K' : 'Strg K'}</kbd>
      </button>
      <nav aria-label="Hauptnavigation" className="no-scrollbar -mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
        {groups.map((group, i) => (
          <ul key={i} className="space-y-0.5">
            {group.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink to={to} end={end} className={({ isActive }) => cn('flex h-10 items-center gap-3 rounded-field px-3 font-medium transition-colors', isActive ? 'bg-accent-soft font-semibold text-accent-strong' : 'text-muted hover:bg-sunken hover:text-ink')}>
                  <Icon className="size-5" aria-hidden />{label}
                </NavLink>
              </li>
            ))}
          </ul>
        ))}
      </nav>
      <div className="mt-3 flex items-center gap-1 border-t border-line pt-3">
        <AccountMenu trigger={
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-field p-1.5 text-left hover:bg-sunken">
            <Avatar name={user.name} /><span className="min-w-0 flex-1"><span className="block truncate text-[0.9375rem] font-semibold">{user.name}</span><span className="block truncate text-sm text-muted">{household.name}</span></span><ChevronsUpDown className="size-4 shrink-0 text-faint" aria-hidden />
          </button>} />
        <Bellring count={count} />
      </div>
    </aside>
  )
}
export const Avatar = ({ name, className }: { name: string; className?: string }) => (
  <span aria-hidden className={cn('grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent-strong', className)}>{name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span>
)
function Bellring({ count }: { count: number }) {
  return (
    <Link to="/mitteilungen" aria-label={count ? `Mitteilungen, ${count} neu` : 'Mitteilungen'} className="relative grid size-11 shrink-0 place-items-center rounded-field text-muted hover:bg-sunken hover:text-ink">
      <Bell className="size-5" aria-hidden />{count > 0 && <span className="num absolute top-1.5 right-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-unsafe-mark px-1 text-[0.6875rem] font-bold text-white dark:text-bg">{count > 99 ? '99+' : count}</span>}
    </Link>
  )
}
function AccountMenu({ trigger }: { trigger: ReactNode }) {
  const { me } = useSession()
  const navigate = useNavigate()
  return <Menu align="start" trigger={trigger} items={[
    ...me.households.map((h) => ({ label: h.name, icon: h.id === me.household?.id ? Check : House, onSelect: () => { if (h.id !== me.household?.id) void switchHousehold(h.id) } })),
    { label: 'Haushalt hinzufügen', icon: Plus, onSelect: () => void navigate('/einstellungen/haushalt?neu=1') },
    { label: 'Konto und Sicherheit', icon: Settings, separator: true, onSelect: () => void navigate('/einstellungen/konto') },
    { label: 'Abmelden', icon: LogOut, onSelect: () => void signOut() },
  ]} />
}

/** Bereiche ohne eigenen Platz in der Leiste gehören sichtbar zu einem der fünf Ziele. */
const BELONGS: Record<string, string[]> = { '/inventar': ['/lebensmittel', '/gegenstaende', '/lagerorte'], '/einkaufen': ['/wareneingang'] }

function BottomNav() {
  const { on } = useSession()
  const { pathname } = useLocation()
  const items: Destination[] = [
    { to: '/', label: 'Home', icon: House }, { to: '/inventar', label: 'Inventar', icon: Boxes }, { to: '/scan', label: 'Scan', icon: ScanBarcode },
    on('shopping') ? { to: '/einkaufen', label: 'Einkaufen', icon: ShoppingBasket } : { to: '/wareneingang', label: 'Eingang', icon: PackagePlus },
    on('assistant') ? { to: '/assistent', label: 'Assistent', icon: Sparkles } : { to: '/lagerorte', label: 'Lagerorte', icon: MapPin },
  ]
  const within = (to: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`))
  const active = items.find((d) => within(d.to)) ?? items.find((d) => BELONGS[d.to]?.some(within))
  return (
    <nav aria-label="Hauptnavigation" data-bottomnav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-safe backdrop-blur-lg lg:hidden">
      <ul className="mx-auto grid h-16 max-w-xl grid-cols-5">
        {items.map(({ to, label, icon: Icon }) => {
          const here = to === active?.to
          return (
            <li key={to}>
              <Link to={to} aria-current={here ? (within(to) ? 'page' : 'true') : undefined} className={cn('group flex h-full flex-col items-center justify-center gap-1 text-xs', here ? 'font-bold text-accent-strong' : 'font-medium text-muted')}>
                <span className={cn('grid h-8 w-15 place-items-center rounded-full transition-colors duration-200', here ? 'bg-accent text-on-accent' : 'group-active:bg-sunken')}><Icon className="size-6" strokeWidth={here ? 2.2 : 1.8} aria-hidden /></span>
                <span className="leading-none">{label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** Rahmen jeder Seite: Titelzeile bleibt oben, Aktionen stehen immer an derselben Stelle. */
export function Page({ title, sub, back, actions, children, width = 'max-w-6xl', bare, footer }: { title: ReactNode; sub?: ReactNode; back?: string | true; actions?: ReactNode; children: ReactNode; width?: string; bare?: boolean; footer?: ReactNode }) {
  const navigate = useNavigate()
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const f = () => setScrolled(scrollY > 12)
    f()
    addEventListener('scroll', f, { passive: true })
    return () => removeEventListener('scroll', f)
  }, [])
  useEffect(() => {
    if (typeof title === 'string') document.title = title === 'Inventra' ? title : `${title} · Inventra`
  }, [title])
  return (
    <>
      <header className={cn('sticky top-0 z-30 border-b bg-bg/92 pt-safe backdrop-blur-lg transition-colors', scrolled ? 'border-line' : 'border-transparent')}>
        <div className={cn('mx-auto flex min-h-16 items-center gap-1.5 px-4 sm:px-6 lg:px-8', width)}>
          {back && <IconButton icon={ChevronLeft} label="Zurück" className="-ml-2.5" onClick={() => (back === true || history.state?.idx > 0 ? void navigate(-1) : void navigate(back))} />}
          <div className="min-w-0 flex-1 py-2"><h1 className={cn('truncate leading-tight font-bold', typeof title === 'string' && title.length > 14 ? 'text-xl sm:text-2xl' : 'text-2xl')}>{title}</h1>{sub && <div className="truncate text-sm text-muted">{sub}</div>}</div>
          {actions}
          <HeaderTools minimal={Boolean(back)} />
        </div>
      </header>
      <div className={cn('mx-auto pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-16', width, !bare && 'px-4 pt-2 sm:px-6 lg:px-8')}>{children}</div>
      {footer && <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 backdrop-blur-lg lg:bottom-0 lg:left-[16.5rem]"><div className={cn('mx-auto flex items-center gap-3 px-4 py-3 sm:px-6 lg:px-8', width)}>{footer}</div></div>}
    </>
  )
}
function HeaderTools({ minimal }: { minimal: boolean }) {
  const [open, setOpen] = useState(false)
  const { data } = useNotices()
  return (
    <div className="-mr-2 flex items-center lg:hidden">
      {!minimal && <><IconButton icon={Search} label="Suchen" onClick={openSearch} /><Bellring count={(data?.unread ?? 0) + (data?.approvals ?? 0)} /></>}
      <IconButton icon={LayoutGrid} label="Alle Bereiche" onClick={() => setOpen(true)} />
      {open && <AllAreas onClose={() => setOpen(false)} />}
    </div>
  )
}
function AllAreas({ onClose }: { onClose: () => void }) {
  const groups = useDestinations()
  const { me, user, household } = useSession()
  return (
    <Modal open onClose={onClose} title="Alle Bereiche">
      <ul className="grid grid-cols-3 gap-2.5">
        {groups.flat().map(({ to, label, icon: Icon }) => (
          <li key={to}><Link to={to} onClick={onClose} className="flex h-23 flex-col items-center justify-center gap-2 rounded-card bg-sunken px-1 text-center text-[0.8125rem] leading-tight font-semibold hyphens-auto active:brightness-95"><Icon className="size-6 text-accent" strokeWidth={1.8} aria-hidden /><span className="max-w-full">{label === 'Automatisierungen' ? 'Automa\u00ADtisierungen' : label}</span></Link></li>
        ))}
      </ul>
      <div className="mt-5 flex items-center gap-3 border-t border-line pt-4">
        <Avatar name={user.name} /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{user.name}</p><p className="truncate text-sm text-muted">{household.name}</p></div>
        <IconButton icon={LogOut} label="Abmelden" onClick={() => void signOut()} />
      </div>
      {me.households.length > 1 && <ul className="mt-3 space-y-1">{me.households.map((h) => <li key={h.id}><button type="button" disabled={h.id === household.id} onClick={() => void switchHousehold(h.id)} className="flex h-11 w-full items-center gap-3 rounded-field px-3 font-medium hover:bg-sunken disabled:text-accent-strong">{h.id === household.id ? <CircleCheckBig className="size-4.5" aria-hidden /> : <House className="size-4.5" aria-hidden />}{h.name}</button></li>)}</ul>}
    </Modal>
  )
}
