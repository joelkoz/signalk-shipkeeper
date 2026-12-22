import { ViewOnly } from '../../components/ViewOnly'
import { Lookups } from '../../components/Lookups'
import { CheckFailed } from '../../components/CheckFailed'
import type { UseQueryResult } from '@tanstack/react-query'
import { ChangedNotice, listChanges, useOpened } from '../../components/useOpened'
import { Alert, Button, Checkbox, Group, Select, Stack, Text } from '@mantine/core'
import { useEffect, useState } from 'react'
import { useOperation, useRecord } from '../../api/queries'
import type { Component, DuePoints, Result } from '../../api/types'
import { back, guardDraft, link, useRoute } from '../../app/router'
import { Facts } from '../../components/Facts'
import { Tag } from '../../components/labels'
import { modelText } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import type { MeterInfo } from '../../components/useMeters'
import { useSave } from '../../components/useSave'
import { formatDate } from '../../lib/dates'
import { termsText, unitOn } from '../../lib/procedure'
import { looksTheSame } from '../../lib/shown'
import { formatAmount } from '../../lib/units'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { Points } from '../schedules/due-words'
import { TaskFacts, all } from '../schedules/ImpactReview'
import schedules from '../schedules/Schedules.module.css'
import forms from './Form.module.css'
import { ModelPicker } from './pickers'

type Review = Result<'reviewModelChange'>

/** Changes a unit's model, matching its old schedules to the new ones (D80). */
export default function ChangeModelView() {
  const { params } = useRoute('changeModel')
  const unit = useRecord('shipkeeperComponents', params.id)
  return (
    <div className={forms.form}>
      <QueryState query={unit} what="this equipment" header={<PageHeader title="Change the model" back={{ label: 'Equipment', href: link('component', { id: params.id }) }} />}>
        {(u) => <Change unit={u} />}
      </QueryState>
    </div>
  )
}

function Change({ unit }: { unit: Component }) {
  const home = link('component', { id: unit.id })
  const [modelId, setModelId] = useState<string | null>(null)
  const [none, setNone] = useState(false)
  const chosen = none || modelId !== null
  const same = !none && modelId === unit.modelId
  const review = useOperation('reviewModelChange', { componentId: unit.id, modelId: none ? null : modelId }, { enabled: chosen && !same })
  return (
    <>
      <PageHeader title={unit.modelId ? 'Change the model' : 'Choose a model'} subtitle={unit.displayName} back={{ label: unit.displayName, href: home }} />
      <ViewOnly />
      <Stack>
        <Panel>
          <Stack>
            {unit.modelId && <Facts items={[['Current model', modelText(unit)]]} />}
            <ModelPicker label="New model" disabled={none} value={modelId} onChange={setModelId} error={same ? 'This is the current model' : undefined} />
            {unit.modelId && <Checkbox label="Remove the model instead" checked={none} onChange={(event) => setNone(event.currentTarget.checked)} mih={44} />}
            {!chosen && (
              <Text c="dimmed">
                The schedules of the old model end and those of the new one begin. Past services stay in the history. Nothing changes until you confirm.
              </Text>
            )}
          </Stack>
        </Panel>
        {chosen && !same && (
          <QueryState query={review} what="the effect of this change">
            {(r) => (
              <Lookups names>
                {(meters) => <Confirm key={String(none ? null : modelId)} unit={unit} modelId={none ? null : modelId} review={r} meters={meters} home={home} query={review} />}
              </Lookups>
            )}
          </QueryState>
        )}
      </Stack>
    </>
  )
}

const plain = (text: string) => text.trim().toLocaleLowerCase()
/** Old schedules whose name also appears in the new model, as a first suggestion. */
const suggest = ({ retiring, incoming }: Review): Record<string, string | null> => {
  const free = [...incoming]
  return Object.fromEntries(
    retiring.map((r) => {
      const at = free.findIndex((i) => plain(i.procedure.title) === plain(r.procedure.title))
      return [r.definitionId, at < 0 ? null : free.splice(at, 1)[0]!.templateId]
    })
  )
}

