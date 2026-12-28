import { formatDate } from '../../lib/dates'
import { modelText, pathNames } from '../../components/names'
import { firstInvalid } from '../../components/SaveForm'
import { ViewOnly } from '../../components/ViewOnly'
import { Lookups } from '../../components/Lookups'
import { Facts } from '../../components/Facts'
import { CheckFailed } from '../../components/CheckFailed'
import type { UseQueryResult } from '@tanstack/react-query'
import { ChangedNotice, listChanges, useAgreed, useOpened } from '../../components/useOpened'
import { Alert, Button, Group, Radio, Stack, Text, TextInput } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import type { Args, Component, Result } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { field } from '../../components/field'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { Tag } from '../../components/labels'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { type LinkEntry, linkEntries, linkErrors, linksOf } from '../../lib/links'
import { uuid } from '../../lib/uuid'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { TaskFacts } from '../schedules/ImpactReview'
import schedules from '../schedules/Schedules.module.css'
import { LinksField } from './LinksField'
import { LocationPicker, ModelPicker, SystemsPicker } from './pickers'
import classes from './Retire.module.css'
import { UnitLinks } from './UnitNotes'

type Review = Result<'reviewRetirement'>
type PartAction = 'transfer' | 'retire' | 'detach'
type Step = 'unit' | 'parts' | 'tasks' | 'preview'
interface Values extends Record<string, unknown> {
  displayName: string
  modelId: string | null
  serialNumber: string
  installedOn: string
  locationId: string | null
  systemIds: string[]
  links: LinkEntry[]
  removedOn: string
  /** Decisions by part, and by task. */
  parts: Record<string, PartAction>
  tasks: Record<string, 'cancel' | 'transfer'>
}

/** Retires a unit, or replaces it with a new one, deciding on every part and open task (D06, D07). */
export default function RetireView() {
  const route = useRoute('retire', 'replace')
  const { id } = route.params
  const review = useOperation('reviewRetirement', { componentId: id })
  const header = <PageHeader title={route.name === 'replace' ? 'Replace equipment' : 'Retire equipment'} back={{ label: 'Equipment', href: link('component', { id }) }} />
  return (
    <div className={classes.steps}>
      <QueryState query={review} what="this equipment" header={header}>
        {(r) => <Lookups names header={header}>{() => <Guide review={r} replacing={route.name === 'replace'} query={review} />}</Lookups>}
      </QueryState>
    </div>
  )
}

const reviewChanges = (before: Review, now: Review) => [
  ...listChanges([before.component], [now.component], (c) => c.id, (c) => c.displayName),
  ...listChanges(before.descendants, now.descendants, (c) => c.id, (c) => c.displayName),
  ...listChanges(before.tasks, now.tasks, (t) => t.taskId, (t) => `The task “${t.title}”`),
  ...listChanges(before.schedules, now.schedules, (s) => s.definitionId, (s) => `The schedule “${s.title}”`)
]

/** What a replacement does not get by itself (D110, D128). The manuals come with its model. */
function staying(notes: boolean, documents: number): string {
  if (!documents) return 'The notes stay with the old unit.'
  const count = `${documents} ${documents === 1 ? 'document' : 'documents'}`
  const what = notes ? `The notes and ${count} stay` : documents === 1 ? 'Its document stays' : `Its ${count} stay`
  return `${what} with the old unit. A document that holds for the new one too can be linked to it afterwards.`
}

