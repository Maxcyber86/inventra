import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './app'
import { queryClient } from './lib/data'
import { loadOutbox, persistCache, restoreCache } from './lib/offline'
import { registerWorker } from './lib/pwa'
import './styles.css'

await restoreCache()
persistCache()
void loadOutbox()
void registerWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
