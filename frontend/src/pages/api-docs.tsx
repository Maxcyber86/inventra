import { useState } from 'react'
import { BASE } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useApi, useHousehold } from '@/lib/data'
import { Card, Input, LoadError, Rows, Section } from '@/ui/kit'
import { CopyField } from '@/components/copy'
import { Page } from '@/components/shell'

interface Schema { $ref?: string; type?: string; properties?: Record<string, Schema>; required?: string[]; anyOf?: Schema[]; items?: Schema; enum?: unknown[]; const?: unknown; description?: string; default?: unknown; format?: string; additionalProperties?: Schema | boolean }
interface Operation { tags?: string[]; summary?: string; description?: string; parameters?: { name: string; in: string; required?: boolean; schema: Schema }[]; requestBody?: { content: Record<string, { schema: Schema }> } }
interface Spec { info: { version: string; description?: string }; paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Schema> } }
const COLOR: Record<string, string> = { get: 'text-frozen', post: 'text-fresh', put: 'text-soon', patch: 'text-soon', delete: 'text-unsafe' }

export function typeName(s: Schema, spec: Spec, depth = 0): string {
  if (s.$ref) { const name = s.$ref.split('/').pop()!; const target = spec.components.schemas[name]; return target?.enum && depth < 3 ? typeName(target, spec, depth + 1) : name }
  if (s.const !== undefined) return JSON.stringify(s.const)
  if (s.enum) return s.enum.map((e) => JSON.stringify(e)).join(' | ')
  if (s.anyOf) return [...new Set(s.anyOf.map((x) => typeName(x, spec, depth)))].join(' | ')
  if (s.type === 'array') return `${s.items ? typeName(s.items, spec, depth) : 'any'}[]`
  return s.format ? `${s.type} (${s.format})` : (s.type ?? 'any')
}

/** Dokumentation direkt aus der OpenAPI-Beschreibung des Servers, ohne fremde Skripte. */
export function ApiDocs() {
  const { data: spec, error, refetch } = useApi<Spec>('/openapi.json', [], undefined, { staleTime: Infinity })
  const { data: h } = useHousehold()
  const [term, setTerm] = useState('')
  if (error) return <Page title="API-Dokumentation" back="/einstellungen/zugriff"><LoadError error={error} retry={() => void refetch()} /></Page>
  if (!spec) return <Page title="API-Dokumentation" back="/einstellungen/zugriff"><Rows /></Page>
  const groups = new Map<string, { method: string; path: string; op: Operation }[]>()
  for (const [path, methods] of Object.entries(spec.paths)) for (const [method, op] of Object.entries(methods)) {
    if (term && !`${path} ${op.summary ?? ''}`.toLowerCase().includes(term.toLowerCase())) continue
    const tag = op.tags?.[0] ?? 'Allgemein'
    groups.set(tag, [...(groups.get(tag) ?? []), { method, path, op }])
  }
  return (
    <Page title="API-Dokumentation" sub={`Version ${spec.info.version}`} back="/einstellungen/zugriff" width="max-w-4xl">
      <Card className="mb-7 space-y-4 p-4 sm:p-5">
        <CopyField label="Basisadresse" value={h?.api_url ?? `${location.origin}${BASE}`} />
        <p className="text-[0.9375rem] text-muted">Anmeldung mit <code className="rounded bg-sunken px-1">Authorization: Bearer …</code>. Schreibende Aufrufe mit einem <code className="rounded bg-sunken px-1">Idempotency-Key</code> lassen sich gefahrlos wiederholen. Die vollständige Beschreibung liegt unter <a className="font-semibold text-accent" href={`${BASE}/openapi.json`} target="_blank" rel="noreferrer">openapi.json</a>.</p>
        <Input type="search" aria-label="Endpunkte durchsuchen" placeholder="Endpunkte durchsuchen" value={term} onChange={(e) => setTerm(e.target.value)} />
      </Card>
      <div className="space-y-8">{[...groups].map(([tag, rows]) => <Section key={tag} title={tag}><Card className="divide-y divide-line">{rows.map((r) => <Endpoint key={r.method + r.path} {...r} spec={spec} />)}</Card></Section>)}</div>
    </Page>
  )
}
function Endpoint({ method, path, op, spec }: { method: string; path: string; op: Operation; spec: Spec }) {
  const body = Object.values(op.requestBody?.content ?? {})[0]?.schema
  const model = body?.$ref ? spec.components.schemas[body.$ref.split('/').pop()!] : body
  return (
    <details className="group px-4 py-3">
      <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5 marker:content-none"><span className={cn('w-14 font-mono text-sm font-bold uppercase', COLOR[method])}>{method}</span><code className="text-sm font-semibold break-all">{path.replace(BASE, '')}</code><span className="w-full text-[0.9375rem] text-muted sm:w-auto">{op.summary}</span></summary>
      <div className="mt-3 space-y-3 border-t border-line pt-3 text-sm">
        {op.description && op.description !== op.summary && <p>{op.description}</p>}
        <Fields title="Parameter" rows={(op.parameters ?? []).filter((p) => p.in !== 'header' && p.in !== 'cookie').map((p) => ({ name: p.name, type: typeName(p.schema, spec), required: p.required, note: p.schema.description }))} />
        <Fields title="Inhalt" rows={Object.entries(model?.properties ?? {}).map(([name, s]) => ({ name, type: typeName(s, spec), required: model?.required?.includes(name), note: s.description }))} />
        {!op.parameters?.length && !model && <p className="text-muted">Keine Angaben nötig.</p>}
      </div>
    </details>
  )
}
const Fields = ({ title, rows }: { title: string; rows: { name: string; type: string; required?: boolean; note?: string }[] }) => rows.length ? <div><p className="mb-1 font-semibold">{title}</p><dl className="space-y-1">{rows.map((r) => <div key={r.name} className="flex flex-wrap gap-x-2"><dt><code className="font-semibold">{r.name}</code>{r.required && <span className="text-unsafe" title="Pflichtfeld">*</span>}</dt><dd className="text-muted"><code className="break-all">{r.type}</code>{r.note && ` ${r.note}`}</dd></div>)}</dl></div> : null
