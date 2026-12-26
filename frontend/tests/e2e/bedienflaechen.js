/**
 * Prüft Schaltflächen und Felder der sichtbaren Ansicht: Größe, Überlappung, abgeschnittener Text, gleiche Höhe in einer Zeile.
 * Läuft unverändert in jeder Browser-Engine, auch über WebDriver. Ergebnis: Liste lesbarer Befunde.
 */
globalThis.__bedienflaechen = (touch) => {
  const FIELDS = 'input:not([type=hidden]):not([type=file]):not([type=range]), select, textarea'
  const dialogs = [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')].filter((d) => d.getBoundingClientRect().width > 0)
  const root = dialogs.at(-1) ?? document.body
  const box = (e) => e.getBoundingClientRect()
  const seen = (e) => { const r = box(e), s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.opacity !== '0' && !e.closest('[aria-hidden=true],[inert]') }
  const name = (e) => `${e.tagName.toLowerCase()}${e.type ? `[${e.type}]` : ''} „${(e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.placeholder || '').trim().slice(0, 40)}“`
  const layer = (e) => { for (let n = e.parentElement; n && n !== root; n = n.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(n).position)) return n; return root }
  /** Nur der Teil, den Scrollbereiche zeigen. */
  const shown = (e) => { let { left, top, right, bottom } = box(e); for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const c = box(n); left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom) } } return { left, top, right, bottom } }
  const all = [...root.querySelectorAll(`button, a[href], [role=switch], [role=checkbox], [role=radio], [role=menuitem], ${FIELDS}`)].filter(seen).filter((e) => !e.closest('[data-dense],[data-sonner-toaster]') && !(getComputedStyle(e).position === 'absolute' && box(e).bottom < 0) && !e.matches('a[href="#inhalt"], .sr-only'))
  const out = []
  for (const e of all) {
    const r = box(e), s = getComputedStyle(e), field = e.matches(FIELDS)
    const label = e.closest('label') ?? (e.id && root.querySelector(`label[for="${CSS.escape(e.id)}"]`))
    const after = getComputedStyle(e, '::after'), stretched = after.content !== 'none' && after.position === 'absolute'
    const hit = stretched ? { width: Number.parseFloat(after.width) || r.width, height: Number.parseFloat(after.height) || r.height } : label && (!field || ['radio', 'checkbox'].includes(e.type)) ? { width: Math.max(box(label).width, r.width), height: Math.max(box(label).height, r.height) } : r
    const inline = e.tagName === 'A' && s.display === 'inline' || e.closest('p, summary, dd')
    if (touch && !inline && !e.querySelector(':scope > .absolute.inset-0') && (hit.height < 35.5 || (hit.width < 35.5 && r.width < 35.5))) out.push(`zu klein (${Math.round(r.width)}×${Math.round(r.height)}): ${name(e)}`)
    if (field && touch && Number.parseFloat(s.fontSize) < 16) out.push(`Schrift unter 16 px, iOS zoomt hinein: ${name(e)}`)
    if (!stretched && e.scrollWidth > e.clientWidth + 1 && s.overflowX === 'visible' && !field && s.display !== 'inline') out.push(`Inhalt ragt heraus: ${name(e)}`)
    if (field && ['date', 'time', 'number'].includes(e.type) && e.scrollWidth > e.clientWidth + 1) out.push(`Wert abgeschnitten: ${name(e)}`)
    const frame = box(e.parentElement)
    if (field && (r.right > frame.right + 1 || r.left < frame.left - 1)) out.push(`breiter als sein Platz (${Math.round(r.width)} statt ${Math.round(frame.width)}): ${name(e)}`)
    if (r.right > innerWidth + 1 && shown(e).right > innerWidth + 1) out.push(`über den Bildschirmrand: ${name(e)}`)
  }
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const [a, b] = [all[i], all[j]]
    if (a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue
    const [x, y] = [shown(a), shown(b)]
    const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top)
    if (w > 1 && h > 1) {
      // Umbrochene Verweise im Fließtext: Ihre Umrisse überschneiden sich, die Zeilen nicht
      if ([a, b].every((e) => e.tagName === 'A' && getComputedStyle(e).display === 'inline') && a.parentElement === b.parentElement) continue
      const f = a.matches(FIELDS) ? a : b.matches(FIELDS) ? b : null, o = f === a ? b : a
      if (f && box(o).left >= box(f).left - 1 && box(o).right <= box(f).right + 1) {
        // Schaltfläche im Feld ist in Ordnung, solange der Text davor endet
        const s = getComputedStyle(f), right = box(o).left > box(f).left + box(f).width / 2
        if (right ? Number.parseFloat(s.paddingRight) + 1 < box(f).right - box(o).left : Number.parseFloat(s.paddingLeft) + 1 < box(o).right - box(f).left) out.push(`Text läuft unter die Schaltfläche: ${name(f)} und ${name(o)}`)
      } else out.push(`überlappt (${Math.round(w)}×${Math.round(h)}): ${name(a)} und ${name(b)}`)
      continue
    }
    const near = Math.max(x.left, y.left) - Math.min(x.right, y.right)
    let common = a.parentElement
    while (!common.contains(b)) common = common.parentElement
    const line = getComputedStyle(common), row = line.display.includes('flex') && line.flexDirection.startsWith('row') || line.display.includes('grid')
    if (row && (a.matches(FIELDS) || b.matches(FIELDS)) && !a.matches('textarea') && !b.matches('textarea') && h > 20 && near >= 0 && near <= 24) {
      const [p, q] = [box(a), box(b)]
      const small = [a, b].some((e) => e.matches('[role=checkbox],[role=switch]') || e.getAttribute('aria-label')?.includes('ntfernen'))
      if (!small && ![a, b].some((e) => e.matches(FIELDS) && getComputedStyle(e).borderTopWidth === '0px') && Math.abs(p.height - q.height) > 1.5) out.push(`ungleich hoch (${Math.round(p.height)} und ${Math.round(q.height)}): ${name(a)} neben ${name(b)}`)
      if (Math.abs((p.top + p.bottom) / 2 - (q.top + q.bottom) / 2) > 2) out.push(`nicht auf einer Linie: ${name(a)} neben ${name(b)}`)
    }
  }
  return [...new Set(out)]
}