const titled = (p: { title: string }) => `“${p.title}”`
/** The review with what the page says about the unit itself. */
type Shown = Review & { unit: { name: string; model: string } }
const reviewChanges = (before: Shown, now: Shown) => [
  ...(looksTheSame(before.unit, now.unit) ? [] : [`The unit itself was changed. It is ${now.unit.name}${now.unit.model ? `, ${now.unit.model}` : ', with no model'}.`]),
  ...listChanges(before.retiring, now.retiring, (r) => r.definitionId, (r) => `The old schedule ${titled(r.procedure)}`),
  ...listChanges(before.incoming, now.incoming, (i) => i.templateId, (i) => `The new schedule ${titled(i.procedure)}`)
]

type Match = Review['retiring'][number]['matches'][number]
const hasDue = (due: DuePoints) => due.date !== null || due.usage !== null || due.dueNowAt !== null

/** Total usage. It is not what the counter shows once there is an offset, so it says so. */
const usage = (cumulative: number, { meter, unit }: MeterInfo) => formatAmount(cumulative, unit) + (meter.currentOffset === 0 ? '' : ' cumulative')

/** Where a new schedule would start, in the server's own terms. */
function StartsFrom({ incoming, from, match, meters }: {
  incoming: Review['incoming'][number]
  /** The old schedule it takes over from. */
  from: Review['retiring'][number] | undefined
  match: Match | undefined
  meters: Map<string, MeterInfo>
}) {
  const { reactivates, status, procedure } = incoming
  const suspended = status === 'suspended'
  const due = match?.due ?? incoming.due
  const info = due.meterId ? meters.get(due.meterId) : undefined
  const about = (quality: string) => (quality === 'estimated' ? ' (estimated)' : '')
  const carried = match && [
    match.date && formatDate(match.date) + about(match.dateQuality),
    match.cumulativeReading !== null && info && usage(match.cumulativeReading, info) + about(match.usageQuality)
  ].filter(Boolean).join(', ')
  const nothing = from?.serviceDate === null && from.cumulativeReading === null
    ? 'The old schedule has no last service to carry over.'
    : 'Nothing can be carried over from the old schedule, because this one counts differently.'
  const fixed = procedure.calendar && procedure.calendar.kind !== 'elapsed'
  return (
    <div>
      {match && <Text>{carried ? `Counts from ${carried}, carried over from the old schedule.` : nothing}</Text>}
      {reactivates && <Text>This unit had this schedule before. It resumes with its own history{carried ? ', and whichever is later counts' : ''}.</Text>}
      {suspended && <Text><Tag>Suspended</Tag> It was suspended before and stays suspended. It creates no tasks until you resume it.</Text>}
      {fixed && !reactivates && <Text>Follows its own dates.</Text>}
      {hasDue(due) ? <Text>{suspended ? 'Next due once resumed' : 'Next due'}: <Points due={due} inline /></Text> : <Text>It has no starting point. Choose one after the change.</Text>}
    </div>
  )
}

