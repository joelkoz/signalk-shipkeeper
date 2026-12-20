import { Button } from '@mantine/core'
import { currentHash, hasDraft } from '../app/router'
import { loginUrl } from '../session/session'

/**
 * Opens the Signal K login page, which comes back here. With unsaved entries it
 * uses a new tab, because this one would lose them. This tab notices the login.
 */
export function SignInButton({ label = 'Sign in', variant }: { label?: string; variant?: 'default' }) {
  return (
    <Button
      component="a"
      variant={variant}
      href={loginUrl(currentHash())}
      onClick={(event) => {
        // Set now, since typing in a form does not render this again.
        event.currentTarget.target = hasDraft() ? '_blank' : ''
      }}
    >
      {label}
    </Button>
  )
}
