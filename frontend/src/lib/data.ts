import { QueryClient, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, ApiError, withParams } from './api'
import type { HouseholdFull, Me, Meta, ModuleKey, Operation } from './types'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 1000 * 60 * 60 * 24 * 7,
      retry: (count, error) => count < 2 && (!(error instanceof ApiError) || error.status >= 500 || error.offline),
      networkMode: 'offlineFirst',
      refetchOnWindowFocus: true,
    },
    mutations: { networkMode: 'always' },
  },
})

export type Topic = 'stock' | 'products' | 'dashboard' | 'shopping' | 'recipes' | 'mealplan' | 'items' | 'labels' | 'printjobs' | 'receipts' | 'purchases' | 'automations' | 'notifications' | 'approvals' | 'settings' | 'me' | 'ai' | 'nutrition'
type Params = Record<string, string | number | boolean | null | undefined>

/** Jede Abfrage nennt ihre Themen. Live-Ereignisse und eigene Änderungen aktualisieren genau diese. */
export function useApi<T>(path: string | null, topics: Topic[], params?: Params, options: Partial<UseQueryOptions<T, ApiError>> = {}) {
  return useQuery<T, ApiError>({
    queryKey: [withParams(path ?? '', params)],
    queryFn: ({ signal }) => api.get<T>(path!, params, signal),
    enabled: path !== null,
    meta: { topics },
    ...options,
  })
}

export function refreshTopics(topics: string[]) {
  const all = topics.includes('*')
  void queryClient.invalidateQueries({ predicate: (q) => all || ((q.meta?.topics as string[] | undefined) ?? []).some((t) => topics.includes(t)) })
}

export const ME = ['/auth/me']
/** `null` heißt abgemeldet. Als Ergebnis statt als Fehler, damit eine erneute Prüfung die Anmeldemaske nicht abräumt. */
export const useMe = () => useQuery<Me | null, ApiError>({ queryKey: ME, queryFn: () => api.get<Me>('/auth/me').catch((e: ApiError) => { if (e.status === 401) return null; throw e }), staleTime: 60_000, retry: 1, meta: { topics: ['me', 'settings'] } })
/** Nach der Anmeldung: fremde Daten verwerfen, die beobachtete Sitzung aber behalten, sonst bemerkt die App den Wechsel nicht. */
export function enter(me: Me) {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== ME[0] })
  setMe(me)
}
export const setMe = (me: Me | null) => queryClient.setQueryData(ME, me)

export function useSession() {
  const { data } = useMe()
  const me = data as Me
  return {
    me,
    user: me.user,
    household: me.household!,
    role: me.role,
    canWrite: me.role === 'admin' || me.role === 'member',
    isAdmin: me.role === 'admin',
    on: (key: ModuleKey) => me.household?.modules[key] !== false,
  }
}
export const useMeta = () => useApi<Meta>('/meta', ['settings'], undefined, { staleTime: 300_000 })
export const useHousehold = () => useApi<HouseholdFull>('/household', ['settings', 'ai'], undefined, { staleTime: 60_000 })
export const useAi = () => {
  const { on } = useSession()
  const { data } = useHousehold()
  const enabled = data?.settings.ai_enabled !== false
  return { ready: Boolean(data?.ai.configured && enabled), configured: Boolean(data?.ai.configured), module: on('assistant') && enabled }
}

export function showError(error: unknown) {
  const e = error instanceof ApiError ? error : new ApiError(0, 'unknown', 'Das hat nicht geklappt. Bitte noch einmal versuchen.')
  if (!(error instanceof ApiError)) console.error(error)
  toast.error(e.message, { id: e.message })
}

/** Führt eine Änderung genau einmal aus, zeigt Erfolg oder Fehler und bietet bei Buchungen „Rückgängig“ an. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const run = useCallback(async <T,>(work: () => Promise<T>, done?: string | ((result: T) => string | undefined), handle?: (error: ApiError) => boolean): Promise<T | undefined> => {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    try {
      const result = await work()
      const text = typeof done === 'function' ? done(result) : done
      const operation = (result as Operation | undefined)?.operation_id
      if (text) toast.success(text, operation ? { action: { label: 'Rückgängig', onClick: () => void undo(operation) }, duration: 7000 } : undefined)
      return result ?? (true as T)
    } catch (error) {
      if (!(error instanceof ApiError && handle?.(error))) showError(error)
      return undefined
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])
  return { busy, run }
}

export async function undo(operationId: string) {
  try {
    await api.post(`/stock/operations/${operationId}/reverse`)
    toast.success('Rückgängig gemacht')
  } catch (error) {
    showError(error)
  }
}

export function useSavePrefs() {
  const client = useQueryClient()
  return async (prefs: Partial<Me['user']['prefs']>) => {
    const before = client.getQueryData<Me>(ME)
    if (before) client.setQueryData(ME, { ...before, user: { ...before.user, prefs: { ...before.user.prefs, ...prefs } } })
    try {
      setMe(await api.patch<Me>('/auth/me', { prefs }))
    } catch (error) {
      client.setQueryData(ME, before)
      showError(error)
    }
  }
}
