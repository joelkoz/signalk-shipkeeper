import { Checkbox } from '@mantine/core'
import type { HistoryItem, Result } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import rows from '../../components/Row.module.css'
import { formatMoment } from '../../lib/dates'
import type { HistorySearch } from './criteria'
import classes from './History.module.css'
import { type Selection, select } from './selection'
import { ServiceReading, costText, serviceName } from './ServiceText'

type Page = Result<'listServiceHistory'>

/** Undated services form their own group, unless the list is ordered by entry (D42). */
export function groupsOf(page: Page, sort: HistorySearch['sort']): { undated: boolean; items: HistoryItem[] }[] {
  if (sort === 'recorded') return [{ undated: false, items: page.items }]
  const dated = page.items.filter((i) => i.task.completion!.serviceDate !== null)
  const undated = page.items.filter((i) => i.task.completion!.serviceDate === null)
  return [{ undated: false, items: dated }, { undated: true, items: undated }].filter((g) => g.items.length)
}

export function Tick({ item, selection }: { item: HistoryItem; selection: Selection }) {
  return (
    <label className={classes.tick}>
      <Checkbox
        aria-label={`Select ${serviceName(item)}`}
        checked={selection.has(item.task.id)}
        onChange={(event) => select([item], event.currentTarget.checked)}
      />
    </label>
  )
}
export function TickPage({ items, selection, label }: { items: HistoryItem[]; selection: Selection; label?: string }) {
  const ticked = items.filter((i) => selection.has(i.task.id)).length
  return (
    <label className={label ? classes.allRow : classes.tick}>
      <span className={label ? classes.tick : undefined}>
        <Checkbox
          aria-label="Select every service on this page"
          checked={ticked === items.length}
          indeterminate={ticked > 0 && ticked < items.length}
          onChange={(event) => select(items, event.currentTarget.checked)}
        />
      </span>
      {label}
    </label>
  )
}

/** The list for phones, tablets and the pane beside an open service. */
export function HistoryRows({ page, search, selection, open }: { page: Page; search: HistorySearch; selection: Selection; open: string | null }) {
  const vessel = useVessel()
  return (
    <>
      <TickPage items={page.items} selection={selection} label="Select this page" />
      {groupsOf(page, search.sort).map((group) => (
        <div key={String(group.undated)}>
          {group.undated && <h2 className={classes.group}>Undated</h2>}
          <ul className={classes.list}>
            {group.items.map((item) => {
              const { task, targetName } = item
              const done = task.completion!
              const cost = costText(done)
              const current = task.id === open
              return (
                <li key={task.id} className={classes.item} data-selected={current || undefined}>
                  <Tick item={item} selection={selection} />
                  <a href={link('service', { ...search, id: task.id })} className={rows.row} aria-current={current ? 'true' : undefined}>
                    <span className={rows.title}>{task.title}</span>
                    <span className={rows.target}>{targetName}</span>
                    <span className={rows.marks}>
                      <span>
                        <DateText date={done.serviceDate} quality={done.dateQuality} />
                      </span>
                      {done.reading && done.reading.quality !== 'unknown' && <span><ServiceReading reading={done.reading} /></span>}
                      {cost && <span className="numbers">{cost}</span>}
                    </span>
                    {search.sort === 'recorded' && vessel && <span className={rows.target}>Entered {formatMoment(done.recordedAt, vessel)}</span>}
                  </a>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </>
  )
}