function Confirm({ unit, modelId, review: latest, meters, home, query }: { unit: Component; modelId: string | null; review: Review; meters: Map<string, MeterInfo>; home: string; query: UseQueryResult<Review, Error> }) {
  const opened = useOpened({ ...latest, unit: { name: unit.displayName, model: modelText(unit) ?? '' } }, reviewChanges)
  const review = opened.value
  const { retiring, incoming } = review
  const offline = useOffline()
  const { canWrite } = useSession()
  const save = useSave()
  const [chosen, setChosen] = useState<Record<string, string | null>>({})
  const matches = { ...suggest(review), ...chosen }
  const left = useState(() => ({ done: false }))[0]
  useEffect(() => guardDraft(() => !left.done), [left])
  const tasks = retiring.flatMap((r) => r.task ?? [])
  const pairs = retiring.flatMap(({ definitionId }) => {
    const templateId = matches[definitionId]
    return templateId && incoming.some((i) => i.templateId === templateId) ? [{ definitionId, templateId }] : []
  })
  const taken = new Set(pairs.map((p) => p.templateId))
  const fromOf = (templateId: string) => {
    const pair = pairs.find((p) => p.templateId === templateId)
    return pair && retiring.find((r) => r.definitionId === pair.definitionId)!
  }
  const matchOf = (templateId: string) => fromOf(templateId)?.matches.find((m) => m.templateId === templateId)
  const meterOf = (id: string | null | undefined) => meters.get(id ?? '')
  const newTerms = (i: Review['incoming'][number]) =>
    termsText(i.procedure, unitOn(i.procedure, meterOf(matchOf(i.templateId)?.due.meterId ?? i.due.meterId ?? fromOf(i.templateId)?.meterId)))
  const unstarted = incoming.filter((i) => !hasDue((matchOf(i.templateId) ?? i).due)).length

  const lastService = (r: Review['retiring'][number]) => {
    const info = r.meterId ? meters.get(r.meterId) : undefined
    return [r.serviceDate && formatDate(r.serviceDate), r.cumulativeReading !== null && info && usage(r.cumulativeReading, info)].filter(Boolean).join(', ')
  }
  async function submit() {
    const done = await save.operation('changeComponentModel', {
      componentId: unit.id, expectedRevision: review.revision, modelId, matches: pairs, tasks: all(tasks, 'cancel')
    })
    if (!done) return
    left.done = true
    toast.success('Model changed.')
    back(home)
  }
  return (
    <>
      <Panel title="Schedules that end" count={retiring.length}>
        {retiring.length === 0 ? (
          <Text c="dimmed">This unit has no schedules from a model.</Text>
        ) : (
          <Stack>
            <Text>To keep counting from the last service, choose the new schedule that takes over.</Text>
            <ul className={schedules.impacts}>
              {retiring.map((r) => {
                const last = lastService(r)
                return (
                  <li key={r.definitionId} className={schedules.impact}>
                    <div>
                      <Text fw={600}>{r.procedure.title}</Text>
                      <Text c="dimmed">{termsText(r.procedure, unitOn(r.procedure, meterOf(r.meterId)))}</Text>
                    </div>
                    <Facts items={[['Last service', last || 'Not known']]} />
                    {incoming.length > 0 && (
                      <Select
                        label={`Continue “${r.procedure.title}” as`}
                        allowDeselect={false}
                        value={pairs.find((p) => p.definitionId === r.definitionId)?.templateId ?? 'none'}
                        onChange={(v) => setChosen((c) => ({ ...c, [r.definitionId]: v === 'none' ? null : v }))}
                        data={[
                          { value: 'none', label: 'Do not continue' },
                          ...incoming.map((i) => ({
                            value: i.templateId,
                            label: incoming.some((o) => o !== i && plain(o.procedure.title) === plain(i.procedure.title)) ? `${i.procedure.title} (${newTerms(i)})` : i.procedure.title,
                            disabled: taken.has(i.templateId) && matches[r.definitionId] !== i.templateId
                          }))
                        ]}
                      />
                    )}
                    {r.task && (
                      <>
                        <Text>
                          <strong>This open task will be canceled.</strong>
                        </Text>
                        <TaskFacts task={r.task} />
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          </Stack>
        )}
      </Panel>
      {modelId !== null && (
        <Panel title="Schedules that begin" count={incoming.length}>
          {incoming.length === 0 ? (
            <Text c="dimmed">The new model has no recommendations yet.</Text>
          ) : (
            <ul className={schedules.impacts}>
              {incoming.map((i) => {
                return (
                  <li key={i.templateId} className={schedules.impact}>
                    <div>
                      <Text fw={600}>{i.procedure.title}</Text>
                      <Text c="dimmed">{newTerms(i)}</Text>
                    </div>
                    <StartsFrom incoming={i} from={fromOf(i.templateId)} match={matchOf(i.templateId)} meters={meters} />
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      )}
      <Alert color="gray" title="When you confirm">
        {retiring.length === 1 ? 'One schedule ends' : `${retiring.length} schedules end`}
        {pairs.length > 0 && `, ${pairs.length} of ${retiring.length} continued`}. {unstarted > 0 && `${unstarted} new without a starting point. `}
        {tasks.length > 0 && `${tasks.length === 1 ? 'One open task is' : `${tasks.length} open tasks are`} canceled. `}
        No service record changes.
      </Alert>
      <ChangedNotice opened={opened} saving={save.busy}>Look at the details again before you confirm.</ChangedNotice>
      <CheckFailed query={query} />
      <SaveNotice save={save} />
      <Group justify="flex-end">
        <Button variant="default" onClick={() => back(home)} disabled={save.busy}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} loading={save.busy} disabled={offline || query.isError || !canWrite || opened.changes.length > 0}>
          {modelId === null ? 'Remove model' : 'Change model'}
          {tasks.length > 0 && ` and cancel ${tasks.length === 1 ? 'the task' : `${tasks.length} tasks`}`}
        </Button>
      </Group>
    </>
  )
}
