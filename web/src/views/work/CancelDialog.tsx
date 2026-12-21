import { Radio, Stack, Text, Textarea } from '@mantine/core'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import type { Schedule, TaskItem } from '../../api/types'
import { FormDialog } from '../../components/FormDialog'
import { SaveForm } from '../../components/SaveForm'
import { PendingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { useTaskSubject } from './useTaskSubject'

interface Values extends Record<string, unknown> {
  reason: string
  action: '' | 'skip' | 'suspend'
}
const EMPTY: Values = { reason: '', action: '' }

/** Cancels work. Scheduled work also needs a decision about its schedule (D11). */
export function CancelDialog({ opened, onClose, item, schedule }: {
  opened: boolean
  onClose(): void
  item: TaskItem
  /** The choice about the schedule cannot be offered, or left out, until this is known. */
  schedule: UseQueryResult<Schedule, Error>
}) {
  return (
    <FormDialog opened={opened} onClose={onClose} title="Cancel task">
      {item.task.definitionId && !schedule.data ? (
        <PendingState queries={[schedule]} what="the schedule" />
      ) : (
        <Form item={item} schedule={schedule.data?.status !== 'retired' ? schedule.data : undefined} onClose={onClose} />
      )}
    </FormDialog>
  )
}

function Form({ item, schedule, onClose }: {
  item: TaskItem
  /** Left out for work that no schedule waits for. */
  schedule: Schedule | undefined
  onClose(): void
}) {
  const scheduled = schedule !== undefined
  // Undoing a completion can leave work on a schedule that was suspended since.
  const suspended = schedule?.status === 'suspended'
  const { task, evaluation } = item
  const save = useSave()
  const [initial] = useState(EMPTY)
  const draft = useDraft<Values>({
    values: initial,
    revision: task.revision,
    subject: { ...useTaskSubject(item), ...(scheduled ? { Schedule: suspended ? 'Suspended' : 'Active' } : {}) },
    validate: (v) => ({
      ...(scheduled && !v.action ? { action: 'Choose one' } : {}),
      ...(scheduled && !v.reason.trim() ? { reason: 'Say why' } : {})
    })
  })
  const due = evaluation.status === 'due' || evaluation.status === 'overdue'
  async function submit({ reason, action }: Values) {
    const args: { action?: 'skip' | 'suspend' } = action ? { action } : {}
    const saved = await save.operation('cancelTask', { taskId: task.id, expectedRevision: draft.revision, reason: reason.trim() || null, ...args })
    if (!saved) return
    toast.success(suspended ? 'Task canceled. The schedule stays suspended.' : action === 'suspend' ? 'Task canceled and schedule suspended.' : 'Task canceled.')
    draft.done()
    onClose()
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={onClose} action="Cancel this task" cancelLabel="Keep it">
      <Text fw={600}>{task.title}</Text>
      {scheduled && (
        <Radio.Group label="What about the schedule?" {...draft.form.getInputProps('action')}>
          <Stack gap="sm" mt="xs">
            <Radio
              value="skip"
              disabled={!due}
              label="Skip this one"
              description={due ? `The schedule moves on to its next due point${suspended ? ', and stays suspended' : ''}.` : 'Only a task that is due can be skipped. Return it to the forecast instead.'}
            />
            {suspended ? (
              <Radio value="suspend" label="Keep it for later" description="The schedule stays suspended. When you resume it, this task comes back if it is still due." />
            ) : (
              <Radio value="suspend" label="Suspend the schedule" description="Nothing more is created until you resume it." />
            )}
          </Stack>
        </Radio.Group>
      )}
      <Textarea label="Reason" autosize minRows={2} required={scheduled} {...draft.form.getInputProps('reason')} />
      <Text c="dimmed">This does not count as service.</Text>
    </SaveForm>
  )
}
