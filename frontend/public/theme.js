// Setzt das Farbschema vor dem ersten Zeichnen, damit nichts aufblitzt.
;(function () {
  var saved = 'system'
  try {
    saved = localStorage.getItem('inventra-theme') || 'system'
  } catch (e) {}
  var dark = saved === 'dark' || (saved === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  var meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', dark ? '#0e1311' : '#f4f6f5')
})()
