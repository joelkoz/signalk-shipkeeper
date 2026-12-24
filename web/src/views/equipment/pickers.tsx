// Choices for equipment forms. A place or model that isn't listed can be added
// on the spot, so a first unit needs no preparation.
import { FormDialog } from '../../components/FormDialog'
import { MultiSelect, TextInput } from '@mantine/core'
import { type ReactNode, useState } from 'react'
import { useRecords } from '../../api/queries'
import type { Model } from '../../api/types'
import { modelText, pathNames } from '../../components/names'
import { RecordPicker, type RecordPickerProps } from '../../components/pickers'
import { SaveForm } from '../../components/SaveForm'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { byWords } from '../../lib/search'
import { uuid } from '../../lib/uuid'
import { useDiscard } from '../records/useDiscard'

const ADD = 'add:'
const isNew = (names: string[] | undefined, name: string) =>
  name !== '' && names !== undefined && !names.some((n) => n.toLocaleLowerCase() === name.toLocaleLowerCase())
const problem = (error: Error | null, own: ReactNode) => own ?? (error ? `Could not add this. ${error.message}` : undefined)

/** One location, shown with the ones around it. */
export function LocationPicker({ value, onChange, without, addable = true, ...props }: RecordPickerProps & {
  /** Leaves out this location and everything beneath it. */
  without?: string
  addable?: boolean
}) {
  const { data } = useRecords('shipkeeperLocations')
  const [search, setSearch] = useState('')
  const save = useSave()
  const paths = data && pathNames(data, (l) => l.parentLocationId)
  const name = search.trim()
  const options = paths && [
    ...[...paths].filter(([id]) => !within(data, (l) => l.parentLocationId, id, without)).map(([id, path]) => ({ value: id, label: path })).sort((a, b) => a.label.localeCompare(b.label)),
    ...(addable && isNew([...paths.values()], name) ? [{ value: ADD, label: `Add “${name}”`, detail: 'As a new location' }] : [])
  ]
  async function choose(picked: string | null) {
    if (picked !== ADD) return onChange?.(picked)
    const id = uuid()
    if (await save.record('shipkeeperLocations', id, { revision: 0, name })) {
      toast.success(`${name} added to your locations.`)
      onChange?.(id)
    }
  }
  return (
    <RecordPicker
      {...props} options={options} value={value} onChange={(v) => void choose(v)} searchValue={search} onSearchChange={setSearch}
      disabled={props.disabled || save.busy} error={problem(save.error, props.error)}
    />
  )
}

/** Whether an item is `root` or beneath it. */
export function within<T extends { id: string }>(items: T[], parent: (item: T) => string | null, id: string, root: string | undefined): boolean {
  const byId = new Map(items.map((i) => [i.id, i]))
  for (let at = byId.get(id), steps = 0; at && steps < 100; at = byId.get(parent(at) ?? ''), steps++) if (at.id === root) return true
  return false
}

/** Every system a unit belongs to. */
export function SystemsPicker({ value, onChange, error, ...props }: { value: string[]; onChange(ids: string[]): void; error?: ReactNode; label: string; description?: string; required?: boolean }) {
  const { data } = useRecords('shipkeeperSystems')
  const [search, setSearch] = useState('')
  const save = useSave()
  const paths = data && pathNames(data, (s) => s.parentSystemId)
  const name = search.trim()
  const options = [
    ...[...(paths ?? [])].map(([id, path]) => ({ value: id, label: path })).sort((a, b) => a.label.localeCompare(b.label)),
    ...(isNew(paths && [...paths.values()], name) ? [{ value: ADD, label: `Add “${name}” as a new system` }] : [])
  ]
  async function choose(picked: string[]) {
    if (!picked.includes(ADD)) return onChange?.(picked)
    const id = uuid()
    if (await save.record('shipkeeperSystems', id, { revision: 0, name })) {
      toast.success(`${name} added to your systems.`)
      setSearch('')
      onChange([...value, id])
    }
  }
  return (
    <MultiSelect
      {...props} searchable filter={byWords} clearable limit={60} data={options} value={value} onChange={(v) => void choose(v)} searchValue={search} onSearchChange={setSearch}
      placeholder={value.length ? undefined : 'Search'} nothingFoundMessage="No match" disabled={save.busy} error={problem(save.error, error)}
    />
  )
}