function Guide({ review: latest, replacing, query }: { review: Review; replacing: boolean; query: UseQueryResult<Review, Error> }) {
  // Everything shown and sent comes from the review as it was accepted.
  const opened = useOpened(latest, reviewChanges)
  const review = opened.value
  const { component: unit, descendants, tasks, schedules: ending } = review
  const home = link('component', { id: unit.id })
  const [newId] = useState(uuid)
  const [step, setStep] = useState<Step>('unit')
  const [asked, setAsked] = useState(0)
  const panel = useRef<HTMLDivElement>(null)
  const save = useSave()
  const draft = useDraft<Values>({
    values: {
      displayName: unit.displayName, modelId: unit.modelId, serialNumber: '', installedOn: '', locationId: unit.locationId, systemIds: unit.systemIds,
      links: linkEntries(review.links), removedOn: '', parts: {}, tasks: {}
    },
    revision: unit.revision,
    validate: (v) => ({
      ...(!replacing || v.displayName.trim() ? {} : { displayName: 'Enter a name' }),
      ...(!replacing || v.locationId ? {} : { locationId: 'Choose a location' }),
      ...(!replacing || v.systemIds.length ? {} : { systemIds: 'Choose at least one system' }),
      ...(replacing ? linkErrors(v.links) : {})
    })
  })
  const { form } = draft
  useAgreed(draft)
  const v = form.getValues()
  // What is missing can be far above the button that was pressed.
  useEffect(() => {
    if (asked && panel.current) firstInvalid(panel.current)?.focus()
  }, [asked])

  // A part that retires brings its own parts into question. One that moves keeps them.
  const childrenOf = (id: string) => descendants.filter((d) => d.parentComponentId === id).sort((a, b) => a.displayName.localeCompare(b.displayName))
  const retiring: Component[] = [unit]
  const toDecide: Component[] = []
  for (let i = 0; i < retiring.length; i++) {
    for (const child of childrenOf(retiring[i]!.id)) {
      toDecide.push(child)
      if (v.parts[child.id] === 'retire') retiring.push(child)
    }
  }
  const undecided = toDecide.filter((c) => !v.parts[c.id])
  const retiringIds = new Set(retiring.map((r) => r.id))
  const affected = tasks.filter((t) => t.target.id !== undefined && retiringIds.has(t.target.id))
  const input: Args<'previewRetirement'> = {
    componentId: unit.id,
    expectedRevision: unit.revision,
    removedOn: v.removedOn || null,
    children: toDecide.flatMap((c) => (v.parts[c.id] ? [{ componentId: c.id, revision: c.revision, action: v.parts[c.id]! }] : [])),
    tasks: affected.map((t) => ({ taskId: t.taskId, revision: t.revision, action: (replacing && v.tasks[t.taskId]) || 'cancel' })),
    ...(replacing
      ? {
          replacement: {
            id: newId, displayName: v.displayName.trim(), modelId: v.modelId, serialNumber: v.serialNumber.trim() || null,
            installedOn: v.installedOn || null, locationId: v.locationId ?? undefined, systemIds: v.systemIds, links: linksOf(v.links)
          }
        }
      : {})
  }
  const ready = !undecided.length
  const preview = useOperation('previewRetirement', input, { enabled: step === 'preview' && ready })
  const steps: Step[] = ['unit', ...(toDecide.length ? (['parts'] as const) : []), ...(affected.length ? (['tasks'] as const) : []), 'preview']
  const at = Math.max(0, steps.indexOf(step))
  const here = steps[at]!
  const go = (to: Step) => {
    save.reset()
    setAsked(0)
    setStep(to)
  }
  const next = () => {
    if ((here === 'unit' && form.validate().hasErrors) || (here === 'parts' && undecided.length)) return setAsked((n) => n + 1)
    go(steps[at + 1]!)
  }
  async function confirm() {
    const done = await save.operation<'retireComponent'>('retireComponent', input)
    if (!done) return
    draft.done()
    toast.success(replacing ? `${v.displayName.trim()} is now the installed unit.` : `${unit.displayName} was retired.`)
    navigate(link('component', { id: done.replacementId ?? unit.id }), { replace: true })
  }

  return (
    <>
      <PageHeader
        title={replacing ? `Replace ${unit.displayName}` : `Retire ${unit.displayName}`}
        subtitle={`Step ${at + 1}. Nothing changes until you confirm the last step.`}
        back={{ label: unit.displayName, href: home }}
      />
      <ViewOnly />
      <div ref={panel}>
      <StepPanel key={here} title={{ unit: replacing ? 'The new unit' : 'The unit being retired', parts: 'Its subcomponents', tasks: 'Open tasks', preview: 'Check the result' }[here]}>
        {here === 'unit' && (
          <Stack>
            {replacing && (
              <>
                <Text>The old unit keeps its own history. The new one starts with fresh schedules and no past services.</Text>
                <TextInput label="Name" required {...form.getInputProps('displayName')} />
                <ModelPicker label="Model" {...field(form, 'modelId')} />
                <TextInput label="Serial number" autoComplete="off" {...form.getInputProps('serialNumber')} />
                <InstalledOn {...form.getInputProps('installedOn')} />
                <LocationPicker label="Location" required {...field(form, 'locationId')} />
                <SystemsPicker label="Systems" required {...field(form, 'systemIds')} />
                <LinksField
                  description={review.links.length ? 'These are from the old unit. Change or remove those that don’t hold for the new one.' : 'Where else the new unit is found on your Signal K server, such as its live values.'}
                  {...field(form, 'links')}
                />
                {(unit.notes || unit.documentIds.length > 0) && <Text>{staying(Boolean(unit.notes), unit.documentIds.length)}</Text>}
              </>
            )}
            {!replacing && <Text>Its schedules end and its history stays. To fit a new unit in its place, use Replace instead.</Text>}
            <RemovedOn label={replacing ? 'Old unit removed on' : 'Removed on'} {...form.getInputProps('removedOn')} />
          </Stack>
        )}
        {here === 'parts' && (
          <Parts
            roots={childrenOf(unit.id)} childrenOf={childrenOf} chosen={v.parts} replacing={replacing} unit={unit} asked={asked > 0}
            onChoose={(choices) => form.setFieldValue('parts', { ...v.parts, ...choices })}
          />
        )}
        {here === 'tasks' && (
          <Tasks
            tasks={affected} units={retiring} replacing={replacing} chosen={v.tasks}
            onChoose={(taskId, action) => form.setFieldValue('tasks', { ...v.tasks, [taskId]: action })}
          />
        )}
        {here === 'preview' && ready && <Preview preview={preview} input={input} review={review} retiring={retiring} affected={affected} replacing={replacing} ending={ending} />}
      </StepPanel>
      </div>
      <ChangedNotice opened={opened} saving={save.busy}>Your choices are still here.</ChangedNotice>
      {here === 'preview' && undecided.length > 0 && (
        <Alert color="yellow" title="One more choice to make" role="alert">
          Go back and choose what happens to {undecided.map((u) => u.displayName).join(', ')}.
        </Alert>
      )}
      <CheckFailed query={query} />
      <SaveNotice save={save} />
      <Buttons
        first={at === 0} last={here === 'preview'} busy={save.busy} blocked={query.isError || opened.changes.length > 0 || (here === 'preview' && (!ready || !preview.data || preview.isError))}
        action={replacing ? 'Replace unit' : retiring.length > 1 ? `Retire ${retiring.length} units` : 'Retire unit'}
        onBack={() => (at === 0 ? back(home) : go(steps[at - 1]!))} onNext={next} onConfirm={() => void confirm()}
      />
    </>
  )
}

