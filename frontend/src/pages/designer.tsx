import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Barcode, Bold, Copy, ImageIcon, Minus, QrCode, Redo2, Save, Trash2, Type, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAction, useApi, useSession } from '@/lib/data'
import type { LabelElement, LabelTemplate } from '@/lib/types'
import { Button, Card, Field, IconButton, Input, LoadError, Note, NumberInput, Rows, Select, SwitchRow } from '@/ui/kit'
import { useConfirm } from '@/ui/modal'
import { useLabelPreview } from '@/components/label-sheet'
import { Page } from '@/components/shell'

type Draft = Omit<LabelTemplate, 'id'>
const SIZES: [string, number, number][] = [['40 × 30', 40, 30], ['50 × 30', 50, 30], ['60 × 40', 60, 40], ['62 × 29', 62, 29], ['70 × 37 (A4-Bogen)', 70, 37], ['89 × 36', 89, 36], ['100 × 50', 100, 50]]
const SHEET = { cols: 3, rows: 8, margin_x: 0, margin_y: 0.5, gap_x: 0, gap_y: 0 }
const fresh: Draft = { name: '', width_mm: 50, height_mm: 30, sheet: null, is_default: false, elements: [{ type: 'text', field: 'name', x: 2, y: 2, w: 46, h: 8, size: 3.6, bold: true, lines: 2 }, { type: 'qr', field: 'code', x: 33, y: 13, w: 15, h: 15 }, { type: 'text', field: 'date_line', x: 2, y: 12, w: 30, h: 4.4, size: 3.4, bold: true }, { type: 'text', field: 'number', x: 2, y: 24.6, w: 30, h: 3.4, size: 2.6, bold: true }] }
const round = (n: number) => Math.round(n * 2) / 2
const NAMES: Record<LabelElement['type'], string> = { text: 'Text', qr: 'QR-Code', code128: 'Barcode', image: 'Produktbild', line: 'Linie' }

export function Designer() {
  const { id = '' } = useParams()
  const isNew = id === 'neu'
  const { data, error, refetch } = useApi<{ templates: LabelTemplate[]; fields: Record<string, string> }>('/labels/templates', ['labels'])
  const found = data?.templates.find((t) => t.id === id)
  if (error && !data) return <Page title="Etikett gestalten" back="/etiketten"><LoadError error={error} retry={() => void refetch()} /></Page>
  if (!data) return <Page title="Etikett gestalten" back="/etiketten"><Rows /></Page>
  if (!isNew && !found) return <Page title="Etikett gestalten" back="/etiketten"><Note>Diese Vorlage gibt es nicht mehr.</Note></Page>
  const { id: _, ...rest } = found ?? { id: '', ...fresh }
  return <Editor key={id} id={isNew ? null : id} initial={{ ...rest, width_mm: Number(rest.width_mm), height_mm: Number(rest.height_mm) }} fields={data.fields} />
}

