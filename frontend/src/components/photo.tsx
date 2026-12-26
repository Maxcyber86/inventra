import { Camera, ScanSearch, TriangleAlert } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { api, crop } from '@/lib/api'
import { useAction, useAi } from '@/lib/data'
import { day } from '@/lib/format'
import type { DateReading, Day } from '@/lib/types'
import { Badge, Button, Note } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { PhotoButton } from './domain'

const KIND = { best_before: 'MHD', use_by: 'Verbrauchsdatum', production: 'Herstellungsdatum', frozen: 'Eingefroren am', unknown: 'Art unklar' }

/** Anteile des Bildes von 0 bis 1 */
type Area = { x: number; y: number; w: number; h: number }

function PhotoArea({ url, area, setArea }: { url: string; area: Area | null; setArea: (a: Area | null) => void }) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const at = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const finish = () => {
    start.current = null
    // Ein Tippen ist kein Ausschnitt
    if (area && (area.w < 0.05 || area.h < 0.03)) setArea(null)
  }
  return (
    <div className="flex justify-center rounded-field bg-sunken">
      <div data-vaul-no-drag className="relative cursor-crosshair touch-none overflow-hidden select-none" onPointerUp={finish} onPointerCancel={finish}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = at(e); setArea(null) }}
        onPointerMove={(e) => { const s = start.current, p = at(e); if (s) setArea({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }) }}>
        <img src={url} alt="Aufgenommenes Foto der Verpackung" draggable={false} className="block max-h-60 max-w-full" />
        {area && <i aria-hidden className="pointer-events-none absolute rounded-sm border-2 border-white shadow-[0_0_0_999px_rgb(0_0_0/0.45)]" style={{ left: `${area.x * 100}%`, top: `${area.y * 100}%`, width: `${area.w * 100}%`, height: `${area.h * 100}%` }} />}
      </div>
    </div>
  )
}

/** Liest ein Datum vom Foto. Übernommen wird nur, was der Mensch bestätigt. */
export function DateScanButton({ onDate }: { onDate: (date: Day, kind: 'best_before' | 'use_by' | 'unknown', lot: string | null) => void }) {
  const ai = useAi()
  const [result, setResult] = useState<{ url: string; file: Blob; dates: DateReading[] } | null>(null)
  const [area, setArea] = useState<Area | null>(null)
  const { busy, run } = useAction()
  if (!ai.ready) return null
  const close = () => {
    if (result) URL.revokeObjectURL(result.url)
    setResult(null)
    setArea(null)
  }
  const read = (file: Blob, part?: Area) => run(async () => {
    const { dates } = await api.upload<{ dates: DateReading[] }>('/ai/date', part ? await crop(file, part) : file)
    setResult((old) => ({ url: old?.url ?? URL.createObjectURL(file), file, dates }))
  })
  const usable = result?.dates.filter((d) => d.date && d.kind !== 'production' && d.kind !== 'frozen') ?? []
  return (
    <>
      <PhotoButton capture icon={Camera} busy={busy} aria-label="Datum fotografieren" title="Datum fotografieren" className="w-11 px-0"
        onPhoto={(file) => void read(file)}>{null}</PhotoButton>
      {result && (
        <Modal open onClose={close} title="Datum prüfen" description="Vergleiche den Vorschlag mit der Packung.">
          <PhotoArea url={result.url} area={area} setArea={setArea} />
          <div className="mt-2 mb-4 flex min-h-11 items-center justify-between gap-3">
            <p className="text-sm text-muted">{area ? 'Nur dieser Ausschnitt wird gelesen.' : 'Nicht richtig erkannt? Ziehe auf dem Foto einen Rahmen um das Datum.'}</p>
            {area && <Button icon={ScanSearch} busy={busy} className="shrink-0" onClick={() => void read(result.file, area)}>Ausschnitt lesen</Button>}
          </div>
          <div className="space-y-2.5">
            {usable.map((d, i) => (
              <div key={i} className="rounded-field border border-line p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div><p className="num text-xl font-bold">{day(d.date)}</p><p className="text-sm text-muted">{KIND[d.kind]}, gelesen als „{d.raw_text}“{d.lot_number && `, Charge ${d.lot_number}`}</p></div>
                  <Button variant="primary" onClick={() => { onDate(d.date!, d.kind as 'best_before', d.lot_number); close() }}>Übernehmen</Button>
                </div>
                {(d.confidence !== 'high' || d.warnings.length > 0) && <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm text-soon">{d.confidence !== 'high' && <Badge tone="soon" icon={TriangleAlert}>Unsicher</Badge>}{d.warnings.join(' ')}</div>}
              </div>
            ))}
            {!usable.length && <Note tone="soon" icon={TriangleAlert} title="Kein Datum sicher lesbar">Markiere den Aufdruck auf dem Foto, fotografiere ihn näher und ohne Spiegelung, oder trage das Datum von Hand ein.</Note>}
          </div>
        </Modal>
      )}
    </>
  )
}
