import { notifications } from '@mantine/notifications'
import type { ReactNode } from 'react'
import { explain } from '../api/errors'

/** Brief news that needs no answer. Anything a person must act on belongs in the page. */
export const toast = {
  success: (message: ReactNode) => void notifications.show({ message, color: 'teal' }),
  /** Something is left to do elsewhere, so it stays until closed. */
  attention: (title: string, message: ReactNode) => void notifications.show({ title, message, color: 'yellow', autoClose: false }),
  failure: (title: string, error: unknown) =>
    void notifications.show({ title, message: explain(error), color: 'red', autoClose: 12_000 })
}
