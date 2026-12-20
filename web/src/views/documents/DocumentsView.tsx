import { Button } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Document } from '../../api/types'
import { link, navigate, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListDetail } from '../../components/ListDetail'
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

/** The document index, one document, or both side by side when there is room. */
export default function DocumentsView() {
  const route = useRoute('documents', 'document')
  const selected = route.name === 'document' ? route.params.id : null
  return (
    <ListDetail label="Documents" selected={selected} list={(beside) => <List search={route.search.search ?? ''} selected={selected} beside={beside} />}>
      {selected !== null && <DocumentDetail id={selected} search={route.search.search} />}
    </ListDetail>
  )
}

const matches = (d: Document, words: string[]) => {
  const text = [d.title, d.type, d.originalFilename, d.locator, d.documentRevision].filter(Boolean).join(' ').toLocaleLowerCase()
  return words.every((w) => text.includes(w))
}

function List({ search, selected, beside }: { search: string; selected: string | null; beside: boolean }) {
  const documents = useRecords('shipkeeperDocuments')
  const { canWrite } = useSession()
  const [adding, setAdding] = useState(false)
  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const setSearch = (text: string) =>
    navigate(selected ? link('document', { id: selected, search: text.trim() || undefined }) : link('documents', { search: text.trim() || undefined }), { replace: true })
  const add = canWrite && (
    <Button onClick={() => setAdding(true)} leftSection={<IconPlus size={18} aria-hidden />}>Add document</Button>
  )
  return (
    <>
      {!beside && <PageHeader title="Documents" actions={add} />}
      <Panel flush>
        <QueryState query={documents} what="the documents" rows={6}>
          {(all) => {
            const shown = all.filter((d) => matches(d, words)).sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1))
            if (all.length === 0) return <EmptyState title="No documents yet">Add manuals, invoices and photos here, or while recording a service.</EmptyState>
            return (
              <>
                <div className={classes.tools}>
                  <LateInput type="search" aria-label="Search documents" placeholder="Search title, type or file name" value={search} onCommit={setSearch} />
                </div>
                <div className={classes.count} role="status">
                  {shown.length} {shown.length === 1 ? 'document' : 'documents'}
                </div>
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
              </>
            )
          }}
        </QueryState>
      </Panel>
      {adding && <AddDocument onClose={() => setAdding(false)} onAdded={(id) => (setAdding(false), navigate(link('document', { id })))} />}
    </>
  )
}
