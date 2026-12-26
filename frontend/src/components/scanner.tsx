import { CameraOff, Flashlight, FlashlightOff, ImageUp, Keyboard, SwitchCamera, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { cn } from '@/lib/cn'
import { useSavePrefs, useSession } from '@/lib/data'
import { onWedge } from '@/lib/wedge'
import { Button, Input } from '@/ui/kit'
import { Modal } from '@/ui/modal'
import { PhotoButton } from './domain'

// Der Decoder kommt vom eigenen Server, es wird kein fremdes CDN angesprochen.
prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } })
const LIVE: ReaderOptions = { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'QRCode', 'DataMatrix', 'DataBarExp', 'DataBarExpStk', 'DataBar'], textMode: 'Plain', tryHarder: true, tryInvert: false, maxNumberOfSymbols: 1 }

let audio: AudioContext | undefined
/** iOS spielt Töne nur, wenn der Ton einmal durch eine Berührung freigeschaltet wurde. */
const unlockAudio = () => {
  audio ??= new AudioContext()
  if (audio.state === 'suspended') void audio.resume()
}
export function beep(good = true) {
  if (audio?.state !== 'running') return
  const tone = audio.createOscillator()
  const gain = audio.createGain()
  const t = audio.currentTime
  tone.frequency.value = good ? 1040 : 300
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.14, t + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + (good ? 0.11 : 0.26))
  tone.connect(gain).connect(audio.destination)
  tone.start(t)
  tone.stop(t + 0.3)
}

type Fault = 'denied' | 'missing' | 'busy' | 'insecure' | null
const FAULT: Record<Exclude<Fault, null>, [string, string]> = {
  denied: ['Kein Zugriff auf die Kamera', 'Erlaube die Kamera in den Einstellungen des Browsers für diese Seite. Bis dahin kannst du den Code eintippen oder ein Foto wählen.'],
  missing: ['Keine Kamera gefunden', 'Nutze einen Handscanner, tippe den Code ein oder wähle ein Foto.'],
  busy: ['Die Kamera ist belegt', 'Schließe andere Apps, die sie verwenden, und versuche es erneut.'],
  insecure: ['Kamera nur über HTTPS', 'Öffne Inventra über die sichere Adresse, damit der Browser die Kamera freigibt.'],
}
const hasTorch = (t: MediaStreamTrack) => Boolean((t.getCapabilities?.() as { torch?: boolean } | undefined)?.torch)

/**
 * Kamera, Handscanner und Tastatur liefern ihre Codes an dieselbe Stelle.
 * Derselbe Code zählt erst wieder, wenn er zwei Sekunden nicht im Bild war.
 */
