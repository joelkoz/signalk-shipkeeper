import { Table, UnstyledButton } from '@mantine/core'
import { IconArrowDown } from '@tabler/icons-react'
import type { Result } from '../../api/types'
import { link } from '../../app/router'
import { DueText } from '../../components/DueText'
import { PriorityLabel, SeverityLabel, StatusLabel, Tag } from '../../components/labels'
import { usePartyName } from '../../components/names'
import { progressText } from '../../lib/words'
import type { WorkSearch } from './criteria'
import type { WorkSort } from './preferences'
import { ParentLink, useNodes } from './useNodes'
import classes from './Work.module.css'

/** The list for wide screens. Its headings change the sort. */
export function WorkTable({ page, search, sort, onSort }: {
  page: Result<'listWork'>
  search: WorkSearch
  sort: WorkSort
  onSort(sort: WorkSort): void
}) {
  const { nodes, fold, flat } = useNodes(page, search)
  const heading = (by: WorkSort, label: string) => (
    <Table.Th aria-sort={sort === by ? 'descending' : undefined}>
      <UnstyledButton className={classes.sort} onClick={() => onSort(by)} aria-label={`Sort by ${label.toLowerCase()}`}>
        {label}
        {sort === by && <IconArrowDown size={16} aria-hidden />}
      </UnstyledButton>
    </Table.Th>
  )
  return (
    <Table className={classes.table} highlightOnHover highlightOnHoverColor="var(--hover)" borderColor="var(--line)">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Task</Table.Th>
          <Table.Th>For</Table.Th>
          {heading('due', 'Status')}
          <Table.Th>Due</Table.Th>
          {heading('severity', 'Severity')}
          {heading('priority', 'Priority')}
          <Table.Th>Assigned to</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {nodes.map((node) => {
          const { task, targetName, evaluation, matches } = node.item
          const progress = progressText(task)
          return (
            <Table.Tr key={task.id} data-context={!matches || undefined}>
              <Table.Td>
                <div className={classes.name} style={{ paddingInlineStart: `${node.depth * 1.5}rem` }}>
                  <div>
                    <a href={link('task', { ...search, id: task.id })} className={classes.titleLink}>
                      {task.title}
                    </a>
                    <div className={classes.below}>
                      {!matches && <Tag>Context only</Tag>}
                      {progress && <span>{progress}</span>}
                      {flat && <ParentLink task={task} search={search} />}
                    </div>
                  </div>
                  <span className={classes.fold}>{fold(node)}</span>
                </div>
              </Table.Td>
              <Table.Td>{targetName}</Table.Td>
              <Table.Td>{matches && <StatusLabel status={evaluation.status} />}</Table.Td>
              <Table.Td>{task.due && <DueText due={task.due} evaluation={evaluation} />}</Table.Td>
              <Table.Td><SeverityLabel severity={task.severity} always /></Table.Td>
              <Table.Td><PriorityLabel priority={task.priority} always /></Table.Td>
              <Table.Td><Assignee id={task.assigneeId} /></Table.Td>
            </Table.Tr>
          )
        })}
      </Table.Tbody>
    </Table>
  )
}

function Assignee({ id }: { id: string | null }) {
  const name = usePartyName(id)
  return id ? <>{name}</> : <span className={classes.quiet}>Unassigned</span>
}