function Editor({ id, initial, fields }: { id: string | null; initial: Draft; fields: Record<string, string> }) {
  const { canWrite } = useSession()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { busy, run } = useAction()
  const [history, setHistory] = useState<{ past: Draft[]; now: Draft; next: Draft[] }>({ past: [], now: initial, next: [] })
  const [selected, setSelected] = useState<number | null>(null)
  const t = history.now
  const dirty = t !== initial
  const commit = (now: Draft, merge = false) => setHistory((h) => ({ past: merge ? h.past : [...h.past.slice(-50), h.now], now, next: [] }))
  const undo = () => setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, next: [h.now, ...h.next] } : h))
  const redo = () => setHistory((h) => (h.next.length ? { past: [...h.past, h.now], now: h.next[0]!, next: h.next.slice(1) } : h))
  const el = selected !== null ? t.elements[selected] : undefined
  const fit = (e: LabelElement): LabelElement => {
    const min = e.type === 'qr' ? 9 : e.type === 'line' ? 0.2 : 2
    const w = Math.min(Math.max(e.w, e.type === 'line' ? 1 : min), t.width_mm)
    const h = Math.min(Math.max(e.h, min), t.height_mm)
    return { ...e, w: e.type === 'qr' ? Math.min(w, h, t.height_mm) : w, h: e.type === 'qr' ? Math.min(w, h, t.height_mm) : h, x: Math.max(0, Math.min(e.x, t.width_mm - w)), y: Math.max(0, Math.min(e.y, t.height_mm - h)) }
  }
  const set = (patch: Partial<LabelElement>, merge = false) => selected !== null && commit({ ...t, elements: t.elements.map((e, i) => (i === selected ? fit({ ...e, ...patch }) : e)) }, merge)
  const add = (type: LabelElement['type']) => {
    const base: LabelElement = type === 'text' ? { type, field: 'name', x: 2, y: 2, w: Math.min(30, t.width_mm - 4), h: 4, size: 3 } : type === 'qr' ? { type, field: 'code', x: 2, y: 2, w: 12, h: 12 } : type === 'code128' ? { type, field: 'number', x: 2, y: 2, w: t.width_mm - 4, h: 9 } : type === 'image' ? { type, x: 2, y: 2, w: 12, h: 12 } : { type, x: 2, y: t.height_mm / 2, w: t.width_mm - 4, h: 0.3 }
    commit({ ...t, elements: [...t.elements, fit(base)] })
    setSelected(t.elements.length)
  }
  const remove = () => { if (selected !== null) { commit({ ...t, elements: t.elements.filter((_, i) => i !== selected) }); setSelected(null) } }
  const resize = (width_mm: number, height_mm: number) => {
    const fx = width_mm / t.width_mm, fy = height_mm / t.height_mm, f = Math.min(fx, fy)
    commit({ ...t, width_mm, height_mm, elements: t.elements.map((e) => ({ ...e, x: round(e.x * fx), y: round(e.y * fy), w: e.type === 'qr' ? Math.max(9, round(e.w * f)) : round(e.w * fx), h: e.type === 'qr' ? Math.max(9, round(e.h * f)) : e.type === 'line' ? e.h : Math.round(e.h * fy * 10) / 10, ...(e.size ? { size: Math.round(e.size * f * 10) / 10 } : {}) })).map((e) => ({ ...e, x: Math.max(0, Math.min(e.x, width_mm - e.w)), y: Math.max(0, Math.min(e.y, height_mm - e.h)), w: Math.min(e.w, width_mm), h: Math.min(e.h, height_mm) })) })
  }
  const save = () => void run(() => (id ? api.put<LabelTemplate>(`/labels/templates/${id}`, t) : api.post<LabelTemplate>('/labels/templates', t)), 'Vorlage gespeichert').then((r) => r && navigate('/etiketten', { replace: true }))
  useEffect(() => {
    if (!dirty) return
    const f = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', f)
    return () => removeEventListener('beforeunload', f)
  }, [dirty])
  const preset = SIZES.find(([, w, h]) => w === t.width_mm && h === t.height_mm)
  return (
    <Page title={id ? t.name : 'Neue Vorlage'} back="/etiketten" width="max-w-[86rem]" actions={canWrite && <>
      <IconButton icon={Undo2} label="Rückgängig" disabled={!history.past.length} onClick={undo} /><IconButton icon={Redo2} label="Wiederholen" disabled={!history.next.length} onClick={redo} />
      <Button variant="primary" aria-label="Speichern" icon={Save} busy={busy} disabled={!t.name.trim() || (!dirty && Boolean(id))} onClick={save}><span className="hidden sm:inline">Speichern</span></Button>
    </>}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="lg:sticky lg:top-20 lg:self-start">
          <Canvas t={t} fields={fields} selected={selected} setSelected={setSelected} update={(i, patch, merge) => commit({ ...t, elements: t.elements.map((e, n) => (n === i ? fit({ ...e, ...patch }) : e)) }, merge)} remove={remove} undo={undo} redo={redo} />
          <div role="toolbar" aria-label="Element hinzufügen" className="rail mt-3 gap-2">{([['text', Type], ['qr', QrCode], ['code128', Barcode], ['image', ImageIcon], ['line', Minus]] as const).map(([type, Icon]) => <Button key={type} icon={Icon} disabled={t.elements.length >= 40} onClick={() => add(type)}>{NAMES[type]}</Button>)}</div>
        </div>
        <div className="space-y-5">
          {el ? (
            <Card className="space-y-4 p-4">
              <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{NAMES[el.type]}</h2><div className="flex"><IconButton icon={Copy} label="Element duplizieren" onClick={() => { commit({ ...t, elements: [...t.elements, fit({ ...el, x: el.x + 2, y: el.y + 2 })] }); setSelected(t.elements.length) }} /><IconButton icon={Trash2} label="Element löschen" onClick={remove} /></div></div>
              {(el.type === 'text' || el.type === 'qr' || el.type === 'code128') && <Field label="Inhalt">{(p) => <Select {...p} value={el.field} onChange={(e) => set({ field: e.target.value })}>{Object.entries(fields).filter(([k]) => k !== 'image' && (el.type === 'text' || ['code', 'number', 'serial', 'lot_number', 'text'].includes(k))).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>}
              {el.field === 'text' && <Field label="Text">{(p) => <Input {...p} maxLength={200} value={el.text ?? ''} onChange={(e) => set({ text: e.target.value }, true)} />}</Field>}
              {el.type === 'text' && <><div className="grid grid-cols-2 gap-3"><Field label="Schriftgröße (mm)">{(p) => <NumberInput {...p} value={el.size ?? 2.6} onChange={(n) => n && set({ size: Math.min(30, Math.max(1.2, n)) })} />}</Field><Field label="Zeilen höchstens">{(p) => <NumberInput {...p} value={el.lines ?? 1} onChange={(n) => set({ lines: Math.min(6, Math.max(1, Math.round(n ?? 1))) })} />}</Field></div>
                <div className="flex gap-1">{([['left', AlignLeft, 'Links'], ['center', AlignCenter, 'Mittig'], ['right', AlignRight, 'Rechts']] as const).map(([a, Icon, l]) => <IconButton key={a} icon={Icon} label={l} aria-pressed={(el.align ?? 'left') === a} className={cn((el.align ?? 'left') === a && 'bg-accent-soft text-accent-strong')} onClick={() => set({ align: a })} />)}<IconButton icon={Bold} label="Fett" aria-pressed={Boolean(el.bold)} className={cn(el.bold && 'bg-accent-soft text-accent-strong')} onClick={() => set({ bold: !el.bold })} /></div></>}
              <div className="grid grid-cols-4 gap-2">{([['x', 'Links'], ['y', 'Oben'], ['w', 'Breite'], ['h', 'Höhe']] as const).map(([k, l]) => <Field key={k} label={l}>{(p) => <NumberInput {...p} className="px-2.5" value={el[k]} onChange={(n) => n !== null && set({ [k]: n, ...(el.type === 'qr' && (k === 'w' || k === 'h') ? { w: n, h: n } : {}) })} />}</Field>)}</div>
              <div className="grid grid-cols-4 gap-2 lg:hidden">{([['x', -0.5, ArrowLeft, 'Nach links'], ['x', 0.5, ArrowRight, 'Nach rechts'], ['y', -0.5, ArrowUp, 'Nach oben'], ['y', 0.5, ArrowDown, 'Nach unten']] as const).map(([k, d, Icon, l]) => <Button key={l} icon={Icon} aria-label={l} onClick={() => set({ [k]: el[k] + d })} />)}</div>
            </Card>
          ) : <Note>Tippe ein Element an, um es zu ändern. Ziehen verschiebt es, die Ecke ändert die Größe. Pfeiltasten verschieben um einen halben Millimeter.</Note>}
          {!t.elements.some((e) => e.field === 'date_line') && <Note>Ohne Feld „MHD oder Verbrauchsdatum“ ergänzt Inventra das Datum beim Drucken am unteren Rand.</Note>}
          <Card className="space-y-4 p-4">
            <h2 className="text-lg font-bold">Etikett</h2>
            <Field label="Name der Vorlage">{(p) => <Input {...p} value={t.name} placeholder="z. B. Gefrierbeutel" onChange={(e) => commit({ ...t, name: e.target.value }, true)} />}</Field>
            <Field label="Größe">{(p) => <Select {...p} value={preset?.[0] ?? ''} onChange={(e) => { const s = SIZES.find(([n]) => n === e.target.value); if (s) resize(s[1], s[2]) }}>{!preset && <option value="">Eigene Größe</option>}{SIZES.map(([n]) => <option key={n} value={n}>{n} mm</option>)}</Select>}</Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Breite (mm)">{(p) => <NumberInput {...p} value={t.width_mm} onChange={(n) => n && n >= 15 && n <= 210 && resize(n, t.height_mm)} />}</Field><Field label="Höhe (mm)">{(p) => <NumberInput {...p} value={t.height_mm} onChange={(n) => n && n >= 10 && n <= 297 && resize(t.width_mm, n)} />}</Field></div>
            <SwitchRow title="Auf A4-Bogen drucken" hint="Für Etikettenbögen im normalen Drucker." checked={Boolean(t.sheet)} onCheckedChange={(on) => commit({ ...t, sheet: on ? { ...SHEET, cols: Math.max(1, Math.floor(210 / t.width_mm)), rows: Math.max(1, Math.floor(296.5 / t.height_mm)) } : null })} />
            {t.sheet && <div className="grid grid-cols-2 gap-3">{([['cols', 'Spalten'], ['rows', 'Zeilen'], ['margin_x', 'Rand seitlich'], ['margin_y', 'Rand oben'], ['gap_x', 'Abstand seitlich'], ['gap_y', 'Abstand unten']] as const).map(([k, l]) => <Field key={k} label={l}>{(p) => <NumberInput {...p} value={t.sheet![k]} onChange={(n) => commit({ ...t, sheet: { ...t.sheet!, [k]: k === 'cols' || k === 'rows' ? Math.max(1, Math.round(n ?? 1)) : (n ?? 0) } })} />}</Field>)}</div>}
            <SwitchRow title="Standardvorlage" checked={t.is_default} disabled={initial.is_default} onCheckedChange={(is_default) => commit({ ...t, is_default })} />
          </Card>
          {dirty && <Button variant="quiet" className="w-full" onClick={() => void confirm({ title: 'Änderungen verwerfen?', action: 'Verwerfen', danger: true }).then((ok) => { if (ok) { setSelected(null); setHistory({ past: [], now: initial, next: [] }) } })}>Änderungen verwerfen</Button>}
        </div>
      </div>
    </Page>
  )
}

/** Die Vorschau rendert der Server mit derselben Ausgabe wie der Druck; darüber liegen die Griffe. */
function Canvas({ t, fields, selected, setSelected, update, remove, undo, redo }: { t: Draft; fields: Record<string, string>; selected: number | null; setSelected: (i: number | null) => void; update: (i: number, p: Partial<LabelElement>, merge: boolean) => void; remove: () => void; undo: () => void; redo: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ i: number; mode: 'move' | 'size'; px: number; py: number; el: LabelElement; moved: boolean } | null>(null)
  const { url, error } = useLabelPreview(t, {})
  const down = (i: number, mode: 'move' | 'size') => (e: PointerEvent) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setSelected(i)
    drag.current = { i, mode, px: e.clientX, py: e.clientY, el: t.elements[i]!, moved: false }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const mm = t.width_mm / box.current!.getBoundingClientRect().width
    const dx = (e.clientX - d.px) * mm, dy = (e.clientY - d.py) * mm
    if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 4) return
    const step = (n: number) => (d.el.type === 'line' ? Math.round(n * 10) / 10 : round(n))
    update(d.i, d.mode === 'move' ? { x: round(d.el.x + dx), y: round(d.el.y + dy) } : d.el.type === 'qr' ? { w: round(d.el.w + Math.max(dx, dy)), h: round(d.el.w + Math.max(dx, dy)) } : { w: step(d.el.w + dx), h: step(d.el.h + dy) }, d.moved)
    d.moved = true
  }
  const key = (i: number) => (e: KeyboardEvent) => {
    const el = t.elements[i]!
    const arrow = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] }[e.key]
    if (arrow) { e.preventDefault(); update(i, e.shiftKey ? { w: el.w + arrow[0]!, h: el.h + arrow[1]! } : { x: el.x + arrow[0]!, y: el.y + arrow[1]! }, false) }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove() }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
  }
  const pct = (n: number, of: number) => `${(n / of) * 100}%`
  return (
    <div className="grid place-items-center rounded-card border border-line bg-sunken p-5 sm:p-10" onPointerDown={() => setSelected(null)}>
      <div ref={box} className="relative w-full touch-none bg-white shadow-lg" style={{ aspectRatio: `${t.width_mm} / ${t.height_mm}`, maxWidth: `min(100%, calc(52dvh * ${t.width_mm / t.height_mm}))` }}>
        {url && <img src={url} alt="Vorschau mit Beispieldaten" draggable={false} className="pointer-events-none absolute inset-0 size-full" />}
        {t.elements.map((e, i) => (
          <div key={i} data-dense role="button" tabIndex={0} aria-pressed={selected === i} aria-label={`${NAMES[e.type]}${e.field ? `: ${fields[e.field] ?? e.field}` : ''}`} onFocus={() => setSelected(i)} onPointerDown={down(i, 'move')} onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onKeyDown={key(i)}
            className={cn('absolute cursor-move outline-offset-1 focus-visible:outline-2', selected === i ? 'z-1 outline-2 outline-[#0f7a5f]' : 'outline-1 outline-transparent hover:outline-[#0f7a5f]/50')} style={{ left: pct(e.x, t.width_mm), top: pct(e.y, t.height_mm), width: pct(e.w, t.width_mm), height: pct(e.h, t.height_mm), minHeight: 8 }}>
            {selected === i && <span onPointerDown={down(i, 'size')} onPointerMove={move} onPointerUp={() => { drag.current = null }} aria-hidden className="absolute -right-3 -bottom-3 grid size-7 cursor-nwse-resize place-items-center"><i className="size-3.5 rounded-full border-2 border-white bg-[#0f7a5f] shadow" /></span>}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mt-4 font-medium text-unsafe">{error}</p>}
    </div>
  )
}
