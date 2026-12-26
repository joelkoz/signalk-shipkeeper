import { Text } from '@mantine/core'
import { useRecords } from '../../api/queries'
import type { DuePoints, RunDetail } from '../../api/types'
import { link } from '../../app/router'
import { targetValue, useTargets } from '../../components/names'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { PRIORITY, REASON } from '../../lib/words'
import { sentence, useDueWords } from '../schedules/due-words'
import { LoadProblem, NAMES } from '../records/LoadProblem'
import classes from './Settings.module.css'

const LOOKUPS = [...NAMES, 'shipkeeperDefinitions'] as const
type Outcome = RunDetail['outcome']
const ORDER: Outcome[] = ['failed', 'created', 'reactivated', 'raised', 'reused', 'forecast', 'skipped']
const DONE: Record<Outcome, string> = {
  created: 'Created', reactivated: 'Brought back to the task list', raised: `Raised to ${PRIORITY.high}`, reused: 'Already a task', forecast: 'Not due yet', skipped: 'Skipped', failed: 'Could not be checked'
}
const WOULD: Record<Outcome, string> = { ...DONE, created: 'Would be created', reactivated: 'Would come back to the task list', raised: `Would be raised to ${PRIORITY.high}` }

/** What a run did, or what a preview says it would do, grouped by outcome (D70, D71). */
export function RunResult({ details, preview = false }: { details: RunDetail[]; preview?: boolean }) {
  const { data: schedules } = useRecords('shipkeeperDefinitions')
  const targets = useTargets()
  if (!details.length) return <Text c="dimmed">There were no active schedules to check.</Text>
  return (
    <div className={classes.groups}>
      <LoadProblem types={LOOKUPS} what="schedule names" />
      {ORDER.map((outcome) => {
        const group = details.filter((d) => d.outcome === outcome)
        if (!group.length) return null
        return (
          <Panel key={outcome} title={(preview ? WOULD : DONE)[outcome]} count={group.length} flush>
            <ul className={rows.list}>
              {group.map((d) => {
                const schedule = schedules?.find((s) => s.id === d.definitionId)
                const name = schedule && targets?.find((t) => t.value === targetValue(schedule.target))?.name
                const content = (
                  <>
                    <span className={rows.title}>{schedule?.procedure.title ?? (schedules ? 'Schedule since removed' : '…')}</span>
                    <span className={rows.target}>{name}</span>
                    <Due due={d.due} />
                    {d.reasons.map((r) => <span key={r} className={rows.due}>{REASON[r as keyof typeof REASON] ?? r}</span>)}
                  </>
                )
                return (
                  <li key={d.definitionId}>
                    {schedule ? (
                      <a className={rows.row} href={d.taskId ? link('task', { id: d.taskId }) : link('schedule', { id: d.definitionId })}>{content}</a>
                    ) : (
                      <div className={rows.row}>{content}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
        )
      })}
    </div>
  )
}

function Due({ due }: { due: DuePoints | null }) {
  const text = useDueWords()(due)?.join(' or ')
  return text ? <span className={rows.due}>{sentence(text)}</span> : null
}
