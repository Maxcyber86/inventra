import { ArrowUp, Brain, Camera, History, Loader2, MessageSquarePlus, Sparkles, Square, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError, fileUrl, raw } from '@/lib/api'
import { cn } from '@/lib/cn'
import { refreshTopics, showError, useAction, useAi, useApi, useSession } from '@/lib/data'
import { ago } from '@/lib/format'
import { useOnline } from '@/lib/offline'
import type { Action, ChatMessage, ChatPart } from '@/lib/types'
import { Button, Empty, IconButton, Note, Rows, Textarea } from '@/ui/kit'
import { Modal, useConfirm } from '@/ui/modal'
import { ActionCard, DataCard } from '@/components/chat-parts'
import { PhotoButton } from '@/components/domain'
import { Markdown } from '@/components/markdown'
import { Page } from '@/components/shell'

type Event = { type: 'start'; conversation_id: string } | { type: 'text'; delta: string } | { type: 'tool'; name: string; title: string } | { type: 'part'; part: ChatPart } | { type: 'round' } | { type: 'error'; message: string } | { type: 'done' }
const IDEAS = ['Was sollte ich diese Woche aufbrauchen?', 'Was kann ich heute kochen, ohne einzukaufen?', 'Was fehlt für den Wocheneinkauf?', 'Wofür habe ich zuletzt am meisten ausgegeben?']

async function* events(response: Response): AsyncGenerator<Event> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += value
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop()!
    for (const block of blocks) if (block.startsWith('data: ')) yield JSON.parse(block.slice(6)) as Event
  }
}
/** Hängt an die laufende Antwort an, ohne vorhandene Teile zu verändern. */
export function append(messages: ChatMessage[], event: Event): ChatMessage[] {
  const last = messages.at(-1)
  if (last?.role !== 'assistant') return messages
  const parts = [...last.parts]
  const tail = parts.at(-1)
  if (event.type === 'text') {
    if (tail?.type === 'text') parts[parts.length - 1] = { type: 'text', text: tail.text + event.delta }
    else parts.push({ type: 'text', text: event.delta })
  } else if (event.type === 'part') parts.push(event.part)
  else return messages
  return [...messages.slice(0, -1), { ...last, parts }]
}

