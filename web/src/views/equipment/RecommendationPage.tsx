import { termsText } from '../../lib/procedure'
import { ViewOnly } from '../../components/ViewOnly'
import { Lookups } from '../../components/Lookups'
import { CheckFailed } from '../../components/CheckFailed'
import type { UseQueryResult } from '@tanstack/react-query'
import { ChangedNotice, listChanges, useOpened } from '../../components/useOpened'
import { Button, Group, Stack, Text } from '@mantine/core'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useOperation, useRecord, useRecords } from '../../api/queries'
import type { Model, Recommendation, Result } from '../../api/types'
import { back, link, navigate } from '../../app/router'
import { modelText, targetValue, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { forget } from '../../lib/last-viewed'
import { looksTheSame } from '../../lib/shown'
import { uuid } from '../../lib/uuid'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { TaskFacts, all } from '../schedules/ImpactReview'
import schedules from '../schedules/Schedules.module.css'
import { TERM_FIELDS, checkTerms, intervalOf, toProcedure, toValues } from '../schedules/terms'
import { TermsEditor } from '../schedules/TermsEditor'
import { TermsFields } from '../schedules/TermsFields'
import { DocumentLinks } from './DocumentLinks'
import classes from './Equipment.module.css'
import forms from './Form.module.css'

/** The page a form was opened from, when that is not the model's, and where to go once the recommendation is removed. */
interface From {
  label: string
  home: string
  gone: string
}

/** Adds, edits or removes one recommendation of a model (D32 to D34, D80). */
export function RecommendationPage({ model: modelId, id, search, from }: { model: string; id: string | null; search?: string; from?: From }) {
  const model = useRecord('shipkeeperModels', modelId)
  const existing = useRecord('shipkeeperTemplates', id)
  const home = link('model', { id: modelId, search })
  const header = <PageHeader title="Recommended maintenance" back={{ label: from?.label ?? 'Equipment type', href: from?.home ?? home, within: true }} />
  return (
    <div className={forms.form}>
      <QueryState query={model} what="this model" header={header}>
        {(m) =>
          id === null ? <New model={m} home={home} /> : <QueryState query={existing} what="this recommendation" header={header}>{(t) => <Existing model={m} template={t} from={from ?? { label: modelText(m), home, gone: home }} />}</QueryState>
        }
      </QueryState>
    </div>
  )
}

function New({ model, home }: { model: Model; home: string }) {
  const [id] = useState(uuid)
  const save = useSave()
  const { data: units } = useRecords('shipkeeperComponents')
  const aboard = units?.filter((u) => u.modelId === model.id && u.status === 'installed').length ?? 0
  const draft = useDraft({ values: toValues(null), revision: 0, validate: checkTerms })
  const leave = () => back(home)
  return (
    <>
      <PageHeader title="Add maintenance recommendation" subtitle={modelText(model)} back={{ label: modelText(model), href: home, within: true }} />
      <ViewOnly />
      <Panel>
        <SaveForm
          draft={draft} save={save} sticky action="Add recommendation" fieldNames={TERM_FIELDS} onCancel={leave}
          onSubmit={async (v) => {
            if (!(await save.record('shipkeeperTemplates', id, { revision: 0, modelId: model.id, procedure: toProcedure(v, intervalOf(v)) }))) return
            draft.done()
            toast.success('Recommendation added.')
            leave()
          }}
        >
          <TermsFields draft={draft} />
          {aboard > 0 && (
            <Text c="dimmed">
              {aboard === 1 ? 'The installed unit' : `Each of the ${aboard} installed units`} of this model gets a schedule for this. Choose where it starts afterwards.
            </Text>
          )}
        </SaveForm>
      </Panel>
    </>
  )
}

function Existing({ model, template, from }: { model: Model; template: Recommendation; from: From }) {
  const { home, gone } = from
  const { canWrite } = useSession()
  // Once open for editing it stays, so a draft survives signing in again.
  const editable = useRef(canWrite)
  editable.current ||= canWrite
  const [step, setStep] = useState<'edit' | 'remove' | 'removed'>('edit')
  const removed = () => {
    // The recommendation is gone, and edits to it with it, so leaving must not ask about them.
    flushSync(() => setStep('removed'))
    forget(template.id)
    if (gone === home) back(home)
    else navigate(gone, { replace: true })
  }
  return (
    <>
      <PageHeader title={step === 'edit' ? 'Recommended maintenance' : 'Remove a recommendation'} name="Recommended maintenance" subtitle={modelText(model)} back={{ label: from.label, href: home, within: true }} />
      {step === 'remove' && <Removal template={template} onCancel={() => setStep('edit')} onDone={removed} />}
      {step !== 'removed' && (
        // Hidden, not removed, while a removal is reviewed. Edits are still there afterwards.
        <div className={classes.sections} hidden={step === 'remove'} style={step === 'remove' ? { display: 'none' } : undefined}>
          <ViewOnly />
          <Panel title={editable.current ? undefined : template.procedure.title}>
            {editable.current ? (
              <TermsEditor
                owner={{ templateId: template.id }} revision={template.revision} procedure={template.procedure}
                onCancel={() => back(home)} onSaved={() => (toast.success('Recommendation saved.'), back(home))}
              />
            ) : (
              <>
                <Text>{termsText(template.procedure)}</Text>
                {template.procedure.description && <Text mt="xs" className={schedules.prose}>{template.procedure.description}</Text>}
              </>
            )}
          </Panel>
          <DocumentLinks title="Where this comes from" fold="recommendation/sources" ownerKind="template" ownerId={template.id} none="No source linked." sections />
          {canWrite && (
            <Panel title="Remove this recommendation">
              <Text mb="sm">You will see which schedules and tasks this ends before anything is removed.</Text>
              {/* In large text on a small phone it takes two lines, or it would be wider than the screen. */}
              <Button variant="default" onClick={() => setStep('remove')} styles={{ root: { maxWidth: '100%', height: 'auto', minHeight: 44 }, label: { whiteSpace: 'normal' } }}>
                Review removal
              </Button>
            </Panel>
          )}
        </div>
      )}
    </>
  )
}

function Removal({ template, onCancel, onDone }: { template: Recommendation; onCancel(): void; onDone(): void }) {
  const review = useOperation('reviewRecommendationRemoval', { templateId: template.id })
  return (
    <Panel title={template.procedure.title}>
      <QueryState query={review} what="what this affects">
        {(latest) => <Lookups names>{() => <RemovalReview template={template} latest={latest} query={review} onCancel={onCancel} onDone={onDone} />}</Lookups>}
      </QueryState>
    </Panel>
  )
}

type RemovalReview = Result<'reviewRecommendationRemoval'>

function RemovalReview({ template, latest, query, onCancel, onDone }: { template: Recommendation; latest: RemovalReview; query: UseQueryResult<unknown, Error>; onCancel(): void; onDone(): void }) {
  const { data: definitions } = useRecords('shipkeeperDefinitions')
  const targets = useTargets()
  const save = useSave()
  const offline = useOffline()
  const named = (id: string) => {
    const target = definitions?.find((d) => d.id === id)?.target
    return `The schedule for ${targets?.find((t) => target && t.value === targetValue(target))?.name ?? 'another unit'}`
  }
  // Its terms are shown above, so removing others than were read must ask first.
  const opened = useOpened({ ...latest, procedure: template.procedure }, (before, now) => [
    ...(looksTheSame(before.procedure, now.procedure) ? [] : ['The recommendation itself was changed.']),
    ...listChanges(before.definitions, now.definitions, (id) => id, named),
    ...listChanges(before.tasks, now.tasks, (t) => t.taskId, (t) => `The task “${t.title}”`)
  ])
  const { revision, definitions: ids, tasks } = opened.value
  return (
          <Stack>
            {ids.length === 0 ? (
              <Text>No schedule uses this recommendation.</Text>
            ) : (
              <div>
                <Text>{ids.length === 1 ? 'This schedule ends' : 'These schedules end'}. Past services stay in the history.</Text>
                <ul>
                  {ids.map((id) => {
                    const target = definitions?.find((d) => d.id === id)?.target
                    return <li key={id}>{targets?.find((t) => target && t.value === targetValue(target))?.name ?? '…'}</li>
                  })}
                </ul>
              </div>
            )}
            {tasks.length > 0 && (
              <div>
                <Text mb="sm">{tasks.length === 1 ? 'This open task will be canceled:' : 'These open tasks will be canceled:'}</Text>
                <ul className={schedules.impacts}>
                  {tasks.map((t) => (
                    <li key={t.taskId} className={schedules.impact}>
                      <Text fw={600}>{targets?.find((n) => n.value === targetValue(t.target))?.name}</Text>
                      <TaskFacts task={t} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ChangedNotice opened={opened} saving={save.busy}>Look at the details again before you remove it.</ChangedNotice>
            <CheckFailed query={query} />
            <SaveNotice save={save} />
            <Group justify="flex-end">
              <Button variant="default" onClick={onCancel} disabled={save.busy}>Keep it</Button>
              <Button
                color="red"
                loading={save.busy}
                disabled={offline || query.isError || opened.changes.length > 0}
                onClick={async () => {
                  const done = await save.operation('removeRecommendation', { templateId: template.id, expectedRevision: revision, tasks: all(tasks, 'cancel') })
                  if (done) onDone()
                }}
              >
                {tasks.length === 0 ? 'Remove recommendation' : `Remove and cancel ${tasks.length === 1 ? 'the task' : `${tasks.length} tasks`}`}
              </Button>
            </Group>
          </Stack>
  )
}
