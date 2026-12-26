import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import './app/global.css'
import { MantineProvider } from '@mantine/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { client, startApp } from './app/start'
import { DEFAULT_SCHEME, printInLight, theme, variables } from './app/theme'
import { Shell } from './app/Shell'
import { ConfirmProvider } from './components/confirm'
import { Toasts } from './components/Toasts'
import { toast } from './components/toast'
import { tellOfBlockedLinks } from './lib/embedded'

startApp()
printInLight()
tellOfBlockedLinks((message) => toast.attention('Not possible here', message))
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={variables} defaultColorScheme={DEFAULT_SCHEME}>
      <QueryClientProvider client={client}>
        <Toasts />
        <ConfirmProvider>
          <Shell />
        </ConfirmProvider>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>
)
