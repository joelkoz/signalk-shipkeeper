import { Alert, Button, Checkbox, Group, Input, Radio, SegmentedControl, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconListCheck } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { downloadExport } from '../../api/files'
import { ApiError, explain } from '../../api/errors'
import { useOperation, useRecords } from '../../api/queries'
import type { ExportPreview, Task } from '../../api/types'
import { targetValue, useTargets } from '../../components/names'
import { ErrorState, LoadingState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { capitalized, formatBytes } from '../../lib/files'
import { useOffline } from '../../session/live'
import controls from '../records/Controls.module.css'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { NAMES, useLoadProblem } from '../records/LoadProblem'
import { type HistorySearch, describe, filtersOf, hasFilters } from './criteria'
import {
  type ExportChoices, type ExportDocument, FIELDS, type Field, type Scope, baseRequest, chosen, countDocuments, finalRequest, startingChoices
} from './export'
import classes from './History.module.css'
import { deselect, noteExport, usePicking, useSelection } from './selection'
import { dateWords, missingText, services, sharedText, totalText } from './ServiceText'

/** Chooses what goes into a CSV, PDF or ZIP, shows what that covers, and downloads it. */
export function ExportDialog({ search, onPick, onClose }: {
  search: HistorySearch
  /** Closes it to pick services in the list, with the other choices for when it opens again (D99). */
  onPick(choices: ExportChoices): void
  onClose(): void
}) {
  return (
    <FormDialog opened onClose={onClose} title="Export service history" size="xl">
      <Form search={search} onPick={onPick} onClose={onClose} />
    </FormDialog>
  )
}

function Form({ search, onPick, onClose }: { search: HistorySearch; onPick(choices: ExportChoices): void; onClose(): void }) {
  const selection = useSelection()
  const picking = usePicking()
  const kept = picking?.choices
  const selected = [...selection.keys()]
  const filters = filtersOf(search)
  const { data: parties } = useRecords('shipkeeperParties')
  const targets = useTargets()
  const offline = useOffline()
  const [start] = useState<ExportChoices>(() => {
    const scope = selected.length ? 'selected' : hasFilters(filters) ? 'filtered' : 'all'
    return { ...(kept ?? startingChoices(scope)), scope }
  })
  const [choices, setChoices] = useState(start)
  const set = (change: Partial<ExportChoices>) => setChoices((c) => ({ ...c, ...change }))
  const { format, scope, exclude, archive, left } = choices

  const request = baseRequest(choices, search, selected)
  const inScope = (wanted: Scope) => baseRequest(startingChoices(wanted), search, selected)
  const close = useDialogClose(() => leftOut(choices) !== leftOut(start))
  // Only the scope decides the services and documents, so the other choices need no new answer.
  const preview = useOperation('previewHistoryExport', { export: { ...inScope(scope)! } }, { enabled: request !== null })
  const all = useOperation('listServiceHistory', { page: 1, pageSize: 1 })
  const filtered = useOperation('previewHistoryExport', { export: inScope('filtered')! })
  const ready = request !== null && preview.data !== undefined && !preview.error

  const [received, setReceived] = useState<number | null>(null)
  const [error, setError] = useState<unknown>(null)
  const transfer = useRef<AbortController | null>(null)
  useEffect(() => () => transfer.current?.abort(), [])

  async function download() {
    if (!request || !preview.data) return
    const controller = (transfer.current = new AbortController())
    setError(null)
    setReceived(0)
    try {
      const name = await downloadExport(finalRequest(request, preview.data, left), { signal: controller.signal, onProgress: setReceived })
      toast.success(`${name} downloaded.`)
      // Which of the ticks a filter finds is not known here.
      noteExport(scope === 'filtered' ? new Map() : selection, exclude.length > 0 || left.size > 0)
      onClose()
    } catch (problem) {
      if (controller.signal.aborted) return
      setError(problem)
      if (problem instanceof ApiError && ['documentsOutdated', 'servicesOutdated'].includes(problem.code)) void preview.refetch()
    } finally {
      setReceived(null)
    }
  }

  const counted = (query: { data?: { total: number }; error: Error | null }) => (query.error ? 'count unavailable' : query.data?.total)
  const scopes: { value: Scope; label: string; count: number | string | undefined; description: string }[] = [
    { value: 'all', label: 'Entire history', count: counted(all), description: 'Everything, including undated services and retired equipment.' },
    {
      value: 'filtered', label: 'Filtered results', count: counted(filtered),
      description: hasFilters(filters) ? describe(filters, { parties, targets }).map((f) => f.text).join(' · ') : 'No filters are set, so this is the entire history.'
    },
    ...(selected.length
      ? [{ value: 'selected' as const, label: 'Selected records', count: selected.length, description: 'Only the services you ticked, also those that the filters hide.' }]
      : [])
  ]
  const busy = received !== null
  const problem = error ?? (request ? preview.error : null)
  const gone = problem instanceof ApiError && problem.code === 'selectionOutdated' ? (problem.details.missing as string[]) : null

  return (
    <Stack gap="lg">
      {/* What is shown while the file is prepared is what goes into it. */}
      <fieldset className={classes.choices} disabled={busy}>
        <Radio.Group label="What to include" value={scope} onChange={(v) => set({ scope: v as Scope })}>
          <Stack gap="xs" mt="xs">
            {scopes.map((s) => (
              <Radio
                key={s.value}
                className={classes.choice}
                wrapperProps={{ 'data-checked': scope === s.value || undefined }}
                value={s.value}
                label={`${s.label}${s.count === undefined ? '' : ` (${s.count})`}`}
                description={s.description}
              />
            ))}
          </Stack>
        </Radio.Group>
        {/* Not one of the choices above: the arrow keys choose those, and this leaves the dialog. */}
        {selected.length === 0 && (
          <UnstyledButton className={`${classes.choice} ${classes.pick}`} onClick={() => onPick(choices)}>
            <IconListCheck size={24} aria-hidden />
            <span>
              Select services in the list
              <Text span size="sm" c="dimmed" display="block">Each one gets a check box. Tick those you want, then choose Export selected.</Text>
            </span>
          </UnstyledButton>
        )}
        <Input.Wrapper label="Format" labelElement="div">
          <SegmentedControl
            fullWidth
            aria-label="Format"
            value={format}
            onChange={(v) => set({ format: v as ExportChoices['format'] })}
            data={[{ value: 'csv', label: 'Spreadsheet (CSV)' }, { value: 'pdf', label: 'Printable log (PDF)' }]}
          />
        </Input.Wrapper>
        {picking?.leftOut && <Alert color="gray">Everything is included again. The last file left something out, so check what this one shows.</Alert>}
        <Checkbox.Group
          label="Details to include"
          description="Leaving one out does not remove mentions of it in other text, document titles or attached files."
          value={(Object.keys(FIELDS) as Field[]).filter((f) => !exclude.includes(f))}
          onChange={(kept) => set({ exclude: (Object.keys(FIELDS) as Field[]).filter((f) => !kept.includes(f)) })}
        >
          <div className={classes.checks}>
            {Object.entries(FIELDS).map(([value, label]) => <Checkbox key={value} value={value} label={label} className={controls.row} />)}
          </div>
        </Checkbox.Group>
        <Checkbox
          className={controls.row}
          label="Include supporting documents (ZIP)"
          description="Puts the report and the files behind these services in one archive that opens without the boat."
          checked={archive}
          onChange={(event) => set({ archive: event.currentTarget.checked })}
        />
        {request && !(preview.error && !preview.data) && (
          <QueryState query={preview} what="the documents">
            {(data) => <Documents preview={data} archive={archive} left={left} onChange={(next) => set({ left: next })} />}
          </QueryState>
        )}
      </fieldset>

      <div className={classes.confirm}>
        <Stack gap="sm">
          {gone ? (
            <Alert color="yellow" title="The history changed" role="alert">
              <Stack gap="sm" align="flex-start">
                {gone.length === 1 ? 'One selected service is' : `${gone.length} selected services are`} no longer in the history.
                <Button variant="default" onClick={() => (setError(null), deselect(gone))}>Remove from the selection</Button>
              </Stack>
            </Alert>
          ) : problem ? (
            <Alert color="red" title={error ? 'Not downloaded' : 'This cannot be exported'} role="alert">
              <Stack gap="sm" align="flex-start">
                {explain(problem)}
                {!error && <Button variant="default" onClick={() => void preview.refetch()}>Try again</Button>}
              </Stack>
            </Alert>
          ) : null}
          <div role="status">
            {busy ? (
              received ? `Receiving the file… ${formatBytes(received)}` : 'Preparing the file…'
            ) : request === null ? (
              'No services are selected.'
            ) : ready ? (
              <Covers preview={preview.data!} costs={!exclude.includes('costs')} format={format} archive={archive} documents={chosen(preview.data!.documents, left)} />
            ) : problem ? null : (
              'Counting…'
            )}
          </div>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>Cancel</Button>
            <Button onClick={() => void download()} loading={busy} disabled={!ready || offline || preview.data!.total === 0}>
              Download {archive ? 'ZIP' : format.toUpperCase()}
            </Button>
          </Group>
        </Stack>
      </div>
    </Stack>
  )
}

/** What is not to be exported, to tell whether it changed. */
const leftOut = ({ exclude, left }: ExportChoices) => JSON.stringify([[...exclude].sort(), [...left].sort()])

/** A phone or tablet may run out of room for more than this. */
const LARGE = 300_000_000

/** What the file will hold, right above the button that makes it. */
function Covers({ preview, costs, format, archive, documents }: { preview: ExportPreview; costs: boolean; format: ExportChoices['format']; archive: boolean; documents: ExportDocument[] }) {
  const { files, bytes, references, missing } = countDocuments(documents)
  const parts = [
    costs && preview.costs && Object.keys(preview.costs).length > 0 && totalText(preview.costs),
    costs && preview.missingCosts ? missingText(preview.missingCosts) : null,
    ...(archive
      ? [
          files ? `${files} ${files === 1 ? 'file' : 'files'} (${formatBytes(bytes)})` : 'no files',
          references > 0 && `${references} listed as ${references === 1 ? 'a reference' : 'references'} only`,
          missing > 0 && `${missing} missing from the server`
        ]
      : [preview.documents.length > 0 && `names ${documents.length} of ${preview.documents.length} ${preview.documents.length === 1 ? 'document' : 'documents'}`])
  ].filter(Boolean)
  return (
    <>
      <Text span fw={600}>{services(preview.total)}</Text>
      {parts.length > 0 && ` · ${parts.join(' · ')}`}
      {costs && preview.sharedJobs && preview.sharedJobs.total > 0 && (
        <Text c="dimmed">
          {sharedText(preview.sharedJobs)}.{' '}
          {format === 'pdf' ? 'The PDF says so' : 'The spreadsheet marks these services, without the amount and'} without naming the {preview.sharedJobs.total === 1 ? 'job' : 'jobs'}.
        </Text>
      )}
      {archive && bytes > LARGE && <Text c="dimmed">This is a large file. A computer handles it better than a phone or tablet.</Text>}
    </>
  )
}

function Documents({ preview, archive, left, onChange }: { preview: ExportPreview; archive: boolean; left: ReadonlySet<string>; onChange(left: ReadonlySet<string>): void }) {
  const { documents } = preview
  const tasks = useRecords('shipkeeperTasks', { state: 'completed' })
  const names = useLoadProblem(NAMES)
  if (documents.length === 0) return <Text c="dimmed">These services have no documents.</Text>
  const keep = (ids: string[], kept: boolean) => {
    const next = new Set(left)
    for (const id of ids) kept ? next.delete(id) : next.add(id)
    onChange(next)
  }
  const ids = documents.map((d) => d.documentId)
  const byId = new Map(tasks.data?.map((t) => [t.id, t]))
  return (
    <Input.Wrapper label="Documents" labelElement="div" description={archive ? 'Leaving one out removes it from the files, the report and the index. Service notes and costs stay as they are.' : 'The report names these. Leaving one out removes its name. Service notes and costs stay as they are.'}>
      <Stack gap="xs" mt="xs">
        {archive && (
          <Alert color="gray">
            Files are copied whole. A shared invoice can describe other work, names and prices, so check the originals and leave out
            anything private.
          </Alert>
        )}
        {tasks.error && !tasks.data ? <ErrorState error={tasks.error} retry={() => void tasks.refetch()} what="the services behind these documents" /> : names && <ErrorState {...names} what="equipment names" />}
        <Group gap="xs">
          <Button variant="default" onClick={() => keep(ids, true)}>Include all</Button>
          <Button variant="default" onClick={() => keep(ids, false)}>Include none</Button>
        </Group>
        <ul className={classes.documents} aria-label="Documents to include">
          {documents.map((d) => (
            <li key={d.documentId}>
              <Checkbox
                className={controls.row}
                label={d.title}
                description={about(d, archive)}
                checked={!left.has(d.documentId)}
                onChange={(event) => keep([d.documentId], event.currentTarget.checked)}
              />
              {tasks.data ? <Supports tasks={d.serviceIds.flatMap((id) => byId.get(id) ?? [])} /> : !tasks.error && <LoadingState rows={1} />}
            </li>
          ))}
        </ul>
      </Stack>
    </Input.Wrapper>
  )
}
function about(d: ExportDocument, archive: boolean): string {
  const type = capitalized(d.type)
  if (!archive) return d.sourceKind === 'external' ? `${type} · kept elsewhere` : `${type} · ${d.originalFilename}`
  if (d.sourceKind === 'external') return `${type} · kept elsewhere, so only its location is listed: ${d.locator}`
  if (!d.available) return `${type} · the file is missing from the server and cannot be included`
  return `${type} · ${d.originalFilename} · ${formatBytes(d.byteLength ?? 0)}`
}

const SHOWN = 3
/** The services a document belongs to, so the effect of leaving it out is clear. */
function Supports({ tasks }: { tasks: Task[] }) {
  const targets = useTargets()
  const [open, setOpen] = useState(false)
  const shown = open || tasks.length <= SHOWN + 1 ? tasks : tasks.slice(0, SHOWN)
  return (
    <ul className={classes.supports}>
      {shown.map((t) => (
        <li key={t.id}>
          {t.title}, {targets?.find((x) => x.value === targetValue(t.target))?.name ?? '…'}, {dateWords(t.completion!.serviceDate)}
        </li>
      ))}
      {shown.length < tasks.length && (
        <li>
          <Button variant="subtle" px={0} onClick={() => setOpen(true)}>and {tasks.length - SHOWN} more</Button>
        </li>
      )}
    </ul>
  )
}
