import { useState } from 'react'
import { api } from '@/lib/api'
import { useAction } from '@/lib/data'
import type { Printer } from '@/lib/types'
import { Button, Field, Input, Segmented, Select, SwitchRow } from '@/ui/kit'
import { Modal } from '@/ui/modal'

export function PrinterForm({ printer, onClose }: { printer?: Printer; onClose: () => void }) {
  const [v, setV] = useState(printer ?? { name: '', kind: 'zpl' as const, uri: '', dpi: 203 as const, active: true, is_default: true })
  const { busy, run } = useAction()
  const save = () => run(() => (printer ? api.put(`/printers/${printer.id}`, v) : api.post('/printers', v)), 'Drucker gespeichert').then((ok) => ok && onClose())
  return (
    <Modal open onClose={onClose} title={printer ? 'Drucker bearbeiten' : 'Drucker hinzufügen'} footer={<Button size="lg" variant="primary" busy={busy} disabled={!v.name.trim() || !v.uri.trim()} onClick={() => void save()}>Speichern</Button>}>
      <div className="space-y-5">
        <Field label="Name">{(p) => <Input {...p} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="z. B. Etikettendrucker Küche" />}</Field>
        <Segmented className="w-full" label="Art" value={v.kind} onChange={(kind) => setV({ ...v, kind } as typeof v)} options={[{ value: 'zpl', label: 'ZPL (Zebra)' }, { value: 'ipp', label: 'IPP oder CUPS' }]} />
        <Field label="Adresse" hint={v.kind === 'zpl' ? 'Netzwerkadresse des Druckers, Standardport 9100.' : 'Adresse der Druckerwarteschlange. Der Drucker muss PDF annehmen.'}>{(p) => <Input {...p} value={v.uri} autoCapitalize="none" spellCheck={false} onChange={(e) => setV({ ...v, uri: e.target.value })} placeholder={v.kind === 'zpl' ? '192.168.1.50:9100' : 'ipp://192.168.1.50:631/ipp/print'} />}</Field>
        <Field label="Auflösung">{(p) => <Select {...p} value={v.dpi} onChange={(e) => setV({ ...v, dpi: Number(e.target.value) } as typeof v)}><option value={203}>203 dpi</option><option value={300}>300 dpi</option><option value={600}>600 dpi</option></Select>}</Field>
        <SwitchRow title="Standarddrucker" checked={v.is_default} onCheckedChange={(is_default) => setV({ ...v, is_default })} />
        {printer && <SwitchRow title="Aktiv" checked={v.active} onCheckedChange={(active) => setV({ ...v, active })} />}
      </div>
    </Modal>
  )
}
