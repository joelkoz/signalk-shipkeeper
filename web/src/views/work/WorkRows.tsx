import { Anchor } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { useRecord } from '../../api/queries'
import type { Result, Task, TaskItem } from '../../api/types'
import { link } from '../../app/router'
import { entry } from '../../components/GrowingList'
import rowClasses from '../../components/Row.module.css'
import { indent, useNodes } from '../../components/useNodes'
import { WorkRow } from '../../components/WorkRow'
import { type Node, setOpen } from '../../lib/hierarchy'
import { ORIGIN } from '../../lib/words'
import type { Narrowing, WorkSearch } from './criteria'
import { type Origin, type Roots, byOrigin, foldKey, folds } from './roots'
import classes from './Work.module.css'

/** The list for narrow spaces: one block per task. In the hierarchy, they are under the roots. */
export function WorkRows({ page, roots, narrowing, old, search, selected }: {
  page: Result<'listOutstandingTasks'>
  roots: Roots | null
  /** What these rows are narrowed by. */
  narrowing: Narrowing
  /** These are the rows from before the filters changed, which carry no count. */
  old: boolean
  search: WorkSearch
  selected: string | null
}) {
  const { all, nodes, fold, flat } = useNodes(page.items, { view: search.view, filters: narrowing, folds })
  const titles = new Map(page.items.map((i) => [i.task.id, i.task.title]))
  const row = (node: Node<TaskItem>) => {
    const { task } = node.item
    return (
      <li key={task.id} {...entry(task.id)} className={classes.item} style={indent(node.depth)}>
        <div className={classes.itemBody}>
          <WorkRow item={node.item} href={link('task', { ...search, id: task.id })} selected={task.id === selected} partOf={node.depth > 0 ? titles.get(task.parentTaskId ?? '') : undefined} />
          {flat && task.parentTaskId && (
            <div className={classes.parentLink}>
              <ParentLink task={task} search={search} />
            </div>
          )}
        </div>
        {fold(node)}
      </li>
    )
  }
  if (!roots) return <ul className={rowClasses.list}>{nodes.map(row)}</ul>

  const inside = byOrigin(all)
  const shown = byOrigin(nodes)
  return (
    // Safari takes a list without bullets for no list, unless it says so.
    <ul className={rowClasses.list} role="list">
      {roots.placed.map((origin) => {
        const closed = roots.closed.has(origin)
        return (
          <li key={origin} data-root={origin}>
            <Root
              origin={origin} count={old ? undefined : roots.counts[origin]} empty={roots.counts[origin] === 0} closed={closed}
              holding={closed && inside[origin].some((n) => n.item.task.id === selected)}
              onToggle={() => setOpen(folds, foldKey(narrowing), origin, closed)}
            />
            {!closed && shown[origin].length > 0 && <ul className={`${rowClasses.list} ${classes.branch}`} role="list">{shown[origin].map(row)}</ul>}
          </li>
        )
      })}
    </ul>
  )
}

/** One root, which opens and closes as a whole because it leads nowhere else. */
function Root({ origin, count, empty, closed, holding, onToggle }: {
  origin: Origin
  count: number | undefined
  empty: boolean
  closed: boolean
  /** The task that is open beside the list is folded away under it. */
  holding: boolean
  onToggle(): void
}) {
  const Arrow = closed ? IconChevronRight : IconChevronDown
  const text = (
    <span className={classes.rootText}>
      <span className={rowClasses.title}>{ORIGIN[origin]}</span>{' '}
      {count !== undefined && <span className={classes.rootCount}>{count} {count === 1 ? 'task' : 'tasks'}</span>}{' '}
      {holding && <strong className={classes.rootHolding}>Open task inside</strong>}
    </span>
  )
  // It gets the focus if its last task goes while its button has it.
  if (empty) return <div className={classes.root} tabIndex={-1}>{text}</div>
  return (
    <button type="button" className={classes.root} aria-expanded={!closed} data-holding={holding || undefined} onClick={onToggle}>
      {text}
      <Arrow size={20} aria-hidden className={classes.rootArrow} />
    </button>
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
