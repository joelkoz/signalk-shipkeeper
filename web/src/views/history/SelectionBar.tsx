import { Button, CloseButton, Stack, Text } from '@mantine/core'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { HistoryItem } from '../../api/types'
import { DateText } from '../../components/DateField'
import rows from '../../components/Row.module.css'
import { FormDialog } from '../../components/FormDialog'
import classes from './History.module.css'
import { type Selection, clearSelection, deselect } from './selection'
import { serviceName } from './ServiceText'

/** Says how many services are ticked, also those that the filters hide, and lets them be reviewed or cleared (D78). */
export function SelectionBar({ selection, onExport }: { selection: Selection; onExport(): void }) {
  const [reviewing, setReviewing] = useState(false)
  // A service corrected since it was ticked shows its present details.
  const { data: services } = useRecords('shipkeeperTasks', { state: 'completed' }, { enabled: reviewing })
  const latest = (item: HistoryItem): HistoryItem => ({ ...item, task: services?.find((t) => t.id === item.task.id) ?? item.task })
  return (
    <div className={classes.selection} role="group" aria-label="Selected services">
      <span role="status">{selection.size} selected</span>
      <Button variant="default" onClick={() => setReviewing(true)}>Review</Button>
      <Button variant="default" onClick={clearSelection}>Clear</Button>
      <Button onClick={onExport}>Export selected</Button>
      {reviewing && <FormDialog opened onClose={() => setReviewing(false)} title="Selected services" size="lg">
        <Stack>
          <ul className={classes.documents}>
            {[...selection.values()].map(latest).map((item) => (
              <li key={item.task.id} className={classes.item}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className={rows.title}>{item.task.title}</span>
                  <Text c="dimmed">
                    {item.targetName} · <DateText date={item.task.completion!.serviceDate} quality={item.task.completion!.dateQuality} />
                  </Text>
                </span>
                <CloseButton size={44} aria-label={`Remove ${serviceName(item)}`} onClick={() => deselect([item.task.id])} />
              </li>
            ))}
          </ul>
          <Button onClick={() => setReviewing(false)}>Done</Button>
        </Stack>
      </FormDialog>}
    </div>
  )
}
