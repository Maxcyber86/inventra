import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, Field, Input } from '@/ui/kit'

export function CopyField({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      toast.error('Kopieren ging nicht. Bitte markiere den Text von Hand.')
    }
  }
  return <Field label={label} hint={hint}>{(p) => <span className="flex gap-2"><Input {...p} readOnly value={value} onFocus={(e) => e.target.select()} className="num" /><Button icon={copied ? Check : Copy} onClick={() => void copy()}>{copied ? 'Kopiert' : 'Kopieren'}</Button></span>}</Field>
}
