import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import './app/global.css'
import { MantineProvider } from '@mantine/core'
import { Notifications } from '@mantine/notifications'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { client, startApp } from './app/start'
import { theme, variables } from './app/theme'
import { Shell } from './app/Shell'
import { ConfirmProvider } from './components/confirm'

startApp()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={variables} defaultColorScheme="auto">
      <QueryClientProvider client={client}>
        <Notifications position="top-right" />
        <ConfirmProvider>
          <Shell />
        </ConfirmProvider>
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>
)