/** Each step starts at its heading, for keyboards and screen readers. */
function StepPanel({ title, children }: { title: string; children: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(title)
  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement?.closest('#main')) heading.current?.focus({ preventScroll: true })
    if (first.current !== 'The new unit') window.scrollTo(0, 0)
  }, [])
  return (
    <Panel>
      <Stack>
        <h2 ref={heading} tabIndex={-1} className={classes.heading}>
          {title}
        </h2>
        {children}
      </Stack>
    </Panel>
  )
}

function Buttons({ first, last, busy, blocked, action, onBack, onNext, onConfirm }: {
  first: boolean
  last: boolean
  busy: boolean
  blocked: boolean
  action: string
  onBack(): void
  onNext(): void
  onConfirm(): void
}) {
  const offline = useOffline()
  const { canWrite } = useSession()
  return (
    <Group justify="flex-end" className={classes.buttons}>
      <Button variant="default" onClick={onBack} disabled={busy}>
        {first ? 'Cancel' : 'Back'}
      </Button>
      {last ? (
        <Button onClick={onConfirm} loading={busy} disabled={offline || blocked || !canWrite}>
          {action}
        </Button>
      ) : (
        <Button onClick={onNext} disabled={blocked}>
          Next
        </Button>
      )}
    </Group>
  )
}

type DateProps = { value?: string; onChange?: unknown; error?: React.ReactNode }
const InstalledOn = (props: DateProps) => <TextInput type="date" label="Installed on" max={useVessel()?.today} {...(props as object)} />
const RemovedOn = ({ label, ...props }: DateProps & { label: string }) => (
  <TextInput type="date" label={label} description="Leave empty if you don’t know the date." max={useVessel()?.today} {...(props as object)} />
)

const PART_WORDS = (replacing: boolean, unit: string): { value: PartAction; label: string }[] => [
  ...(replacing ? [{ value: 'transfer' as const, label: 'Move to the new unit' }] : []),
  { value: 'detach', label: 'Keep aboard, separate' },
  { value: 'retire', label: `Retire with ${unit}` }
]

