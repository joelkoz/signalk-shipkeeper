import { Notifications } from '@mantine/notifications'
import { useLayout } from '../app/layout'
import { inPanel } from '../lib/embedded'

/** Where messages appear: clear of the buttons of a record, which are at the top right, and of those at the bottom on phones. */
export const Toasts = () => {
  const layout = useLayout()
  return <Notifications position={inPanel.yes ? 'bottom-center' : layout === 'compact' ? 'top-right' : 'bottom-right'} />
}
