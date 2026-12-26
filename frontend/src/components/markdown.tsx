import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'

/** Kleiner, sicherer Ausschnitt von Markdown. Es entsteht nie HTML aus Text, externe Links und Bilder bleiben Text. Verlinkt werden nur Seiten der App. */
const PAGE = /^\[([^\]]+)\]\((\/(?![/\\])[^\s)\\]*)\)$/
function inline(text: string): ReactNode[] {
  return text.split(/(\[[^\]]+\]\(\/[^\s)]*\)|\*\*[^*]+\*\*|`[^`]+`|(?<![*\w])\*[^*\s][^*]*\*(?!\w))/g).map((s, i) => {
    const page = PAGE.exec(s)
    if (page) return <Link key={i} to={page[2]!} className="font-semibold text-accent-strong underline underline-offset-2">{page[1]}</Link>
    return s.startsWith('**') ? <strong key={i}>{s.slice(2, -2)}</strong> : s.startsWith('`') ? <code key={i} className="rounded bg-sunken px-1 py-0.5 text-[0.9em]">{s.slice(1, -1)}</code> : /^\*[^*]/.test(s) && s.endsWith('*') ? <em key={i}>{s.slice(1, -1)}</em> : <Fragment key={i}>{s}</Fragment>
  })
}
const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const out: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const key = i
    if (!line.trim()) { i++; continue }
    const heading = /^#{1,4}\s+(.*)$/.exec(line)
    if (heading) { out.push(<h3 key={key} className="pt-1 text-[1.0625rem] font-bold">{inline(heading[1]!)}</h3>); i++; continue }
    if (line.includes('|') && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1] ?? '')) {
      const head = cells(line), body: string[][] = []
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) body.push(cells(lines[i]!))
      out.push(<div key={key} className="overflow-x-auto"><table className="num w-full text-[0.9375rem]"><thead><tr className="border-b border-line-strong text-left text-sm text-muted">{head.map((c, n) => <th key={n} className="py-1.5 pr-4 font-semibold">{inline(c)}</th>)}</tr></thead><tbody className="divide-y divide-line">{body.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m} className="py-1.5 pr-4 align-top">{inline(c)}</td>)}</tr>)}</tbody></table></div>)
      continue
    }
    const bullet = /^\s*[-*•]\s+/, ordered = /^\s*\d+[.)]\s+/
    if (bullet.test(line) || ordered.test(line)) {
      const rule = bullet.test(line) ? bullet : ordered
      const items: string[] = []
      for (; i < lines.length && (rule.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length)); i++) if (rule.test(lines[i]!)) items.push(lines[i]!.replace(rule, '')); else items[items.length - 1] += ` ${lines[i]!.trim()}`
      out.push(rule === bullet ? <ul key={key} className="list-disc space-y-1 pl-5 marker:text-faint">{items.map((x, n) => <li key={n}>{inline(x)}</li>)}</ul> : <ol key={key} className="list-decimal space-y-1 pl-5 marker:font-semibold marker:text-muted">{items.map((x, n) => <li key={n}>{inline(x)}</li>)}</ol>)
      continue
    }
    const para: string[] = []
    for (; i < lines.length && lines[i]!.trim() && !/^#{1,4}\s/.test(lines[i]!) && !bullet.test(lines[i]!) && !ordered.test(lines[i]!); i++) para.push(lines[i]!)
    out.push(<p key={key} className="whitespace-pre-line">{inline(para.join('\n'))}</p>)
  }
  return <div className="space-y-3 leading-relaxed">{out}</div>
}
