import { Notifications } from '@mantine/notifications'
import { useLayout } from '../app/layout'

/** Where messages appear: clear of the buttons of a record, which are at the top right, and of those at the bottom on phones. */
export const Toasts = () => <Notifications position={useLayout() === 'compact' ? 'top-right' : 'bottom-right'} />
