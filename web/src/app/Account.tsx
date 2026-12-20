import { Menu, SegmentedControl, Stack, Text, UnstyledButton, useMantineColorScheme } from '@mantine/core'
import { IconUserCircle } from '@tabler/icons-react'
import { SignInButton } from '../components/SignInButton'
import { useSession } from '../session/session'
import classes from './Shell.module.css'

/** Who is signed in and what that allows, in plain words. */
export function useAccountText(): { name: string; access: string } {
  const { secured, user, canWrite } = useSession()
  if (!secured) return { name: 'Shared access', access: 'Signal K security is off, so anyone aboard can make changes.' }
  if (user === null) return { name: 'Guest', access: 'You can view records. Sign in to make changes.' }
  return { name: user, access: canWrite ? 'You can make changes.' : 'This account can view but not change records.' }
}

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
  const { secured, user } = useSession()
  if (!secured) return null
  return <SignInButton variant="default" label={user === null ? 'Sign in' : 'Switch account'} />
}

/** Account and appearance, at the foot of the sidebar. */
export function Account({ open }: { open: boolean }) {
  const { name, access } = useAccountText()
  return (
    <Menu position="right-end" width={280} withinPortal>
      <Menu.Target>
        <UnstyledButton className={classes.link} aria-label={`Account: ${name}`}>
          <IconUserCircle size={22} stroke={1.6} aria-hidden />
          <span>{open ? name : 'Account'}</span>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown p="md">
        <Stack gap="sm">
          <div>
            <Text fw={600}>{name}</Text>
            <Text c="dimmed">{access}</Text>
          </div>
          <Appearance />
          <SignInLink />
        </Stack>
      </Menu.Dropdown>
    </Menu>
  )
}
