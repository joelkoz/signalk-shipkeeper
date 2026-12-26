import { NumberInput, Text, Title } from '@mantine/core'
import { useId } from 'react'
import type { GenerationStatus } from '../../api/types'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { daysText } from '../../lib/dates'
import { useSession } from '../../session/session'
import { settingsIntent } from './intents'
import classes from './Settings.module.css'

const WHAT = 'A run then raises scheduled tasks that are Critical or Major from Normal to High, each only once.'

/** After how many days a run raises overdue work, or never (D125). An empty field is never. */
export function RaisePriority({ settings }: { settings: GenerationStatus['settings'] }) {
  const { canWrite } = useSession()
  const id = useId()
  const save = useSave()
  const stored = settings.raisePriorityAfterDays
  const draft = useDraft<{ raisePriorityAfterDays: number | string }>({
    values: { raisePriorityAfterDays: stored ?? '' },
    revision: settings.revision,
    validate: ({ raisePriorityAfterDays: days }) =>
      days === '' || (Number.isInteger(days) && (days as number) > 0) ? {} : { raisePriorityAfterDays: 'Enter a whole number of days, 1 or more, or leave this empty' }
  })
  async function submit({ raisePriorityAfterDays: typed }: { raisePriorityAfterDays: number | string }) {
    const days = typed === '' ? null : Number(typed)
    if (!(await save.run(settingsIntent(draft.revision, { raisePriorityAfterDays: days })))) return
    toast.success(days === null ? 'The priority of overdue tasks is no longer raised.' : `The priority of overdue tasks is raised after ${daysText(days)}.`)
  }
  return (
    <section className={classes.raise} aria-labelledby={id}>
      <Title order={3} size="h4" mb="sm" id={id}>Raise the priority of overdue tasks</Title>
      {!canWrite ? <Text>{stored === null ? 'Never.' : `After ${daysText(stored)}. ${WHAT}`}</Text> : (
        <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => draft.form.reset()} action="Save" blocked={draft.form.values.raisePriorityAfterDays === (stored ?? '')}>
          {/* A 0 stays, and is refused. Turned into 1 by itself, it would raise tasks after a day for someone who wants none raised. */}
          <NumberInput label="After this many days" placeholder="Never" size="md" maw={240} min={1} clampBehavior="none" allowDecimal={false} allowNegative={false} {...draft.form.getInputProps('raisePriorityAfterDays')} />
          <Text c="dimmed">{WHAT} Leave this empty for never.</Text>
        </SaveForm>
      )}
    </section>
  )
}
