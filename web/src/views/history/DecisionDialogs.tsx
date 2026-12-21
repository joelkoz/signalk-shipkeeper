import { Anchor, Button, Stack, Text } from '@mantine/core'
import { type ReactNode, useState } from 'react'
import { readRecord } from '../../api/client'
import { ApiError } from '../../api/errors'
import type { Completion, Task } from '../../api/types'
import { currentPath, link, navigate } from '../../app/router'
import { FormDialog } from '../../components/FormDialog'
import { usePartyName } from '../../components/names'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { type Subject, useDraft } from '../../components/useDraft'
import { useMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { forget } from '../../lib/last-viewed'
import { formatAmount } from '../../lib/units'
import { useDueWords } from '../schedules/due-words'
import { deselect } from './selection'
import { costText, dateWords, readingWords } from './ServiceText'
import { useTaskSubject } from '../work/useTaskSubject'

type Service = Task & { completion: Completion }
const NOTHING = {}

/** What a person weighs before undoing or deleting a service. A change to any of it asks again. */
function useServiceSubject(task: Service, targetName: string, documents: string[] | undefined): Subject {
  const done = task.completion
  const performer = usePartyName(done.performerId)
  const info = useMeters()?.get(done.reading?.meterId ?? '')
  const about = useTaskSubject({ task, targetName })
  return {
    ...about,
    'Service date': `${dateWords(done.serviceDate)}${done.dateQuality === 'estimated' ? ' (estimated)' : ''}`,
    'Meter reading': done.reading ? (info ? readingWords(done.reading, info) : 'Unknown') : '',
    Meter: (done.reading && info?.meter.displayName) ?? '',
    'Done by': performer ?? '',
    Cost: costText(done) ?? '',
    'Service notes': done.notes ?? '',
    'Scheduled date it was for': done.fixedDate ? formatDate(done.fixedDate) : '',
    Documents: documents?.join(', ') ?? `${task.documentIds.length} linked`
  }
}

/** The review a change left behind: outstanding work that no longer fits the history (D25). */
async function reviewOf(definitionId: string | null): Promise<string | null> {
  if (!definitionId) return null
  const schedule = await readRecord('shipkeeperDefinitions', definitionId).catch(() => null)
  return schedule?.schedule.conflict ? link('reviewConflict', { id: definitionId }) : null
}
/** For a person who has moved on: what was done, and what it leaves to decide. */
export async function reportLate(message: string, task: Pick<Task, 'title' | 'definitionId'>) {
  toast.success(message)
  const review = await reviewOf(task.definitionId)
  if (review) toast.attention('An outstanding task needs your decision', <Anchor href={review} inherit>Review {task.title}</Anchor>)
}

interface DecisionProps {
  task: Service
  targetName: string
  documentTitles: string[] | undefined
  onClose(): void
  /** The record is about to leave the history, with this page. */
  onLeave(leaving: boolean): void
}

function Decision({ task, targetName, documentTitles, onClose, onLeave, title, action, operation, done, otherwise, extra, children }: DecisionProps & {
  title: string
  action: string
  operation: 'undoCompletion' | 'deleteServiceEntry'
  done: string
  /** Where to go if nothing is left to review. */
  otherwise: string
  /** Another record the decision rests on. */
  extra?: { successor: Task; text: string }
  children: ReactNode
}) {
  const save = useSave()
  const [values] = useState(NOTHING)
  const subject = { ...useServiceSubject(task, targetName, documentTitles), ...(operation === 'undoCompletion' ? { 'Next occurrence': extra?.text ?? '' } : {}) }
  const draft = useDraft({
    values,
    revision: { expectedRevision: task.revision, ...(extra ? { successor: { taskId: extra.successor.id, revision: extra.successor.revision } } : {}) },
    subject
  })
  const review = save.error instanceof ApiError && save.error.code === 'conflictUnresolved' ? (save.error.details.definitionId as string) : null
  async function submit() {
    const saved = await save.operation(operation, { taskId: task.id, ...draft.revision }, {
      late() {
        deselect([task.id])
        void reportLate(done, task)
      }
    })
    if (!saved) return
    deselect([task.id])
    forget(task.id)
    toast.success(done)
    onLeave(true)
    const here = currentPath()
    const next = (await reviewOf(task.definitionId)) ?? otherwise
    if (currentPath() === here) navigate(next, { replace: true })
  }
  return (
    <FormDialog opened onClose={onClose} title={title}>
      <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={onClose} action={action}>
        {children}
        {review && <Button variant="default" component="a" href={link('reviewConflict', { id: review })}>Review the past service</Button>}
      </SaveForm>
    </FormDialog>
  )
}

function Loses({ count: documents, gone }: { count: number; gone: string }) {
  return (
    <>
      {gone}
      {documents > 0 && `, along with ${documents === 1 ? 'the link to 1 document' : `the links to ${documents} documents`}. The ${documents === 1 ? 'document itself stays' : 'documents themselves stay'} in Documents`}.
    </>
  )
}

/** Returns work recorded by mistake to outstanding (D27), and names the next occurrence this replaces. */
export function UndoDialog({ successor, ...props }: DecisionProps & { successor: Task | undefined }) {
  const { task, targetName } = props
  const meters = useMeters()
  const { reading } = task.completion
  const info = meters?.get(reading?.meterId ?? '')
  const words = useDueWords()
  const due = (t: Task) => [t.title, words(t.due)?.join(' or ')].filter(Boolean).join(', ')
  return (
    <Decision
      {...props} title="Undo this completion?" action={successor ? 'Undo and cancel the next one' : 'Undo completion'} operation="undoCompletion"
      done="The task is outstanding again." otherwise={link('task', { id: task.id })} extra={successor && { successor, text: due(successor) }}
    >
      <Text>{task.title} for {targetName} goes back to the outstanding tasks. <Loses count={task.evidenceIds.length} gone="The service date, reading, cost, performer and service notes are removed from it" /></Text>
      {task.documentIds.length > task.evidenceIds.length && <Text>Documents linked before the task was done stay with it.</Text>}
      {reading?.observationId && info && (
        <Text>
          {info.meter.displayName} keeps the reading{reading.physicalReading !== null && ` of ${formatAmount(reading.physicalReading, info.unit)}`}, and other schedules go on using it. If it
          is wrong too, <Anchor href={link('meter', { id: info.meter.id })} target="_blank" rel="noopener" inherit>correct it in the meter</Anchor>.
        </Text>
      )}
      {successor && (
        <Text>
          The next occurrence, {due(successor)}, is already {successor.state === 'returned' ? 'planned' : 'on the task list'}. It will be canceled, because this one takes its place.
        </Text>
      )}
    </Decision>
  )
}

/** Removes past work that was entered twice or by mistake (D81). */
export function DeleteDialog({ back, ...props }: DecisionProps & { back: string }) {
  const { task, targetName } = props
  return (
    <Decision {...props} title="Delete this entry?" action="Delete entry" operation="deleteServiceEntry" done="Entry deleted." otherwise={back}>
      <Stack gap="sm">
        <Text>{task.title} for {targetName}, {dateWords(task.completion.serviceDate)}. <Loses count={task.documentIds.length} gone="The entry is removed with its date, reading, cost and notes" /></Text>
        <Text>{task.definitionId && 'Its schedule is worked out again without this service. '}This cannot be undone.</Text>
      </Stack>
    </Decision>
  )
}
