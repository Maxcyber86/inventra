import { MotionConfig } from 'motion/react'
import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Toaster } from 'sonner'
import { Shell } from './components/shell'
import { ErrorBoundary } from './components/boundary'
import { setHooks } from './lib/api'
import { queryClient, setMe, useApi, useMe } from './lib/data'
import { setRegion } from './lib/format'
import { useLive } from './lib/live'
import { ConfirmProvider } from './ui/modal'
import { Button, Note, Rows } from './ui/kit'
import { Home } from './pages/home'
import type { ModuleKey } from './lib/types'
import type { ReactNode } from 'react'

const page = <M, K extends keyof M>(load: () => Promise<M>, name: K) => lazy(async () => ({ default: (await load())[name] as M[K] extends React.ComponentType<infer P> ? React.ComponentType<P> : never }))
const Setup = page(() => import('./pages/setup'), 'Setup')
const Login = page(() => import('./pages/login'), 'Login')
const Invitation = page(() => import('./pages/login'), 'Invitation')
const NewPassword = page(() => import('./pages/login'), 'NewPassword')
const Consent = page(() => import('./pages/login'), 'Consent')
const Inventory = page(() => import('./pages/inventory'), 'Inventory')
const ProductPage = page(() => import('./pages/product'), 'ProductPage')
const Locations = page(() => import('./pages/locations'), 'Locations')
const Scan = page(() => import('./pages/scan'), 'Scan')
const Resolve = page(() => import('./pages/scan'), 'Resolve')
const Receive = page(() => import('./pages/receive'), 'Receive')
const ReceiptPage = page(() => import('./pages/receipt'), 'ReceiptPage')
const PurchasePage = page(() => import('./pages/receive'), 'PurchasePage')
const Shopping = page(() => import('./pages/shopping'), 'Shopping')
const Recipes = page(() => import('./pages/recipes'), 'Recipes')
const RecipePage = page(() => import('./pages/recipe'), 'RecipePage')
const Mealplan = page(() => import('./pages/mealplan'), 'Mealplan')
const Labels = page(() => import('./pages/labels'), 'Labels')
const Designer = page(() => import('./pages/designer'), 'Designer')
const Analytics = page(() => import('./pages/analytics'), 'Analytics')
const Assistant = page(() => import('./pages/assistant'), 'Assistant')
const Approvals = page(() => import('./pages/approvals'), 'Approvals')
const Automations = page(() => import('./pages/automations'), 'Automations')
const Items = page(() => import('./pages/items'), 'Items')
const ItemPage = page(() => import('./pages/item'), 'ItemPage')
const Settings = page(() => import('./pages/settings'), 'Settings')
const Admin = page(() => import('./pages/admin'), 'Admin')
const ApiDocs = page(() => import('./pages/api-docs'), 'ApiDocs')
const Notifications = page(() => import('./pages/notifications'), 'Notifications')

export interface SetupState { needs_setup: boolean; token_required: boolean; oidc: string | null; version: string }

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ConfirmProvider>
        <ErrorBoundary>
          <Suspense fallback={<Splash />}>
            <Gate />
          </Suspense>
        </ErrorBoundary>
      </ConfirmProvider>
      <Toaster position="top-center" offset={{ top: 'calc(env(safe-area-inset-top) + 12px)' }} mobileOffset={{ top: 'calc(env(safe-area-inset-top) + 8px)' }} closeButton={false} gap={8}
        toastOptions={{ unstyled: true, classNames: {
          toast: 'flex w-full items-center gap-3 rounded-field bg-ink px-4 py-3.5 text-[0.9375rem] font-medium text-bg shadow-pop', content: 'min-w-0 flex-1',
          actionButton: 'shrink-0 rounded-lg px-3 py-1.5 -my-1.5 -mr-2 font-bold text-bg underline underline-offset-3', icon: 'shrink-0 [&_svg]:size-5', description: 'text-sm opacity-80',
        } }} />
    </MotionConfig>
  )
}

export const Splash = () => (
  <div className="grid min-h-dvh place-items-center" role="status" aria-label="Inventra wird geladen"><img src="/icons/icon.svg" alt="" className="size-16 animate-pulse" /></div>
)

