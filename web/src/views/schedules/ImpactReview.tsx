// Shows what a change does before it is saved, and takes a decision for each
// outstanding task (D34).
import { Radio, Stack, Text } from '@mantine/core'
import type { ReactNode } from 'react'
import type { Result } from '../../api/types'
import { Facts } from '../../components/Facts'
import { StatusLabel, Tag } from '../../components/labels'
import { targetValue, usePartyName, useTargets } from '../../components/names'
import { useMeters } from '../../components/useMeters'
import { termsText } from '../../lib/procedure'
import { looksTheSame } from '../../lib/shown'
import { STATE } from '../../lib/words'
import { Points } from './due-words'
import classes from './Schedules.module.css'

export type Impact = Result<'reviewScheduleChange'>[number]
export type OutstandingTask = NonNullable<Impact['task']>

/** Decisions by task. Each counts only for the task as it was shown then, so a changed one asks again. */
export type Decisions<A extends string> = Record<string, { about: OutstandingTask; action: A }>
export const decide = <A extends string>(d: Decisions<A>, task: OutstandingTask, action: A): Decisions<A> => ({ ...d, [task.taskId]: { about: task, action } })
export const decided = <A extends string>(d: Decisions<A>, task: OutstandingTask): A | null =>
  looksTheSame(d[task.taskId]?.about, task) ? d[task.taskId]!.action : null
export function dispositions<A extends string>(d: Decisions<A>, tasks: OutstandingTask[]): { taskId: string; revision: number; action: A }[] {
  return tasks.flatMap((t) => {
    const action = decided(d, t)
    return action ? [{ taskId: t.taskId, revision: t.revision, action }] : []
  })
}
/** The same answer for every task, where there is only one to give. */
export const all = <A extends string>(tasks: OutstandingTask[], action: A) => tasks.map((t) => ({ taskId: t.taskId, revision: t.revision, action }))

/** An outstanding task: state, who has it and any notes, so nothing is decided blind. */
export function TaskFacts({ task, extra = [] }: { task: OutstandingTask; extra?: [string, ReactNode][] }) {
  const assignee = usePartyName(task.assigneeId)
  return (
    <Facts
      items={[
        ['Open task', task.title],
        ['State', STATE[task.state]],
        ['Due', task.due ? <Points due={task.due} /> : null],
        ['Assigned to', assignee],
        ['Notes', task.notes],
        ...extra
      ]}
    />
  )
}

export function ImpactList({ impacts, decisions, onDecide }: {
  impacts: Impact[]
  decisions: Decisions<'apply' | 'keep'>
  onDecide(task: OutstandingTask, action: 'apply' | 'keep'): void
}) {
  const targets = useTargets()
  const meters = useMeters()
  return (
    <ul className={classes.impacts}>
      {impacts.map((i) => {
        const name = targets?.find((t) => t.value === targetValue(i.target))
        const unit = i.currentDue.meterId ? meters?.get(i.currentDue.meterId)?.unit : null
        return (
          <li key={i.definitionId} className={classes.impact}>
            <div>
              <Text fw={600}>{name?.name ?? '…'}</Text>
              {name?.detail && <Text c="dimmed" size="sm">{name.detail}</Text>}
            </div>
            <Facts
              items={[
                ['Current terms', termsText(i.currentProcedure, unit)],
                [
                  'Currently due',
                  <>
                    <Points due={i.currentDue} /> {i.isDue && <StatusLabel status="due" />}
                  </>
                ],
                [
                  'Due under the new terms',
                  <>
                    <Points due={i.proposedDue} /> {i.wouldBeDue && <StatusLabel status="due" />}
                  </>
                ]
              ]}
            />
            {i.losesMeter && (
              <Text>
                <Tag>Meter removed</Tag> Its meter does not measure this, so you will need to choose another.
              </Text>
            )}
            {i.task && (
              <>
                <TaskFacts task={i.task} />
                <Radio.Group
                  label={`What should happen to this task for ${name?.name ?? 'this unit'}?`}
                  value={decided(decisions, i.task)}
                  onChange={(action) => onDecide(i.task!, action as 'apply' | 'keep')}
                >
                  <Stack gap={0} mt="xs">
                    <Radio value="apply" label="Use the new terms" description={<>Due <Points due={i.proposedDue} inline /></>} />
                    <Radio value="keep" label="Keep the old terms this time" description="The new terms start with the next one." />
                  </Stack>
                </Radio.Group>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
