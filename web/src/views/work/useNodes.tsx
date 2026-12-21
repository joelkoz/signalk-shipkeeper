import { ActionIcon, Anchor } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { useRecord } from '../../api/queries'
import type { Result, Task } from '../../api/types'
import { link } from '../../app/router'
import { useStore } from '../../lib/store'
import { type WorkSearch, filtersOf } from './criteria'
import { type Node, closedFor, closedJobs, toNodes, toggle, visible } from './hierarchy'

/** The rows to show for a page, in either view, and the control that folds a job. */
export function useNodes(page: Result<'listOutstandingTasks'>, search: WorkSearch) {
  const filters = JSON.stringify(filtersOf(search))
  const closed = closedFor(useStore(closedJobs), filters)
  const flat = search.view === 'flat'
  const nodes: Node[] = flat ? page.items.map((item) => ({ item, depth: 0, children: 0 })) : visible(toNodes(page.items), closed)
  const fold = ({ item: { task }, children }: Node) => {
    if (!children) return null
    const open = !closed.has(task.id)
    return (
      <ActionIcon color="gray" onClick={() => toggle(filters, task.id)} aria-expanded={open} aria-label={`Steps of ${task.title}`}>
        {open ? <IconChevronDown size={20} /> : <IconChevronRight size={20} />}
      </ActionIcon>
    )
  }
  return { nodes, fold, flat }
}

/** In the flat view, the job that a step belongs to. */
export function ParentLink({ task, search }: { task: Task; search: WorkSearch }) {
  const { data } = useRecord('shipkeeperTasks', task.parentTaskId)
  if (!task.parentTaskId) return null
  return (
    <Anchor href={link('task', { ...search, id: task.parentTaskId })} inherit>
      Part of {data?.title ?? 'a job'}
    </Anchor>
  )
}