export function Assistant() {
  const ai = useAi()
  const { isAdmin } = useSession()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const conversation = params.get('gespraech')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [expert, setExpert] = useState(false)
  const [history, setHistory] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const current = useRef<string | null>(null)
  const pinned = useRef(true)
  const [busy, setBusy] = useState(false)
  const stop = useCallback(() => { abort.current?.abort(); abort.current = null; setBusy(false); setStatus(null) }, [])

  useEffect(() => {
    if (conversation === current.current) return
    stop()
    current.current = conversation
    setMessages([])
    setFailure(null)
    if (!conversation) return
    setLoading(true)
    api.get<ChatMessage[]>(`/ai/conversations/${conversation}`).then((m) => current.current === conversation && setMessages(m)).catch((e) => { showError(e); setParams({}, { replace: true }) }).finally(() => setLoading(false))
  }, [conversation, setParams, stop])
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    const f = () => { pinned.current = innerHeight + scrollY > document.documentElement.scrollHeight - 140 }
    addEventListener('scroll', f, { passive: true })
    return () => removeEventListener('scroll', f)
  }, [])
  useEffect(() => {
    if (messages.length && pinned.current) scrollTo({ top: document.documentElement.scrollHeight })
  }, [messages, status])

  const send = useCallback(async (question: string, photos: string[] = [], tier: 'chat' | 'expert' = 'chat') => {
    if (abort.current && !abort.current.signal.aborted) return
    const control = new AbortController()
    abort.current = control
    setBusy(true)
    pinned.current = true
    setFailure(null)
    setStatus('Denkt nach')
    const stamp = crypto.randomUUID()
    setMessages((m) => [...m, { id: `u${stamp}`, role: 'user', parts: [...photos.map((id) => ({ type: 'image' as const, id })), ...(question ? [{ type: 'text' as const, text: question }] : [])] }, { id: `a${stamp}`, role: 'assistant', parts: [] }])
    try {
      const response = await raw('POST', '/ai/chat', { text: question, conversation_id: current.current, image_ids: photos, tier }, { signal: control.signal })
      for await (const event of events(response)) {
        if (control.signal.aborted) return
        if (event.type === 'start') {
          current.current = event.conversation_id
          setParams({ gespraech: event.conversation_id }, { replace: true })
        } else if (event.type === 'tool') setStatus(event.title)
        else if (event.type === 'round') setStatus('Denkt nach')
        else if (event.type === 'error') setFailure(event.message)
        else {
          if (event.type === 'text') setStatus(null)
          setMessages((m) => append(m, event))
        }
      }
    } catch (e) {
      if (!control.signal.aborted) setFailure(e instanceof ApiError ? e.message : 'Die Verbindung ist abgebrochen. Das Gespräch ist gespeichert.')
    } finally {
      if (abort.current === control) {
        abort.current = null
        setBusy(false)
        setStatus(null)
        refreshTopics(['ai', 'approvals'])
      }
    }
  }, [setParams])

  const first = params.get('frage')
  const asked = useRef(false)
  useEffect(() => {
    if (!first || asked.current || !ai.ready) return
    asked.current = true
    setParams({}, { replace: true })
    void send(first)
  }, [first, ai.ready, send, setParams])

  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (busy || uploading || (!text.trim() && !images.length)) return
    void send(text.trim(), images, expert ? 'expert' : 'chat')
    setText('')
    setImages([])
  }
  const photo = async (blob: Blob) => {
    setUploading(true)
    try {
      const { id } = await api.upload<{ id: string }>('/files?purpose=chat', blob)
      setImages((i) => [...i, id].slice(0, 4))
    } catch (e) {
      showError(e)
    } finally {
      setUploading(false)
    }
  }
  const decided = (a: Action) => setMessages((m) => m.map((x) => ({ ...x, parts: x.parts.map((p) => (p.type === 'action' && p.action.id === a.id ? { type: 'action', action: a } : p)) })))
  const fresh = () => { stop(); current.current = null; setMessages([]); setFailure(null); setParams({}) }

  if (!ai.ready) return (
    <Page title="KI-Assistent" width="max-w-3xl">
      <Empty icon={Sparkles} title={ai.configured ? 'Die KI ist ausgeschaltet' : 'Noch keine KI verbunden'} action={isAdmin && <Button variant="primary" asChild><Link to="/einstellungen/ki">KI einrichten</Link></Button>}>{isAdmin ? 'Mit einem eigenen Anthropic-Schlüssel beantwortet der Assistent Fragen zu deinem Bestand, erkennt Fotos und schlägt Änderungen vor. Alles andere in Inventra funktioniert auch ohne.' : 'Die Person, die Inventra verwaltet, kann sie in den Einstellungen verbinden.'}</Empty>
    </Page>
  )
  return (
    <Page title="Assistent" width="max-w-3xl" actions={<><IconButton icon={History} label="Frühere Gespräche" onClick={() => setHistory(true)} />{messages.length > 0 && <IconButton icon={MessageSquarePlus} label="Neues Gespräch" onClick={fresh} />}</>}
      footer={
        <form onSubmit={submit} className="w-full">
          {(images.length > 0 || uploading) && <ul className="mb-2.5 flex gap-2">{images.map((id) => <li key={id} className="relative"><img src={fileUrl(id, true)} alt="Angehängtes Foto" className="size-16 rounded-field object-cover" /><button type="button" aria-label="Foto entfernen" onClick={() => setImages((i) => i.filter((x) => x !== id))} className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-ink text-bg"><X className="size-4" /></button></li>)}{uploading && <li className="grid size-16 place-items-center rounded-field bg-sunken"><Loader2 className="size-5 animate-spin" aria-label="Foto wird geladen" /></li>}</ul>}
          <div className="flex items-end gap-2">
            <PhotoButton onPhoto={(b) => void photo(b)} disabled={images.length >= 4 || uploading} aria-label="Foto anhängen" className="shrink-0 px-0 size-11" icon={Camera}>{null}</PhotoButton>
            <Textarea aria-label="Nachricht an den Assistenten" rows={1} placeholder={online ? 'Frag nach Vorrat, Rezepten, Kosten …' : 'Offline nicht verfügbar'} disabled={!online} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) submit(e) }} className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none py-2.5" />
            <IconButton icon={Brain} label={expert ? 'Gründlich nachdenken ist an' : 'Gründlich nachdenken'} aria-pressed={expert} className={cn(expert && 'bg-accent-soft text-accent-strong')} onClick={() => setExpert(!expert)} />
            {busy ? <Button variant="secondary" icon={Square} aria-label="Antwort stoppen" className="size-11 shrink-0 px-0" onClick={stop} /> : <Button type="submit" variant="primary" icon={ArrowUp} aria-label="Senden" disabled={(!text.trim() && !images.length) || uploading || !online} className="size-11 shrink-0 px-0" />}
          </div>
        </form>
      }>
      <div className="pb-24">
        {loading ? <Rows n={3} /> : messages.length === 0 ? (
          <div className="pt-6 sm:pt-14">
            <h2 className="text-2xl font-bold">Was möchtest du wissen?</h2>
            <p className="mt-1.5 max-w-lg text-muted">Der Assistent kennt deinen Bestand und kann Änderungen vorschlagen. Gebucht wird erst, wenn du bestätigst.</p>
            <ul className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">{IDEAS.map((q) => <li key={q}><button type="button" disabled={!online} onClick={() => void send(q)} className="h-full w-full rounded-card border border-line bg-surface px-4 py-3.5 text-left font-medium hover:border-line-strong">{q}</button></li>)}</ul>
          </div>
        ) : (
          <ol className="space-y-7" aria-live="polite" aria-busy={status !== null}>
            {messages.map((m, i) => <li key={m.id} className={cn(m.role === 'user' && 'flex justify-end')}>{m.role === 'user' ? <Mine parts={m.parts} /> : <Answer parts={m.parts} decided={decided} status={i === messages.length - 1 ? status : null} />}</li>)}
          </ol>
        )}
        {failure && <Note tone="expired" className="mt-5"><span role="alert">{failure}</span></Note>}
      </div>
      {history && <Conversations active={conversation} onClose={() => setHistory(false)} onOpen={(id) => { setHistory(false); setParams({ gespraech: id }) }} onDeleted={(id) => id === conversation && fresh()} />}
    </Page>
  )
}
const Mine = ({ parts }: { parts: ChatPart[] }) => (
  <div className="flex max-w-[85%] flex-col items-end gap-2">
    <div className="flex flex-wrap justify-end gap-2">{parts.map((p) => p.type === 'image' && <img key={p.id} src={fileUrl(p.id, true)} alt="Gesendetes Foto" className="size-32 rounded-card object-cover" />)}</div>
    {parts.map((p, i) => p.type === 'text' && <p key={i} className="rounded-card rounded-br-md bg-accent-soft px-4 py-2.5 whitespace-pre-line">{p.text}</p>)}
  </div>
)
function Answer({ parts, status, decided }: { parts: ChatPart[]; status: string | null; decided: (a: Action) => void }) {
  return (
    <div className="space-y-4">
      {parts.map((p, i) => p.type === 'text' ? <Markdown key={i} text={p.text} /> : p.type === 'card' ? <DataCard key={i} card={p.card} data={p.data} /> : p.type === 'action' ? <ActionCard key={p.action.id} action={p.action} onDecided={decided} /> : null)}
      {status && <p role="status" className="flex items-center gap-2.5 text-[0.9375rem] font-medium text-muted"><Loader2 className="size-4.5 animate-spin text-accent" aria-hidden />{status}</p>}
    </div>
  )
}
function Conversations({ active, onClose, onOpen, onDeleted }: { active: string | null; onClose: () => void; onOpen: (id: string) => void; onDeleted: (id: string) => void }) {
  const { data } = useApi<{ id: string; title: string; updated_at: string }[]>('/ai/conversations', ['ai'], undefined, { staleTime: 0 })
  const confirm = useConfirm()
  const { run } = useAction()
  return (
    <Modal open onClose={onClose} title="Frühere Gespräche">
      {!data ? <Rows n={4} /> : data.length === 0 ? <p className="py-6 text-muted">Noch keine Gespräche.</p> : <ul className="-mx-2">{data.map((c) => <li key={c.id} className="flex items-center gap-1"><button type="button" onClick={() => onOpen(c.id)} className={cn('min-w-0 flex-1 rounded-field px-3 py-2.5 text-left hover:bg-sunken', c.id === active && 'bg-accent-soft')}><span className="block truncate font-semibold">{c.title || 'Ohne Titel'}</span><span className="text-sm text-muted">{ago(c.updated_at)}</span></button><IconButton icon={Trash2} label={`„${c.title}“ löschen`} onClick={() => void confirm({ title: 'Gespräch löschen?', action: 'Löschen', danger: true }).then((ok) => { if (ok) void run(() => api.del(`/ai/conversations/${c.id}`)).then(() => onDeleted(c.id)) })} /></li>)}</ul>}
    </Modal>
  )
}
