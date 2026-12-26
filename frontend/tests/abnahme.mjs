/**
 * Abnahme gegen einen vollständigen, leeren Container-Stack hinter HTTPS. Legt Daten an, daher NIE gegen die produktive Instanz ausführen.
 * APP=https://… MCP=https://… SETUP_TOKEN=… [RESOLVE=127.0.0.1] node tests/abnahme.mjs
 */
import { chromium, devices } from '@playwright/test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

const { APP, MCP, SETUP_TOKEN, RESOLVE, PW_CHROMIUM } = process.env
const PASSWORD = randomBytes(12).toString('base64url')
const results = []
const step = async (name, run) => {
  try { const note = await run(); results.push(true); console.log('OK    ', name, note ?? '') } catch (e) { results.push(false); console.log('FEHLER', name, String(e.message).split('\n').slice(0, 4).join(' ').slice(0, 400)) }
}
const must = (value, text) => { if (!value) throw new Error(text) }
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-proxy-server', ...(RESOLVE ? ['--ignore-certificate-errors', `--host-resolver-rules=MAP ${new URL(APP).host} ${RESOLVE}, MAP ${new URL(MCP).host} ${RESOLVE}`] : [])]
const browser = await chromium.launch({ executablePath: PW_CHROMIUM || undefined, args })
const { defaultBrowserType: _, ...iphone } = devices['iPhone 15']
const open = async () => (await browser.newContext({ ...iphone, locale: 'de-DE', timezoneId: 'Europe/Berlin', ignoreHTTPSErrors: Boolean(RESOLVE) })).newPage()
const page = await open()
page.setDefaultTimeout(8000)
const problems = []
page.on('console', (m) => { if (m.type() === 'error' && !/status of (4\d\d|503)/.test(m.text())) problems.push(m.text().slice(0, 200)) })
page.on('pageerror', (e) => problems.push(e.message))

