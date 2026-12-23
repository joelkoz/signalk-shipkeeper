// The account, at the foot of the sidebar, and the theme, in Settings. More has both on a phone (D92).
import { Popover, SegmentedControl, Stack, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core'
import { IconUserCircle } from '@tabler/icons-react'
import { useEffect, useId, useRef, useState } from 'react'
import { SignInButton } from '../components/SignInButton'
import { useSession } from '../session/session'
import { currentHash, useLocation } from './router'
import classes from './Shell.module.css'

/** Who is signed in and what that allows, in plain words. */
export function useAccountText(): { name: string; access: string } {
  const { secured, user, canRead, canWrite } = useSession()
  if (!secured) return { name: 'Shared access', access: 'Signal K security is off, so anyone aboard can make changes.' }
  if (user === null && !canRead) return { name: 'Guest', access: 'Sign in to view records.' }
  if (user === null) return { name: 'Guest', access: 'You can view records. Sign in to make changes.' }
  return { name: user, access: canWrite ? 'You can make changes.' : 'This account can view but not change records.' }
}

/** The theme, which this browser remembers. */
export function Appearance() {
  const { colorScheme, setColorScheme } = useMantineColorScheme()
  return (
    <SegmentedControl
      fullWidth
      aria-label="Appearance"
      value={colorScheme}
      onChange={(value) => setColorScheme(value as typeof colorScheme)}
      data={[
        { value: 'auto', label: 'Auto' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' }
      ]}
    />
  )
}

export function SignInLink() {
  const { secured } = useSession()
  return secured && <SignInButton variant="default" />
}

/** At the foot of the sidebar: who is signed in, and what opens to change that. */
export function Account() {
  const { user } = useSession()
  const { access } = useAccountText()
  const [opened, setOpened] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const text = useId()
  useLocation()
  const address = currentHash()
  useEffect(() => setOpened(false), [address])
  // Wherever the focus is by now.
  useEffect(() => {
    if (!opened) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.stopImmediatePropagation()
      setOpened(false)
      button.current?.focus()
    }
    window.addEventListener('keydown', escape, { capture: true })
    return () => window.removeEventListener('keydown', escape, { capture: true })
  }, [opened])
  return (
    <Popover opened={opened} onChange={setOpened} position="right-end" width={280} trapFocus>
      <Popover.Target>
        <UnstyledButton ref={button} className={classes.link} aria-label={user === null ? 'Account' : `Account: ${user}`} onClick={() => setOpened(!opened)}>
          <IconUserCircle size={22} stroke={1.6} aria-hidden />
          <span className={classes.name}>{user ?? 'Account'}</span>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown p="md" aria-describedby={text}>
        <Stack gap="sm" align="flex-start">
          <div>
            {user !== null && <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{user}</Text>}
            <Text id={text}>{access}</Text>
          </div>
          <SignInLink />
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
