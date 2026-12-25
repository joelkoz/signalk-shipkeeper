// The meters of a piece of equipment, added, read, changed and deleted where
// the equipment is shown (D17). A meter's own page has its readings history and
// counter changes.
import { ActionIcon, Button, Menu } from '@mantine/core'
import { IconDots } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Component, Meter } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
import { FormDialog } from '../../components/FormDialog'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { metersUsed } from '../../lib/meters-used'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { MeterRow } from '../dashboard/rows'
import { EnterReading } from '../meters/dialogs'
import { MeterForm } from '../meters/MeterForm'
import classes from './Equipment.module.css'

type Open = { kind: 'add' } | { kind: 'edit' | 'reading'; meter: Meter }

/** Its own meters, and those it uses from a unit it is part of (D84). */
export function UnitMeters({ unit, units }: { unit: Component; units: Component[] | undefined }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const confirm = useConfirm()
  const vessel = useVessel()
  const meters = useRecords('shipkeeperMeters')
  const infos = useMeters()
  const { data: schedules } = useRecords('shipkeeperDefinitions')
  const removal = useSave()
  const [open, setOpen] = useState<Open | null>(null)
  const used = units && meters.data ? metersUsed(unit.id, units, meters.data) : undefined
  const owner = (id: string) => units?.find((u) => u.id === id)?.displayName
  const uses = (id: string) => schedules?.filter((s) => s.meterId === id).length ?? 0
  const close = () => setOpen(null)

  async function remove(meter: Meter) {
    const sure = await confirm({
      title: `Delete ${meter.displayName}?`,
      body: 'Its readings and counter changes are deleted too. This works only if no service, due point, starting point or reminder uses them. Schedules that use it lose it, and take another meter of its kind on the equipment if there is one.',
      action: 'Delete meter', danger: true
    })
    if (sure && (await removal.operation('removeRecord', { type: 'meters', id: meter.id, expectedRevision: meter.revision }))) {
      toast.success(`${meter.displayName} was deleted.`)
    }
  }
  const reading = open?.kind === 'reading' ? infos?.get(open.meter.id) : undefined
  return (
    <>
      <Panel
        title="Meters"
        count={used?.length}
        flush
        fold="unit/meters"
        notice={<SaveNotice save={removal} />}
        problem={<QueryProblem query={meters} what="its meters" />}
        actions={
          canWrite && unit.status === 'installed' && (
            <Button variant="subtle" px="xs" onClick={() => setOpen({ kind: 'add' })}>
              Add meter
            </Button>
          )
        }
      >
        <QueryState query={meters} what="its meters">
          {() =>
            used?.length ? (
              <ul className={rows.list} aria-label="Meters">
                {used.map((m) => (
                  <li key={m.id} className={classes.meter}>
                    <MeterRow meter={m} />
                    {m.componentId !== unit.id ? (
                      <p className={classes.none}>From {owner(m.componentId) ?? 'the unit it is part of'}</p>
                    ) : (
                      canWrite && (
                        <Menu position="bottom-end" width={220}>
                          <Menu.Target>
                            <ActionIcon variant="subtle" color="gray" size="xl" className={classes.meterActions} aria-label={`Actions for ${m.displayName}`}>
                              <IconDots size={20} aria-hidden />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            {m.sourceMode !== 'signalk' && <Menu.Item mih={44} onClick={() => setOpen({ kind: 'reading', meter: m })}>Enter reading</Menu.Item>}
                            <Menu.Item mih={44} onClick={() => setOpen({ kind: 'edit', meter: m })}>Edit meter</Menu.Item>
                            <Menu.Divider />
                            <Menu.Item mih={44} color="red" disabled={offline} onClick={() => void remove(m)}>Delete…</Menu.Item>
                          </Menu.Dropdown>
                        </Menu>
                      )
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={classes.none}>No meter. Add one if its tasks go by hours or another count.</p>
            )
          }
        </QueryState>
      </Panel>
      <FormDialog
        opened={open !== null} onClose={close}
        title={open?.kind === 'add' ? `Add a meter to ${unit.displayName}` : open?.kind === 'edit' ? `Edit ${open.meter.displayName}` : 'Enter reading'}
      >
        {open?.kind === 'add' && <MeterForm meter={null} component={unit.id} onSaved={close} onCancel={close} />}
        {open?.kind === 'edit' && <MeterForm meter={open.meter} onSaved={close} onCancel={close} />}
        {open?.kind === 'reading' && reading && vessel && <EnterReading info={reading} vessel={vessel} uses={uses(open.meter.id)} onClose={close} />}
      </FormDialog>
    </>
  )
}
