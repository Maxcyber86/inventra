import { useEffect } from 'react'
import { BASE } from './api'
import { refreshTopics } from './data'
import { flush } from './offline'

/** Hält alle Geräte eines Haushalts über Server-Sent Events auf demselben Stand. */
export function useLive(active: boolean) {
  useEffect(() => {
    if (!active) return
    let source: EventSource | undefined
    let lostAt = 0
    const open = () => {
      if (source || document.hidden) return
      source = new EventSource(`${BASE}/events`)
      source.onopen = () => {
        if (lostAt && Date.now() - lostAt > 4000) refreshTopics(['*'])
        lostAt = 0
        void flush()
      }
      source.onmessage = (event) => {
        try {
          refreshTopics(JSON.parse(event.data) as string[])
        } catch {
          refreshTopics(['*'])
        }
      }
      source.onerror = () => {
        lostAt ||= Date.now()
        if (source?.readyState === EventSource.CLOSED) {
          source = undefined
          setTimeout(open, 8000)
        }
      }
    }
    const close = () => {
      source?.close()
      source = undefined
      lostAt ||= Date.now()
    }
    // Im Hintergrund trennt iOS die Verbindung ohnehin; sauberes Schließen spart Akku
    const visibility = () => (document.hidden ? close() : open())
    const online = () => void flush()
    open()
    document.addEventListener('visibilitychange', visibility)
    addEventListener('online', online)
    return () => {
      close()
      document.removeEventListener('visibilitychange', visibility)
      removeEventListener('online', online)
    }
  }, [active])
}
