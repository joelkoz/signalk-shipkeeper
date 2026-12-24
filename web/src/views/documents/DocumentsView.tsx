import { Button, Menu } from '@mantine/core'
import { IconChevronDown, IconFilter, IconLink, IconPencil, IconPlus, IconUpload, IconUser } from '@tabler/icons-react'
import { type RefObject, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useRecords } from '../../api/queries'
import { currentHash, here, link, match, navigate, useRoute } from '../../app/router'
import { LateInput } from '../../components/LateInput'
import { ListBody } from '../../components/ListBody'
import { ListDetail, openAdded, useFirstOpen } from '../../components/ListDetail'
import { ActiveFilters, ListTotal, Tools } from '../../components/ListTools'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import rows from '../../components/Row.module.css'
import { EmptyState, QueryState } from '../../components/states'
import { capitalized } from '../../lib/files'
import { useSession } from '../../session/session'
import { AddDocument } from './AddDocument'
import { DocumentDetail } from './DocumentDetail'
import classes from './Documents.module.css'
import { type Described, type Filters, chosenTypes, isListed, showing, whyLeftOut } from './filters'
import { PersonFilter, personText } from './PersonFilter'
import { TypeFilter, documentsText } from './TypeFilter'
import { kept } from './types'
import { WriteDocument } from './WriteDocument'

/** The ways to add a document: a file, a text written here, or where something is kept. */
type Adding = 'upload' | 'text' | 'external'

/** The document index beside one document. */
export default function DocumentsView() {
  const route = useRoute('documents', 'document')
  const selected = route.name === 'document' ? route.params.id : null
  // Held here, so that a change of width, which can take the list away, neither closes it nor stops an upload.
  const [adding, setAdding] = useState<Adding | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  /** Closed without adding: the menu entry that opened the form is gone, so the keyboard goes on from its button. */
  function cancel() {
    flushSync(() => setAdding(null))
    addButton.current?.focus({ preventScroll: true })
  }
  const filters: Filters = route.search
  function added(id: string, document: Described) {
    setAdding(null)
    const now = showing(document, filters)
    // The list too, which can be the page to go back to.
    navigate(here(now), { replace: true })
    openAdded(link('document', { id, ...now }))
  }
  return (
    <>
      <ListDetail label="Documents" tab="documents" routes={['documents', 'document']} selected={selected} list={<List filters={filters} selected={selected} addButton={addButton} onAdd={setAdding} />}>
        {selected !== null && <DocumentDetail id={selected} filters={filters} />}
      </ListDetail>
      {(adding === 'upload' || adding === 'external') && <AddDocument kind={adding} onClose={cancel} onAdded={added} />}
      {adding === 'text' && <WriteDocument onClose={cancel} onAdded={added} />}
    </>
  )
}

