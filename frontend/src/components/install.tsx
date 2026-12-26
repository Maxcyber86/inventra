import { Share, X } from 'lucide-react'
import { useState } from 'react'
import { canInstall, install, isIos, isStandalone } from '@/lib/pwa'
import { Button, IconButton } from '@/ui/kit'

const KEY = 'inventra-install'
/** Einmaliger, wegklickbarer Hinweis auf dem Telefon. */
export function InstallHint() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1'
    } catch {
      return true
    }
  })
  if (hidden || isStandalone() || !matchMedia('(pointer: coarse)').matches || !(isIos() || canInstall())) return null
  const hide = () => {
    localStorage.setItem(KEY, '1')
    setHidden(true)
  }
  return (
    <aside className="mb-6 flex items-center gap-3 rounded-card bg-accent-soft p-3.5 text-accent-strong">
      <img src="/icons/icon-192.png" alt="" className="size-11 rounded-xl" />
      <p className="flex-1 text-[0.9375rem] leading-snug"><strong className="block">Inventra als App nutzen</strong>{isIos() ? <>Teilen <Share className="inline size-4 -translate-y-0.5" aria-label="Teilen-Symbol" />, dann „Zum Home-Bildschirm“.</> : 'Schneller öffnen und Mitteilungen erhalten.'}</p>
      {canInstall() && <Button size="sm" variant="primary" onClick={() => void install()}>Installieren</Button>}
      <IconButton icon={X} size="sm" label="Hinweis schließen" onClick={hide} />
    </aside>
  )
}