/** One system, for choosing a parent. */
export function ParentSystemPicker({ value, onChange, without, ...props }: RecordPickerProps & { without?: string }) {
  const { data } = useRecords('shipkeeperSystems')
  const paths = data && pathNames(data, (s) => s.parentSystemId)
  const options = paths && [...paths].filter(([id]) => !within(data, (s) => s.parentSystemId, id, without)).map(([id, path]) => ({ value: id, label: path })).sort((a, b) => a.label.localeCompare(b.label))
  return <RecordPicker {...props} options={options} value={value} onChange={onChange} />
}

/** A model, with its variant. */
export function ModelPicker({ value, onChange, ...props }: RecordPickerProps) {
  const { data } = useRecords('shipkeeperModels')
  const [adding, setAdding] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const name = search.trim()
  const options = data && [
    ...data.map((m) => ({ value: m.id, label: modelText(m) })).sort((a, b) => a.label.localeCompare(b.label)),
    ...(isNew(data.map(modelText), name) ? [{ value: ADD, label: `Add “${name}”…`, detail: 'As a new model' }] : [])
  ]
  return (
    <>
      <RecordPicker {...props} options={options} value={value} onChange={(v) => (v === ADD ? setAdding(name) : onChange?.(v))} searchValue={search} onSearchChange={setSearch} />
      <FormDialog opened={adding !== null} onClose={() => setAdding(null)} title="Add equipment model">
        {adding !== null && (
          <ModelForm
            start={{ manufacturer: adding.split(/\s+/)[0] ?? '', modelNumber: adding.split(/\s+/).slice(1).join(' '), variant: '' }}
            onSaved={(id) => {
              onChange?.(id)
              setAdding(null)
            }}
            inDialog
          />
        )}
      </FormDialog>
    </>
  )
}

/** Adds or edits what identifies a model (D35). A dialog around it handles Cancel itself. */
export function ModelForm({ model, start, onSaved, ...leaving }: {
  model?: Model
  start?: { manufacturer: string; modelNumber: string; variant: string }
  onSaved(id: string): void
} & ({ onCancel(): void } | { inDialog: true })) {
  const [id] = useState(() => model?.id ?? uuid())
  const save = useSave()
  const draft = useDraft({
    values: model ? { manufacturer: model.manufacturer, modelNumber: model.modelNumber, variant: model.variant ?? '' } : (start ?? { manufacturer: '', modelNumber: '', variant: '' }),
    revision: model?.revision ?? 0,
    validate: (v) => ({
      ...(v.manufacturer.trim() ? {} : { manufacturer: 'Enter the manufacturer' }),
      ...(v.modelNumber.trim() ? {} : { modelNumber: 'Enter the model number' })
    })
  })
  const { form } = draft
  const cancel = useDiscard(draft, 'onCancel' in leaving ? leaving.onCancel : () => {})
  return (
    <SaveForm
      draft={draft}
      save={save}
      action={model ? 'Save model' : 'Add model'}
      onCancel={() => void cancel()}
      onSubmit={async (v) => {
        if (!(await save.record('shipkeeperModels', id, { revision: draft.revision, ...v, variant: v.variant.trim() || null }))) return
        draft.done()
        onSaved(id)
      }}
    >
      <TextInput label="Manufacturer" required {...form.getInputProps('manufacturer')} />
      <TextInput label="Model number" required {...form.getInputProps('modelNumber')} />
      <TextInput
        label="Variant"
        description="Your own label, if the maker's recommendations differ between versions of this model. Each variant keeps its own manuals and schedules."
        {...form.getInputProps('variant')}
      />
    </SaveForm>
  )
}
