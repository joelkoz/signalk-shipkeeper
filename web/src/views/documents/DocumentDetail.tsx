import { Alert, Anchor, Button, Stack, Text } from '@mantine/core'
import { IconEdit, IconTrash } from '@tabler/icons-react'
import { type ReactNode, useRef, useState } from 'react'
import { useRecord, useRecords } from '../../api/queries'
import type { Document, Task } from '../../api/types'
import { link, navigate } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { Facts } from '../../components/Facts'
import { modelText, targetValue, usePartyName, useTargets } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { SaveForm } from '../../components/SaveForm'
import { SaveNotice } from '../../components/SaveNotice'
import { ErrorState, LoadingState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { capitalized, formatBytes, webAddress } from '../../lib/files'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import { dateWords } from '../history/ServiceText'
import { NAMES, useLoadProblem } from '../records/LoadProblem'
import { Stale } from '../records/Stale'
import { useDiscard } from '../records/useDiscard'
import { CopyLink } from './CopyLink'
import { DescriptionFields, type Description, checkDescription } from './DescriptionFields'
import classes from './Documents.module.css'
import { type Filters, isListed } from './filters'
import { NotShownHere, OpenDocument } from './OpenDocument'
import { PreviewPanel } from './PreviewPanel'
import { typeToStore } from './types'

const USERS = [...NAMES, 'shipkeeperTasks', 'shipkeeperModels', 'shipkeeperTemplates', 'shipkeeperDefinitions', 'shipkeeperIncidents'] as const

export function DocumentDetail({ id, filters }: { id: string; filters: Filters }) {
  const query = useRecord('shipkeeperDocuments', id)
  const back = { label: 'Documents', href: link('documents', filters) }
  const [removed, setRemoved] = useState(false)
  if (removed) return null
  return (
    <>
      <QueryState query={query} what="this document" header={<PageHeader title="Document" back={back} />}>{(document) => <Found document={document} filters={filters} back={back} onRemoved={() => setRemoved(true)} />}</QueryState>
    </>
  )
}

function Found({ document: d, filters, back, onRemoved }: { document: Document; filters: Filters; back: { label: string; href: string }; onRemoved(): void }) {
  const { canWrite } = useSession()
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const links = useLinks(d.id)
  const person = usePartyName(d.partyId)
  const problem = useLoadProblem(USERS)
  const missing = d.available === false
  const external = d.sourceKind === 'external'
  return (
    <>
      <PageHeader title={d.title} subtitle={capitalized(d.type)} back={back} actions={<><CopyLink document={d} />{!missing && <OpenDocument document={d} variant="filled" opener={opener} />}</>} />
      <Stack>
        {missing && (
          <Alert color="red" title="The file is missing from the server" role="alert">
            Its description and links are still here. Restore {d.originalFilename} from a backup of the Signal K server, or add the
            file again as a new document.
          </Alert>
        )}
        <Panel
          title={editing ? 'Edit description' : 'Description'}
          actions={canWrite && !editing && <Button variant="subtle" onClick={() => setEditing(true)} leftSection={<IconEdit size={18} aria-hidden />}>Edit</Button>}
        >
          {editing ? (
            <Edit document={d} filters={filters} onDone={() => setEditing(false)} />
          ) : (
            <Stack>
              <Facts
                items={[
                  ['From or with', d.partyId && <Anchor href={link('person', { id: d.partyId })} className={classes.person} inherit>{person ?? '…'}</Anchor>],
                  ['Kept', external ? 'Elsewhere' : 'On the boat’s server'],
                  ['Where it is', external && (webAddress(d.locator) ? <Anchor href={webAddress(d.locator)!} target="_blank" rel="noopener noreferrer" inherit>{d.locator}</Anchor> : d.locator)],
                  ['File name', d.originalFilename],
                  ['Size', d.byteLength !== null && formatBytes(d.byteLength)],
                  ['Edition', d.documentRevision]
                ]}
              />
              {!external && !missing && <NotShownHere file={d} />}
            </Stack>
          )}
        </Panel>
        <PreviewPanel key={d.id} document={d} opener={opener} />
        <UsedBy document={d} links={links} problem={problem && <ErrorState {...problem} what="where this is used" />} />
        {canWrite && !problem && links && <Remove document={d} filters={filters} links={links} onRemoved={onRemoved} />}
      </Stack>
    </>
  )
}

function Edit({ document: d, filters, onDone }: { document: Document; filters: Filters; onDone(): void }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const external = d.sourceKind === 'external'
  const save = useSave()
  const draft = useDraft<Description>({
    values: { title: d.title, type: capitalized(d.type), documentRevision: d.documentRevision ?? '', locator: d.locator ?? '', partyId: d.partyId, readOnly: d.readOnly !== false },
    revision: d.revision,
    validate: (v) => checkDescription(v, external)
  })
  async function submit(v: Description) {
    const about = {
      title: v.title.trim(),
      type: typeToStore(v.type, documents),
      documentRevision: v.documentRevision.trim() || null,
      partyId: v.partyId,
      ...(external ? { locator: v.locator.trim() } : {}),
      ...(d.memoId !== null ? { readOnly: v.readOnly !== false } : {})
    }
    const saved = await save.record('shipkeeperDocuments', d.id, { revision: draft.revision, ...about })
    if (!saved) return
    draft.done()
    const leaves = isListed(d, filters) && !isListed({ ...d, ...about }, filters)
    toast.success(`Description saved.${leaves ? ' The filters now leave this document out of the list.' : ''}`)
    onDone()
  }
  const cancel = useDiscard(draft, onDone)
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={() => void cancel()} action="Save">
      <DescriptionFields form={draft.form} external={external} text={d.memoId !== null} />
    </SaveForm>
  )
}

