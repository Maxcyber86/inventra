import { Table2 } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { day, dayShort, num } from '@/lib/format'
import type { Week } from '@/lib/types'
import { Button } from '@/ui/kit'

/** Runde Obergrenze für die Achse. */
export function niceMax(value: number) {
  if (value <= 0) return 1
  const base = 10 ** Math.floor(Math.log10(value))
  return ([1, 2, 2.5, 5, 10].find((f) => f * base >= value) ?? 10) * base
}

/** Jedes Diagramm hat dieselben Daten als Tabelle, für Vorleseprogramme und zum Nachlesen. */
export function ChartFrame({ columns, rows, children, legend }: { columns: string[]; rows: ReactNode[][]; children: ReactNode; legend?: { label: string; color: string }[] }) {
  const [table, setTable] = useState(false)
  return (
    <figure>
      {table ? <DataTable columns={columns} rows={rows} /> : children}
      <figcaption className="mt-3 flex min-h-9 items-center justify-between gap-3">
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">{!table && legend?.map((l) => <span key={l.label} className="inline-flex items-center gap-1.5"><span className={cn('size-2.5 rounded-[3px]', l.color)} aria-hidden />{l.label}</span>)}</span>
        <Button size="sm" variant="quiet" icon={Table2} className="-mr-2" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Diagramm' : 'Tabelle'}</Button>
      </figcaption>
    </figure>
  )
}
export const DataTable = ({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) => (
  <div className="max-h-72 overflow-auto"><table className="num w-full text-sm"><thead className="sticky top-0 bg-surface text-left text-muted"><tr>{columns.map((c, i) => <th key={c} scope="col" className={cn('py-2 pr-3 font-semibold', i > 0 && 'text-right last:pr-0')}>{c}</th>)}</tr></thead><tbody className="divide-y divide-line">{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cn('py-2 pr-3', j > 0 && 'text-right last:pr-0')}>{v}</td>)}</tr>)}</tbody></table></div>
)

interface Column { key: string; label: string; title: string; values: number[]; note?: ReactNode }
/** Säulen, bei zwei Reihen gestapelt. Tippen, Zeigen und Tabulator zeigen den genauen Wert. */
export function Columns({ data, colors, height = 180, format = (n) => num(n), names, label }: { data: Column[]; colors: string[]; height?: number; format?: (n: number) => string; names: string[]; label: string }) {
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(...data.map((d) => d.values.reduce((a, b) => a + b, 0)), 0))
  const every = Math.ceil(data.length / 7)
  const current = active !== null ? data[active] : undefined
  return (
    <div role="group" aria-label={label} className="relative">
      <div className="grid grid-cols-[auto_1fr] gap-x-2" style={{ height }}>
        <div className="num flex flex-col justify-between text-right text-xs text-faint" aria-hidden><span className="-translate-y-1/2">{format(max)}</span><span>{format(max / 2)}</span><span className="translate-y-1/2">0</span></div>
        <div className="relative">
          <div aria-hidden className="absolute inset-0 flex flex-col justify-between"><i className="h-px bg-line" /><i className="h-px bg-line" /><i className="h-px bg-line-strong" /></div>
          <div className="absolute inset-0 flex items-stretch" onMouseLeave={() => setActive(null)}>
            {data.map((d, i) => {
              const last = d.values.findLastIndex((v) => v > 0)
              return (
                <button key={d.key} data-dense type="button" aria-label={`${d.title}: ${d.values.map((v, j) => `${names[j]} ${format(v)}`).join(', ')}`} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} onClick={() => setActive(i)}
                  className={cn('flex h-full min-w-0 flex-1 flex-col-reverse items-center gap-0.5 rounded-md transition-opacity', active !== null && active !== i && 'opacity-45')}>
                  {d.values.map((v, j) => v > 0 && <span key={j} className={cn('w-[62%] max-w-6', colors[j], j === last && 'rounded-t-[4px]')} style={{ height: `${Math.max((v / max) * 100, 1.2)}%` }} />)}
                </button>
              )
            })}
          </div>
          {current && active !== null && (
            <div role="status" className={cn('pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-52 rounded-field bg-ink px-3 py-2 text-sm text-bg shadow-pop', active < data.length / 3 ? '' : active > (data.length * 2) / 3 ? '-translate-x-full' : '-translate-x-1/2')} style={{ left: `${((active + (active < data.length / 3 ? 0 : active > (data.length * 2) / 3 ? 1 : 0.5)) / data.length) * 100}%` }}>
              <p className="font-semibold">{current.title}</p>
              {current.values.map((v, j) => <p key={j} className="num flex justify-between gap-4"><span className="opacity-80">{names[j]}</span>{format(v)}</p>)}
              {current.note && <p className="mt-0.5 opacity-80">{current.note}</p>}
            </div>
          )}
        </div>
      </div>
      <div className="num mt-2 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-faint" aria-hidden><span className="invisible">{format(max)}</span><div className="flex">{data.map((d, i) => <span key={d.key} className="flex min-w-0 flex-1 justify-center"><span className="whitespace-nowrap">{i % every === 0 ? d.label : ''}</span></span>)}</div></div>
    </div>
  )
}

