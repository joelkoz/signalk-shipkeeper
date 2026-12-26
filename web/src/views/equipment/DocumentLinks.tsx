import { Button, CloseButton, Stack, Text, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useOperation, useRecords } from '../../api/queries'
import { link } from '../../app/router'
import { DocumentPicker } from '../../components/DocumentPicker'
import { Panel } from '../../components/Panel'
import { SaveNotice } from '../../components/SaveNotice'
import { SectionAction, useSectionEntry } from '../../components/SectionAction'
import { QueryProblem, QueryState } from '../../components/states'
import { useSave } from '../../components/useSave'
import { useOffline } from '../../session/live'
import { useSession } from '../../session/session'
import classes from './DocumentLinks.module.css'

/** A section with the documents behind a model or recommendation. Changes save at once. */
export function DocumentLinks({ title, fold, ownerKind, ownerId, none, sections = false }: {
  title: string
  fold: string
  ownerKind: 'model' | 'template'
  ownerId: string
  none: string
  /** Lets a link name a page or section. */
  sections?: boolean
}) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const links = useOperation('listDocumentLinks', { ownerKind, ownerId })
  const { data: documents } = useRecords('shipkeeperDocuments')
  const save = useSave()
  const entry = useSectionEntry(fold)
  const [chosen, setChosen] = useState<string[]>([])
  const [section, setSection] = useState('')
  async function add() {
    for (const documentId of chosen) {
      if (!(await save.operation('linkDocument', { ownerKind, ownerId, documentId, section: section.trim() || null }))) return
    }
    setChosen([])
    setSection('')
    entry.hide()
  }
  return (
    <Panel
      title={title} count={links.data?.length} fold={fold} problem={<QueryProblem query={links} what="linked documents" />} notice={<SaveNotice save={save} />}
      // Only one that is there already can be linked here.
      actions={canWrite && <SectionAction ref={entry.button} label="Link a document" onClick={entry.show}>Link</SectionAction>}
    >
      <QueryState query={links} what="linked documents" rows={1}>
        {(list) => (
          <>
            {list.length === 0 && <Text c="dimmed">{none}</Text>}
            {list.length > 0 && (
              <ul className={classes.links}>
                {list.map((l) => {
                  const title = documents?.find((d) => d.id === l.documentId)?.title ?? '…'
                  return (
                    <li key={`${l.documentId}${l.section}`}>
                      <span>
                        <a href={link('document', { id: l.documentId })}>{title}</a>
                        {l.section && `, ${l.section}`}
                      </span>
                      {canWrite && (
                        <CloseButton
                          size={44}
                          disabled={offline || save.busy}
                          aria-label={`Unlink ${title}`}
                          onClick={() => void save.operation('unlinkDocument', { ownerKind, ownerId, documentId: l.documentId, section: l.section })}
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </QueryState>
      {entry.open && (
        <Stack ref={entry.box} gap="sm" mt="sm">
          <DocumentPicker label="Document" value={chosen} onChange={setChosen} description="Add new documents under Documents first." />
          {sections && <TextInput label="Page or section" value={section} onChange={(event) => setSection(event.currentTarget.value)} />}
          <div className={classes.buttons}>
            <Button variant="default" onClick={entry.hide}>Cancel</Button>
            <Button onClick={() => void add()} loading={save.busy} disabled={offline || !chosen.length}>Link</Button>
          </div>
        </Stack>
      )}
    </Panel>
  )
}