function List({ filters, selected, addButton, onAdd }: { filters: Filters; selected: string | null; addButton: RefObject<HTMLButtonElement | null>; onAdd(what: Adding): void }) {
  const documents = useRecords('shipkeeperDocuments')
  const { data: parties } = useRecords('shipkeeperParties')
  const { canWrite } = useSession()
  const [choosing, setChoosing] = useState<'types' | 'person' | null>(null)
  const typesButton = useRef<HTMLButtonElement>(null)
  const personButton = useRef<HTMLButtonElement>(null)
  /** Stays on the open document, so changing the list beside it does not close it. */
  const filter = (next: Filters) => navigate(here(next), { replace: true })
  /** For a button that goes away with what it removes, which would lose the focus. */
  const drop = (change: (now: Filters) => Filters, button: RefObject<HTMLButtonElement | null> = typesButton) => {
    // Leaving the search box sends what was typed there, which is then part of the address.
    flushSync(() => button.current?.focus())
    filter(change((match(currentHash())?.search ?? {}) as Filters))
  }
  const shown = (documents.data ?? []).filter((d) => isListed(d, filters)).sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1))
  useFirstOpen(documents.data && shown.map((d) => d.id), (id) => link('document', { ...filters, id }))
  const add = canWrite && (
    <Menu position="bottom-end" width={280}>
      <Menu.Target>
        <Button ref={addButton} leftSection={<IconPlus size={18} aria-hidden />} rightSection={<IconChevronDown size={18} aria-hidden />}>Add document</Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item mih={44} onClick={() => onAdd('upload')} leftSection={<IconUpload size={18} aria-hidden />}>Upload a document</Menu.Item>
        <Menu.Item mih={44} onClick={() => onAdd('text')} leftSection={<IconPencil size={18} aria-hidden />}>Write a document</Menu.Item>
        <Menu.Item mih={44} onClick={() => onAdd('external')} leftSection={<IconLink size={18} aria-hidden />}>Add an external reference</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
  return (
    <>
      <PageHeader title="Documents" actions={add} />
      <Panel flush fill>
        <QueryState query={documents} what="the documents" rows={6}>
          {(all) => {
            if (all.length === 0) return <EmptyState title="No documents yet">Add manuals, invoices and photos here, or while recording a service.</EmptyState>
            const types = chosenTypes(all, filters.type)
            const open = all.find((d) => d.id === selected)
            return (
              <>
                <Tools>
                  <LateInput type="search" aria-label="Search documents" placeholder="Search title, type or file name" value={filters.search ?? ''} onCommit={(text) => filter({ ...filters, search: text.trim() || undefined })} />
                  <Button ref={typesButton} variant="default" onClick={() => setChoosing('types')} leftSection={<IconFilter size={18} aria-hidden />}>
                    Types{types.length ? ` (${types.length})` : ''}
                  </Button>
                  <Button ref={personButton} variant="default" onClick={() => setChoosing('person')} leftSection={<IconUser size={18} aria-hidden />}>
                    Person{filters.person ? ' (1)' : ''}
                  </Button>
                </Tools>
                <ActiveFilters
                  filters={[
                    ...types.map(({ key, name, used }) => ({
                      key: `type:${key}`, text: used ? name : `${name} (not in use)`,
                      remove: () => drop((now) => ({ ...now, type: types.filter((t) => t.key !== key).map((t) => t.name) }))
                    })),
                    ...(filters.person ? [{ key: 'person', text: personText(filters.person, parties), remove: () => drop((now) => ({ ...now, person: undefined }), personButton) }] : [])
                  ]}
                  onClear={() => drop(() => ({}))}
                />
                <ListTotal>
                  <span>{documentsText(shown.length)}</span>
                  {open && !isListed(open, filters) && <span>. The open one {whyLeftOut(open, filters)}.</span>}
                </ListTotal>
                <ListBody listed={JSON.stringify([filters.search, types.map((t) => t.key).sort(), filters.person])}>
                  {shown.length === 0 ? (
                    <EmptyState title="No documents match" action={<Button variant="default" onClick={() => drop(() => ({}))}>Show all</Button>}>
                      {types.length > 0 && !types.some((t) => t.used) && `No document has ${types.length === 1 ? 'this type' : 'any of these types'}.`}
                    </EmptyState>
                  ) : (
                    <ul className={rows.list}>
                      {shown.map((d) => (
                        <li key={d.id}>
                          <a href={link('document', { ...filters, id: d.id })} className={rows.row} data-selected={d.id === selected || undefined} aria-current={d.id === selected ? 'true' : undefined}>
                            <span className={rows.title}>{d.title}</span>
                            {d.available === false && <span className={classes.missing}>File missing from the server</span>}
                            <span className={rows.target}>{[capitalized(d.type), d.documentRevision && `edition ${d.documentRevision}`, kept(d)].filter(Boolean).join(' · ')}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </ListBody>
                {choosing === 'types' && <TypeFilter documents={all} filters={filters} total={shown.length} onChange={(type) => filter({ ...filters, type })} onClose={() => (setChoosing(null), typesButton.current?.focus())} />}
                {choosing === 'person' && <PersonFilter documents={all} parties={parties} filters={filters} total={shown.length} onChange={(person) => filter({ ...filters, person })} onClose={() => (setChoosing(null), personButton.current?.focus())} />}
              </>
            )
          }}
        </QueryState>
      </Panel>
    </>
  )
}
