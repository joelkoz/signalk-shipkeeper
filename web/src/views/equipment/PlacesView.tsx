import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { ActionIcon, Anchor, Button, Stack, TextInput } from '@mantine/core'
import { IconPencil, IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import { link } from '../../app/router'
import { useConfirm } from '../../components/confirm'
import { field } from '../../components/field'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveForm } from '../../components/SaveForm'
import { EmptyState, QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import { useSession } from '../../session/session'
import { type Branch, locationBranches, systemBranches } from './branches'
import { LocationPicker, ParentSystemPicker } from './pickers'
import classes from './Places.module.css'

type Kind = 'system' | 'location'
interface Place {
  id: string
  revision: number
  name: string
  parentId: string | null
}

/** Systems and locations, which every unit needs. */
export default function PlacesView() {
  const systems = useRecords('shipkeeperSystems')
  const locations = useRecords('shipkeeperLocations')
  return (
    <>
      <PageHeader title="Systems and locations" back={{ label: 'Equipment', href: link('equipment') }} />
      <div className={classes.columns}>
        <QueryState query={systems} what="systems">
          {(list) => <Places kind="system" places={list.map((s) => ({ ...s, parentId: s.parentSystemId }))} branches={systemBranches(list)} />}
        </QueryState>
        <QueryState query={locations} what="locations">
          {(list) => <Places kind="location" places={list.map((l) => ({ ...l, parentId: l.parentLocationId }))} branches={locationBranches(list)} />}
        </QueryState>
      </div>
    </>
  )
}

const WORDS = {
  system: { title: 'Systems', none: 'No systems yet', hint: 'A system is a group of equipment that works together, such as Electrical or Plumbing.' },
  location: { title: 'Locations', none: 'No locations yet', hint: 'A location is a place aboard, such as Engine Room or Flybridge.' }
}

function Places({ kind, places, branches }: { kind: Kind; places: Place[]; branches: Branch[] }) {
  const { canWrite } = useSession()
  const [editing, setEditing] = useState<Place | 'new' | null>(null)
  const words = WORDS[kind]
  const row = (branch: Branch, depth: number): React.ReactNode[] => [
    <li key={branch.id} className={classes.place} style={{ paddingInlineStart: `${1 + Math.min(depth, 5) * 1.25}rem` }}>
      <a href={kind === 'system' ? link('equipment', { system: branch.id }) : link('equipment', { view: 'location', location: branch.id })}>{branch.name}</a>
      {canWrite && (
        <ActionIcon color="gray" aria-label={`Edit ${branch.name}`} onClick={() => setEditing(places.find((p) => p.id === branch.id)!)}>
          <IconPencil size={20} />
        </ActionIcon>
      )}
    </li>,
    ...branch.children.flatMap((b) => row(b, depth + 1))
  ]
  return (
    <Panel
      title={words.title}
      count={places.length}
      flush
      actions={
        canWrite && (
          <Button variant="subtle" onClick={() => setEditing('new')} leftSection={<IconPlus size={18} aria-hidden />}>
            Add {kind}
          </Button>
        )
      }
    >
      {places.length === 0 ? <EmptyState title={words.none}>{words.hint}</EmptyState> : <ul className={classes.places}>{branches.flatMap((b) => row(b, 0))}</ul>}
      <FormDialog opened={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? `Add a ${kind}` : `Edit ${kind}`}>
        {editing && <PlaceForm kind={kind} place={editing === 'new' ? null : (places.find((p) => p.id === editing.id) ?? editing)} onClose={() => setEditing(null)} />}
      </FormDialog>
    </Panel>
  )
}

function PlaceForm({ kind, place, onClose }: { kind: Kind; place: Place | null; onClose(): void }) {
  const [id] = useState(() => place?.id ?? uuid())
  const save = useSave()
  const removal = useSave()
  const confirm = useConfirm()
  const draft = useDraft({
    values: { name: place?.name ?? '', parentId: place?.parentId ?? null },
    revision: place?.revision ?? 0,
    validate: (v) => (v.name.trim() ? {} : { name: 'Enter a name' })
  })
  const { form } = draft
  const cancel = useDialogClose()
  const Parent = kind === 'system' ? ParentSystemPicker : LocationPicker
  async function remove() {
    const sure = await confirm({ title: `Remove ${place!.name}?`, body: `This works only if nothing uses this ${kind}.`, action: `Remove ${kind}`, danger: true })
    if (!sure) return
    if (await removal.operation('removeRecord', { type: kind === 'system' ? 'systems' : 'locations', id, expectedRevision: place!.revision })) {
      draft.done()
      toast.success(`${place!.name} was removed.`)
      onClose()
    }
  }
  return (
    <Stack>
      <SaveForm
        draft={draft}
        save={save}
        action={place ? 'Save changes' : `Add ${kind}`}
        fieldNames={{ parentSystemId: 'parentId', parentLocationId: 'parentId' }}
        onCancel={cancel}
        onSubmit={async ({ name, parentId }) => {
          const saved =
            kind === 'system'
              ? await save.record('shipkeeperSystems', id, { revision: draft.revision, name, parentSystemId: parentId })
              : await save.record('shipkeeperLocations', id, { revision: draft.revision, name, parentLocationId: parentId })
          if (!saved) return
          draft.done()
          onClose()
        }}
      >
        <TextInput label="Name" required data-autofocus {...form.getInputProps('name')} />
        <Parent label="Within" description={`Leave empty for a top-level ${kind}.`} without={place?.id} {...(kind === 'location' ? { addable: false } : {})} {...field(form, 'parentId')} />
      </SaveForm>
      {place && (
        <div className={classes.removal}>
          <Button variant="subtle" color="red" onClick={() => void remove()} loading={removal.busy}>
            Remove this {kind}
          </Button>
          {removal.error && (
            <div role="alert" className={classes.refused}>
              <strong>Not removed.</strong> {removal.error.message}{' '}
              <Anchor inherit href={kind === 'system' ? link('equipment', { system: id, status: 'all' }) : link('equipment', { view: 'location', location: id, status: 'all' })}>
                See its equipment
              </Anchor>
            </div>
          )}
        </div>
      )}
    </Stack>
  )
}
