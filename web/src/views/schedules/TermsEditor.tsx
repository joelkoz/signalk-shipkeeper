// Edits terms, then reviews what they change before saving. Used for a model's
// recommendation and for an owner's own schedule.
import type { MeterInfo } from '../../components/useMeters'
import { Lookups } from '../../components/Lookups'
import { CheckFailed } from '../../components/CheckFailed'
import type { UseQueryResult } from '@tanstack/react-query'
import { targetValue, useTargets } from '../../components/names'
import { ChangedNotice, listChanges, useOpened } from '../../components/useOpened'
import { Alert, Button, Group, Stack, Text } from '@mantine/core'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useOperation } from '../../api/queries'
import type { Procedure } from '../../api/types'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryState } from '../../components/states'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { termsText, unitOn } from '../../lib/procedure'
import type { DisplayUnit } from '../../lib/units'
import { useOffline } from '../../session/live'
import { type Decisions, type Impact, ImpactList, decide, decided, dispositions } from './ImpactReview'
import { TERM_FIELDS, checkTerms, intervalOf, recursAlike, toProcedure, toValues } from './terms'
import { TermsFields } from './TermsFields'

export function TermsEditor({ owner, revision, procedure, meter: current, reminder, children, onSaved, onCancel }: {
  owner: { templateId: string } | { definitionId: string }
  revision: number
  procedure: Procedure
  /** The meter that counts the usage, if there is one. */
  meter?: MeterInfo | null
  /** It is a reminder to read a meter, which limits how it repeats. */
  reminder?: boolean
  /** Shown after the terms. */
  children?: ReactNode
  onSaved(): void
  onCancel(): void
}) {
  const save = useSave()
  const check = useSave()
  // Another meter can be chosen elsewhere meanwhile. What is typed here keeps the unit it was typed in.
  const [meter] = useState(current)
  const draft = useDraft({ values: toValues(procedure, meter), revision, validate: checkTerms })
  const reviewed = useRef(0)
  const [reviewing, setReviewing] = useState<Procedure | null>(null)
  const [decisions, setDecisions] = useState<Decisions<'apply' | 'keep'>>({})

  async function finish(next: Procedure, tasks: { taskId: string; revision: number; action: 'apply' | 'keep' }[]) {
    const body = { expectedRevision: draft.revision, procedure: next, tasks }
    const saved = 'templateId' in owner ? await save.operation('changeRecommendation', { ...owner, ...body }) : await save.operation('changeSchedule', { ...owner, ...body })
    if (!saved) return
    draft.done()
    onSaved()
  }
  // New wording alone moves no due point, so it is saved without a review.
  const proposed = (v: typeof draft.form.values) => toProcedure(v, intervalOf(v, meter, procedure))
  const wordingOnly = (v: typeof draft.form.values) => Object.keys(checkTerms(v)).length === 0 && recursAlike(proposed(v), procedure)
  if (reviewing) {
    return (
      <Review
        key={reviewed.current} owner={owner} procedure={reviewing} unit={unitOn(reviewing, meter)} save={save} decisions={decisions} outdated={draft.outdated}
        onDecide={(task, action) => setDecisions((d) => decide(d, task, action))}
        onBack={() => (save.reset(), setReviewing(null))}
        onConfirm={(tasks) => void finish(reviewing, tasks)}
      />
    )
  }
  return (
    <SaveForm
      draft={draft} save={wordingOnly(draft.form.values) ? save : check} sticky action={wordingOnly(draft.form.values) ? 'Save' : 'Review the change'} fieldNames={TERM_FIELDS} onCancel={onCancel}
      onSubmit={(v) => (wordingOnly(v) ? finish(proposed(v), []) : (reviewed.current++, setReviewing(proposed(v))))}
    >
      <TermsFields draft={draft} meter={meter} reminder={reminder} />
      {current?.meter.id !== meter?.meter.id && (
        <Alert color="yellow" title="Its meter was changed elsewhere" role="alert">
          {current ? `It now uses ${current.meter.displayName}.` : 'It now has no meter.'} What you type here still has the unit shown beside it.
        </Alert>
      )}
      {children}
    </SaveForm>
  )
}

