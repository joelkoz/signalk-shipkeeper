import { Alert } from '@mantine/core'
import { useSession } from '../session/session'

/** Says up front that nothing here can be saved. The form stays, so a draft survives signing in again. */
export function ViewOnly() {
  const { canWrite } = useSession()
  if (canWrite) return null
  return (
    <Alert color="gray" title="View only" mb="md">
      Your account can view but not change these records.
    </Alert>
  )
}
