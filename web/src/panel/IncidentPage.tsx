import { Button, Text } from '@mantine/core'
import { IconNote } from '@tabler/icons-react'
import { type ReactNode, useId, useState } from 'react'
import { useOperations, useRecord } from '../api/queries'
import type { Incident, IncidentNote, TaskItem } from '../api/types'
import { link } from '../app/router'
import { LoadingState, QueryState } from '../components/states'
import { toast } from '../components/toast'
import { useSave } from '../components/useSave'
import { SaveNotice } from '../components/SaveNotice'
import { formatDate } from '../lib/dates'
import { useOffline } from '../session/live'
import { useSession } from '../session/session'
import { NoteText } from '../views/incidents/NoteText'
import { IncidentStatus, Started, causeText, useInvolved } from '../views/incidents/words'
import { FullPage, Page } from './Page'
import classes from './panel.module.css'
import { TaskRow } from './rows'

export function IncidentPage({ id, onBack, onTask, onComplete, onClose, onNote }: { id: string; onBack(): void; onTask(id: string): void; onComplete(id: string): void; onClose(): void; onNote(): void }) {
  const query = useRecord('shipkeeperIncidents', id)
  const { canWrite } = useSession()
  const offline = useOffline()
  const save = useSave()
  const incident = query.data
  async function reopen({ revision }: Incident) {
    if (await save.record('shipkeeperIncidents', id, { revision, status: 'open' } as never)) toast.success('Incident opened again.')
  }
  return (
    <Page
      kind="Incident" onBack={onBack}
      actions={canWrite && incident && (
        <>
          {incident.status === 'closed' ? (
            <Button variant="default" disabled={offline} loading={save.busy} onClick={() => void reopen(incident)}>Open again</Button>
          ) : (
            <Button variant="default" disabled={offline} onClick={onClose}>Close…</Button>
          )}
          <Button disabled={offline} onClick={onNote} leftSection={<IconNote size={18} aria-hidden />}>Add note</Button>
        </>
      )}
    >
      <QueryState query={query} what="this incident">
        {(i) => (
          <>
            <About incident={i} notice={<SaveNotice save={save} />} />
            <History incident={i} onTask={onTask} onComplete={onComplete} />
            <div className={classes.part}><FullPage address={link('incident', { id })} /></div>
          </>
        )}
      </QueryState>
    </Page>
  )
}

function About({ incident: i, notice }: { incident: Incident; notice: ReactNode }) {
  const involved = useInvolved(i.targets)
  return (
    <div className={classes.part}>
      <div>
        <Text component="h2" fz="lg" fw={650}>{i.title}</Text>
        <Text c="dimmed">{involved && (involved.map((t) => t.name).join(', ') || 'The boat as a whole')}</Text>
      </div>
      {notice}
      <div className={classes.marks}>
        <IncidentStatus status={i.status} />
        <span className={classes.quiet}>{(i.startedOn || i.startedAt) && 'Started '}<Started incident={i} /></span>
      </div>
      {i.summary && <Text className={classes.long}>{i.summary}</Text>}
      <Text className={classes.long} c={i.cause ? undefined : 'dimmed'}>{causeText(i)}</Text>
    </div>
  )
}

type Entry = { day: string | null } & ({ note: IncidentNote } | { service: TaskItem })
/** What is still to do, and then the notes and repairs with the latest first. */
function History({ incident: i, onTask, onComplete }: { incident: Incident; onTask(id: string): void; onComplete(id: string): void }) {
  const queries = useOperations('getTaskItem', i.taskIds.map((taskId) => ({ taskId })))
  const items = queries.flatMap((q) => q.data ?? [])
  const waiting = queries.some((q) => q.data === undefined && !q.isError)
  const missing = queries.filter((q) => q.isError && !q.data).length
  const open = items.filter(({ task }) => task.state === 'pending' || task.state === 'returned')
  const entries: Entry[] = [
    ...items.filter(({ task }) => task.completion).map((service) => ({ day: service.task.completion!.serviceDate, service })),
    ...[...i.notes].reverse().map((note) => ({ day: note.notedOn, note }))
  ]
  // Undated ones last, as they were in the full app before the order was turned around.
  entries.sort((a, b) => (a.day === b.day ? 0 : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? 1 : -1))
  const newest = entries.find((e) => 'note' in e) as { note: IncidentNote } | undefined
  return (
    <>
      {missing > 0 && <div className={classes.part}><Text c="dimmed">{missing === 1 ? 'One task of it' : `${missing} tasks of it`} could not be loaded.</Text></div>}
      {open.length > 0 && (
        <div className={classes.section}>
          <Text component="h3" fw={650}>Still to do · {open.length}</Text>
          <ul className={classes.list} aria-label="Still to do">
            {open.map((item) => <TaskRow key={item.task.id} item={item} onOpen={onTask} onComplete={onComplete} />)}
          </ul>
        </div>
      )}
      <div className={classes.section}>
        <Text component="h3" fw={650}>Notes and repairs{waiting ? '' : ` · ${entries.length}`}</Text>
        {waiting ? (
          <LoadingState label="Loading the notes and repairs" rows={2} />
        ) : entries.length === 0 ? (
          <div className={classes.part}><Text c="dimmed">None yet.</Text></div>
        ) : (
          <ul className={classes.list} aria-label="Notes and repairs">
            {entries.map((e) =>
              'note' in e ? (
                <li key={e.note.id} className={classes.section}><Note note={e.note} startOpen={e === newest} /></li>
              ) : (
                <li key={e.service.task.id} className={classes.section}>
                  <button type="button" className={classes.fold} onClick={() => onTask(e.service.task.id)}>
                    <span className={classes.title}>{e.service.task.title}</span>
                    <span className={classes.quiet}>Work done · {e.day ? formatDate(e.day) : 'Undated'}</span>
                  </button>
                </li>
              )
            )}
          </ul>
        )}
      </div>
    </>
  )
}

function Note({ note: n, startOpen }: { note: IncidentNote; startOpen: boolean }) {
  const [shown, setShown] = useState(startOpen)
  const id = useId()
  return (
    <>
      <button type="button" className={classes.fold} aria-expanded={shown} aria-controls={id} onClick={() => setShown(!shown)}>
        <span className={classes.title}>{n.title}</span>
        <span className={classes.quiet}>{n.notedOn ? formatDate(n.notedOn) : 'Undated'}</span>
      </button>
      <div id={id} className={classes.text} hidden={!shown}>{shown && <NoteText memoId={n.memoId} document={{ id: n.id, title: n.title }} />}</div>
    </>
  )
}
