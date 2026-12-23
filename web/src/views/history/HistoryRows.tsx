import { Checkbox, VisuallyHidden } from '@mantine/core'
import { type ReactNode, memo, useEffect, useRef, useState } from 'react'
import type { Growing } from '../../api/growing'
import { useRecord } from '../../api/queries'
import type { HistoryItem, Result } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { entry } from '../../components/GrowingList'
import { FoundIn } from '../../components/FoundIn'
import { Tag } from '../../components/labels'
import rows from '../../components/Row.module.css'
import { indent, useNodes } from '../../components/useNodes'
import { formatMoment } from '../../lib/dates'
import { foldsOf, groupsOf, hiddenIn } from '../../lib/hierarchy'
import { STATE, progressText } from '../../lib/words'
import { type HistorySearch, filtersOf, hasFilters } from './criteria'
import classes from './History.module.css'
import { type Selection, select } from './selection'
import { ServiceReading, costText, serviceName } from './ServiceText'

const folds = foldsOf('history')

/**
 * Ticks every match, and reads those that have not been read yet for that. Ticking
 * only what is loaded would leave services out of an export without saying so.
 */
export function SelectAll({ list, selection }: { list: Growing<Result<'listServiceHistory'>>; selection: Selection }) {
  const [state, setState] = useState<'idle' | 'reading' | 'failed'>('idle')
  /** Failures before this attempt, which say nothing about it. */
  const failures = useRef(0)
  const { total } = list.query.data!
  // Not the jobs that are there only for context (D63).
  const items = list.query.data!.items.filter((i) => i.matches)
  const complete = items.length >= total
  const ticked = items.filter((i) => selection.has(i.task.id)).length
  const { isFetching, errorUpdateCount } = list.query

  useEffect(() => {
    if (state !== 'reading' || isFetching) return
    if (errorUpdateCount > failures.current) return setState('failed')
    if (!complete) return list.more(total)
    select(items, true)
    setState('idle')
  })
  // It says that nothing was selected, and to try again. Either can be out of date by now.
  useEffect(() => setState((s) => (s === 'failed' ? 'idle' : s)), [selection, complete])
  function change(all: boolean) {
    if (state === 'reading') return setState('idle')
    if (!all || complete) return select(items, all)
    failures.current = errorUpdateCount
    setState('reading')
    list.more(total)
  }
  return (
    <>
      <label className={classes.allRow}>
        <span className={classes.tick}>
          <Checkbox
            checked={complete && ticked === items.length}
            indeterminate={state === 'reading' || (ticked > 0 && !(complete && ticked === items.length))}
            onChange={(event) => change(event.currentTarget.checked)}
          />
        </span>
        {state === 'reading' ? 'Loading the rest to select them…' : `Select all (${total})`}
      </label>
      {state === 'failed' && (
        <p role="alert" className={classes.notAll}>Could not load every service, so the selection did not change. Try again.</p>
      )}
    </>
  )
}

