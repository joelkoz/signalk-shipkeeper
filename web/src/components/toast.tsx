import { notifications } from '@mantine/notifications'
import type { ReactNode } from 'react'
import { explain } from '../api/errors'
import { inPanel } from '../lib/embedded'

const NEWS = 'news'
/** Brief news that needs no answer. Anything a person must act on belongs in the page. */
export const toast = {
  success(message: ReactNode) {
    // Beside a chart there is room for one, and it must not lie on the buttons for long.
    if (inPanel.yes) notifications.hide(NEWS)
    notifications.show({ message, color: 'teal', ...(inPanel.yes ? { id: NEWS, autoClose: typeof message === 'string' && message.length < 40 ? 3000 : 10_000 } : {}) })
  },
  /** Takes the last good news away, as when a form opens beneath it in the panel. */
  clear: () => void notifications.hide(NEWS),
  /** Something is left to do elsewhere, so it stays until closed. */
  attention: (title: string, message: ReactNode) => void notifications.show({ title, message, color: 'yellow', autoClose: false }),
  failure: (title: string, error: unknown) =>
    void notifications.show({ title, message: explain(error), color: 'red', autoClose: 12_000 })
}