function Gate() {
  const location = useLocation()
  const navigate = useNavigate()
  const { data: me, error, refetch } = useMe()
  const signedOut = me === null
  const setup = useApi<SetupState>(signedOut ? '/setup' : null, [])
  useEffect(() => {
    setHooks({
      write: () => void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== '/auth/me' && !String(q.queryKey[0]).startsWith('/setup') }),
      unauthorized: () => {
        if (queryClient.getQueryData(['/auth/me'])) setMe(null)
      },
    })
    const listen = (event: MessageEvent) => event.data?.type === 'NAVIGATE' && navigate(String(event.data.path))
    navigator.serviceWorker?.addEventListener('message', listen)
    return () => navigator.serviceWorker?.removeEventListener('message', listen)
  }, [navigate])
  if (me?.household) setRegion(me.household)
  useLive(Boolean(me?.household))

  if (location.pathname.startsWith('/einladung/')) return <Routes><Route path="/einladung/:token" element={<Invitation />} /></Routes>
  if (location.pathname.startsWith('/passwort/')) return <Routes><Route path="/passwort/:token" element={<NewPassword />} /></Routes>
  if (me) {
    if (!me.household) return <NoHousehold />
    if (location.pathname === '/verbinden') return <Consent />
    if (location.pathname === '/einrichtung' && me.role === 'admin') return <Setup />
    return <Pages />
  }
  if (signedOut) {
    if (!setup.data) return setup.error ? <Unreachable retry={() => void setup.refetch()} /> : <Splash />
    if (setup.data.needs_setup) return <Setup />
    return <Login setup={setup.data} />
  }
  return error ? <Unreachable retry={() => void refetch()} /> : <Splash />
}

function Unreachable({ retry }: { retry: () => void }) {
  return <div className="mx-auto grid min-h-dvh max-w-sm place-items-center p-6"><Note tone="expired" title="Inventra ist gerade nicht erreichbar" action={<Button onClick={retry}>Erneut versuchen</Button>}>Prüfe deine Internetverbindung. Sobald der Server antwortet, geht es hier weiter.</Note></div>
}
function NoHousehold() {
  return (
    <div className="mx-auto grid min-h-dvh max-w-sm place-items-center p-6">
      <Note title="Du gehörst zu keinem Haushalt" action={<Button onClick={async () => {
        const { api } = await import('./lib/api')
        await api.post('/auth/logout')
        setMe(null)
      }}>Abmelden</Button>}>Bitte die Person, die Inventra verwaltet, um einen neuen Einladungslink.</Note>
    </div>
  )
}

function Guard({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const { data: me } = useMe()
  return me?.household?.modules[module] === false ? <Navigate to="/" replace /> : children
}

function Pages() {
  return (
    <Shell>
      <Suspense fallback={<div className="mx-auto max-w-5xl p-5 pt-24"><Rows /></div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/inventar" element={<Inventory />} />
          <Route path="/lebensmittel" element={<Inventory key="food" food />} />
          <Route path="/inventar/:id" element={<ProductPage />} />
          <Route path="/lagerorte" element={<Locations />} />
          <Route path="/scan" element={<Scan />} />
          <Route path="/s/:code" element={<Resolve />} />
          <Route path="/wareneingang" element={<Receive />} />
          <Route path="/wareneingang/bon/:id" element={<ReceiptPage />} />
          <Route path="/wareneingang/einkauf/:id" element={<PurchasePage />} />
          <Route path="/einkaufen" element={<Guard module="shopping"><Shopping /></Guard>} />
          <Route path="/rezepte" element={<Guard module="recipes"><Recipes /></Guard>} />
          <Route path="/rezepte/:id" element={<Guard module="recipes"><RecipePage /></Guard>} />
          <Route path="/essensplan" element={<Guard module="mealplan"><Mealplan /></Guard>} />
          <Route path="/etiketten" element={<Guard module="labels"><Labels /></Guard>} />
          <Route path="/etiketten/vorlage/:id" element={<Guard module="labels"><Designer /></Guard>} />
          <Route path="/analysen" element={<Guard module="analytics"><Analytics /></Guard>} />
          <Route path="/assistent" element={<Guard module="assistant"><Assistant /></Guard>} />
          <Route path="/freigaben" element={<Approvals />} />
          <Route path="/automatisierungen" element={<Guard module="automations"><Automations /></Guard>} />
          <Route path="/gegenstaende" element={<Guard module="items"><Items /></Guard>} />
          <Route path="/gegenstaende/:id" element={<Guard module="items"><ItemPage /></Guard>} />
          <Route path="/mitteilungen" element={<Notifications />} />
          <Route path="/verwaltung" element={<Admin />} />
          <Route path="/api-doku" element={<ApiDocs />} />
          <Route path="/einstellungen/:section?" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </Shell>
  )
}