/** The services read so far. Each has a box to tick for export while there is a selection, which is only while picking (D99). */
export function HistoryRows({ items, search, selection, open }: { items: HistoryItem[]; search: HistorySearch; selection: Selection | null; open: string | null }) {
  const vessel = useVessel()
  const filters = filtersOf(search)
  // What was searched for is in sight. Filtered, only jobs with a match beneath them have steps here (D63).
  const { all, nodes, closed, fold, flat } = useNodes(items, { view: search.view, filters, folds, startClosed: !hasFilters(filters) })
  const inside = hiddenIn(all, closed, (id) => selection?.has(id) ?? false)
  const holding = hiddenIn(all, closed, (id) => id === open)
  const titles = new Map(items.map((i) => [i.task.id, i.task.title]))
  return groupsOf(all, search.sort === 'recorded').map((group) => (
    <div key={String(group.undated)}>
      {group.undated && <h2 className={classes.group}>Undated</h2>}
      <ul className={classes.list} data-picking={selection ? true : undefined}>
        {nodes.filter((n) => group.ids.has(n.item.task.id)).map((node) => {
          const { task } = node.item
          return (
            <li key={task.id} className={classes.item} style={indent(node.depth)} data-selected={task.id === open || undefined} data-holding={holding.has(task.id) || undefined} {...entry(task.id)}>
              <Row
                item={node.item} ticked={selection && selection.has(task.id)} current={task.id === open} inside={inside.get(task.id) ?? 0}
                holding={holding.has(task.id)} closed={closed.has(task.id)}
                // Open and canceled work has no page in the history.
                href={task.completion ? link('service', { ...search, id: task.id }) : link('task', { id: task.id })}
                entered={search.sort === 'recorded' && vessel && task.completion ? formatMoment(task.completion.recordedAt, vessel) : null}
                partOf={task.parentTaskId} job={titles.get(task.parentTaskId ?? '')} flat={flat}
              />
              {fold(node)}
            </li>
          )
        })}
      </ul>
    </div>
  ))
}

/** Drawn again only when it changes, because there can be hundreds. */
const Row = memo(function Row({ item, href, ticked, current, entered, inside, holding, closed, partOf, job, flat }: {
  item: HistoryItem
  href: string
  /** Null while nobody is picking. */
  ticked: boolean | null
  current: boolean
  entered: string | null
  /** How many of the steps that are folded away under it are ticked. */
  inside: number
  /** The service that is open beside the list is folded away under it. */
  holding: boolean
  closed: boolean
  /** The job it is a step of, with its title if that is in the list. */
  partOf: string | null
  job: string | undefined
  flat: boolean
}) {
  const { task, targetName, matches } = item
  const done = task.completion
  const cost = done && matches && costText(done)
  const progress = progressText(task)
  return (
    <>
      {ticked === null ? null : matches ? (
        <label className={classes.tick}>
          <Checkbox aria-label={`Select ${serviceName(item)}`} checked={ticked} onChange={(event) => select([item], event.currentTarget.checked)} />
        </label>
      ) : (
        <span className={classes.noTick} />
      )}
      <a href={href} className={rows.row} data-context={!matches || undefined} data-holding={holding || undefined} aria-current={current ? 'true' : undefined}>
        <span className={rows.title}>{task.title}</span>
        <span className={rows.target}>{targetName}</span>
        {/* Indentation says it in the hierarchy, but not to a screen reader. */}
        {partOf && (flat ? <span className={rows.target}><PartOf id={partOf} title={job} /></span> : <VisuallyHidden><PartOf id={partOf} title={job} /></VisuallyHidden>)}
        <span className={rows.marks}>
          {!matches && <Tag>Context only</Tag>}
          {/* From before the filters changed. It has no box here to show it. */}
          {!matches && ticked && <strong>Selected</strong>}
          <span>{done ? <DateText date={done.serviceDate} quality={done.dateQuality} /> : STATE[task.state]}</span>
          {done?.reading && matches && done.reading.quality !== 'unknown' && <span><ServiceReading reading={done.reading} /></span>}
          {cost && <span className="numbers">{cost}</span>}
          {progress && <span>{progress}</span>}
          {/* It is no service itself, so nothing else would say that there are any. */}
          {holding ? <strong>Open service inside</strong> : closed && !matches && <span>Services inside</span>}
          {inside > 0 && <strong>{inside} selected inside</strong>}
        </span>
        {entered && <span className={rows.target}>Entered {entered}</span>}
        <FoundIn excerpts={item.foundIn} />
      </a>
    </>
  )
})

/** The job of a step. It is looked up when it is not in the list. */
function PartOf({ id, title }: { id: string; title: string | undefined }): ReactNode {
  const { data } = useRecord('shipkeeperTasks', title === undefined ? id : null)
  return <>Part of {title ?? data?.title ?? 'a job'}</>
}