export function Scanner({ onCode, paused, overlay, className }: { onCode: (code: string) => void; paused?: boolean; overlay?: ReactNode; className?: string }) {
  const { user } = useSession()
  const savePrefs = useSavePrefs()
  const sound = user.prefs.scan?.sound !== false
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const seen = useRef({ code: '', at: 0 })
  const [fault, setFault] = useState<Fault>(null)
  const [attempt, setAttempt] = useState(0)
  const [running, setRunning] = useState(false)
  const [torch, setTorch] = useState<boolean | null>(null)
  const [cameras, setCameras] = useState<string[]>([])
  const [camera, setCamera] = useState<string | null>(null)
  const [typing, setTyping] = useState(false)
  const [flash, setFlash] = useState(false)
  const track = useRef<MediaStreamTrack | null>(null)
  const latest = useRef({ onCode, paused, sound })
  useEffect(() => { latest.current = { onCode, paused: paused || typing, sound } })

  const accept = useCallback((code: string) => {
    if (latest.current.sound) beep()
    navigator.vibrate?.(45)
    setFlash(true)
    setTimeout(() => setFlash(false), 260)
    latest.current.onCode(code)
  }, [])

  useEffect(() => onWedge((code) => { if (!latest.current.paused) accept(code) }), [accept])
  useEffect(() => {
    addEventListener('pointerdown', unlockAudio)
    return () => removeEventListener('pointerdown', unlockAudio)
  }, [])

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) return setFault(isSecureContext ? 'missing' : 'insecure')
    let stopped = false
    let stream: MediaStream | undefined
    let timer = 0
    const tick = async () => {
      const el = video.current
      if (stopped || !el) return
      if (!latest.current.paused && !document.hidden && el.readyState >= 2 && el.videoWidth) {
        // Nur der mittlere Ausschnitt wird gelesen: schneller und ohne Codes am Bildrand.
        const c = (canvas.current ??= document.createElement('canvas'))
        const sw = el.videoWidth * 0.86
        const sh = Math.min(el.videoHeight * 0.72, sw)
        c.width = Math.min(1280, sw)
        c.height = (c.width / sw) * sh
        const g = c.getContext('2d', { willReadFrequently: true })!
        g.drawImage(el, (el.videoWidth - sw) / 2, (el.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height)
        try {
          const [hit] = await readBarcodes(g.getImageData(0, 0, c.width, c.height), LIVE)
          const now = Date.now()
          if (hit?.isValid && hit.text && !stopped && !latest.current.paused) {
            const again = hit.text === seen.current.code && now - seen.current.at < 2000
            seen.current = { code: hit.text, at: now }
            if (!again) accept(hit.text)
          }
        } catch (error) {
          console.error(error)
        }
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), 90)
    }
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(camera ? { deviceId: { exact: camera } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 } } })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        const [first] = stream.getVideoTracks()
        track.current = first!
        setTorch(hasTorch(first!) ? false : null)
        void first!.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {})
        const el = video.current!
        el.srcObject = stream
        await el.play()
        setFault(null)
        setRunning(true)
        setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId))
        void tick()
      } catch (error) {
        if (stopped) return
        const name = (error as DOMException).name
        if (name === 'AbortError') return
        setFault(name === 'NotAllowedError' ? 'denied' : name === 'NotReadableError' ? 'busy' : 'missing')
      }
    }
    void start()
    // iOS beendet die Kamera im Hintergrund; bei der Rückkehr wird sie neu gestartet.
    const wake = () => { if (!document.hidden && track.current?.readyState === 'ended') setAttempt((n) => n + 1) }
    document.addEventListener('visibilitychange', wake)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
      stream?.getTracks().forEach((t) => t.stop())
      setRunning(false)
    }
  }, [camera, attempt, accept])

  const toggleTorch = () => track.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }).then(() => setTorch(!torch)).catch(() => setTorch(null))
  const [noCode, setNoCode] = useState(false)
  const fromPhoto = async (file: Blob) => {
    const [hit] = await readBarcodes(file, { ...LIVE, tryInvert: true, tryDownscale: true }).catch(() => [])
    setNoCode(!hit?.text)
    if (hit?.text) accept(hit.text)
  }
  const tool = 'grid size-11 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65'
  return (
    <div className={cn('relative isolate overflow-hidden bg-[#0b100e] text-white', className)}>
      <video ref={video} playsInline muted aria-label="Kamerabild" className={cn('absolute inset-0 size-full object-cover transition-opacity duration-500', running && !fault ? 'opacity-100' : 'opacity-0')} />
      {fault ? (
        <div className="absolute inset-0 grid place-items-center overflow-y-auto p-6 text-center"><div className="max-w-xs"><CameraOff className="mx-auto mb-3 size-9 opacity-70" aria-hidden /><p className="text-lg font-bold">{FAULT[fault][0]}</p><p className="mt-1 text-white/75">{FAULT[fault][1]}</p>{(fault === 'denied' || fault === 'busy') && <Button className="mt-4" onClick={() => { setFault(null); setAttempt((n) => n + 1) }}>Erneut versuchen</Button>}</div></div>
      ) : (
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center pb-14">
          <div className={cn('relative aspect-[8/5] w-[min(76%,22rem)] rounded-3xl shadow-[0_0_0_100vmax_rgb(0_0_0/.42)] outline-3 -outline-offset-3 transition-[outline-color] duration-200', flash ? 'outline-[#6fe0b8]' : 'outline-white/85')} />
        </div>
      )}
      {overlay && <div className="absolute inset-x-0 top-0">{overlay}</div>}
      {noCode && <p role="alert" className="absolute inset-x-0 bottom-20 mx-auto w-fit rounded-full bg-black/70 px-4 py-2 text-sm font-semibold">Auf dem Foto ist kein Code lesbar.</p>}
      <div className="absolute inset-x-0 bottom-0 flex justify-center gap-3 p-3.5">
        <button type="button" className={tool} aria-label="Code eintippen" title="Code eintippen" onClick={() => setTyping(true)}><Keyboard className="size-5" aria-hidden /></button>
        <PhotoButton variant="plain" className={cn(tool, 'h-11 px-0 hover:bg-black/65')} icon={ImageUp} aria-label="Foto mit Code wählen" title="Foto mit Code wählen" onPhoto={(_, original) => void fromPhoto(original)}>{null}</PhotoButton>
        {torch !== null && <button type="button" className={cn(tool, torch && 'bg-white text-black hover:bg-white')} aria-label="Licht" aria-pressed={torch} onClick={() => void toggleTorch()}>{torch ? <Flashlight className="size-5" aria-hidden /> : <FlashlightOff className="size-5" aria-hidden />}</button>}
        {cameras.length > 1 && <button type="button" className={tool} aria-label="Kamera wechseln" onClick={() => setCamera((c) => cameras[(cameras.indexOf(c ?? track.current?.getSettings().deviceId ?? '') + 1) % cameras.length]!)}><SwitchCamera className="size-5" aria-hidden /></button>}
        <button type="button" className={tool} aria-label="Signalton" aria-pressed={sound} onClick={() => void savePrefs({ scan: { ...user.prefs.scan, sound: !sound } })}>{sound ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}</button>
      </div>
      <TypeCode open={typing} onClose={() => setTyping(false)} onCode={(code) => { setTyping(false); latest.current.onCode(code) }} />
    </div>
  )
}

function TypeCode({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const [code, setCode] = useState('')
  return (
    <Modal open={open} onClose={onClose} title="Code eintippen" size="sm">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { onCode(code.trim()); setCode('') } }}>
        <Input autoFocus aria-label="Barcode oder Inventarnummer" className="num h-14 text-xl" autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="4001234567890 oder LM-00000001" value={code} onChange={(e) => setCode(e.target.value)} />
        <Button type="submit" variant="primary" size="lg" className="w-full" disabled={!code.trim()}>Suchen</Button>
      </form>
    </Modal>
  )
}
