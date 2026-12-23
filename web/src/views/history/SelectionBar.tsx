import { Button, CloseButton, Stack, Text } from '@mantine/core'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { useRecords } from '../../api/queries'
import type { HistoryItem } from '../../api/types'
import { useConfirm } from '../../components/confirm'
import { DateText } from '../../components/DateField'
import rows from '../../components/Row.module.css'
import { FormDialog } from '../../components/FormDialog'
import classes from './History.module.css'
import { type Picking, clearSelection, deselect, stopPicking } from './selection'
import { serviceName } from './ServiceText'

/** Goes back to what opened a dialog. Without this the focus is lost with the dialog. */
export const focusAgain = (opener: Element | null) => void setTimeout(() => opener?.isConnected && (opener as HTMLElement).focus({ preventScroll: true }))

/** Clearing more ticks than this is worth a question. */
const FEW = 3

/**
 * Stays while services are picked (D99). Says how many are ticked, also those that
 * the filters hide, and lets them be exported, reviewed or cleared (D78).
 */
export function SelectionBar({ picking, bar, onExport }: { picking: Picking; bar: RefObject<HTMLDivElement | null>; onExport(): void }) {
  const { items, exported } = picking
  const [reviewing, setReviewing] = useState(false)
  const confirm = useConfirm()
  const hint = useId()
  // A service corrected since it was ticked shows its present details.
  const { data: services } = useRecords('shipkeeperTasks', { state: 'completed' }, { enabled: reviewing })
  const latest = (item: HistoryItem): HistoryItem => ({ ...item, task: services?.find((t) => t.id === item.task.id) ?? item.task })
  const done = items.size > 0 && [...items.keys()].every((id) => exported?.has(id))
  const reviewer = useRef<Element | null>(null)
  function review() {
    reviewer.current = document.activeElement
    setReviewing(true)
  }
  function reviewed() {
    setReviewing(false)
    focusAgain(reviewer.current)
  }

  // What is scrolled to stops below the bar. A bar that would take much of a small screen, as with large text, scrolls away.
  useEffect(() => {
    const element = bar.current!
    const holder = element.closest<HTMLElement>('[data-list-fixed]') ?? document.documentElement
    const measure = () => {
      const tall = element.offsetHeight > window.innerHeight / 3
      element.toggleAttribute('data-tall', tall)
      holder.style.setProperty('--bar-space', `${tall ? 0 : element.offsetHeight}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      holder.style.removeProperty('--bar-space')
    }
  }, [])

  async function stop() {
    if (items.size > FEW && !done) {
      const agreed = await confirm({
        title: 'Stop selecting?', body: `This clears the ${items.size} services you selected.`, action: 'Stop selecting', cancel: 'Keep selecting'
      })
      if (!agreed) return
    }
    stopPicking()
  }
  // Not `disabled`, which would drop the focus after Clear, and hide from the keyboard why nothing happens.
  const needsSome = (act: () => void) =>
    items.size ? { onClick: act } : { 'aria-disabled': true, 'aria-describedby': hint, 'data-disabled': true }
  return (
    <div ref={bar} className={classes.selection} role="group" aria-label="Selected services" aria-describedby={hint} tabIndex={-1} data-list-aside>
      <div className={classes.picked}>
        <strong role="status">{items.size} selected</strong>
        {/* Always there, so that the first tick does not move the list. */}
        <span id={hint}>Tick what to export.</span>
      </div>
      <Button variant="default" onClick={() => void stop()}>{done ? 'Done' : 'Cancel'}</Button>
      <div className={classes.picks}>
        <Button {...needsSome(onExport)}>Export selected</Button>
        <Button variant="default" {...needsSome(review)}>Review</Button>
        <Button variant="default" {...needsSome(clearSelection)}>Clear</Button>
      </div>
      {reviewing && <FormDialog opened onClose={reviewed} title="Selected services" size="lg">
        <Stack>
          <ul className={classes.documents}>
            {[...items.values()].map(latest).map((item) => (
              <li key={item.task.id} className={classes.item}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className={rows.title}>{item.task.title}</span>
                  <Text c="dimmed">
                    {item.targetName} · <DateText date={item.task.completion!.serviceDate} quality={item.task.completion!.dateQuality} />
                  </Text>
                </span>
                <CloseButton size={44} aria-label={`Remove ${serviceName(item)}`} onClick={() => deselect([item.task.id])} />
              </li>
            ))}
          </ul>
          <Button onClick={reviewed}>Done</Button>
        </Stack>
      </FormDialog>}
    </div>
  )
}
