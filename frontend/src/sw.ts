/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core'
import { ExpirationPlugin } from 'workbox-expiration'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] }

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
clientsClaim()

registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }))
// Nur Vorschaubilder: Dateien ändern sich nie unter derselben Kennung. Beim Abmelden wird der Speicher geleert.
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.pathname.startsWith('/api/v1/files/') && url.searchParams.get('thumb') === 'true',
  new CacheFirst({ cacheName: 'inventra-bilder', plugins: [new ExpirationPlugin({ maxEntries: 600, maxAgeSeconds: 30 * 86400, purgeOnQuotaError: true })] }),
)

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

self.addEventListener('push', (event) => {
  const data = (event.data?.json() ?? {}) as { title?: string; body?: string; link?: string; tag?: string }
  event.waitUntil(self.registration.showNotification(data.title ?? 'Inventra', { body: data.body ?? '', icon: '/icons/icon-192.png', badge: '/icons/badge.png', tag: data.tag, data: { link: data.link || '/' }, lang: 'de' }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // Nur Ziele innerhalb der App öffnen
  const target = new URL(String(event.notification.data?.link ?? '/'), self.location.origin)
  const url = target.origin === self.location.origin ? target.href : self.location.origin
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows[0]
      if (open) {
        await open.focus()
        open.postMessage({ type: 'NAVIGATE', path: new URL(url).pathname + new URL(url).search })
        return
      }
      await self.clients.openWindow(url)
    })(),
  )
})
