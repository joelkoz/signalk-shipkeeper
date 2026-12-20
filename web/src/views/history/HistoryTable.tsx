import { Table, UnstyledButton } from '@mantine/core'
import { IconArrowDown } from '@tabler/icons-react'
import { useRecords } from '../../api/queries'
import type { Result } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { formatMoment } from '../../lib/dates'
import type { HistorySearch } from './criteria'
import classes from './History.module.css'
import { Tick, TickPage, groupsOf } from './HistoryRows'
import type { Selection } from './selection'
import { ServiceReading, costText } from './ServiceText'

/** The list for wide screens. Two of its headings change the order. */
export function HistoryTable({ page, search, selection, onSort }: {
  page: Result<'listServiceHistory'>
  search: HistorySearch
  selection: Selection
  onSort(sort: string): void
}) {
  const vessel = useVessel()
  const { data: parties } = useRecords('shipkeeperParties')
  const sort = search.sort ?? 'service'
  const heading = (by: 'service' | 'recorded', label: string) => (
    <Table.Th aria-sort={sort === by ? 'descending' : undefined}>
      <UnstyledButton className={classes.sort} onClick={() => onSort(by)}>
        {label}
        {sort === by && <IconArrowDown size={16} aria-hidden />}
      </UnstyledButton>
    </Table.Th>
  )
  const quiet = (text: string) => <span className={classes.quiet}>{text}</span>
  return (
    <Table className={classes.table} highlightOnHover highlightOnHoverColor="var(--hover)" borderColor="var(--line)">
      <Table.Thead>
        <Table.Tr>
          <Table.Th><TickPage items={page.items} selection={selection} /></Table.Th>
          {heading('service', 'Service date')}
          <Table.Th>Work</Table.Th>
          <Table.Th>For</Table.Th>
          <Table.Th>Meter reading</Table.Th>
          <Table.Th>Done by</Table.Th>
          <Table.Th>Cost</Table.Th>
          {heading('recorded', 'Entered')}
        </Table.Tr>
      </Table.Thead>
      {groupsOf(page, search.sort).map((group) => (
        <Table.Tbody key={String(group.undated)}>
          {group.undated && (
            <Table.Tr>
              <th colSpan={8} scope="rowgroup" className={classes.group}>Undated</th>
            </Table.Tr>
          )}
          {group.items.map((item) => {
            const { task, targetName } = item
            const done = task.completion!
            return (
              <Table.Tr key={task.id}>
                <Table.Td><Tick item={item} selection={selection} /></Table.Td>
                <Table.Td><DateText date={done.serviceDate} quality={done.dateQuality} /></Table.Td>
                <Table.Td miw="14rem">
                  <a href={link('service', { ...search, id: task.id })} className={classes.titleLink}>{task.title}</a>
                </Table.Td>
                <Table.Td>{targetName}</Table.Td>
                <Table.Td><ServiceReading reading={done.reading} /></Table.Td>
                <Table.Td>{done.performerId ? parties?.find((p) => p.id === done.performerId)?.displayName : quiet('Not recorded')}</Table.Td>
                <Table.Td>{costText(done) ?? quiet('Not recorded')}</Table.Td>
                <Table.Td>{vessel && formatMoment(done.recordedAt, vessel)}</Table.Td>
              </Table.Tr>
            )
          })}
        </Table.Tbody>
      ))}
    </Table>
  )
}
