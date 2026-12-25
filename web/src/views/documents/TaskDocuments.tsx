import { Button, CloseButton, Group, Stack, Text } from '@mantine/core'
import { IconLink, IconPlus } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Task } from '../../api/types'
import { useConfirm } from '../../components/confirm'
import { Panel } from '../../components/Panel'
import { RecordPicker } from '../../components/pickers'
import { SaveNotice } from '../../components/SaveNotice'
import { QueryProblem } from '../../components/states'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { capitalized } from '../../lib/files'
import { useOffline } from '../../session/live'
import { AddDocument } from './AddDocument'
import { DocumentList } from './DocumentList'
import { kept } from './types'

/** The documents of a task or service, from a photo of the problem to the invoice (D89). Changes save at once. */
export const TaskDocuments = ({ task, canEdit, fold }: { task: Pick<Task, 'id' | 'title' | 'state' | 'documentIds' | 'completion'>; canEdit: boolean; fold: string }) => (
  <LinkedDocuments
    ownerKind="task" task={task} canEdit={canEdit} performerId={task.completion?.performerId} fold={fold}
    empty={task.state === 'completed' ? 'None linked.' : 'None yet. Add a photo of the problem, a quote or instructions. They stay with the work once it is done.'}
  />
)

/** Documents linked to a task or an incident. `empty` is for someone who can add one. */
export function LinkedDocuments({ ownerKind, task, canEdit, empty, performerId, fold }: {
  ownerKind: 'task' | 'incident'
  task: { id: string; title: string; documentIds: string[] }
  canEdit: boolean
  empty: string
  performerId?: string | null
  fold: string
}) {
  const { documentIds: ids } = task
  const list = useRecords('shipkeeperDocuments')
  const { data: documents } = list
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const [open, setOpen] = useState<'add' | 'link' | null>(null)
  /** Chosen or uploaded, but not linked yet. Each stays until its link is there, or someone leaves it out. */
  const [waiting, setWaiting] = useState<string[]>([])
  const drop = (documentId: string) => setWaiting((now) => now.filter((x) => x !== documentId))
  // A lost answer can turn out to have been a yes.
  useEffect(() => setWaiting((now) => (now.some((x) => ids.includes(x)) ? now.filter((x) => !ids.includes(x)) : now)), [ids])
  const blocked = offline || save.busy
  const titleOf = (id: string) => documents?.find((d) => d.id === id)?.title ?? 'The document'

  async function attach(documentId: string) {
    setWaiting((now) => (now.includes(documentId) ? now : [...now, documentId]))
    if (!(await save.operation('linkDocument', { ownerKind, ownerId: task.id, documentId }))) return
    drop(documentId)
    setOpen(null)
  }
  async function detach(documentId: string) {
    const agreed = await confirm({
      title: 'Remove this link?',
      body: `${titleOf(documentId)} will no longer be linked to ${task.title}. The document and its other links stay.`,
      action: 'Remove link'
    })
    if (agreed && (await save.operation('unlinkDocument', { ownerKind, ownerId: task.id, documentId }))) toast.success('Link removed.')
  }
  const options = documents?.filter((d) => !ids.includes(d.id)).sort((a, b) => a.title.localeCompare(b.title))
    .map((d) => ({ value: d.id, label: d.title, detail: `${capitalized(d.type)} · ${kept(d)}` }))
  const unlinked = save.busy ? [] : waiting.filter((id) => !ids.includes(id))
  return (
    <Panel
      title="Documents" count={ids.length} flush fold={fold}
      problem={ids.length > 0 && <QueryProblem query={list} what="the documents" />}
      // What went wrong stays in view, even if the reason is that this can no longer be edited.
      notice={
        <>
          {(save.error || save.busy) && <SaveNotice save={save} />}
          {unlinked.map((id) => (
            <Stack key={id} gap="xs">
              <Text>{titleOf(id)} is in Documents, but not linked to this yet.</Text>
              {canEdit && (
                <Group gap="sm">
                  <Button onClick={() => void attach(id)} disabled={blocked}>Link {titleOf(id)}</Button>
                  <Button variant="default" onClick={() => drop(id)} aria-label={`Leave out ${titleOf(id)}`}>Leave it out</Button>
                </Group>
              )}
            </Stack>
          ))}
        </>
      }
    >
      {ids.length > 0 && (
        <DocumentList
          ids={ids}
          action={canEdit ? (d) => <CloseButton size={44} disabled={blocked} aria-label={`Remove link to ${d.title}`} onClick={() => void detach(d.id)} /> : undefined}
        />
      )}
      {(canEdit || ids.length === 0) && (
        <Stack gap="sm" p="md" pt={ids.length ? 'md' : 0}>
          {ids.length === 0 && (
            <Text c="dimmed">{canEdit ? empty : 'None linked.'}</Text>
          )}
          {canEdit && (
            <>
              {open === 'link' && (
                <RecordPicker label="Document" placeholder={documents?.length === 0 ? 'No documents yet' : 'Search'} options={options} value={null} onChange={(id) => id && void attach(id)} disabled={blocked} />
              )}
              <Group gap="sm">
                <Button variant="default" onClick={() => setOpen('add')} disabled={blocked} leftSection={<IconPlus size={18} aria-hidden />}>Add a document</Button>
                {open === 'link' ? (
                  <Button variant="default" onClick={() => setOpen(null)}>Cancel</Button>
                ) : (
                  <Button variant="default" onClick={() => setOpen('link')} disabled={blocked} leftSection={<IconLink size={18} aria-hidden />}>Link an existing one</Button>
                )}
              </Group>
            </>
          )}
        </Stack>
      )}
      {open === 'add' && (
        <AddDocument
          note={`It is saved in Documents and linked to ${task.title}.`}
          // Who is to do open work has sent nothing yet, and a quote can come from anyone (D98).
          performerId={performerId}
          onClose={() => setOpen(null)}
          onAdded={(id) => {
            setOpen(null)
            void attach(id)
          }}
        />
      )}
    </Panel>
  )
}
