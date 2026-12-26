import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import '../app/global.css'
import './panel.css'
import { MantineProvider } from '@mantine/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { client, startData } from '../app/start'
import { theme, variables } from '../app/theme'
import { ConfirmProvider } from '../components/confirm'
import { Toasts } from '../components/Toasts'
import { toast } from '../components/toast'
import { inPanel, tellOfBlockedLinks } from '../lib/embedded'
import { host, joinHost, tellChanged, useHost } from './host'
import { showFull } from './Page'
import { Panel } from './Panel'

inPanel.yes = true
const data = startData(({ records }) => {
  if (records.has('shipkeeperTasks')) tellChanged()
})
// Nobody sees it, so it needs no news. A server takes only so many connections from one device.
host.subscribe(({ shown }) => data.rest(!shown))
void joinHost()

// A link in a note or a message leads into the full app, which is not here.
document.addEventListener(
  'click',
  (event) => {
    const address = (event.target as Element | null)?.closest?.('a[href]')?.getAttribute('href')
    if (!address?.startsWith('#/')) return
    event.preventDefault()
    event.stopPropagation()
    void showFull(address)
  },
  { capture: true }
)
tellOfBlockedLinks((message) => toast.attention('Not possible here', message))

function App() {
  // Never stored: the full app remembers a theme of its own in this browser.
  const { scheme } = useHost()
  return (
    <MantineProvider theme={theme} cssVariablesResolver={variables} forceColorScheme={scheme}>
      <QueryClientProvider client={client}>
        <Toasts />
        <ConfirmProvider>
          <Panel />
        </ConfirmProvider>
      </QueryClientProvider>
    </MantineProvider>
  )
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
