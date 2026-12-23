import type { Result } from '../../api/types'
import { link } from '../../app/router'
import { entry } from '../../components/GrowingList'
import rowClasses from '../../components/Row.module.css'
import { WorkRow } from '../../components/WorkRow'
import type { WorkSearch } from './criteria'
import { ParentLink, useNodes } from './useNodes'
import classes from './Work.module.css'

/** The list for narrow spaces: one block per task. */
export function WorkRows({ page, search, selected }: { page: Result<'listOutstandingTasks'>; search: WorkSearch; selected: string | null }) {
  const { nodes, fold, flat } = useNodes(page, search)
  return (
    <ul className={rowClasses.list}>
      {nodes.map((node) => {
        const { task } = node.item
        return (
          <li key={task.id} {...entry(task.id)} className={classes.item} style={{ paddingInlineStart: `${Math.min(node.depth, 4)}rem` }}>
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
