import { Anchor } from '@mantine/core'
import { useRecord } from '../../api/queries'
import type { Result, Task } from '../../api/types'
import { link } from '../../app/router'
import { entry } from '../../components/GrowingList'
import rowClasses from '../../components/Row.module.css'
import { indent, useNodes } from '../../components/useNodes'
import { WorkRow } from '../../components/WorkRow'
import { closedJobs } from '../../lib/hierarchy'
import { type WorkSearch, filtersOf } from './criteria'
import classes from './Work.module.css'

const jobs = closedJobs('tasks')

/** The list for narrow spaces: one block per task. */
export function WorkRows({ page, search, selected }: { page: Result<'listOutstandingTasks'>; search: WorkSearch; selected: string | null }) {
  const { nodes, fold, flat } = useNodes(page.items, { view: search.view, filters: filtersOf(search), jobs })
  return (
    <ul className={rowClasses.list}>
      {nodes.map((node) => {
        const { task } = node.item
        return (
          <li key={task.id} {...entry(task.id)} className={classes.item} style={indent(node.depth)}>
            <div className={classes.itemBody}>
              <WorkRow item={node.item} href={link('task', { ...search, id: task.id })} selected={task.id === selected} />
              {flat && task.parentTaskId && (
                <div className={classes.parentLink}>
                  <ParentLink task={task} search={search} />
                </div>
              )}
            </div>
            {fold(node)}
          </li>
        )
      })}
    </ul>
  )
}

/** In the flat view, the job that a step belongs to. */
function ParentLink({ task, search }: { task: Task; search: WorkSearch }) {
  const { data } = useRecord('shipkeeperTasks', task.parentTaskId)
  if (!task.parentTaskId) return null
  return (
    <Anchor href={link('task', { ...search, id: task.parentTaskId })} inherit>
      Part of {data?.title ?? 'a job'}
    </Anchor>
  )
}