export function WeeklyBars({ weeks, height }: { weeks: Week[]; height?: number }) {
  return (
    <ChartFrame columns={['Woche ab', 'Verbraucht', 'Entsorgt']} rows={weeks.map((w) => [day(w.week), num(w.consume), num(w.waste)])} legend={[{ label: 'Verbraucht', color: 'bg-chart-1' }, { label: 'Entsorgt', color: 'bg-chart-2' }]}>
      <Columns label="Entnahmen je Woche" height={height} names={['Verbraucht', 'Entsorgt']} colors={['bg-chart-1', 'bg-chart-2']} data={weeks.map((w) => ({ key: w.week, label: dayShort(w.week), title: `Woche ab ${dayShort(w.week)}`, values: [w.consume, w.waste] }))} />
    </ChartFrame>
  )
}

/** Rangliste mit Balken; der Wert steht immer daneben. */
export function Bars({ rows, format, color = 'bg-chart-1' }: { rows: { key: string; name: ReactNode; value: number; note?: string }[]; format: (n: number) => string; color?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="mb-1 flex justify-between gap-3"><span className="min-w-0 truncate font-medium">{r.name}</span><span className="num shrink-0 text-muted">{r.note && <span className="mr-2 text-sm text-faint">{r.note}</span>}<span className="font-semibold text-ink">{format(r.value)}</span></span></div>
          <span aria-hidden className="block h-2 rounded-r-[4px] bg-sunken"><span className={cn('block h-full rounded-r-[4px]', color)} style={{ width: `${Math.max((r.value / max) * 100, 0.8)}%` }} /></span>
        </li>
      ))}
    </ul>
  )
}

/** Verlauf über Kalendertage; der Abstand auf der Achse entspricht der verstrichenen Zeit. */
export function Line({ points, format, label, step, height = 170 }: { points: { date: string; value: number; note?: string | null }[]; format: (n: number) => string; label: string; step?: boolean; height?: number }) {
  const [active, setActive] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  if (!points.length) return null
  const time = (d: string) => new Date(d).getTime()
  const start = time(points[0]!.date)
  const span = Math.max(time(points.at(-1)!.date) - start, 1)
  const max = niceMax(Math.max(...points.map((p) => p.value)))
  const x = (i: number) => (points.length === 1 ? 50 : ((time(points[i]!.date) - start) / span) * 100)
  const y = (v: number) => 100 - (v / max) * 100
  const path = points.map((p, i) => (i === 0 ? `M${x(i)} ${y(p.value)}` : step ? `H${x(i)}V${y(p.value)}` : `L${x(i)} ${y(p.value)}`)).join('')
  const pick = (clientX: number) => {
    const r = box.current!.getBoundingClientRect()
    const at = ((clientX - r.left) / r.width) * 100
    setActive(points.reduce((best, _, i) => (Math.abs(x(i) - at) < Math.abs(x(best) - at) ? i : best), 0))
  }
  const p = active !== null ? points[active] : undefined
  return (
    <div>
      <div className="grid grid-cols-[auto_1fr] gap-x-2" style={{ height }}>
        <div className="num flex flex-col justify-between text-right text-xs text-faint" aria-hidden><span className="-translate-y-1/2">{format(max)}</span><span>{format(max / 2)}</span><span className="translate-y-1/2">{format(0)}</span></div>
        <div ref={box} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={active ?? points.length - 1} aria-valuetext={(({ date, value }) => `${day(date)}: ${format(value)}`)(points[active ?? points.length - 1]!)} className="relative touch-pan-y"
          onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? points.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1)))) } }}>
          <div aria-hidden className="absolute inset-0 flex flex-col justify-between"><i className="h-px bg-line" /><i className="h-px bg-line" /><i className="h-px bg-line-strong" /></div>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--chart-1)" stopOpacity=".14" /><stop offset="1" stopColor="var(--chart-1)" stopOpacity=".04" /></linearGradient></defs>
            {points.length > 1 && <><path d={`${path}V100H0Z`} fill={`url(#${id})`} /><path d={path} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></>}
          </svg>
          {(points.length <= 12 ? points.map((_, i) => i) : [points.length - 1]).map((i) => <i key={i} aria-hidden className="absolute size-2.5 -translate-1/2 rounded-full border-2 border-surface bg-chart-1" style={{ left: `${x(i)}%`, top: `${y(points[i]!.value)}%` }} />)}
          {p && active !== null && (
            <>
              <i aria-hidden className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${x(active)}%` }} /><i aria-hidden className="absolute size-3 -translate-1/2 rounded-full border-2 border-surface bg-chart-1" style={{ left: `${x(active)}%`, top: `${y(p.value)}%` }} />
              <div className={cn('pointer-events-none absolute bottom-full z-10 mb-1 w-max rounded-field bg-ink px-3 py-2 text-sm text-bg shadow-pop', x(active) < 25 ? '' : x(active) > 75 ? '-translate-x-full' : '-translate-x-1/2')} style={{ left: `${x(active)}%` }}><p className="num font-semibold">{format(p.value)}</p><p className="opacity-80">{day(p.date)}{p.note && `, ${p.note}`}</p></div>
            </>
          )}
        </div>
      </div>
      <div className="num mt-2 flex justify-between pl-10 text-xs text-faint" aria-hidden><span>{dayShort(points[0]!.date)}</span>{points.length > 1 && <span>{dayShort(points.at(-1)!.date)}</span>}</div>
    </div>
  )
}
