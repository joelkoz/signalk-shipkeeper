import { Button, Text } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { currentHash, hasDraft } from '../app/router'
import { inPanel } from '../lib/embedded'
import { checkSession, loginUrl, signOut, useSession } from '../session/session'
import { toast } from './toast'

/**
 * Opens the Signal K login page, which comes back here. With unsaved entries it
 * uses a new tab, because this one would lose them. This tab notices the login.
 * For someone who is signed in it switches user.
 */
export function SignInButton({ variant }: { variant?: 'default' }) {
  const { user } = useSession()
  const [busy, setBusy] = useState(false)
  const link = useRef<HTMLAnchorElement>(null)
  const switched = useRef(false)
  // The link takes the place of the button that was used, and so the keyboard's.
  useEffect(() => {
    if (user === null && switched.current && document.activeElement === document.body) link.current?.focus()
    switched.current = false
  }, [user])
  // The login belongs to the chart plotter around the panel, and its page would take the place of what was typed here.
  if (inPanel.yes) return <Text>Sign in to the chart plotter with an account that may make changes. The panel follows.</Text>
  if (user !== null) {
    const start = async () => {
      if (busy) return
      setBusy(true)
      switched.current = true
      await switchUser()
      setBusy(false)
    }
    // Not disabled meanwhile, which would lose the keyboard's place.
    return <Button variant={variant} aria-busy={busy} onClick={() => void start()}>Switch user</Button>
  }
  return (
    <Button
      component="a"
      ref={link}
      variant={variant}
      href={loginUrl(currentHash())}
      // Set at the last moment, since typing in a form does not render this again. A chart plotter's window has to know before the click (D126).
      onPointerDown={aim}
      onKeyDown={aim}
      onClick={aim}
    >
      Sign in
    </Button>
  )
}

const aim = (event: { currentTarget: HTMLAnchorElement }) => void (event.currentTarget.target = hasDraft() ? '_blank' : '')

/** Signs out first. The login page shows its form only to someone who is not signed in. */
async function switchUser() {
  // Opened before anything is waited for, or the browser blocks it.
  const tab = hasDraft() ? window.open('', '_blank') : null
  try {
    await signOut()
  } catch (error) {
    tab?.close()
    return toast.failure('Could not switch user', error)
  }
  const url = loginUrl(currentHash(), true)
  if (tab) tab.location.href = url
  else if (!hasDraft()) window.location.href = url
  // The tab was blocked, or something was entered meanwhile. This page keeps the entries, and offers to sign in.
  else await checkSession().catch(() => {})
}
