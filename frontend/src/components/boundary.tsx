import { Component, type ErrorInfo, type ReactNode } from 'react'
import { raw } from '@/lib/api'
import { Button, Note } from '@/ui/kit'

let reports = 0
/** Meldet einen Anzeigefehler an den eigenen Server, damit er im Protokoll steht. Eingaben und Inhalte sind nicht enthalten. */
function report(error: Error, component: string) {
  if (++reports > 5) return
  void raw('POST', '/client-errors', { message: error.message.slice(0, 300), path: location.pathname.slice(0, 200), stack: `${error.stack ?? ''}\n${component}`.slice(0, 2000) }).catch(() => {})
}

export class ErrorBoundary extends Component<{ children: ReactNode; inline?: boolean; fallback?: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error)
    report(error, info.componentStack ?? '')
    // Nach einem Update kann ein altes Fenster auf entfernte Dateien zeigen
    if (/dynamically imported module|Importing a module script failed/.test(error.message) && !sessionStorage.getItem('neu-geladen')) {
      sessionStorage.setItem('neu-geladen', '1')
      location.reload()
    }
  }
  render() {
    if (!this.state.error) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    return (
      <div className={this.props.inline ? 'p-5' : 'mx-auto grid min-h-dvh max-w-sm place-items-center p-6'}>
        <Note tone="expired" title="Diese Ansicht ist abgestürzt" action={<Button onClick={() => location.reload()}>Neu laden</Button>}>Deine Daten sind davon nicht betroffen.</Note>
      </div>
    )
  }
}
