// What is to do and what went wrong, beside the chart (D126). One place after
// another is kept in memory: the browser's history belongs to the chart plotter.
import { ActionIcon, Button, NativeSelect, Text } from '@mantine/core'
import { IconExternalLink, IconPlugConnectedX, IconPlus, IconSearch, IconX } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useOperation, useRecords } from '../api/queries'
import type { TaskItem } from '../api/types'
import { Broken } from '../components/Broken'
import { LateInput } from '../components/LateInput'
import { LoadingState } from '../components/states'
import { toast } from '../components/toast'
import { live, useConnection, useOffline } from '../session/live'
import { checkSession, useSession } from '../session/session'
import { type WorkSort, usePreferences } from '../views/work/preferences'
import type { Form } from './forms'
import { useHost } from './host'
import { IncidentPage } from './IncidentPage'
import { Incidents } from './Incidents'
import { showFull } from './Page'
import classes from './panel.module.css'
import { TaskPage } from './TaskPage'
import { Tasks } from './Tasks'

const loadForms = () => import('./forms')
const Forms = lazy(loadForms)

type Tab = 'tasks' | 'incidents'
const TAB_KEY = 'shipkeeper:panel-tab'
const lastTab = (): Tab => {
  try {
    return localStorage.getItem(TAB_KEY) === 'incidents' ? 'incidents' : 'tasks'
  } catch {
    return 'tasks'
  }
}
const SORTS: { value: WorkSort; label: string }[] = [
  { value: 'priority', label: 'Priority first' },
  { value: 'severity', label: 'Severity first' },
  { value: 'due', label: 'Due first' }
]
type Opened = { kind: 'task' | 'incident'; id: string }

