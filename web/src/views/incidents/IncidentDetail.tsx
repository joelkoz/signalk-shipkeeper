import { Alert, Anchor, Button, CloseButton, Menu, Stack, Text } from '@mantine/core'
import { IconDots, IconEdit, IconLink, IconPlus } from '@tabler/icons-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useRecord, useRecords } from '../../api/queries'
import type { Incident, Task } from '../../api/types'
import { type Search, link, navigate } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { useConfirm } from '../../components/confirm'
import { Facts } from '../../components/Facts'
import { targetHref, targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { RecordPicker } from '../../components/pickers'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionMenu, useSectionEntry } from '../../components/SectionAction'
import { LoadingState, PendingState, QueryProblem, QueryState, isShown } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useEditInPlace } from '../../components/useEditInPlace'
import { useSave } from '../../components/useSave'
import { CERTAINTY, STATE } from '../../lib/words'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { LinkedDocuments } from '../documents/TaskDocuments'
import documents from '../documents/Documents.module.css'
import equipment from '../equipment/Equipment.module.css'
import { useDiscard } from '../records/useDiscard'
import { type IncidentValues, checkIncident, mergeTargets, recordOf, valuesOf } from './form'
import { IncidentFields } from './IncidentFields'
import classes from './Incidents.module.css'
import { Timeline } from './Timeline'
import { useLinkTask } from './useLinkTask'
import { IncidentStatus, Started, useInvolved } from './words'

export function IncidentDetail({ id, filters }: { id: string; filters: Search<'incidents'> }) {
  const query = useRecord('shipkeeperIncidents', id)
  const back = { label: 'Incidents', href: link('incidents', filters) }
  const edit = useEditInPlace()
  const [removed, setRemoved] = useState(false)
  /** A note is being written, or its details changed. */
  const [writing, setWriting] = useState(false)
  // While something is being edited, a removal elsewhere leaves the entries to be copied. Saving then says why it fails.
  const held = useRef<Incident | undefined>(undefined)
  if (isShown(query)) held.current = query.data
  if (removed) return null
  // In one place whether it is still there or not, so that a dialog in it stays open.
  const shown = isShown(query) || edit.editing || writing ? held.current : undefined
  if (shown) return <Found incident={shown} back={back} filters={filters} edit={edit} onWriting={setWriting} onRemoved={() => setRemoved(true)} />
  return <QueryState query={query} what="this incident" header={<PageHeader title="Incident" back={back} />}>{() => null}</QueryState>
}

function Found({ incident: i, back, filters, edit, onWriting, onRemoved }: { incident: Incident; back: { label: string; href: string }; filters: Search<'incidents'>; edit: ReturnType<typeof useEditInPlace>; onWriting(writing: boolean): void; onRemoved(): void }) {
  const { canWrite } = useSession()
  const vessel = useVessel()
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const taskList = useRecords('shipkeeperTasks')
  const { data: tasks } = taskList
  const involved = useInvolved(i.targets)
  const linked = tasks?.filter((t) => i.taskIds.includes(t.id))
  async function remove() {
    const agreed = await confirm({
      title: 'Delete this incident?',
      body: `${i.title} is deleted${i.notes.length ? ` with ${i.notes.length === 1 ? 'its note' : `its ${i.notes.length} notes`} and all their versions` : ''}. Tasks and documents stay. This cannot be undone.`,
      action: 'Delete incident', danger: true
    })
    if (!agreed || !(await save.operation('removeRecord', { type: 'incidents', id: i.id, expectedRevision: i.revision }, { late: () => toast.success(`${i.title} deleted.`) }))) return
    toast.success(`${i.title} deleted.`)
    onRemoved()
    navigate(link('incidents', filters), { replace: true })
  }
  if (edit.editing) {
    return (
      <div ref={edit.form}>
        <PageHeader title={`Edit ${i.title}`} name={i.title} />
        <Panel>{vessel ? <Edit incident={i} timeZone={vessel.timeZone} open={linked?.filter(isOpen).length ?? 0} onDone={edit.stop} /> : <LoadingState rows={4} />}</Panel>
      </div>
    )
  }
  return (
    <>
      <PageHeader
        title={i.title} back={back}
        actions={canWrite && (
          <>
            <Button variant="default" ref={edit.button} onClick={edit.start} leftSection={<IconEdit size={18} aria-hidden />}>Edit</Button>
            <Menu position="bottom-end" width={240}>
              <Menu.Target><Button variant="default" leftSection={<IconDots size={18} aria-hidden />}>More</Button></Menu.Target>
              <Menu.Dropdown><Menu.Item color="red" mih={44} disabled={offline || save.busy} onClick={() => void remove()}>Delete incident…</Menu.Item></Menu.Dropdown>
            </Menu>
          </>
        )}
      />
      <Stack>
        <SaveNotice save={save} />
        <Panel title="What happened">
          <Stack gap="sm">
            <Facts
              items={[
                ['Status', <IncidentStatus key="s" status={i.status} />],
                ['Started', <Started key="w" incident={i} />],
                ['Involved', !involved ? '…' : involved.length === 0 ? 'The boat as a whole' : (
                  <span className={classes.involved}>
                    {involved.map(({ target, name }) => <Anchor key={targetValue(target)} href={targetHref(target) ?? undefined} inherit>{name}</Anchor>)}
                  </span>
                )]
              ]}
            />
            {i.summary && <Text className={classes.long}>{i.summary}</Text>}
          </Stack>
        </Panel>
        <Panel title="Cause">
          {i.cause ? (
            <>
              <Text fw={650}>{CERTAINTY[i.causeCertainty]}</Text>
              <Text className={classes.long}>{i.cause}</Text>
            </>
          ) : (
            <Text c="dimmed">Not known{i.status === 'closed' ? '.' : ' yet.'}</Text>
          )}
        </Panel>
        <Tasks incident={i} linked={linked} tasks={taskList} />
        <Timeline incident={i} services={linked?.filter((t) => t.completion !== null)} tasks={taskList} onWriting={onWriting} />
        <LinkedDocuments ownerKind="incident" task={i} canEdit={canWrite} empty="None yet. Add a photo of what went wrong, or anything else that shows it." fold="incident/documents" />
      </Stack>
    </>
  )
}