function Parts({ roots, childrenOf, chosen, replacing, unit, asked, onChoose }: {
  roots: Component[]
  childrenOf(id: string): Component[]
  chosen: Record<string, PartAction>
  replacing: boolean
  unit: Component
  asked: boolean
  onChoose(choices: Record<string, PartAction>): void
}) {
  const words = PART_WORDS(replacing, 'it')
  const item = (part: Component) => {
    const below = childrenOf(part.id)
    const choice = chosen[part.id]
    const missing = asked && !choice
    return (
      <li key={part.id} className={classes.choice}>
        <Radio.Group
          label={part.displayName}
          description={part.serialNumber ? `S/N ${part.serialNumber}` : undefined}
          value={choice ?? null}
          onChange={(value) => onChoose({ [part.id]: value as PartAction })}
          error={missing ? `Choose what happens to ${part.displayName}` : undefined}
          errorProps={{ className: classes.error, role: 'alert' }}
        >
          <div className={classes.radios}>
            {words.map((w) => <Radio key={w.value} value={w.value} label={w.label} />)}
          </div>
        </Radio.Group>
        {below.length > 0 && choice === 'retire' && (
          <>
            <Text c="dimmed" mt="xs">Subcomponents of {part.displayName}:</Text>
            <ul className={classes.choices}>{below.map(item)}</ul>
          </>
        )}
        {below.length > 0 && choice && choice !== 'retire' && (
          <Text c="dimmed">Keeps its own {below.length === 1 ? `subcomponent, ${below[0]!.displayName}` : `subcomponents: ${below.map((b) => b.displayName).join(', ')}`}.</Text>
        )}
      </li>
    )
  }
  return (
    <>
      <Text>Choose what happens to each subcomponent of {unit.displayName}.</Text>
      {roots.length > 1 && (
        <div className={classes.quick}>
          <Text>For all:</Text>
          {words.map((w) => (
            <Button key={w.value} variant="default" onClick={() => onChoose(Object.fromEntries(roots.map((r) => [r.id, w.value])))}>
              {w.label}
            </Button>
          ))}
        </div>
      )}
      <ul className={classes.choices}>{roots.map(item)}</ul>
    </>
  )
}

