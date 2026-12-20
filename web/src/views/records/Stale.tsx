import { Text } from '@mantine/core'
import { ApiError } from '../../api/errors'
import type { Save } from '../../components/useSave'

/** After a refusal because the record changed: the action applies only to what was on screen when it was chosen. */
export function Stale({ save, children }: { save: Save; children: string }) {
  return save.error instanceof ApiError && save.error.code === 'staleRevision' ? <Text role="status">{children}</Text> : null
}
