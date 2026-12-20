import { Button, Group, Text } from '@mantine/core'
import { link } from '../../app/router'
import { Panel } from '../../components/Panel'
import { useSession } from '../../session/session'

export function GettingStarted() {
  const { canWrite } = useSession()
  return (
    <Panel title="Set up your boat">
      <Text mb="md">
        Start with the equipment aboard. Then enter the service you already have records for, so ShipKeeper knows what is due
        next.
      </Text>
      {canWrite && (
        <Group>
          <Button component="a" href={link('equipment')}>
            Set up equipment
          </Button>
          <Button component="a" href={link('newService')} variant="default">
            Enter past service
          </Button>
        </Group>
      )}
    </Panel>
  )
}
