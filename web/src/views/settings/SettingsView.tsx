import { Alert, Button, SimpleGrid, Stack, Switch, Text } from '@mantine/core'
import { useRef, useState } from 'react'
import { useOperation } from '../../api/queries'
import type { GenerationStatus } from '../../api/types'
import { Appearance, SignInLink, useAccountText } from '../../app/Account'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { Facts } from '../../components/Facts'
import { PageHeader, PageTop } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { formatMoment } from '../../lib/dates'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { settingsIntent } from './intents'
import classes from './Settings.module.css'

export default function SettingsView() {
  const status = useOperation('getGenerationStatus', {})
  return (
    <div className={classes.page}>
      <PageTop>
        <PageHeader title="Settings" />
      </PageTop>
      <Stack>
        {/* Needs nothing from the server's settings, so it is there while they load and if they cannot be. */}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Account />
          <Theme />
        </SimpleGrid>
        <QueryState query={status} what="the settings">
          {(data) => (
            <>
              <Generation status={data} />
              <Agents status={data} />
              <About status={data} />
            </>
          )}
        </QueryState>
      </Stack>
    </div>
  )
}

function Account() {
  const { name, access } = useAccountText()
  return (
    <Panel title="Account">
      <Stack gap="sm" align="flex-start">
        <div>
          <Text fw={600}>{name}</Text>
          <Text>{access}</Text>
        </div>
        <SignInLink />
      </Stack>
    </Panel>
  )
}

function Theme() {
  return (
    <Panel title="Appearance">
      <Stack gap="sm">
        <Text>Auto follows this device. Your choice applies to this browser only.</Text>
        <Appearance />
      </Stack>
    </Panel>
  )
}

function Generation({ status: { settings, failure, lastSuccessAt } }: { status: GenerationStatus }) {
  const vessel = useVessel()
  return (
    <Panel title="Automatic tasks" actions={<Button variant="default" component="a" href={link('generation')}>Change</Button>}>
      <Stack gap="sm" pb="xs">
        {failure && <Text className={classes.failed}>The last check failed. Open this setting for details.</Text>}
        <Facts
          items={[
            ['Status', settings.enabled ? 'On' : 'Off'],
            ['Last successful check', vessel && (lastSuccessAt ? formatMoment(lastSuccessAt, vessel) : 'Never')],
            ['Run history', `Kept for ${settings.retentionDays} ${settings.retentionDays === 1 ? 'day' : 'days'}`]
          ]}
        />
      </Stack>
    </Panel>
  )
}

/** The switch for AI agents, with the address they use and what access means (D46, D47). */
function Agents({ status: { settings } }: { status: GenerationStatus }) {
  const { canWrite, secured } = useSession()
  const offline = useOffline()
  const save = useSave()
  const address = `${window.location.origin}/plugins/signalk-shipkeeper/mcp`
  async function change(mcpEnabled: boolean) {
    if (await save.run(settingsIntent(settings.revision, { mcpEnabled }))) toast.success(mcpEnabled ? 'Agents can connect.' : 'Agents can no longer connect.')
  }
  return (
    <Panel title="AI agents (MCP)">
      <Stack>
        <div className={classes.switch}>
          <Text>An AI agent can connect to ShipKeeper to read and enter records for you, such as equipment from a survey or services from invoices.</Text>
          <Switch size="lg" label={settings.mcpEnabled ? 'On' : 'Off'} aria-label="Let AI agents connect" checked={settings.mcpEnabled} disabled={!canWrite || offline || save.busy} onChange={(e) => void change(e.currentTarget.checked)} />
        </div>
        <SaveNotice save={save} />
        {settings.mcpEnabled && (
          <>
            <div>
              <Text fw={500} mb={4}>Address for the agent</Text>
              <Address text={address} />
            </div>
            <Alert color={secured ? 'gray' : 'yellow'} title={secured ? 'Who can use it' : 'Signal K security is off'}>
              {secured
                ? 'The agent signs in with a Signal K access token and can do whatever that account can do. Use a read-only account if it should only look.'
                : 'Any program that can reach this address can read and change every ShipKeeper record. Turn on security in Signal K to limit that.'}{' '}
              Keep the address on the boat’s network or your VPN, not on the public internet.
            </Alert>
          </>
        )}
      </Stack>
    </Panel>
  )
}

/** Browsers only copy for a page on HTTPS, which most boats do not use, so otherwise the text is selected. */
function Address({ text }: { text: string }) {
  const code = useRef<HTMLElement>(null)
  const [hint, setHint] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setHint('Copied.')
    } catch {
      window.getSelection()?.selectAllChildren(code.current!)
      setHint('Selected. Copy it with your device’s copy command.')
    }
  }
  return (
    <div className={classes.address}>
      <code ref={code}>{text}</code>
      <Button variant="default" onClick={() => void copy()}>Copy</Button>
      <Text role="status" c="dimmed">{hint}</Text>
    </div>
  )
}

function About({ status: { settings } }: { status: GenerationStatus }) {
  const { data, error } = useOperation('getStatus', {})
  return (
    <Panel title="About">
      <Stack gap="sm">
        <Facts items={[['ShipKeeper version', data?.version ?? (error && 'Could not be read')], ['Time zone aboard', settings.serverTimeZone]]} />
        <Text c="dimmed">
          Dates follow the time zone of the Signal K server. Your records and files are stored there too, so include its data
          folder in your backups.
        </Text>
      </Stack>
    </Panel>
  )
}