function Tasks({ tasks, units, replacing, chosen, onChoose }: {
  tasks: Review['tasks']
  units: Component[]
  replacing: boolean
  chosen: Record<string, 'cancel' | 'transfer'>
  onChoose(taskId: string, action: 'cancel' | 'transfer'): void
}) {
  return (
    <>
      <Text>
        {replacing
          ? 'These tasks are for units being retired. Each is canceled unless you move it to the new unit. A moved task stays open and does not count as service.'
          : 'These tasks are for units being retired, so they will be canceled. They stay in the records with the reason “Component retired”.'}
      </Text>
      <ul className={schedules.impacts}>
        {tasks.map((t) => (
          <li key={t.taskId} className={schedules.impact}>
            <TaskFacts task={t} extra={[['For', units.find((u) => u.id === t.target.id)?.displayName]]} />
            {replacing && (
              <Radio.Group label={`What happens to ${t.title}`} value={chosen[t.taskId] ?? 'cancel'} onChange={(a) => onChoose(t.taskId, a as 'cancel' | 'transfer')}>
                <div className={classes.radios}>
                  <Radio value="cancel" label="Cancel it" />
                  <Radio value="transfer" label="Move to the new unit" />
                </div>
              </Radio.Group>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

/** The assemblies as the server says they will be, with what ends. */
function Preview({ preview, input, review, retiring, affected, replacing, ending }: {
  preview: UseQueryResult<Result<'previewRetirement'>, Error>
  input: Args<'previewRetirement'>
  review: Review
  retiring: Component[]
  affected: Review['tasks']
  replacing: boolean
  ending: Review['schedules']
}) {
  const { data: locations } = useRecords('shipkeeperLocations')
  const { data: systems } = useRecords('shipkeeperSystems')
  const { data: units } = useRecords('shipkeeperComponents')
  // A replaced unit's meters go with it to the new unit (D17).
  const movingMeters = (useRecords('shipkeeperMeters').data ?? []).filter((m) => m.componentId === review.component.id)
  const gone = new Set(retiring.map((r) => r.id))
  const ended = ending.filter((s) => gone.has(s.componentId))
  const moved = (input.tasks ?? []).filter((t) => t.action === 'transfer').map((t) => t.taskId)
  const name = (id: string) => [review.component, ...review.descendants].find((c) => c.id === id)?.displayName
  return (
    <QueryState query={preview} what="the result">
      {(result) => {
        const all = result.components ?? []
        const ids = new Set(all.map((c) => c.id))
        const below = (id: string) => all.filter((c) => c.parentComponentId === id).sort((a, b) => a.displayName.localeCompare(b.displayName))
        const roots = all.filter((c) => c.parentComponentId === null || !ids.has(c.parentComponentId) || (c.status === 'installed' && gone.has(c.parentComponentId)))
        const tree = (c: Component): React.ReactNode => {
          const parts = below(c.id).filter((p) => !(c.status === 'retired' && p.status === 'installed'))
          return (
            <li key={c.id}>
              <div>
                <span className={c.status === 'retired' ? classes.before : undefined}>{c.displayName}</span>
                {c.id === result.replacementId && <Tag>New</Tag>}
                {c.status === 'retired' && <Tag>Retired</Tag>}
                {c.serialNumber && <Text span c="dimmed" size="sm">S/N {c.serialNumber}</Text>}
              </div>
              {parts.length > 0 && <ul>{parts.map(tree)}</ul>}
            </li>
          )
        }
        const group = (title: string, list: Component[]) =>
          list.length > 0 && (
            <div>
              <Text fw={600}>{title}</Text>
              <ul className={classes.assembly} aria-label={title}>{list.map(tree)}</ul>
            </div>
          )
        const added = all.find((c) => c.id === result.replacementId)
        return (
          <>
            {added && (
              <div>
                <Text fw={600} mb="xs">The new unit</Text>
                <Facts
                  items={[
                    ['Name', added.displayName],
                    ['Model', modelText(added) || 'None'],
                    ['Serial number', added.serialNumber],
                    ['Location', locations && pathNames(locations, (l) => l.parentLocationId).get(added.locationId ?? '')],
                    ['Systems', systems && added.systemIds.map((id) => pathNames(systems, (s) => s.parentSystemId).get(id)).join(', ')],
                    ['Part of', units?.find((u) => u.id === added.parentComponentId)?.displayName],
                    ['Installed', added.installedOn && formatDate(added.installedOn)]
                  ]}
                />
                <UnitLinks links={added.links} />
              </div>
            )}
            {input.removedOn && <Text>The old unit is recorded as removed on {formatDate(input.removedOn)}.</Text>}
            {group('Installed', roots.filter((r) => r.id === result.replacementId))}
            {group('Kept aboard on their own', roots.filter((r) => r.status === 'installed' && r.id !== result.replacementId))}
            {group('Retired, with their history', roots.filter((r) => r.status === 'retired'))}
            {ended.length > 0 && (
              <div>
                <Text fw={600}>Schedules that end</Text>
                <ul className={classes.list}>
                  {ended.map((s) => <li key={s.definitionId}>{s.title} ({name(s.componentId)})</li>)}
                </ul>
              </div>
            )}
            {affected.length > moved.length && (
              <div>
                <Text fw={600}>Tasks that are canceled</Text>
                <ul className={classes.list}>
                  {affected.filter((t) => !moved.includes(t.taskId)).map((t) => <li key={t.taskId}>{t.title} ({name(t.target.id!)})</li>)}
                </ul>
              </div>
            )}
            {moved.length > 0 && (
              <div>
                <Text fw={600}>Tasks that move to the new unit</Text>
                <ul className={classes.list}>
                  {affected.filter((t) => moved.includes(t.taskId)).map((t) => <li key={t.taskId}>{t.title} ({name(t.target.id!)})</li>)}
                </ul>
              </div>
            )}
            {replacing && movingMeters.length > 0 && (
              <div>
                <Text fw={600}>Meters that move to the new unit</Text>
                <ul className={classes.list}>
                  {movingMeters.map((m) => <li key={m.id}>{m.displayName}</li>)}
                </ul>
                <Text size="sm" c="dimmed">If the new unit has a new counter, record it on the meter as a counter replacement.</Text>
              </div>
            )}
            {replacing && input.replacement?.modelId && (
              <Text>The new unit gets the recommended schedules of its model. Choose where each one starts afterwards.</Text>
            )}
            <Text>A retired unit cannot be put back into service.</Text>
          </>
        )
      }}
    </QueryState>
  )
}
