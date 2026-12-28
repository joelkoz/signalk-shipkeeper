// Linking documents to a record in its Documents section: a new file, a text written on the
// spot or one that is there already (D89, D128). It works the same on units, tasks, services and incidents.
import { Button, CloseButton, Group, Menu, Stack, Text } from '@mantine/core'
import { IconLink, IconPencil, IconPlus } from '@tabler/icons-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Document } from '../../api/types'
import { useConfirm } from '../../components/confirm'
import { RecordPicker } from '../../components/pickers'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionMenu, useSectionEntry } from '../../components/SectionAction'
import { toast } from '../../components/toast'
import { useSave } from '../../components/useSave'
import { capitalized } from '../../lib/files'
import { useOffline } from '../../session/live'
import { AddDocument } from './AddDocument'
import { kept } from './types'
import { WriteDocument } from './WriteDocument'

interface Linked {
  ownerKind: 'task' | 'incident' | 'component'
  /** What the documents are linked to, by the name that people know it by. */
  owner: { id: string; name: string }
  /** The documents linked to it now. */
  ids: string[]
  canEdit: boolean
  /** Who did the work it is added to. A file that is added starts with them (D98). */
  performerId?: string | null
  fold: string
}
export interface Linking {
  /** For the heading of the section. */
  actions: ReactNode
  /** What went wrong, and what is stored but not linked yet. */
  notice: ReactNode
  /** The picker while it is open, and the dialogs. It goes after the list. */
  entry: ReactNode
  /** The button that removes the link to a document of the list. */
  remove(document: Document): ReactNode
  /** The last one that was linked here, so that a list can show it. */
  latest: string | null
}

/** Changes save at once. Key what uses it by the record, so that nothing begun on one is carried to the next. */
export function useLinking({ ownerKind, owner, ids, canEdit, performerId, fold }: Linked): Linking {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const offline = useOffline()
  const confirm = useConfirm()
  const save = useSave()
  const [adding, setAdding] = useState<'file' | 'text' | null>(null)
  const linking = useSectionEntry(fold)
  const [latest, setLatest] = useState<string | null>(null)
  /** Chosen or uploaded, but not linked yet. Each stays until its link is there, or someone leaves it out. */
  const [waiting, setWaiting] = useState<string[]>([])
  const wait = (documentId: string) => setWaiting((now) => (now.includes(documentId) ? now : [...now, documentId]))
  const drop = (documentId: string) => setWaiting((now) => now.filter((x) => x !== documentId))
  // A lost answer can turn out to have been a yes.
  useEffect(() => setWaiting((now) => (now.some((x) => ids.includes(x)) ? now.filter((x) => !ids.includes(x)) : now)), [ids])
  const blocked = offline || save.busy
  const titleOf = (id: string) => documents?.find((d) => d.id === id)?.title ?? 'The document'

  async function attach(documentId: string) {
    wait(documentId)
    if (!(await save.operation('linkDocument', { ownerKind, ownerId: owner.id, documentId }))) return
    drop(documentId)
    setLatest(documentId)
    linking.hide()
  }
  async function detach(documentId: string) {
    const agreed = await confirm({
      title: 'Remove this link?',
      body: `${titleOf(documentId)} will no longer be linked to ${owner.name}. The document and its other links stay.`,
      action: 'Remove link'
    })
    if (agreed && (await save.operation('unlinkDocument', { ownerKind, ownerId: owner.id, documentId }))) toast.success('Link removed.')
  }
  const options = documents?.filter((d) => !ids.includes(d.id)).sort((a, b) => a.title.localeCompare(b.title))
    .map((d) => ({ value: d.id, label: d.title, detail: `${capitalized(d.type)} · ${kept(d)}` }))
  const unlinked = save.busy ? [] : waiting.filter((id) => !ids.includes(id))
  const note = `It is saved in Documents and linked to ${owner.name}.`
  function closeAdding() {
    linking.back()
    setAdding(null)
  }
  function added(id: string) {
    // Also if the link then fails.
    closeAdding()
    void attach(id)
  }
  return {
    latest,
    actions: canEdit && (
      <SectionMenu ref={linking.button} label="Add document" disabled={blocked}>
        <Menu.Item mih={44} onClick={() => setAdding('file')} disabled={blocked} leftSection={<IconPlus size={18} aria-hidden />}>Add a document</Menu.Item>
        <Menu.Item mih={44} onClick={() => setAdding('text')} disabled={blocked} leftSection={<IconPencil size={18} aria-hidden />}>Write a document</Menu.Item>
        <Menu.Item mih={44} onClick={linking.show} disabled={blocked} leftSection={<IconLink size={18} aria-hidden />}>Link an existing one</Menu.Item>
      </SectionMenu>
    ),
    // What went wrong stays in view, even if the reason is that this can no longer be edited.
    notice: (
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
    ),
    remove: (d) => canEdit && <CloseButton size={44} disabled={blocked} aria-label={`Remove link to ${d.title}`} onClick={() => void detach(d.id)} />,
    entry: (
      <>
        {canEdit && linking.open && (
          <Stack ref={linking.box} gap="sm" p="md" align="flex-start">
            <RecordPicker w="100%" label="Document" placeholder={documents?.length === 0 ? 'No documents yet' : 'Search'} options={options} value={null} onChange={(id) => id && void attach(id)} disabled={blocked} />
            <Button variant="default" onClick={linking.hide}>Cancel</Button>
          </Stack>
        )}
        {/* Who is to do open work has sent nothing yet, and a quote can come from anyone (D98). */}
        {adding === 'file' && <AddDocument note={note} performerId={performerId} onClose={closeAdding} onAdded={added} onLate={wait} />}
        {adding === 'text' && <WriteDocument note={note} onClose={closeAdding} onAdded={added} onLate={wait} />}
      </>
    )
  }
}