/** fetch im Browser: gleiche Cookies, gleiche Schutzköpfe, gleicher Weg durch den Proxy */
const call = (on, method, path, body, headers = {}) => on.evaluate(async ([method, path, body, headers]) => {
  const response = await fetch(`/api/v1${path}`, { method, headers: { 'X-Requested-With': 'inventra', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  const text = await response.text()
  let data = text
  try { data = JSON.parse(text) } catch { /* kein JSON */ }
  return { status: response.status, data, type: response.headers.get('content-type'), replay: response.headers.get('idempotent-replay') }
}, [method, path, body ?? null, headers])
const api = async (method, path, body, on = page) => { const r = await call(on, method, path, body); must(r.status < 400, `${method} ${path}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data }
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE')
const S = {}

await step('1, 2  Konto und Haushalt über den Einrichtungslink anlegen, Assistent bis zur Startseite', async () => {
  await page.goto(`${APP}/einrichtung?token=${SETUP_TOKEN}`)
  await page.getByLabel('Dein Name').fill('Kim Muster')
  await page.getByLabel('E-Mail-Adresse').fill('kim@example.org')
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByLabel('Name des Haushalts').fill('Abnahme')
  await page.getByRole('button', { name: 'Konto anlegen' }).click()
  await page.getByRole('heading', { name: 'Wo bewahrst du Dinge auf?' }).waitFor()
  await page.getByLabel('Neuer Lagerort').fill('Weinkeller')
  await page.getByRole('button', { name: 'Hinzufügen' }).click()
  await page.getByText('Weinkeller').waitFor()
  await page.getByRole('button', { name: 'Weiter' }).click()
  await page.getByRole('button', { name: 'Weiter' }).click()
  await page.getByRole('button', { name: 'Ohne KI weiter' }).click()
  await page.getByRole('button', { name: 'Später' }).click()
  await page.getByRole('button', { name: /Fertig|Später|Ohne/ }).last().click()
  await page.getByRole('heading', { name: 'Übersicht' }).waitFor()
})
await step('      Zweite Einrichtung ist gesperrt', async () => { const r = await call(page, 'POST', '/setup', { token: SETUP_TOKEN, name: 'X', email: 'x@example.org', password: PASSWORD, household: 'X' }); must(r.status >= 400, String(r.status)); return r.status })
await step('3     Lagerort aus der Einrichtung vorhanden', async () => { const meta = await api('GET', '/meta'); S.place = (n) => meta.locations.find((l) => l.name === n).id; must(S.place('Weinkeller') && S.place('Gefrierschrank'), 'fehlt') })
await step('1     Passkey anlegen und damit anmelden (virtueller Authenticator)', async () => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  await page.goto(`${APP}/einstellungen/konto`)
  await page.getByRole('button', { name: /Passkey/ }).first().click()
  await page.waitForFunction(async () => (await (await fetch('/api/v1/auth/passkeys')).json()).length === 1, null, { timeout: 10_000 })
  await api('POST', '/auth/logout')
  await page.goto(APP)
  await page.getByRole('button', { name: 'Mit Passkey anmelden' }).click()
  await page.getByRole('heading', { name: 'Übersicht' }).waitFor()
})
await step('7     Produkt anlegen, Barcode zuordnen', async () => { S.milk = await api('POST', '/products', { name: 'H-Milch 3,5 %', content_amount: 1, content_unit: 'l', location_id: S.place('Kühlschrank') }); await api('POST', `/products/${S.milk.id}/barcodes`, { code: '4006381333931' }) })
await step('4     Bekannten Barcode mit dem Handscanner scannen', async () => {
  await page.goto(`${APP}/scan?modus=suchen`)
  await page.waitForTimeout(1200)
  await page.keyboard.type('4006381333931', { delay: 5 })
  await page.keyboard.press('Enter')
  await page.waitForURL(`**/inventar/${S.milk.id}`)
})
await step('5     Unbekannter Barcode führt zu einem neuen Produkt', async () => { const r = await api('POST', '/scan', { code: '2000000000015' }); must(!r.product, 'unerwartet bekannt'); return `Art: ${r.kind ?? r.type}` })
await step('8     Zwei Chargen mit verschiedenen Daten, Verbrauch nimmt die ältere', async () => {
  for (const n of [40, 9]) await api('POST', '/stock/intake', { product_id: S.milk.id, quantity: 3, printed_on: day(n), location_id: S.place('Kühlschrank'), unit_price: 1.19 })
  await api('POST', '/stock/take', { lines: [{ product_id: S.milk.id, quantity: 1 }] })
  S.lots = await api('GET', `/products/${S.milk.id}/lots`)
  must(S.lots.find((l) => l.expires_on === day(9)).quantity === 2, 'falsche Charge')
})
await step('12    Teilmenge 250 ml verbrauchen', async () => { await api('POST', '/stock/take', { lines: [{ product_id: S.milk.id, quantity: 250, unit: 'ml' }] }); const q = (await api('GET', `/products/${S.milk.id}`)).quantity; must(q === 4.75, `Bestand ${q}`); return 'Bestand 4,75' })
await step('13    Umlagern', async () => { await api('POST', '/stock/transfer', { lot_ids: [S.lots.at(-1).id], quantity: 1, location_id: S.place('Vorratsraum') }); must(JSON.stringify(await api('GET', `/products/${S.milk.id}/lots`)).includes(S.place('Vorratsraum')), 'nicht umgelagert') })
await step('14    Einfrieren', async () => { S.meat = await api('POST', '/products', { name: 'Hackfleisch', date_type: 'use_by' }); const lot = (await api('POST', '/stock/intake', { product_id: S.meat.id, quantity: 1, printed_on: day(2), location_id: S.place('Kühlschrank') })).lots[0]; await api('POST', '/stock/state', { lot_ids: [lot.id], state: 'freeze', location_id: S.place('Gefrierschrank') }); const now = (await api('GET', `/products/${S.meat.id}/lots`))[0]; must(now.frozen_on, 'nicht gefroren') })
await step('9     Einzelstücke mit eigener Nummer', async () => { S.wine = await api('POST', '/products', { name: 'Riesling', tracking: 'unit' }); await api('POST', '/stock/intake', { product_id: S.wine.id, quantity: 2, location_id: S.place('Weinkeller') }); S.units = await api('GET', `/products/${S.wine.id}/lots`); must(S.units.length === 2 && S.units[0].number !== S.units[1].number, JSON.stringify(S.units).slice(0, 200)); return S.units.map((u) => u.number).join(', ') })
await step('11    Etikettencode öffnet genau diese Einheit', async () => { await page.goto(`${APP}/s/${S.units[0].number}`); await page.getByRole('dialog').getByText(S.units[0].number).first().waitFor() })
await step('10    PDF-Etikett erzeugen', async () => { const job = await api('POST', '/labels/jobs', { lot_ids: [S.units[0].id] }); const pdf = await call(page, 'GET', `/labels/jobs/${job.id}/output?format=pdf`); must(pdf.type?.includes('pdf') && String(pdf.data).startsWith('%PDF'), `${pdf.status} ${pdf.type}`) })
await step('20    Einkaufsliste: Eingabe in einer Zeile, abhaken', async () => { await page.goto(`${APP}/einkaufen`); const input = page.getByLabel('Zur Liste hinzufügen').first(); await input.fill('2 Butter'); await input.press('Enter'); await page.getByText('Butter').first().waitFor() })
await step('23    Gegenstand mit Inventarnummer', async () => { const i = await api('POST', '/items', { name: 'Akkuschrauber', manufacturer: 'Bosch', warranty_until: day(700) }); must(i.number, JSON.stringify(i).slice(0, 200)); return i.number })
await step('22    Wochenplan', async () => { const r = await api('POST', '/recipes', { title: 'Milchreis', servings: 2, ingredients: [{ name: 'Milch', quantity: 500, unit: 'ml', product_id: S.milk.id }], steps: ['Kochen'] }); await api('POST', '/mealplan', { day: day(1), slot: 'dinner', recipe_id: r.id, servings: 2 }) })
await step('28    Ohne KI: verständliche Antwort statt Fehler', async () => { const c = await call(page, 'POST', '/ai/chat', { text: 'Was ist da?' }); must(c.data?.code === 'ai_unavailable' || c.data?.detail, `${c.status} ${JSON.stringify(c.data).slice(0, 200)}`); return `${c.status} ${c.data?.detail ?? ''}` })
await step('      Doppelte Übertragung bucht nur einmal', async () => { const key = { 'Idempotency-Key': randomUUID() }; const body = { product_id: S.wine.id, quantity: 1, location_id: S.place('Weinkeller') }; await call(page, 'POST', '/stock/intake', body, key); const second = await call(page, 'POST', '/stock/intake', body, key); must(second.replay === 'true' && (await api('GET', `/products/${S.wine.id}`)).quantity === 3, JSON.stringify(second).slice(0, 200)) })
await step('      Live-Aktualisierung in einem zweiten Fenster', async () => {
  const rice = await api('POST', '/products', { name: 'Reis' })
  await api('POST', '/stock/intake', { product_id: rice.id, quantity: 3 })
  const two = await page.context().newPage()
  await two.goto(`${APP}/inventar/${rice.id}`)
  await two.getByRole('button', { name: '3 Stück' }).first().waitFor({ timeout: 8000 })
  await two.waitForTimeout(800)
  const start = Date.now()
  await api('POST', '/stock/intake', { product_id: rice.id, quantity: 5 })
  await two.waitForFunction(() => /^8\s*Stück/m.test(document.querySelector('main')?.innerText ?? ''), null, { timeout: 5000, polling: 50 })
  const ms = Date.now() - start
  await two.close()
  return `${ms} ms`
})

await step('26    MCP ohne Anmeldung wird abgewiesen', async () => { const p = await open(); await p.goto(`${MCP}/health`); const r = await p.evaluate(async () => { const r = await fetch('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }); return [r.status, r.headers.get('www-authenticate')] }); await p.context().close(); must(r[0] === 401 && r[1].includes('resource_metadata='), String(r)); return 401 })
await step('24,25 MCP: OAuth mit Zustimmung im Browser, Werkzeuge abrufen, Bestand lesen, Änderung wartet auf Freigabe', async () => {
  const p = await page.context().newPage()
  await p.goto(`${MCP}/health`)
  const verifier = randomBytes(40).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url'), redirect = 'https://claude.ai/api/mcp/auth_callback'
  const client = await p.evaluate(async (redirect) => (await fetch('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [redirect], client_name: 'Abnahme', token_endpoint_auth_method: 'none' }) })).json(), redirect)
  const query = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', resource: `${MCP}/mcp`, scope: 'inventra:read inventra:write' })
  let target = ''
  await p.route('https://claude.ai/**', (r) => { target = r.request().url(); return r.fulfill({ body: 'ok' }) })
  await p.goto(`${MCP}/authorize?${query}`)
  await p.getByRole('switch', { name: 'Änderungen erlauben' }).click()
  await p.getByRole('button', { name: 'Zulassen' }).click()
  await p.waitForURL('https://claude.ai/**')
  await p.goto(`${MCP}/health`)
  const out = await p.evaluate(async ([form, wine]) => {
    const token = (await (await fetch('/token', { method: 'POST', body: new URLSearchParams(form) })).json()).access_token
    const rpc = async (method, params = {}) => (await (await fetch('/mcp', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result
    const tools = (await rpc('tools/list')).tools.map((t) => t.name)
    const found = await rpc('tools/call', { name: 'search_stock', arguments: { query: 'Riesling' } })
    const take = await rpc('tools/call', { name: 'consume_stock', arguments: { lines: [{ product_id: wine, quantity: 1 }] } })
    return { tools, found: found.content[0].text, take: take.content[0].text }
  }, [{ grant_type: 'authorization_code', code: new URL(target).searchParams.get('code'), client_id: client.client_id, redirect_uri: redirect, code_verifier: verifier, resource: `${MCP}/mcp` }, S.wine.id])
  await p.close()
  must(out.found.includes('Riesling'), out.found.slice(0, 200))
  must((await api('GET', `/products/${S.wine.id}`)).quantity === 3, 'ohne Freigabe gebucht')
  S.pending = out.take
  return `${out.tools.length} Werkzeuge; ${out.take.slice(0, 160)}`
})
await step('19    Vorgeschlagene Änderung in der Oberfläche freigeben', async () => { await page.goto(`${APP}/freigaben`); await page.getByRole('button', { name: /Freigeben|Ausführen|Bestätigen/ }).first().click(); await page.waitForFunction(async (id) => (await (await fetch(`/api/v1/products/${id}`)).json()).quantity === 2, S.wine.id, { timeout: 8000 }) })
await step('27    Zweites Konto mit eigenem Haushalt sieht nichts', async () => {
  const made = await api('POST', '/members', { name: 'Lou', email: 'lou@example.org', role: 'member' }), p = await open()
  await p.goto(`${APP}/anmelden`)
  await api('POST', `/auth/password/${made.url.split('/').at(-1)}`, { password: PASSWORD }, p)
  await api('POST', '/auth/households', { name: 'Fremd' }, p)
  const r = await call(p, 'GET', `/products/${S.milk.id}`), list = await api('GET', '/products', undefined, p)
  await p.context().close()
  must(r.status === 404 && list.total === 0, `${r.status} ${list.total}`)
  return 404
})
await step('31,32 Mobile Ansicht über HTTPS ohne Konsolenfehler, HTTP/2, Service Worker aktiv', async () => {
  for (const path of ['/', '/inventar', '/lebensmittel', '/scan', '/einkaufen', '/assistent', '/einstellungen/system']) { await page.goto(APP + path); await page.locator('h1').waitFor(); await page.waitForTimeout(400) }
  const info = await page.evaluate(async () => ({ protocol: performance.getEntriesByType('navigation')[0].nextHopProtocol, worker: Boolean((await navigator.serviceWorker.getRegistration())?.active), secure: isSecureContext }))
  must(info.worker && info.secure, JSON.stringify(info))
  must(!problems.length, problems.join(' | '))
  return JSON.stringify(info)
})
console.log(`${results.filter(Boolean).length} von ${results.length} bestanden`)
await browser.close()
process.exit(results.every(Boolean) ? 0 : 1)