export function Panel() {
  const { identity, canRead, canWrite } = useSession()
  const [tab, setTab] = useState(lastTab)
  const [searches, setSearches] = useState<Record<Tab, string | null>>({ tasks: null, incidents: null })
  /** The records opened one from another, the last one on top. */
  const [pages, setPages] = useState<Opened[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const preferences = usePreferences()
  const client = useQueryClient()
  const offline = useOffline()
  const { windows } = useHost()
  const base = useRef<HTMLDivElement>(null)
  /** What to go back to with the keyboard when the pages over the list are gone. */
  const from = useRef<HTMLElement | null>(null)
  const page = pages.at(-1)

  useEffect(() => {
    // Once the lists are up, so that a form still opens if the connection drops later.
    if (canWrite) void loadForms().catch(() => {})
  }, [canWrite])
  useLayoutEffect(() => {
    if (!page) from.current?.focus({ preventScroll: true })
  }, [page])

  const open = (kind: Opened['kind']) => (id: string) => {
    if (!pages.length) from.current = document.activeElement as HTMLElement | null
    setPages([...pages, { kind, id }])
  }
  const back = () => setPages(pages.slice(0, -1))
  const choose = (next: Tab) => {
    if (next === tab) return
    setTab(next)
    window.scrollTo(0, 0)
    try {
      localStorage.setItem(TAB_KEY, next)
    } catch {
      // The next time starts with the tasks then.
    }
  }
  const search = searches[tab]
  const setSearch = (text: string | null) => setSearches({ ...searches, [tab]: text })
  /** A form was saved or canceled. The page of a task that is done now has nothing left to do, so the way goes on to what is beneath. */
  const finish = () => {
    setForm(null)
    if (form?.kind !== 'complete' || page?.kind !== 'task' || page.id !== form.id) return
    if (client.getQueryData<TaskItem>(['op', 'getTaskItem', { taskId: form.id }])?.task.completion) back()
  }
  const show = (next: Form) => {
    toast.clear()
    setForm(next)
  }
  const complete = (id: string) => show({ kind: 'complete', id })
  const note = (id: string) => show({ kind: 'note', id })
  const close = (id: string) => show({ kind: 'close', id })

  if (identity === null) return <Starting />
  return (
    <>
      {!canRead && (
        <div className={classes.signedOut}>
          <Text component="h2" fz="lg" fw={650}>Sign in to see your tasks</Text>
          <Text>ShipKeeper uses the account of the chart plotter. Sign in there, and this panel follows.</Text>
        </div>
      )}
      {/* Hidden rather than removed, so that what was typed survives signing in again. */}
      <div hidden={!canRead}>
        <Broken path={tab}>
          <div ref={base} inert={page !== undefined}>
            <div className={classes.top}>
              <Notices />
              <Tabs tab={tab} onChoose={choose} />
              <div className={classes.tools}>
                {(canWrite || windows) && (
                  <div className={classes.halves}>
                    {canWrite && (
                      <Button px="xs" disabled={offline} leftSection={<IconPlus size={18} aria-hidden />} onClick={() => show({ kind: tab === 'tasks' ? 'newTask' : 'newIncident' })}>
                        {tab === 'tasks' ? 'Add new task' : 'Add new incident'}
                      </Button>
                    )}
                    {windows && <Button px="xs" variant="default" leftSection={<IconExternalLink size={18} aria-hidden />} onClick={() => void showFull()}>Open ShipKeeper</Button>}
                  </div>
                )}
                <div className={classes.line}>
                  {search !== null ? (
                    <LateInput key={tab} type="search" autoFocus aria-label={tab === 'tasks' ? 'Search tasks' : 'Search incidents'} value={search} onCommit={setSearch} />
                  ) : tab === 'tasks' ? (
                    <NativeSelect aria-label="Sort" data={SORTS} value={preferences.value.sort} onChange={(event) => { const sort = event.currentTarget.value as WorkSort; window.scrollTo(0, 0); void preferences.update((p) => ({ ...p, sort })) }} />
                  ) : (
                    <Text c="dimmed">Latest activity first</Text>
                  )}
                  <ActionIcon variant="default" aria-label={search === null ? 'Search' : 'Close search'} onClick={() => setSearch(search === null ? '' : null)}>
                    {search === null ? <IconSearch size={20} aria-hidden /> : <IconX size={20} aria-hidden />}
                  </ActionIcon>
                </div>
              </div>
            </div>
            <div role="tabpanel" aria-label={tab === 'tasks' ? 'Tasks' : 'Incidents'}>
              {tab === 'tasks' ? (
                <Tasks search={search ?? ''} preferences={preferences} onOpen={open('task')} onComplete={complete} />
              ) : (
                <Incidents search={search ?? ''} onOpen={open('incident')} onClose={close} onNote={note} />
              )}
            </div>
          </div>
        </Broken>
        {page && (
          <Broken key={`${pages.length} ${page.id}`} path={page.id}>
            {page.kind === 'task' ? (
              <TaskPage id={page.id} onBack={back} onOpen={open('task')} onComplete={complete} />
            ) : (
              <IncidentPage id={page.id} onBack={back} onTask={open('task')} onComplete={complete} onClose={() => close(page.id)} onNote={() => note(page.id)} />
            )}
          </Broken>
        )}
      </div>
      {form && <Broken path={form.kind}><Suspense fallback={null}><Forms form={form} onDone={finish} /></Suspense></Broken>}
    </>
  )
}

function Tabs({ tab, onChoose }: { tab: Tab; onChoose(tab: Tab): void }) {
  // Every outstanding task, whatever is searched for below.
  const tasks = useOperation('listOutstandingTasks', { view: 'flat', pageSize: 1 }).data?.total
  const incidents = useRecords('shipkeeperIncidents').data?.filter((i) => i.status !== 'closed').length
  const all = [['tasks', 'Tasks', tasks], ['incidents', 'Incidents', incidents]] as const
  return (
    <div
      role="tablist" aria-label="ShipKeeper" className={classes.tabs}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        const other = tab === 'tasks' ? 'incidents' : 'tasks'
        onChoose(other)
        event.currentTarget.querySelector<HTMLElement>(`[data-tab='${other}']`)?.focus()
      }}
    >
      {all.map(([key, name, count]) => (
        <button key={key} type="button" role="tab" data-tab={key} className={classes.tab} aria-selected={key === tab} tabIndex={key === tab ? 0 : -1} onClick={() => onChoose(key)}>
          {name} {count !== undefined && <span className={classes.count}>({count})</span>}
        </button>
      ))}
    </div>
  )
}

function Notices() {
  const { canWrite } = useSession()
  if (useConnection() === 'lost') {
    return (
      <div className={classes.notice} role="status">
        <IconPlugConnectedX size={20} aria-hidden />
        <span>No connection. This may be old.</span>
        <Button variant="subtle" px="xs" onClick={live().retry}>Try now</Button>
      </div>
    )
  }
  return canWrite ? null : <div className={classes.notice}><span>You can look, but not change anything.</span></div>
}

/** Before the server has said who is signed in. */
function Starting() {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const check = () => void checkSession().catch(() => setFailed(true))
    const timer = setInterval(check, 3000)
    return () => clearInterval(timer)
  }, [])
  return failed ? <div className={classes.signedOut} role="status">Cannot reach the boat. Trying again…</div> : <LoadingState label="Starting" rows={5} />
}
