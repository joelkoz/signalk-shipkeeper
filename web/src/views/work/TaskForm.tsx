import { Anchor, Select, SimpleGrid, Text, TextInput, Textarea } from '@mantine/core'
import { useRecord, useRecords } from '../../api/queries'
import { link } from '../../app/router'
import { ExplainedSelect } from '../../components/Explained'
import { MeterPicker, PartyPicker, RecordPicker, TargetPicker } from '../../components/pickers'
import { ReadingField } from '../../components/ReadingField'
import type { Draft } from '../../components/useDraft'
import type { MeterInfo } from '../../components/useMeters'
import { CATEGORY, PRIORITY, SEVERITY, STATE, UNASSESSED, UNASSIGNED, UNCLASSIFIED, options } from '../../lib/words'
import { EvidenceField } from '../documents/EvidenceField'
import type { TaskValues } from './task-values'

/** The fields of a task. Only a title and what it is for are needed. */
export function TaskFields({ draft, meters, taskId, isNew = false, scheduled = false, reminder = false, closed = null }: {
  draft: Draft<TaskValues>
  meters: Map<string, MeterInfo>
  taskId: string
  /** Its documents are chosen here. Later they have a place of their own on its page. */
  isNew?: boolean
  /** Its title, target and deadline come from a schedule. */
  scheduled?: boolean
  /** All it asks for is a reading, so its meter stays (D87). */
  reminder?: boolean
  /** The work is over, so only what describes it can change here (D122). */
  closed?: 'completed' | 'canceled' | null
}) {
  const { form } = draft
  const info = form.values.dueMeterId ? meters.get(form.values.dueMeterId) : undefined
  return (
    <>
      {closed ? (
        <Closed how={closed} taskId={taskId} scheduled={scheduled} />
      ) : (
        scheduled && <Text c="dimmed">The title, equipment and due date come from the schedule.</Text>
      )}
      {!scheduled && <TextInput label="Title" required {...form.getInputProps('title')} />}
      {!scheduled && !closed && <TargetPicker label="For" required {...form.getInputProps('target')} />}
      <SimpleGrid cols={{ base: 1, xs: 3 }}>
        <ExplainedSelect topic="Priority" data={options(PRIORITY)} allowDeselect={false} {...form.getInputProps('priority')} />
        <ExplainedSelect topic="Severity" placeholder={UNASSESSED} data={options(SEVERITY)} clearable {...form.getInputProps('severity')} />
        <Select label="Category" placeholder={UNCLASSIFIED} data={options(CATEGORY)} clearable {...form.getInputProps('category')} />
      </SimpleGrid>
      {!scheduled && !closed && (
        <>
          <SimpleGrid cols={{ base: 1, xs: 2 }}>
            <TextInput type="date" label="Due date" {...form.getInputProps('dueDate')} />
            <MeterPicker label="Or due at a meter reading" {...form.getInputProps('dueMeterId')} />
          </SimpleGrid>
          {info && (
            <ReadingField
              info={info}
              label="Due at reading"
              value={form.values.dueReading}
              onChange={(text) => form.setFieldValue('dueReading', text)}
              error={form.errors.dueReading}
            />
          )}
        </>
      )}
      {!closed && (
        <MeterPicker
          label="Meter to read" placeholder="None" first={form.values.target} disabled={reminder} clearable={!reminder}
          description={reminder ? 'This comes from the schedule.' : 'Completing the task then asks for its reading.'}
          {...form.getInputProps('readingMeterId')}
        />
      )}
      <PartyPicker label="Assigned to" placeholder={UNASSIGNED} {...form.getInputProps('assigneeId')} />
      <Textarea label="Description" autosize minRows={2} {...form.getInputProps('description')} />
      <Textarea label="Notes" autosize minRows={2} {...form.getInputProps('notes')} />
      {isNew && (
        <EvidenceField
          description="A photo of the problem, a quote or instructions." saved="this task" value={form.values.documentIds}
          onChange={(update) => form.setValues((now) => ({ ...now, documentIds: update(now.documentIds!) }))} error={form.errors.documentIds}
        />
      )}
      {!closed && <JobPicker label="Part of" taskId={taskId} {...form.getInputProps('parentTaskId')} />}
    </>
  )
}

/** Where the rest of a finished task is corrected, or that it stays as it is. */
function Closed({ how, taskId, scheduled }: { how: 'completed' | 'canceled'; taskId: string; scheduled: boolean }) {
  const own = scheduled ? 'The title and equipment come from the schedule. ' : ''
  if (how === 'canceled') return <Text c="dimmed">{own}This task was canceled, so the rest stays as it was.</Text>
  return (
    <Text c="dimmed">
      {own}To change {scheduled ? '' : 'what it was for, '}the date, the reading or the cost, open <Anchor href={link('service', { id: taskId })} inherit>the service</Anchor> and choose Correct details.
    </Text>
  )
}

/** The job that a task is a step of. */
function JobPicker({ taskId, ...props }: { taskId: string; label: string; value?: string | null; onChange?(id: string | null): void }) {
  const { data: pending } = useRecords('shipkeeperTasks', { state: 'pending' })
  const { data: returned } = useRecords('shipkeeperTasks', { state: 'returned' })
  const current = useRecord('shipkeeperTasks', props.value).data
  const open = pending && returned && [...pending, ...returned]
  const jobs = open && (current && !open.some((t) => t.id === current.id) ? [...open, current] : open)
    .filter((t) => t.id !== taskId)
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((t) => ({ value: t.id, label: t.title, detail: t.state === 'pending' ? undefined : STATE[t.state] }))
  return <RecordPicker {...props} placeholder="No larger job" options={jobs} />
}
