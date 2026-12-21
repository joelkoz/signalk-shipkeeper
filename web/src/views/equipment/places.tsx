// Systems and locations, which every unit needs.
import { TextInput } from '@mantine/core'
import { useMemo, useState } from 'react'
import { useRecords } from '../../api/queries'
import { field } from '../../components/field'
import { SaveForm } from '../../components/SaveForm'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import { useDiscard } from '../records/useDiscard'
import { LocationPicker, ParentSystemPicker } from './pickers'
import type { Place, View } from './tree'

export const PLACE = {
  system: { name: 'System', hint: 'A group of equipment that works together, such as Electrical or Plumbing.' },
  location: { name: 'Location', hint: 'A place aboard, such as Engine Room or Flybridge.' }
} as const

export interface EditablePlace extends Place {
  revision: number
}
/** All systems or all locations. */
export function usePlaces(kind: View) {
  const systems = useRecords('shipkeeperSystems')
  const locations = useRecords('shipkeeperLocations')
  const places = useMemo<EditablePlace[] | undefined>(
    () =>
      kind === 'system'
        ? systems.data?.map((s) => ({ id: s.id, revision: s.revision, name: s.name, parentId: s.parentSystemId }))
        : locations.data?.map((l) => ({ id: l.id, revision: l.revision, name: l.name, parentId: l.parentLocationId })),
    [kind, systems.data, locations.data]
  )
  return { query: kind === 'system' ? systems : locations, places }
}

export function PlaceForm({ kind, place, onCancel, onSaved }: { kind: View; place: EditablePlace | null; onCancel(): void; onSaved(id: string): void }) {
  const [id] = useState(() => place?.id ?? uuid())
  const save = useSave()
  const draft = useDraft({
    values: { name: place?.name ?? '', parentId: place?.parentId ?? null },
    revision: place?.revision ?? 0,
    validate: (v) => (v.name.trim() ? {} : { name: 'Enter a name' })
  })
  const { form } = draft
  const cancel = useDiscard(draft, onCancel)
  const Parent = kind === 'system' ? ParentSystemPicker : LocationPicker
  return (
    <SaveForm
      draft={draft}
      save={save}
      action={place ? 'Save changes' : `Add ${kind}`}
      fieldNames={{ parentSystemId: 'parentId', parentLocationId: 'parentId' }}
      onCancel={() => void cancel()}
      onSubmit={async ({ name, parentId }) => {
        const saved =
          kind === 'system'
            ? await save.record('shipkeeperSystems', id, { revision: draft.revision, name, parentSystemId: parentId })
            : await save.record('shipkeeperLocations', id, { revision: draft.revision, name, parentLocationId: parentId })
        if (!saved) return
        draft.done()
        onSaved(id)
      }}
    >
      <TextInput label="Name" description={place ? undefined : PLACE[kind].hint} required data-autofocus {...form.getInputProps('name')} />
      <Parent label="Within" description={`Leave empty for a top-level ${kind}.`} without={place?.id} {...(kind === 'location' ? { addable: false } : {})} {...field(form, 'parentId')} />
    </SaveForm>
  )
}
