import { useState } from 'react'
import { useRecord, useRecords } from '../../api/queries'
import type { Task } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveForm } from '../../components/SaveForm'
import { ErrorState, PendingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type MeterInfo, useFormMeters } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { ViewOnly } from '../../components/ViewOnly'
import { parseTarget } from '../../lib/targets'
import { uuid } from '../../lib/uuid'
import { TASK_FIELDS, type TaskValues, checkTask, showsTask, toRecord, toValues } from './task-values'
import { TaskFields } from './TaskForm'
import classes from './Task.module.css'

/** Adds one-off work: on its own, as a step of a job, or as a follow-up to a completed task. */
export default function NewTaskView() {
  const { search } = useRoute('newTask')
  const meters = useFormMeters()
  const meterList = useRecords('shipkeeperMeters')
  const source = useRecord('shipkeeperTasks', search.followUp ?? search.parent)
  const needsSource = Boolean(search.followUp ?? search.parent)
  const title = search.followUp ? 'Add follow-up' : search.parent ? 'Add step' : 'Add task'
  return (
    <div className={classes.page}>
      <PageHeader title={title} subtitle={source.data && `${search.followUp ? 'After' : 'Part of'} ${source.data.title}`} back={{ label: 'Work', href: link('work') }} />
      <ViewOnly />
      <Panel>
        {source.error ? (
          <ErrorState error={source.error} what="the task" />
        ) : !meters || (needsSource && !source.data) ? (
          <PendingState queries={[meterList, source]} what="the form" />
        ) : (
          <Form key={JSON.stringify(search)} meters={meters} source={source.data} followUp={search.followUp} target={parseTarget(search.target) ?? undefined} parent={search.parent} />
        )}
      </Panel>
    </div>
  )
}

function Form({ meters, source, followUp, parent, target }: {
  meters: Map<string, MeterInfo>
  source?: Task
  followUp?: string
  parent?: string
  target?: Task['target']
}) {
  // One ID for the life of the form, so a repeated save finds the same task.
  const [id] = useState(uuid)
  const [initial] = useState(() =>
    toValues({ target: target ?? source?.target, parentTaskId: parent, ...(followUp && source ? { title: source.title, category: source.category, severity: source.severity } : {}) }, meters)
  )
  const draft = useDraft<TaskValues>({ values: initial, revision: 0, validate: (v) => checkTask(v, meters) })
  const save = useSave()
  async function submit(values: TaskValues) {
    const record = toRecord(values, meters, null)
    const saved = followUp
      ? await save.operation('createFollowUp', { ...record, title: record.title!, taskId: followUp, id })
      : await save.record('shipkeeperTasks', id, { ...record, revision: 0 }, showsTask(record, meters))
    if (!saved) return
    draft.done()
    toast.success('Task added.')
    navigate(link('task', { id }), { replace: true })
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => back(link('work'))} action="Add task" fieldNames={TASK_FIELDS} sticky>
      <TaskFields draft={draft} meters={meters} taskId={id} />
    </SaveForm>
  )
}
