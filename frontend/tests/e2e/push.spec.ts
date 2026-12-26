import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'allow' })

/** Steht für iOS: Die Abfrage erscheint nur, wenn sie noch im Tippen angefordert wird. */
function device(answer: string) {
  let subscription: object | null = null
  let tapping = false
  Object.defineProperty(navigator, 'standalone', { get: () => true })
  addEventListener('click', () => { tapping = true; queueMicrotask(() => setTimeout(() => { tapping = false })) }, true)
  Object.defineProperty(Notification, 'permission', { get: () => (window as unknown as { answer?: string }).answer ?? 'default' })
  Notification.requestPermission = () => {
    if (!tapping) return Promise.resolve('default')
    ;(window as unknown as { answer: string }).answer = answer
    return Promise.resolve(answer as NotificationPermission)
  }
  PushManager.prototype.getSubscription = () => Promise.resolve(subscription as PushSubscription | null)
  PushManager.prototype.subscribe = () => {
    const made = { endpoint: `https://web.push.apple.com/${crypto.randomUUID()}`, unsubscribe: () => { subscription = null; return Promise.resolve(true) } }
    subscription = { ...made, toJSON: () => ({ endpoint: made.endpoint, keys: { p256dh: 'a', auth: 'b' } }) }
    return Promise.resolve(subscription as PushSubscription)
  }
}

test('Einschalten fragt im Tippen, meldet das Gerät an und prüft die Zustellung', async ({ page }) => {
  await page.addInitScript(device, 'granted')
  await page.route('**/api/v1/push/test', (r) => r.fulfill({ json: { devices: 1, sent: 1, problem: null } }))
  await page.goto('/einstellungen/mitteilungen')
  const subscribed = page.waitForResponse((r) => r.url().endsWith('/push/subscriptions') && r.status() === 201)
  await page.getByRole('button', { name: 'Mitteilungen einschalten' }).click()
  await subscribed
  await expect(page.getByText('Testmitteilung gesendet')).toBeVisible()
  await expect(page.getByText('Mitteilungen sind eingeschaltet')).toBeVisible()
  await page.unroute('**/api/v1/push/test')
  await page.route('**/api/v1/push/test', (r) => r.fulfill({ json: { devices: 1, sent: 0, problem: 'Der Push-Dienst hat abgelehnt.' } }))
  await page.getByRole('button', { name: 'Testen' }).click()
  await expect(page.getByText('Der Push-Dienst hat abgelehnt.')).toBeVisible()
  await page.getByRole('button', { name: 'Ausschalten' }).click()
  await expect(page.getByRole('button', { name: 'Mitteilungen einschalten' })).toBeVisible()
})

test('Abgelehnte Erlaubnis zeigt den Weg in die Systemeinstellungen', async ({ page }) => {
  await page.addInitScript(device, 'denied')
  await page.goto('/einstellungen/mitteilungen')
  await page.getByRole('button', { name: 'Mitteilungen einschalten' }).click()
  await expect(page.getByText('Für Inventra gesperrt')).toBeVisible()
})

test('Mitteilungen einzeln und gesammelt löschen', async ({ page }) => {
  // Der Testserver führt keine Automatisierungen aus, deshalb liefert hier der Test die Liste
  let items = ['Milch', 'Hackfleisch', 'Butter'].map((title, i) => ({ id: `00000000-0000-7000-8000-00000000000${i}`, kind: 'expiry', title, body: 'Läuft morgen ab.', link: '', created_at: new Date().toISOString(), read: i > 0 }))
  await page.route('**/api/v1/notifications?*', (r) => r.fulfill({ json: { unread: items.filter((n) => !n.read).length, approvals: 0, items } }))
  await page.route('**/api/v1/notifications/delete', async (r) => {
    const { ids } = r.request().postDataJSON() as { ids: string[] | null }
    items = ids ? items.filter((n) => !ids.includes(n.id)) : []
    await r.fulfill({ json: { deleted: 1 } })
  })
  await page.goto('/mitteilungen')
  const rows = page.getByRole('button', { name: /“ löschen$/ })
  await expect(rows.first()).toBeVisible()
  const before = await rows.count()
  await rows.first().click()
  await expect(rows).toHaveCount(before - 1)
  await page.getByRole('button', { name: 'Alle löschen' }).click()
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: 'Alle löschen' }).click()
  await expect(page.getByText('Keine Mitteilungen')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Keine Mitteilungen')).toBeVisible()
})
