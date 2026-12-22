import { Button } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Document } from '../../api/types'
import { here, link, navigate, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { ListDetail, openAdded, useFirstOpen } from '../../components/ListDetail'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { capitalized } from '../../lib/files'
import { useSession } from '../../session/session'
import { AddDocument } from './AddDocument'
import { DocumentDetail } from './DocumentDetail'
import classes from './Documents.module.css'
import { kept } from './types'

/** The document index beside one document. */
export default function DocumentsView() {
  const route = useRoute('documents', 'document')
  const selected = route.name === 'document' ? route.params.id : null
  // Held here, so that a change of width, which can take the list away, neither closes it nor stops an upload.
  const [adding, setAdding] = useState(false)
  return (
    <>
      <ListDetail label="Documents" tab="documents" routes={['documents', 'document']} selected={selected} list={<List search={route.search.search ?? ''} selected={selected} onAdd={() => setAdding(true)} />}>
        {selected !== null && <DocumentDetail id={selected} search={route.search.search} />}
      </ListDetail>
      {adding && <AddDocument onClose={() => setAdding(false)} onAdded={(id) => (setAdding(false), openAdded(link('document', { id, search: route.search.search })))} />}
    </>
  )
}

const matches = (d: Document, words: string[]) => {
  const text = [d.title, d.type, d.originalFilename, d.locator, d.documentRevision].filter(Boolean).join(' ').toLocaleLowerCase()
  return words.every((w) => text.includes(w))
}

function List({ search, selected, onAdd }: { search: string; selected: string | null; onAdd(): void }) {
  const documents = useRecords('shipkeeperDocuments')
  const { canWrite } = useSession()
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const setSearch = (text: string) =>
    navigate(here({ search: text.trim() || undefined }), { replace: true })
  const shown = (documents.data ?? []).filter((d) => matches(d, words)).sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1))
  useFirstOpen(documents.data && shown.map((d) => d.id), (id) => link('document', { id, search: search || undefined }))
  const add = canWrite && (
    <Button onClick={onAdd} leftSection={<IconPlus size={18} aria-hidden />}>Add document</Button>
  )
  return (
    <>
      <PageHeader title="Documents" actions={add} />
      <Panel flush fill>
        <QueryState query={documents} what="the documents" rows={6}>
          {(all) => {
            if (all.length === 0) return <EmptyState title="No documents yet">Add manuals, invoices and photos here, or while recording a service.</EmptyState>
            return (
              <>
                <div className={classes.tools}>
                  <LateInput type="search" aria-label="Search documents" placeholder="Search title, type or file name" value={search} onCommit={setSearch} />
                </div>
                <div className={classes.count} role="status">
                  {shown.length} {shown.length === 1 ? 'document' : 'documents'}
                </div>
                <ListBody listed={search}>
                  {shown.length === 0 ? (
                    <EmptyState title="No documents match" action={<Button variant="default" onClick={() => setSearch('')}>Show all</Button>} />
                  ) : (
                    <ul className={rows.list}>
                      {shown.map((d) => (
                        <li key={d.id}>
                          <a href={link('document', { id: d.id, search: search || undefined })} className={rows.row} data-selected={d.id === selected || undefined} aria-current={d.id === selected ? 'true' : undefined}>
                            <span className={rows.title}>{d.title}</span>
                            {d.available === false && <span className={classes.missing}>File missing from the server</span>}
                            <span className={rows.target}>{[capitalized(d.type), d.documentRevision && `edition ${d.documentRevision}`, kept(d)].filter(Boolean).join(' · ')}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </ListBody>
              </>
            )
          }}
        </QueryState>
      </Panel>
    </>
  )
}
