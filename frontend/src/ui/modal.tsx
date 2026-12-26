import { X } from 'lucide-react'
import { AlertDialog, Dialog } from 'radix-ui'
import { createContext, useCallback, useContext, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Drawer } from 'vaul'
import { cn } from '@/lib/cn'
import { Button, IconButton } from './kit'

const media = (query: string) => {
  const list = matchMedia(query)
  return { subscribe: (f: () => void) => (list.addEventListener('change', f), () => list.removeEventListener('change', f)), read: () => list.matches }
}
const wide = media('(min-width: 768px)')
const desktop = media('(min-width: 1024px)')
export const useWide = () => useSyncExternalStore(wide.subscribe, wide.read)
export const useDesktop = () => useSyncExternalStore(desktop.subscribe, desktop.read)

interface ModalProps { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg'; full?: boolean }

/** Auf dem Telefon ein Blatt von unten, sonst ein Dialog. */
export function Modal({ open, onClose, title, description, children, footer, size = 'md', full }: ModalProps) {
  const isWide = useWide()
  const change = (next: boolean) => !next && onClose()
  const foot = footer && <div className="flex shrink-0 gap-2.5 border-t border-line bg-surface px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] *:flex-1 md:justify-end md:rounded-b-card md:*:flex-none">{footer}</div>
  if (isWide)
    return (
      <Dialog.Root open={open} onOpenChange={change}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-[fade_.15s]" />
          <Dialog.Content aria-describedby={description ? undefined : ''} className={cn('fixed top-1/2 left-1/2 z-50 flex max-h-[88dvh] w-[calc(100vw-3rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-card border border-line bg-surface shadow-pop', size === 'sm' ? 'max-w-md' : size === 'lg' ? 'max-w-4xl' : 'max-w-xl')}>
            <header className="flex shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-3">
              <div className="min-w-0"><Dialog.Title className="text-xl font-bold">{title}</Dialog.Title>{description && <Dialog.Description className="mt-1 text-muted">{description}</Dialog.Description>}</div>
              <Dialog.Close asChild><IconButton icon={X} label="Schließen" size="sm" className="-mr-2" /></Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6">{children}</div>
            {foot}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    )
  return (
    <Drawer.Root open={open} onOpenChange={change} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <Drawer.Content aria-describedby={description ? undefined : ''} className={cn('fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-3xl bg-surface outline-none', full && 'h-[92dvh]')}>
          <div aria-hidden className="mx-auto mt-2.5 h-1.25 w-10 shrink-0 rounded-full bg-line-strong" />
          <header className="flex shrink-0 items-start justify-between gap-4 px-5 pt-2.5 pb-2">
            <div className="min-w-0 pt-1.5"><Drawer.Title className="text-xl font-bold">{title}</Drawer.Title>{description && <Drawer.Description className="mt-0.5 text-[0.9375rem] text-muted">{description}</Drawer.Description>}</div>
            <Drawer.Close asChild><IconButton icon={X} label="Schließen" className="-mr-2.5" /></Drawer.Close>
          </header>
          <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1', footer ? 'pb-5' : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]')}>{children}</div>
          {foot}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

interface Ask { title: string; text?: ReactNode; action?: string; danger?: boolean }
const ConfirmContext = createContext<(ask: Ask) => Promise<boolean>>(async () => false)
export const useConfirm = () => useContext(ConfirmContext)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const answer = useRef<(v: boolean) => void>(() => {})
  const confirm = useCallback((next: Ask) => new Promise<boolean>((resolve) => {
    answer.current = resolve
    setAsk(next)
  }), [])
  const finish = (value: boolean) => {
    answer.current(value)
    setAsk(null)
  }
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog.Root open={ask !== null} onOpenChange={(o) => !o && finish(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-70 bg-black/50" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 z-70 w-[calc(100vw-2.5rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-card border border-line bg-surface p-5 shadow-pop">
            <AlertDialog.Title className="text-lg font-bold">{ask?.title}</AlertDialog.Title>
            <AlertDialog.Description asChild><div className="mt-1.5 text-muted">{ask?.text}</div></AlertDialog.Description>
            <div className="mt-5 flex gap-2.5 *:flex-1">
              <AlertDialog.Cancel asChild><Button>Abbrechen</Button></AlertDialog.Cancel>
              <Button variant={ask?.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>{ask?.action ?? 'Ja'}</Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  )
}