const isOpen = (t: Task) => t.state === 'pending' || t.state === 'returned'

function Edit({ incident: i, timeZone, open, onDone }: { incident: Incident; timeZone: string; open: number; onDone(): void }) {
  const save = useSave()
  const values = valuesOf(i, timeZone)
  const before = useRef(values)
  const draft = useDraft<IncidentValues>({ values, revision: i.revision, validate: checkIncident, merge: { targets: mergeTargets } })
  if (draft.revision === i.revision) before.current = values
  async function submit(v: IncidentValues) {
    if (!(await save.record('shipkeeperIncidents', i.id, { revision: draft.revision, ...recordOf(v, before.current, timeZone) }))) return
    draft.done()
    toast.success('Incident saved.')
    onDone()
  }
  const cancel = useDiscard(draft, onDone)
  const { status, causeCertainty, cause } = draft.form.values
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => void cancel()} action="Save" fieldNames={{ startedOn: 'day', startedAt: 'time' }} sticky>
      <IncidentFields form={draft.form} />
      {status === 'closed' && i.status !== 'closed' && open > 0 && (
        <Alert color="yellow" role="status">{open === 1 ? 'One task of it is' : `${open} tasks of it are`} still open. Closing the incident leaves {open === 1 ? 'it' : 'them'} on the task list.</Alert>
      )}
      {causeCertainty === 'unknown' && i.cause && cause.trim() && (
        <Alert color="yellow" role="status">Saving this takes away the cause: “{cause.trim()}”. It has no earlier versions, so put it in a note first if it matters.</Alert>
      )}
    </SaveForm>
  )
}

/** What is still to be done about it. What was done is in the timeline. */
function Tasks({ incident: i, linked, tasks }: { incident: Incident; linked: Task[] | undefined; tasks: UseQueryResult<Task[], Error> }) {
  const { data: all } = tasks
  const { canWrite } = useSession()
  const offline = useOffline()
  const targets = useTargets()
  const { save, change } = useLinkTask(i.id)
  const linking = useSectionEntry('incident/tasks')
  const shown = linked?.filter((t) => t.completion === null).sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || a.title.localeCompare(b.title))
  const nameOf = (t: Task) => targets?.find((x) => x.value === targetValue(t.target))?.name ?? ''
  // A unit that is gone takes no more work.
  const usable = i.targets.length === 1 && targets?.find((t) => t.value === targetValue(i.targets[0]!) && !t.retired)
  const only = usable ? usable.value : undefined
  return (
    <Panel
      title="Still to do" count={shown?.filter(isOpen).length} flush fold="incident/tasks" problem={<QueryProblem query={tasks} what="the tasks" />} notice={<SaveNotice save={save} />}
      actions={
        canWrite && (
          <SectionMenu ref={linking.button} label="Add task">
            <Menu.Item mih={44} component="a" href={link('newTask', { incident: i.id, for: only })} leftSection={<IconPlus size={18} aria-hidden />}>Add a task</Menu.Item>
            <Menu.Item mih={44} onClick={linking.show} disabled={offline || save.busy} leftSection={<IconLink size={18} aria-hidden />}>Link an existing one</Menu.Item>
          </SectionMenu>
        )
      }
    >
      {!shown && <PendingState queries={[tasks]} what="the tasks" rows={1} />}
      {shown && shown.length > 0 && (
        <ul className={rows.list} aria-label="Still to do">
          {shown.map((t) => (
            <li key={t.id} className={documents.entry}>
              <a href={link('task', { id: t.id })} className={rows.row}>
                <span className={rows.title}>{t.title}</span>
                <span className={rows.target}>{[nameOf(t), t.state !== 'pending' && STATE[t.state]].filter(Boolean).join(' · ')}</span>
              </a>
              {canWrite && <CloseButton size={44} disabled={offline || save.busy} aria-label={`Remove link to ${t.title}`} onClick={() => void change(t, false)} />}
            </li>
          ))}
        </ul>
      )}
      {shown?.length === 0 && <p className={equipment.none}>Nothing on the task list for this.</p>}
      {canWrite && linking.open && (
        <Stack ref={linking.box} gap="sm" p="md" align="flex-start">
          <RecordPicker
            w="100%" label="Task or service" placeholder="Search" value={null} disabled={offline || save.busy}
            options={all?.filter((t) => !i.taskIds.includes(t.id)).sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || a.title.localeCompare(b.title)).map((t) => ({ value: t.id, label: t.title, detail: [nameOf(t), STATE[t.state], t.completion?.serviceDate].filter(Boolean).join(' · ') }))}
            onChange={(id) => {
              const task = all?.find((t) => t.id === id)
              if (task) void change(task, true).then((done) => done && linking.hide())
            }}
          />
          <Button variant="default" onClick={linking.hide}>Cancel</Button>
        </Stack>
      )}
    </Panel>
  )
}
