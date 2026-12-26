/**
 * USB- und Bluetooth-Scanner tippen den Code sehr schnell und schließen mit Enter ab.
 * Erkannt wird nur außerhalb von Eingabefeldern und nur bei Scannertempo: im Schnitt unter 60 ms je Zeichen.
 * Der Schnitt zählt, damit ein einzelnes Stocken der Funkverbindung keinen halben Code liefert.
 */
type Handler = (code: string) => void
const handlers: Handler[] = []
let buffer = ''
let first = 0
let last = 0

function onKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable]') || event.ctrlKey || event.metaKey || event.altKey) return
  // Zeitpunkt des Tastendrucks, nicht der Verarbeitung: bleibt auch bei ausgelasteter Oberfläche richtig
  const now = event.timeStamp
  if (now - last > 200) buffer = ''
  if (!buffer) first = now
  last = now
  if (event.key === 'Enter') {
    if (buffer.length >= 5 && (now - first) / buffer.length < 60) {
      event.preventDefault()
      event.stopPropagation()
      handlers.at(-1)?.(buffer)
    }
    buffer = ''
  } else if (event.key.length === 1) buffer += event.key
}
/** Der zuletzt angemeldete Empfänger bekommt den Code; so hat eine geöffnete Scan-Ansicht Vorrang. */
export function onWedge(handler: Handler) {
  if (!handlers.length) addEventListener('keydown', onKey, true)
  handlers.push(handler)
  return () => {
    handlers.splice(handlers.indexOf(handler), 1)
    if (!handlers.length) removeEventListener('keydown', onKey, true)
  }
}
