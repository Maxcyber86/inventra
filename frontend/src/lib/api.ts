/** Zugriff auf die REST-API mit Cookie-Anmeldung, einheitlichen Fehlern und Wiederholungsschutz. */

export class ApiError extends Error {
  status: number
  code: string
  field?: string
  extra: Record<string, unknown>
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.field = typeof extra.field === 'string' ? extra.field : undefined
    this.extra = extra
  }
  get offline() {
    return this.code === 'offline'
  }
}

export const BASE = '/api/v1'
type Params = Record<string, string | number | boolean | null | undefined>
let onWrite: () => void = () => {}
let onUnauthorized: () => void = () => {}
export const setHooks = (hooks: { write: () => void; unauthorized: () => void }) => {
  onWrite = hooks.write
  onUnauthorized = hooks.unauthorized
}

export function withParams(path: string, params?: Params) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  const text = query.toString()
  return text ? `${path}?${text}` : path
}

export async function raw(method: string, path: string, body?: unknown, init: { key?: string; signal?: AbortSignal } = {}) {
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    headers['X-Requested-With'] = 'inventra'
    headers['Idempotency-Key'] = init.key ?? crypto.randomUUID()
  }
  const isForm = body instanceof FormData
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  const send = () => fetch(BASE + path, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body), credentials: 'same-origin', signal: init.signal ?? null })
  let response: Response
  try {
    response = await send()
  } catch (error) {
    if (init.signal?.aborted) throw error
    // Ein Abbruch kann nach dem Buchen passiert sein. Mit demselben Schlüssel ist die Wiederholung gefahrlos.
    try {
      if (!navigator.onLine) throw error
      await new Promise((r) => setTimeout(r, 700))
      response = await send()
    } catch {
      throw new ApiError(0, 'offline', 'Keine Verbindung zum Server. Es wurde nichts gespeichert.')
    }
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}))
    if (response.status === 401 && problem.code !== 'invalid_credentials') onUnauthorized()
    const text = problem.detail || problem.title || (response.status >= 500 ? 'Der Server hat gerade ein Problem. Bitte gleich noch einmal versuchen.' : 'Das hat nicht geklappt.')
    throw new ApiError(response.status, problem.code ?? String(response.status), text, problem)
  }
  return response
}

async function json<T>(method: string, path: string, body?: unknown, init?: { key?: string; signal?: AbortSignal }): Promise<T> {
  const response = await raw(method, path, body, init)
  const result = response.status === 204 ? undefined : await response.json()
  if (method !== 'GET') onWrite()
  return result as T
}

export const api = {
  get: <T>(path: string, params?: Params, signal?: AbortSignal) => json<T>('GET', withParams(path, params), undefined, { signal }),
  post: <T = unknown>(path: string, body?: unknown, key?: string) => json<T>('POST', path, body ?? {}, { key }),
  put: <T = unknown>(path: string, body: unknown) => json<T>('PUT', path, body),
  patch: <T = unknown>(path: string, body: unknown, key?: string) => json<T>('PATCH', path, body, { key }),
  del: (path: string, key?: string) => json<void>('DELETE', path, undefined, { key }).then(() => true),
  upload: <T>(path: string, file: Blob, name = 'foto.jpg') => {
    const form = new FormData()
    form.append('file', file, file instanceof File ? file.name : name)
    return json<T>('POST', path, form)
  },
  blob: async (method: 'GET' | 'POST', path: string, body?: unknown) => (await raw(method, path, body)).blob(),
}

export const fileUrl = (id: string, thumb = false) => `${BASE}/files/${id}${thumb ? '?thumb=true' : ''}`

/** Verkleinert Fotos vor dem Hochladen. Das spart Mobilfunkdaten und beschleunigt die Erkennung. */
export async function shrink(file: File, max = 2000): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.size < 400_000) return file
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, max / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.width * scale)
    canvas.height = Math.round(image.height * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.86))
  } catch {
    return file
  }
}

/** Schneidet einen Bereich aus (Anteile von 0 bis 1) und vergrößert kleine Aufdrucke für die Erkennung. */
export async function crop(file: Blob, area: { x: number; y: number; w: number; h: number }): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const w = Math.max(1, image.width * area.w), h = Math.max(1, image.height * area.h)
  const scale = Math.min(3, Math.max(1, 1200 / Math.max(w, h)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const g = canvas.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(image, image.width * area.x, image.height * area.y, w, h, 0, 0, canvas.width, canvas.height)
  image.close()
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Ausschnitt nicht lesbar'))), 'image/jpeg', 0.92))
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
