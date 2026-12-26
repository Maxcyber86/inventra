import { toast } from 'sonner'
import { api, ApiError } from './api'

type Theme = 'system' | 'light' | 'dark'
export const getTheme = (): Theme => {
  try {
    return (localStorage.getItem('inventra-theme') as Theme) || 'system'
  } catch {
    return 'system'
  }
}
export function applyTheme(theme: Theme = getTheme()) {
  try {
    localStorage.setItem('inventra-theme', theme)
  } catch {
    // Ohne lokalen Speicher gilt die Auswahl nur bis zum Neuladen
  }
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0e1311' : '#f4f6f5')
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme())

export async function registerWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  try {
    const registration = await navigator.serviceWorker.register('/sw.js')
    const offer = (worker: ServiceWorker | null) => {
      if (!worker) return
      worker.addEventListener('statechange', () => {
        if (worker.state !== 'installed' || !navigator.serviceWorker.controller) return
        toast('Eine neue Version ist bereit.', { id: 'update', duration: Infinity, action: { label: 'Aktualisieren', onClick: () => worker.postMessage({ type: 'SKIP_WAITING' }) } })
      })
    }
    registration.addEventListener('updatefound', () => offer(registration.installing))
    let reloading = false
    const controlled = Boolean(navigator.serviceWorker.controller)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!controlled || reloading) return
      reloading = true
      location.reload()
    })
    setInterval(() => void registration.update().catch(() => {}), 60 * 60 * 1000)
  } catch (error) {
    console.warn('Service Worker nicht verfügbar', error)
  }
}

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

interface InstallEvent extends Event { prompt: () => Promise<void> }
let installEvent: InstallEvent | null = null
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installEvent = e as InstallEvent
})
export const canInstall = () => installEvent !== null
export const install = () => installEvent?.prompt()

// --- Web-Push --------------------------------------------------------------------------------------

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
export async function pushState(): Promise<'unsupported' | 'denied' | 'off' | 'on'> {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ? 'on' : 'off'
}
const pushError = (message: string) => new ApiError(0, 'push', message)
const register = (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON()
  return api.post('/push/subscriptions', { endpoint, keys })
}
/** Der Browser kennt die Anmeldung, der Server vielleicht nicht mehr: beide wieder in Einklang bringen. */
export async function syncPush() {
  const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (subscription) await register(subscription)
}
const within = <T,>(work: Promise<T>, ms: number, message: string) => Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(pushError(message)), ms))])

/** Muss direkt im Tippen aufgerufen werden: iOS zeigt die Abfrage nur, solange vorher nichts anderes abgewartet wurde. */
export async function enablePush(): Promise<boolean> {
  const permission = await Notification.requestPermission()
  if (permission === 'denied') return false
  if (permission !== 'granted') throw pushError('Die Abfrage wurde ohne Antwort geschlossen. Tippe noch einmal und wähle „Erlauben“.')
  const registration = await within(navigator.serviceWorker.ready, 10_000, 'Inventra ist auf diesem Gerät noch nicht fertig eingerichtet. Schließe die App ganz, öffne sie neu und versuche es noch einmal.')
  const { key } = await api.get<{ key: string }>('/push/key')
  const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  // Eine alte Anmeldung kann zu einem früheren Schlüssel gehören, dann lehnt der Push-Dienst sie ab
  await (await registration.pushManager.getSubscription())?.unsubscribe()
  await register(await within(registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }), 20_000, 'Der Push-Dienst des Geräts antwortet nicht. Prüfe die Internetverbindung und versuche es noch einmal.'))
  return true
}
/** Sendet sofort eine Mitteilung an dieses Gerät und wirft mit verständlichem Grund, wenn sie nicht ankommt. */
export async function testPush() {
  const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (!subscription) throw pushError('Dieses Gerät ist nicht angemeldet. Schalte Mitteilungen aus und wieder ein.')
  const { problem } = await api.post<{ problem: string | null }>('/push/test', { endpoint: subscription.endpoint })
  if (problem) throw pushError(problem)
}
export async function disablePush() {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  await api.post('/push/unsubscribe', { endpoint: subscription.endpoint })
  await subscription.unsubscribe()
}
export function setAppBadge(n: number) {
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  void (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {})
}

// --- Passkeys --------------------------------------------------------------------------------------

export const passkeySupported = () => typeof PublicKeyCredential !== 'undefined' && 'parseCreationOptionsFromJSON' in PublicKeyCredential
type Json = Record<string, unknown>
const PKC = () => PublicKeyCredential as unknown as { parseCreationOptionsFromJSON: (o: Json) => PublicKeyCredentialCreationOptions; parseRequestOptionsFromJSON: (o: Json) => PublicKeyCredentialRequestOptions }
export async function createPasskey(name: string) {
  const options = await api.post<Json>('/auth/passkeys/options')
  const credential = (await navigator.credentials.create({ publicKey: PKC().parseCreationOptionsFromJSON(options) })) as PublicKeyCredential
  await api.post('/auth/passkeys', { credential: credential.toJSON(), name })
}
export async function passkeyLogin<T>(): Promise<T> {
  const { state, options } = await api.post<{ state: string; options: Json }>('/auth/passkey-login/options')
  const credential = (await navigator.credentials.get({ publicKey: PKC().parseRequestOptionsFromJSON(options) })) as PublicKeyCredential
  return api.post<T>('/auth/passkey-login', { state, credential: credential.toJSON() })
}
