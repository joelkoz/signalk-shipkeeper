import { Button, Checkbox, Group, Menu, Modal, Stack, Text, TextInput } from '@mantine/core'
import { IconBookmark, IconCheck, IconChevronDown } from '@tabler/icons-react'
import { useState } from 'react'
import { useConfirm } from '../../components/confirm'
import { FormDialog, useFormDialog, useUnsavedInDialog } from '../../components/FormDialog'
import { Tag } from '../../components/labels'
import { uuid } from '../../lib/uuid'
import { type WorkSearch, applied, comparable, filtersOf, fromCriteria, hasFilters, narrowingOf, sameFilters, toCriteria } from './criteria'
import type { PreferencesState, SavedFilter } from './preferences'
import classes from './SavedFilters.module.css'

/** Named filter combinations (D60). Changing filters never changes a saved one until it is updated. */
export function SavedFilters({ search, preferences, onApply }: {
  search: WorkSearch
  preferences: PreferencesState
  onApply(search: WorkSearch): void
}) {
  const confirm = useConfirm()
  const [managing, setManaging] = useState(false)
  /** The filter being renamed, or `new` while naming the current one. */
  const [naming, setNaming] = useState<SavedFilter | 'new' | null>(null)
  const { savedFilters, defaultFilterId } = preferences.value
  const { update } = preferences
  const current = narrowingOf(search)
  const active = savedFilters.find((f) => f.id === search.saved)
  const stored = fromCriteria(active?.criteria ?? {})
  /** What Update would save. */
  const updated = comparable(current, stored)
  const changed = active !== undefined && !sameFilters(updated, stored)
  const edit = (id: string, change: Partial<SavedFilter>) =>
    update((p) => ({ ...p, savedFilters: p.savedFilters.map((f) => (f.id === id ? { ...f, ...change } : f)) }))

  async function name(text: string, { asDefault, withSearch }: Choices) {
    if (naming !== 'new') return await edit(naming!.id, { name: text })
    const filter: SavedFilter = { id: uuid(), name: text, criteria: toCriteria(withSearch ? current : filtersOf(current)) }
    const saved = await update((p) => ({
      ...p,
      savedFilters: [...p.savedFilters, filter],
      defaultFilterId: asDefault ? filter.id : p.defaultFilterId
    }))
    if (saved) onApply({ ...current, saved: filter.id })
    return saved
  }
  async function remove(filter: SavedFilter) {
    const sure = await confirm({
      title: `Delete “${filter.name}”?`,
      body: 'Only the saved filter is deleted. Your tasks stay.',
      action: 'Delete filter',
      danger: true
    })
    if (!sure) return
    await update((p) => ({
      ...p,
      savedFilters: p.savedFilters.filter((f) => f.id !== filter.id),
      defaultFilterId: p.defaultFilterId === filter.id ? null : p.defaultFilterId
    }))
  }

  if (preferences.failed) return <Text c="dimmed">Saved filters could not be loaded.</Text>
  return (
    <>
      <Menu position="bottom-start" width={280}>
        <Menu.Target>
          <Button variant="default" leftSection={<IconBookmark size={18} aria-hidden />} rightSection={<IconChevronDown size={16} aria-hidden />}>
            {active ? `${active.name}${changed ? ' (changed)' : ''}` : 'Saved filters'}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {savedFilters.length === 0 && <Menu.Label fz="md">No saved filters yet</Menu.Label>}
          {savedFilters.map((f) => (
            <Menu.Item
              key={f.id}
              className={classes.item}
              onClick={() => onApply({ ...applied(fromCriteria(f.criteria), current, stored), saved: f.id })}
              leftSection={f.id === active?.id && !changed ? <IconCheck size={18} aria-hidden /> : <span className={classes.gap} />}
              rightSection={f.id === defaultFilterId && <Tag>Default</Tag>}
            >
              {f.name}
            </Menu.Item>
          ))}
          <Menu.Divider />
          {changed && (
            <Menu.Item className={classes.item} disabled={!hasFilters(updated)} onClick={() => void edit(active.id, { criteria: toCriteria(updated) })}>
              Update “{active.name}”
            </Menu.Item>
          )}
          <Menu.Item className={classes.item} disabled={!hasFilters(search)} onClick={() => setNaming('new')}>
            Save these filters…
          </Menu.Item>
          {savedFilters.length > 0 && (
            <Menu.Item className={classes.item} onClick={() => setManaging(true)}>
              Manage saved filters…
            </Menu.Item>
          )}
        </Menu.Dropdown>
      </Menu>

      <Modal opened={managing} onClose={() => setManaging(false)} title="Saved filters">
        {savedFilters.length === 0 && <Text>No saved filters.</Text>}
        {savedFilters.map((f) => (
          <div key={f.id} className={classes.entry}>
            <Text fw={600}>{f.name}</Text>
            <Checkbox
              label="Use when opening Tasks"
              checked={f.id === defaultFilterId}
              onChange={(event) => {
                const id = event.currentTarget.checked ? f.id : null
                void update((p) => ({ ...p, defaultFilterId: id }))
              }}
            />
            <Group gap="xs">
              <Button variant="default" onClick={() => setNaming(f)}>
                Rename
              </Button>
              <Button variant="default" onClick={() => void remove(f)}>
                Delete
              </Button>
            </Group>
          </div>
        ))}
      </Modal>
      <FormDialog opened={naming !== null} onClose={() => setNaming(null)} title={naming === 'new' ? 'Save these filters' : 'Rename filter'}>
        {naming && <NameForm initial={naming === 'new' ? null : naming.name} search={current.search} searchOnly={!hasFilters(filtersOf(current))} onSave={name} onClose={() => setNaming(null)} />}
      </FormDialog>
    </>
  )
}

interface Choices {
  asDefault: boolean
  /** Saves the search text with the filters. */
  withSearch: boolean
}

function NameForm({ initial, search, searchOnly, onSave, onClose }: {
  /** Null for a new filter. */
  initial: string | null
  /** The text searched for now. */
  search?: string
  /** No filter is set besides the text, so there is nothing to save without it. */
  searchOnly: boolean
  /** False if it could not be saved. */
  onSave(name: string, choices: Choices): Promise<boolean>
  onClose(): void
}) {
  const [name, setName] = useState(initial ?? '')
  const [asDefault, setAsDefault] = useState(false)
  const [withSearch, setWithSearch] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const dialog = useFormDialog()
  useUnsavedInDialog(() => !busy && name.trim() !== (initial ?? ''))
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim()) return setError('Enter a name')
        setBusy(true)
        void onSave(name.trim(), { asDefault, withSearch }).then((saved) => {
          if (saved) return onClose()
          setBusy(false)
          setError('This could not be saved. Try again.')
        })
      }}
    >
      <Stack>
        <TextInput label="Name" value={name} error={error} onChange={(event) => setName(event.currentTarget.value)} data-autofocus />
        {initial === null && search !== undefined && (
          <Checkbox
            className={classes.text}
            label={`Include the search text “${search}”`}
            description={searchOnly && 'No filter is set, so the text is all there is to save.'}
            checked={withSearch}
            disabled={searchOnly}
            onChange={(event) => setWithSearch(event.currentTarget.checked)}
          />
        )}
        {initial === null && (
          <Checkbox label="Use when opening Tasks" checked={asDefault} onChange={(event) => setAsDefault(event.currentTarget.checked)} />
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={dialog?.close}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {initial === null ? 'Save filter' : 'Rename'}
          </Button>
        </Group>
      </Stack>
    </form>
  )
}
