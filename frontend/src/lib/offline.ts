import { createStore, del, get, set, clear } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { api, ApiError } from './api'
import { ME, queryClient, showError } from './data'

/**
 * Zwei Aufgaben:
 * 1. Der letzte Stand bleibt auf dem Gerät lesbar.
 * 2. Einkaufslisten lassen sich ohne Empfang abhaken und ergänzen. Diese Änderungen sind
 *    unkritisch, tragen feste Schlüssel und werden bei Verbindung der Reihe nach nachgeholt.
 * Bestandsbuchungen werden bewusst nicht eingereiht: Ohne aktuellen Bestand wären sie Rätselraten.
 */
const store = createStore('inventra', 'cache')
const SKIP = ['/ai/', '/tokens', '/audit', '/system', '/auth/sessions', '/auth/passkeys', '/oauth']
/** Bleibt auch nach einem Update lesbar, damit die Einkaufsliste beim ersten Start ohne Empfang nicht fehlt. */
const KEEP = [ME[0]!, '/household', '/meta', '/shopping/']
const DAY = 86_400_000

interface Saved { at: number; version?: string; queries: { key: unknown[]; data: unknown; at: number }[] }

/**
 * Der gespeicherte Stand gehört zu der App-Version, die ihn geschrieben hat. Eine neuere Version darf Felder
 * voraussetzen, die darin noch fehlen, und lädt deshalb alles außer dem Nötigsten neu.
 */
export async function restoreCache(): Promise<void> {
  try {
    const saved = await get<Saved>('queries', store)
    if (!saved || Date.now() - saved.at > 14 * DAY) return
    const usable = saved.version === __APP_VERSION__ ? saved.queries : saved.queries.filter((q) => KEEP.some((k) => String(q.key[0]).startsWith(k)))
    for (const q of usable) queryClient.setQueryData(q.key, q.data, { updatedAt: q.at })
  } catch {
    // Ohne lokalen Speicher (privates Fenster) läuft alles normal weiter
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
export function persistCache() {
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    clearTimeout(timer)
    timer = setTimeout(() => {
      const queries = queryClient.getQueryCache().getAll()
        .filter((q) => q.state.status === 'success' && q.state.data && !SKIP.some((s) => String(q.queryKey[0]).startsWith(s)))
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt).slice(0, 80)
        .map((q) => ({ key: [...q.queryKey], data: q.state.data, at: q.state.dataUpdatedAt }))
      if (queries.some((q) => q.key[0] === '/auth/me')) void set('queries', { at: Date.now(), version: __APP_VERSION__, queries } satisfies Saved, store).catch(() => {})
    }, 1500)
  })
}

/** Nach einem Anzeigefehler: Daten, die gerade keine Ansicht nutzt, neu vom Server holen statt aus dem Zwischenspeicher. */
export const refetchUnused = () => queryClient.removeQueries({ type: 'inactive', predicate: (q) => q.queryKey[0] !== ME[0] })

/** Verwirft den gespeicherten Stand. Die Warteschlange der Einkaufsliste bleibt erhalten. */
export async function forgetCache() {
  clearTimeout(timer)
  await del('queries', store).catch(() => {})
}

export async function forgetEverything() {
  clearTimeout(timer)
  queryClient.clear()
  await clear(store).catch(() => {})
  if ('caches' in window) for (const name of await caches.keys()) if (name.startsWith('inventra-')) await caches.delete(name)
}

// --- Warteschlange ---------------------------------------------------------------------------------

interface Pending { key: string; method: 'post' | 'patch' | 'delete'; path: string; body?: unknown }
let queue: Pending[] = []
let flushing = false
const listeners = new Set<() => void>()
const emit = () => {
  listeners.forEach((f) => f())
  void set('outbox', queue, store).catch(() => {})
}

export async function loadOutbox() {
  queue = (await get<Pending[]>('outbox', store).catch(() => undefined)) ?? []
  if (queue.length) {
    emit()
    void flush()
  }
}

/** Sendet sofort. Ohne Verbindung wird die Änderung eingereiht und `false` geliefert. */
export async function sendOrQueue(change: Omit<Pending, 'key'>): Promise<boolean> {
  const entry = { ...change, key: crypto.randomUUID() }
  if (queue.length === 0) {
    try {
      await perform(entry)
      return true
    } catch (error) {
      if (!(error instanceof ApiError && error.offline)) throw error
    }
  }
  queue = [...queue, entry]
  emit()
  return false
}
const perform = (p: Pending) => (p.method === 'delete' ? api.del(p.path, p.key) : p.method === 'post' ? api.post(p.path, p.body, p.key) : api.patch(p.path, p.body, p.key))

export async function flush() {
  if (flushing || !queue.length) return
  flushing = true
  try {
    while (queue.length) {
      const next = queue[0]!
      try {
        await perform(next)
      } catch (error) {
        if (error instanceof ApiError && (error.offline || error.status >= 500 || error.status === 401 || error.status === 429)) return
        if (!(error instanceof ApiError && error.status === 404)) showError(error)
      }
      queue = queue.slice(1)
      emit()
    }
  } finally {
    flushing = false
  }
}
export const forgetOutbox = () => {
  queue = []
  void del('outbox', store).catch(() => {})
}

const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => listeners.delete(f)
}
export const usePending = () => useSyncExternalStore(subscribe, () => queue.length)

const netListen = (f: () => void) => {
  addEventListener('online', f)
  addEventListener('offline', f)
  return () => {
    removeEventListener('online', f)
    removeEventListener('offline', f)
  }
}
export const useOnline = () => useSyncExternalStore(netListen, () => navigator.onLine)
