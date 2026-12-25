import { type ReactNode, memo } from 'react'
import type { TaskItem } from '../api/types'
import { progressText } from '../lib/words'
import { DueText } from './DueText'
import { FoundIn } from './FoundIn'
import { PriorityLabel, SeverityLabel, StatusLabel, Tag } from './labels'
import classes from './Row.module.css'

/** One outstanding task as a row that opens it. Used wherever tasks are listed. A long list draws again with every block, so it is kept. */
export const WorkRow = memo(function WorkRow({ item, href, selected, hideStatus, extra }: {
  item: TaskItem
  href: string
  selected?: boolean
  /** When the list is already about one status. */
  hideStatus?: boolean
  extra?: ReactNode
}) {
  const { task, targetName, evaluation, matches } = item
  const progress = progressText(task)
  return (
    <a href={href} className={classes.row} data-selected={selected || undefined} data-context={!matches || undefined} aria-current={selected ? 'true' : undefined}>
      <span className={classes.title}>{task.title}</span>
      <span className={classes.marks}>
        <span className={classes.target}>{targetName}</span>
        {!matches && <Tag>Context only</Tag>}
        {!hideStatus && matches && <StatusLabel status={evaluation.status} />}
        <SeverityLabel severity={task.severity} />
        <PriorityLabel priority={task.priority} />
        {progress && <span>{progress}</span>}
        {extra}
      </span>
      {task.due && (
        <span className={classes.due}>
          <DueText due={task.due} evaluation={evaluation} />
        </span>
      )}
      <FoundIn excerpts={item.foundIn} />
    </a>
  )
})
