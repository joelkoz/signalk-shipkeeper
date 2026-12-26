import { Alert, NumberInput, Text, Title } from '@mantine/core'
import { type RefObject, useEffect, useId, useLayoutEffect, useRef } from 'react'
import { serverNow } from '../../api/client'
import { explain } from '../../api/errors'
import { useGrowing } from '../../api/growing'
import { useOperation } from '../../api/queries'
import type { GenerationStatus, Result } from '../../api/types'
import { link, listPlace, useRoute, wasRestored } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { GrowingList, entry } from '../../components/GrowingList'
import { USES } from '../../components/ListBody'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { EmptyState, QueryProblem, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { type Save, useSave } from '../../components/useSave'
import { BLOCK, counted } from '../../lib/blocks'
import { setClosed, useClosed } from '../../lib/closed-sections'
import { formatInstant } from '../../lib/dates'
import { useSession } from '../../session/session'
import { settingsIntent } from './intents'
import classes from './Settings.module.css'
import { countsText, outcomeText, triggerText } from './words'

const FOLD = 'settings/runs'
/** The most the server gives in one answer. */
const LARGEST = 200
/** Shown at first, because other settings come after them. */
const NEWEST = 10
const RUNS = 'runs'
const idOf = (run: Result<'listGenerationRuns'>['items'][number]) => run.id

/** The last part of Automatic tasks: every run that is kept, and for how long (D71). Closed at first, and nothing but the count is read until it is opened (D124). */
export function PastRuns({ settings }: { settings: GenerationStatus['settings'] }) {
  const closed = useClosed(FOLD)
  const count = useOperation('listGenerationRuns', { page: 1, pageSize: 1 })
  const list = useGrowing('listGenerationRuns', {}, idOf, () => listPlace(RUNS)?.count, { enabled: !closed, largest: LARGEST, block: NEWEST })
  const save = useSave()
  const vessel = useVessel()
  const box = useRef<HTMLDivElement>(null)
  useArrival(box, !list.query.isPending)
  return (
    <div ref={box}>
      <Panel title="Past runs" count={count.data?.total} flush part fold={FOLD} problem={<><QueryProblem query={count} what="past runs" /><SaveNotice save={save} /></>}>
        <Retention settings={settings} save={save} />
        <QueryState query={list.query} what="past runs">
          {({ items }) =>
            items.length === 0 ? (
              <EmptyState title="No runs are kept">Each check is listed here. Previews are not.</EmptyState>
            ) : (
              <GrowingList list={list} listed={RUNS} what="runs" byHand next={counted(items) < BLOCK ? BLOCK : counted(items) + BLOCK}>
                <ul className={rows.list}>
                  {items.map((r) => (
                    <li key={r.id} {...entry(r.id)}>
                      <a href={link('generationRun', { id: r.id })} className={rows.row}>
                        <span className={rows.title}>{triggerText(r)}</span>
                        <span className={rows.target}>{vessel && formatInstant(r.startedAt, vessel.timeZone)}</span>
                        <span className={rows.marks}>
                          <span className={r.outcome === 'failed' || r.outcome === 'partial' ? classes.failed : undefined}>{outcomeText(r)}</span>
                          <span>{countsText(r)}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </GrowingList>
            )
          }
        </QueryState>
      </Panel>
    </div>
  )
}

/**
 * A link that asks for the runs opens the section and goes there. It stays in view while what is
 * above and in it loads, until someone uses the page. Whoever comes back to the page finds it as they left it.
 */
function useArrival(section: RefObject<HTMLElement | null>, loaded: boolean) {
  const { search } = useRoute('settings', 'generation')
  const wanted = useRef('show' in search && search.show === 'runs' && !wasRestored())
  useLayoutEffect(() => {
    if (wanted.current) setClosed(FOLD, false)
  }, [])
  useEffect(() => {
    const stop = () => void (wanted.current = false)
    for (const type of USES) window.addEventListener(type, stop, { capture: true, passive: true })
    const observer = new ResizeObserver(() => {
      if (wanted.current) section.current!.scrollIntoView()
    })
    observer.observe(document.body)
    return () => {
      for (const type of USES) window.removeEventListener(type, stop, { capture: true })
      observer.disconnect()
    }
  }, [])
  useEffect(() => {
    if (!wanted.current) return
    section.current!.scrollIntoView()
    if (!loaded) return
    // A screen reader moves through the page without any of those, and is not taken back when something changes later.
    const timer = setTimeout(() => (wanted.current = false), 500)
    return () => clearTimeout(timer)
  }, [loaded])
}

/** How long run summaries are kept, and which a shorter time would delete (D71). */
function Retention({ settings, save }: { settings: GenerationStatus['settings']; save: Save }) {
  const { canWrite } = useSession()
  const id = useId()
  const draft = useDraft<{ retentionDays: number | string }>({
    values: { retentionDays: settings.retentionDays },
    revision: settings.revision,
    validate: (v) => (Number.isInteger(v.retentionDays) && (v.retentionDays as number) > 0 ? {} : { retentionDays: 'Enter a whole number of days, 1 or more' })
  })
  const days = draft.form.values.retentionDays
  const shorter = typeof days === 'number' && days >= 1 && days < settings.retentionDays
  const runs = useOperation('listGenerationRuns', { page: 1, pageSize: LARGEST }, { enabled: shorter })
  const cutoff = serverNow().getTime() - (typeof days === 'number' ? days : 0) * 86_400_000
  const old = runs.data?.items.filter((r) => r.finishedAt !== null && Date.parse(r.finishedAt) < cutoff).length
  const more = runs.data && runs.data.total > runs.data.items.length
  const changed = days !== settings.retentionDays
  async function submit(v: { retentionDays: number | string }) {
    if (await save.run(settingsIntent(draft.revision, { retentionDays: Number(v.retentionDays) }))) toast.success(`Runs are kept for ${v.retentionDays} days.`)
  }
  const note = 'Only these summaries expire. Tasks, service history and meter readings are kept.'
  return (
    <section className={classes.retention} aria-labelledby={id}>
      <Title order={4} size="h5" mb="sm" id={id}>How long to keep runs</Title>
      {!canWrite ? <Text>{settings.retentionDays} days. {note}</Text> : (
        <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => draft.form.reset()} action="Save" blocked={!changed || (shorter && old === undefined && !runs.error)}>
          <NumberInput label="Days" size="md" maw={200} min={1} allowDecimal={false} allowNegative={false} {...draft.form.getInputProps('retentionDays')} />
          <Text c="dimmed">{note}</Text>
          {shorter && runs.error && <Alert color="yellow" role="alert">Could not count the runs this deletes. {explain(runs.error)}</Alert>}
          {shorter && !runs.error && old !== undefined && (
            <Alert color="yellow" role="status">
              {old === 0
                ? more ? `The newest ${runs.data!.items.length} runs stay. Saving deletes any others older than ${days} ${days === 1 ? 'day' : 'days'}.` : 'No runs are older than that yet. Later ones expire sooner.'
                : `Saving deletes ${more ? 'at least ' : ''}${old} ${old === 1 ? 'run' : 'runs'} older than ${days} ${days === 1 ? 'day' : 'days'}.`}
            </Alert>
          )}
        </SaveForm>
      )}
    </section>
  )
}