interface Link {
  key: string
  title: string
  detail: string
  href?: string
  /** What to unlink it from. Recommendations are edited with their model. */
  owner?: { ownerKind: 'task' | 'model' | 'component' | 'incident'; ownerId: string }
}
/** Every record that uses a document. Undefined until all of them are known. */
function useLinks(id: string): Link[] | undefined {
  const { data: tasks } = useRecords('shipkeeperTasks')
  const { data: units } = useRecords('shipkeeperComponents')
  const { data: models } = useRecords('shipkeeperModels')
  const { data: recommendations } = useRecords('shipkeeperTemplates')
  const { data: schedules } = useRecords('shipkeeperDefinitions')
  const { data: incidents } = useRecords('shipkeeperIncidents')
  const targets = useTargets()
  if (!incidents || !tasks || !units || !models || !recommendations || !schedules || !targets) return undefined
  const place = (t: Pick<Task, 'target'>) => targets.find((x) => x.value === targetValue(t.target))?.name ?? ''
  const model = (modelId: string) => {
    const m = models.find((x) => x.id === modelId)
    return m ? modelText(m) : 'Model'
  }
  return [
    ...units.filter((u) => u.documentIds.includes(id)).map((u): Link => ({
      key: u.id,
      title: u.displayName,
      detail: u.status === 'retired' ? 'Equipment · Retired' : 'Equipment',
      href: link('component', { id: u.id }),
      owner: { ownerKind: 'component', ownerId: u.id }
    })),
    ...tasks.filter((t) => t.documentIds.includes(id)).map((t): Link => ({
      key: t.id,
      title: t.title,
      detail: t.completion ? `Service · ${place(t)}, ${dateWords(t.completion.serviceDate)}` : `Task · ${place(t)}`,
      href: t.completion ? link('service', { id: t.id }) : link('task', { id: t.id }),
      owner: { ownerKind: 'task', ownerId: t.id }
    })),
    ...incidents.filter((i) => i.documentIds.includes(id)).map((i): Link => ({ key: i.id, title: i.title, detail: 'Incident', href: link('incident', { id: i.id }), owner: { ownerKind: 'incident', ownerId: i.id } })),
    ...models.filter((m) => m.manualIds.includes(id)).map((m): Link => ({ key: m.id, title: modelText(m), detail: 'Manual for this model', owner: { ownerKind: 'model', ownerId: m.id } })),
    ...recommendations.filter((r) => r.sourceDocumentIds.includes(id)).map((r): Link => ({ key: r.id, title: r.procedure.title, detail: `Recommendation · ${model(r.modelId)}` })),
    ...schedules.filter((s) => JSON.stringify(s.schedule.conflict ?? null).includes(id)).map((s): Link => ({
      key: s.id, title: s.procedure.title, detail: `Past service waiting for review · ${place(s)}`, href: link('reviewConflict', { id: s.id })
    }))
  ]
}