function Review({ owner, procedure, unit, save, decisions, outdated, onDecide, onBack, onConfirm }: {
  owner: { templateId: string } | { definitionId: string }
  procedure: Procedure
  unit?: DisplayUnit | null
  save: ReturnType<typeof useSave>
  decisions: Decisions<'apply' | 'keep'>
  outdated: boolean
  onDecide: Parameters<typeof ImpactList>[0]['onDecide']
  onBack(): void
  onConfirm(tasks: { taskId: string; revision: number; action: 'apply' | 'keep' }[]): void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
    heading.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const template = useOperation('reviewRecommendationChange', { templateId: 'templateId' in owner ? owner.templateId : '', procedure }, { enabled: 'templateId' in owner })
  const own = useOperation('reviewScheduleChange', { definitionId: 'definitionId' in owner ? owner.definitionId : '', procedure }, { enabled: 'definitionId' in owner })
  const review = 'templateId' in owner ? template : own
  return (
    <Stack>
      <div>
        <h2 ref={heading} tabIndex={-1} style={{ margin: 0, fontSize: '1.125rem', outline: 'none' }}>
          {procedure.title}
        </h2>
        <Text>{termsText(procedure, unit)}</Text>
      </div>
      <QueryState query={review} what="the effect of this change">
        {(latest) => (
          <Lookups names>
            {() => <Impacts latest={latest} decisions={decisions} query={review} outdated={outdated} save={save} onDecide={onDecide} onBack={onBack} onConfirm={onConfirm}>
            {(impacts) => (
            <Text>
              {impacts.length === 0
                ? 'No schedule uses these terms yet.'
                : 'templateId' in owner
                  ? `This changes ${impacts.length === 1 ? 'one schedule' : `${impacts.length} schedules`}. Completed services stay as they are.`
                  : 'Completed services stay as they are.'}
            </Text>
            )}
          </Impacts>}
          </Lookups>
        )}
      </QueryState>
      {!review.data && (
        <Group justify="flex-end">
          <Button variant="default" onClick={onBack}>Back to editing</Button>
        </Group>
      )}
    </Stack>
  )
}

const sameDue = (i: Impact) => ({ ...i, task: null })
/** The review as it was shown. Work that changes meanwhile is named, and needs a new look before saving. */
function Impacts({ latest, decisions, query, outdated, save, onDecide, onBack, onConfirm, children }: {
  latest: Impact[]
  query: UseQueryResult<unknown, Error>
  children(impacts: Impact[]): ReactNode
} & Pick<Parameters<typeof Review>[0], 'decisions' | 'outdated' | 'save' | 'onDecide' | 'onBack' | 'onConfirm'>) {
  const offline = useOffline()
  const targets = useTargets()
  const named = (i: Impact) => targets?.find((t) => t.value === targetValue(i.target))?.name ?? 'another unit'
  const opened = useOpened(latest, (before, now) => [
    ...listChanges(before.map(sameDue), now.map(sameDue), (i) => i.definitionId, (i) => `The schedule for ${named(i)}`),
    ...listChanges(before.flatMap((i) => i.task ?? []), now.flatMap((i) => i.task ?? []), (t) => t.taskId, (t) => `The task “${t.title}”`)
  ])
  const impacts = opened.value
  const tasks = impacts.flatMap((i) => i.task ?? [])
  const undecided = tasks.filter((t) => decided(decisions, t) === null).length
  return (
    <>
      {children(impacts)}
      <ImpactList impacts={impacts} decisions={decisions} onDecide={onDecide} />
      <ChangedNotice opened={opened} saving={save.busy}>Look at the details again before you save. A changed task needs a new choice.</ChangedNotice>
      <CheckFailed query={query} />
      {outdated && (
        <Alert color="yellow" title="This was changed elsewhere" role="alert">
          Go back to compare it with your edits before saving.
        </Alert>
      )}
      <SaveNotice save={save} />
      {undecided > 0 && <Text c="dimmed">Choose what happens to {undecided === 1 ? 'the open task' : `${undecided} open tasks`} to continue.</Text>}
      <Group justify="flex-end">
        <Button variant="default" onClick={onBack} disabled={save.busy}>
          Back to editing
        </Button>
        <Button onClick={() => onConfirm(dispositions(decisions, tasks))} loading={save.busy} disabled={offline || outdated || query.isError || opened.changes.length > 0 || undecided > 0}>
          Save changes
        </Button>
      </Group>
    </>
  )
}
