import { Alert, Button, Text } from '@mantine/core'
import { IconCheck, IconCircle, IconCircleCheck, IconCircleX, IconListCheck } from '@tabler/icons-react'
import { useOperation, useRecord, useRecords } from '../api/queries'
import type { Task, TaskItem } from '../api/types'
import { link } from '../app/router'
import { DateText } from '../components/DateField'
import { DueText } from '../components/DueText'
import { PriorityLabel, SeverityLabel, StatusLabel } from '../components/labels'
import { QueryState } from '../components/states'
import { PRIORITY, STATE, openSteps, progressText } from '../lib/words'
import { useOffline } from '../session/live'
import { useSession } from '../session/session'
import { Raised } from '../views/work/Raised'
import { FullPage, Page } from './Page'
import classes from './panel.module.css'

const isOpen = ({ state }: Pick<Task, 'state'>) => state === 'pending' || state === 'returned'

export function TaskPage({ id, onBack, onOpen, onComplete }: { id: string; onBack(): void; onOpen(id: string): void; onComplete(id: string): void }) {
  const query = useOperation('getTaskItem', { taskId: id })
  const schedule = useRecord('shipkeeperDefinitions', query.data?.task.definitionId)
  const { canWrite } = useSession()
  const offline = useOffline()
  const task = query.data?.task
  const conflict = task !== undefined && isOpen(task) && schedule.data?.schedule.conflict != null
  return (
    <Page
      kind="Task" onBack={onBack}
      actions={canWrite && task && isOpen(task) && (
        <Button onClick={() => onComplete(id)} disabled={offline || conflict || openSteps(task) > 0} leftSection={<IconCheck size={18} aria-hidden />}>Complete task</Button>
      )}
    >
      <QueryState query={query} what="this task">
        {(item) => (
          <>
            <About item={item} />
            {conflict && (
              <div className={classes.part}>
                <Alert color="yellow" title="A past service needs review">
                  It changes when this task is due. Decide what happens to it first, in ShipKeeper.
                  <FullPage address={link('reviewConflict', { id: item.task.definitionId! })}>Review</FullPage>
                </Alert>
              </div>
            )}
            {item.task.childCount > 0 && <Steps job={item.task} onOpen={onOpen} onComplete={onComplete} />}
            <div className={classes.part}><FullPage address={link(item.task.completion ? 'service' : 'task', { id })} /></div>
          </>
        )}
      </QueryState>
    </Page>
  )
}

function About({ item: { task, targetName, evaluation } }: { item: TaskItem }) {
  return (
    <div className={classes.part}>
      <div>
        <Text component="h2" fz="lg" fw={650}>{task.title}</Text>
        <Text c="dimmed">{targetName}</Text>
      </div>
      <div className={classes.marks}>
        {task.state === 'pending' ? <StatusLabel status={evaluation.status} /> : <span>{STATE[task.state]}</span>}
        <SeverityLabel severity={task.severity} />
        {task.priority === 'normal' || task.priority === 'low' ? <span>{PRIORITY[task.priority]} priority</span> : <PriorityLabel priority={task.priority} />}
      </div>
      <Raised raised={task.priorityRaised} />
      {isOpen(task) && task.due && <DueText due={task.due} evaluation={evaluation} />}
      {task.completion && <Text>Done on <DateText date={task.completion.serviceDate} quality={task.completion.dateQuality} /></Text>}
      {task.description && <Text className={classes.long}>{task.description}</Text>}
      {task.notes && <Text className={classes.long}>{task.notes}</Text>}
    </div>
  )
}

function Steps({ job, onOpen, onComplete }: { job: Task; onOpen(id: string): void; onComplete(id: string): void }) {
  const steps = useRecords('shipkeeperTasks', { parentTaskId: job.id })
  const { canWrite } = useSession()
  const offline = useOffline()
  return (
    <div className={classes.section}>
      <Text component="h3" fw={650}>Steps · {progressText(job)}</Text>
      <QueryState query={steps} what="the steps">
        {(list) => (
          <ul className={classes.list} aria-label="Steps">
            {list.map((s) => {
              const waits = openSteps(s) > 0
              const Icon = s.state === 'canceled' ? IconCircleX : isOpen(s) ? (waits ? IconListCheck : IconCircle) : IconCircleCheck
              const icon = <Icon size={28} stroke={1.5} aria-hidden />
              return (
                <li key={s.id} className={classes.row}>
                  {isOpen(s) && canWrite ? (
                    <button type="button" className={classes.check} disabled={offline} aria-label={waits ? `Steps of ${s.title}` : `Complete ${s.title}`} onClick={() => (waits ? onOpen : onComplete)(s.id)}>{icon}</button>
                  ) : (
                    <span className={classes.check}>{icon}</span>
                  )}
                  <button type="button" className={classes.body} onClick={() => onOpen(s.id)}>
                    <span className={classes.title}>{s.title}</span>
                    <span className={classes.quiet}>{STATE[s.state]}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </QueryState>
    </div>
  )
}
