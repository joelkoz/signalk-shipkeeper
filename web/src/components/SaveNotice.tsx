import { Alert, Loader, Stack } from '@mantine/core'
import { useEffect, useRef } from 'react'
import { ApiError, explain, outcomeOf } from '../api/errors'
import { useSession } from '../session/session'
import { SignInButton } from './SignInButton'
import type { Save } from './useSave'

/** "Not saved" is a promise that nothing was stored, so it appears only when that is certain. */
const TITLES = { unsaved: 'Not saved', unknown: 'Not confirmed', saved: 'Already saved' }

/** What is happening to a save, beside the button that started it. */
export function SaveNotice({ save, fieldsShown = false }: { save: Save; fieldsShown?: boolean }) {
  const { user, secured, canWrite } = useSession()
  const alert = useRef<HTMLDivElement>(null)
  // Here too, since a dialog covers the sign-in page behind it.
  const signIn = secured && !canWrite && <SignInButton variant="default" />
  useEffect(() => {
    if (save.error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [save.error])

  if (save.status === 'unknown' || save.status === 'checking') {
    return (
      <Alert color="yellow" icon={<Loader size="sm" color="yellow" />} title="Not confirmed yet" role="status">
        The boat gave no clear answer, so it is not known whether this was saved. ShipKeeper keeps checking.
      </Alert>
    )
  }
  if (save.error) {
    const only = fieldsShown && save.error instanceof ApiError && Object.keys(save.error.fields).length > 0
    const outcome = outcomeOf(save.error)
    return (
      <Alert ref={alert} color={outcome === 'unsaved' ? 'red' : 'yellow'} title={TITLES[outcome]} role="alert">
        <Stack gap="sm" align="flex-start">
          {only ? 'Check the marked fields.' : explain(save.error)}
          {signIn}
        </Stack>
      </Alert>
    )
  }
  if (save.accountChanged) {
    return (
      <Alert color="yellow" title="The account changed">
        <Stack gap="sm" align="flex-start">
          {user ? `${user} is signed in now. ` : 'You are signed out now. '}
          Your entries are still here, and nothing is sent until you confirm it.
          {signIn}
        </Stack>
      </Alert>
    )
  }
  return null
}
