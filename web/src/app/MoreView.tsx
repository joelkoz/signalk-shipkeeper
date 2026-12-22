import { Stack, Text } from '@mantine/core'
import { IconChevronRight } from '@tabler/icons-react'
import { PageHeader } from '../components/PageHeader'
import { Panel } from '../components/Panel'
import { Appearance, SignInLink, useAccountText } from './Account'
import { DESTINATIONS } from './destinations'
import { chooseScreen } from './router'
import classes from './Shell.module.css'

export default function MoreView() {
  const { name, access } = useAccountText()
  return (
    <>
      <PageHeader title="More" />
      <Stack>
        <Panel flush>
          <nav aria-label="More pages">
            {DESTINATIONS.filter((d) => !d.primary).map((d) => (
              <a key={d.label} href={d.href} className={classes.moreLink} onClick={(event) => chooseScreen(event, d.href, false, false)}>
                <d.icon size={22} stroke={1.6} aria-hidden />
                <span>{d.label}</span>
                <IconChevronRight size={18} aria-hidden />
              </a>
            ))}
          </nav>
        </Panel>
        <Panel title={name}>
          <Stack>
            <Text>{access}</Text>
            <SignInLink />
            <div>
              <Text mb={4}>Appearance</Text>
              <Appearance />
            </div>
          </Stack>
        </Panel>
      </Stack>
    </>
  )
}
