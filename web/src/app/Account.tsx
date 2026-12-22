// The account and the theme, which Settings shows at every width and More on a phone (D92).
import { SegmentedControl, useMantineColorScheme } from '@mantine/core'
import { SignInButton } from '../components/SignInButton'
import { useSession } from '../session/session'

/** Who is signed in and what that allows, in plain words. */
export function useAccountText(): { name: string; access: string } {
  const { secured, user, canWrite } = useSession()
  if (!secured) return { name: 'Shared access', access: 'Signal K security is off, so anyone aboard can make changes.' }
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
  const { secured, user } = useSession()
  if (!secured) return null
  return <SignInButton variant="default" label={user === null ? 'Sign in' : 'Switch account'} />
}