function UsedBy({ document: d, links, problem }: { document: Document; links: Link[] | undefined; problem: ReactNode }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  async function unlink({ title, owner }: Link) {
    const agreed = await confirm({
      title: 'Remove this link?',
      body: `${d.title} will no longer be linked to ${title}. The document and its other links stay.`,
      action: 'Remove link'
    })
    if (agreed && (await save.operation('unlinkDocument', { ...owner!, documentId: d.id }))) toast.success('Link removed.')
  }
  const text = (l: Link): ReactNode => (
    <>
      <span className={rows.title}>{l.title}</span>
      <span className={rows.target}>{l.detail}</span>
    </>
  )
  return (
    <Panel title="Used by" count={links?.length} flush fold="document/uses" problem={problem} notice={save.error && <SaveNotice save={save} />}>
      {problem || (!links ? (
        <LoadingState rows={2} />
      ) : links.length === 0 ? (
        <Text c="dimmed" p="md" pt={0}>Nothing links to this document.</Text>
      ) : (
        <ul className={rows.list} aria-label="Used by">
          {links.map((l) => (
            <li key={l.key} className={classes.entry}>
              {l.href ? <a href={l.href} className={rows.row}>{text(l)}</a> : <div className={rows.row} style={{ background: 'none' }}>{text(l)}</div>}
              {canWrite && l.owner && (
                <Button variant="subtle" onClick={() => void unlink(l)} disabled={offline || save.busy} aria-label={`Remove link to ${l.title}`}>Remove link</Button>
              )}
            </li>
          ))}
        </ul>
      ))}
    </Panel>
  )
}

function Remove({ document: d, filters, links, onRemoved }: { document: Document; filters: Filters; links: Link[]; onRemoved(): void }) {
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const { data: documents = [] } = useRecords('shipkeeperDocuments')
  const upload = d.sourceKind !== 'external'
  const what = d.memoId !== null ? 'its text with all its versions' : `its file, ${d.originalFilename} (${formatBytes(d.byteLength ?? 0)})`
  async function remove() {
    const agreed = await confirm({
      title: 'Remove this document?',
      body: upload
        ? `${d.title} and ${what}, are deleted from the boat’s server. This cannot be undone.`
        : `${d.title} leaves the list. The document itself, at ${d.locator}, is not touched.`,
      action: 'Remove document',
      danger: true
    })
    if (!agreed) return
    if (!(await save.operation('removeRecord', { type: 'documents', id: d.id, expectedRevision: d.revision }, { late: () => toast.success(`${d.title} removed.`) }))) return
    toast.success(`${d.title} removed.`)
    onRemoved()
    // The filters stay as long as they find something else.
    navigate(link('documents', documents.some((o) => o.id !== d.id && isListed(o, filters)) ? filters : {}), { replace: true })
  }
  return (
    <Panel title="Remove this document">
      <Stack align="flex-start">
        <Text c="dimmed">
          {links.length
            ? `It cannot be removed while ${links.length === 1 ? 'a record uses' : `${links.length} records use`} it. Remove ${links.length === 1 ? 'the link' : 'the links'} above first.`
            : upload ? `Deletes the ${d.memoId !== null ? 'text, all its versions' : 'file'} and its description from the boat’s server.` : 'Removes the reference only.'}
        </Text>
        <SaveNotice save={save} />
        <Stale save={save}>The details above are up to date now. Check them before you try again.</Stale>
        {links.length === 0 && (
          <Button variant="default" onClick={() => void remove()} loading={save.busy} disabled={offline} leftSection={<IconTrash size={18} aria-hidden />}>Remove document</Button>
        )}
      </Stack>
    </Panel>
  )
}
