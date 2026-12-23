import { Checkbox } from '@mantine/core'
import { memo, useEffect, useRef, useState } from 'react'
import type { Growing } from '../../api/growing'
import type { HistoryItem, Result } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { entry } from '../../components/GrowingList'
import rows from '../../components/Row.module.css'
import { formatMoment } from '../../lib/dates'
import type { HistorySearch } from './criteria'
import classes from './History.module.css'
import { type Selection, select } from './selection'
import { ServiceReading, costText, serviceName } from './ServiceText'

/** Undated services form their own group, unless the list is ordered by entry (D42). */
function groupsOf(all: HistoryItem[], sort: HistorySearch['sort']): { undated: boolean; items: HistoryItem[] }[] {
  if (sort === 'recorded') return [{ undated: false, items: all }]
  const dated = all.filter((i) => i.task.completion!.serviceDate !== null)
  const undated = all.filter((i) => i.task.completion!.serviceDate === null)
  return [{ undated: false, items: dated }, { undated: true, items: undated }].filter((g) => g.items.length)
}

/**
 * Ticks every match, and reads those that have not been read yet for that. Ticking
 * only what is loaded would leave services out of an export without saying so.
 */
export function SelectAll({ list, selection }: { list: Growing<Result<'listServiceHistory'>>; selection: Selection }) {
  const [state, setState] = useState<'idle' | 'reading' | 'failed'>('idle')
  /** Failures before this attempt, which say nothing about it. */
  const failures = useRef(0)
  const { items, total } = list.query.data!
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

/** The services read so far, each with a box to tick for export. */
export function HistoryRows({ items, search, selection, open }: { items: HistoryItem[]; search: HistorySearch; selection: Selection; open: string | null }) {
  const vessel = useVessel()
  return groupsOf(items, search.sort).map((group) => (
    <div key={String(group.undated)}>
      {group.undated && <h2 className={classes.group}>Undated</h2>}
      <ul className={classes.list}>
        {group.items.map((item) => (
          <Row
            key={item.task.id} item={item} href={link('service', { ...search, id: item.task.id })} ticked={selection.has(item.task.id)} current={item.task.id === open}
            entered={search.sort === 'recorded' && vessel ? formatMoment(item.task.completion!.recordedAt, vessel) : null}
          />
        ))}
      </ul>
    </div>
  ))
}

/** Drawn again only when it changes, because there can be hundreds. */
const Row = memo(function Row({ item, href, ticked, current, entered }: { item: HistoryItem; href: string; ticked: boolean; current: boolean; entered: string | null }) {
  const { task, targetName } = item
  const done = task.completion!
  const cost = costText(done)
  return (
    <li className={classes.item} data-selected={current || undefined} {...entry(task.id)}>
      <label className={classes.tick}>
        <Checkbox aria-label={`Select ${serviceName(item)}`} checked={ticked} onChange={(event) => select([item], event.currentTarget.checked)} />
      </label>
      <a href={href} className={rows.row} aria-current={current ? 'true' : undefined}>
        <span className={rows.title}>{task.title}</span>
        <span className={rows.target}>{targetName}</span>
        <span className={rows.marks}>
          <span>
            <DateText date={done.serviceDate} quality={done.dateQuality} />
          </span>
          {done.reading && done.reading.quality !== 'unknown' && <span><ServiceReading reading={done.reading} /></span>}
          {cost && <span className="numbers">{cost}</span>}
        </span>
        {entered && <span className={rows.target}>Entered {entered}</span>}
      </a>
    </li>
  )
})
