// Searchable choices for records. Each shows enough to tell similar names apart.
import { type ComboboxItem, type ComboboxParsedItem, Group, Select, type SelectProps, Stack, Text } from '@mantine/core'
import { IconCheck } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../api/queries'
import type { TaskTarget } from '../api/types'
import { uuid } from '../lib/uuid'
import { parseTarget, targetValue, useTargets } from './names'
import { toast } from './toast'
import { metersUsed } from '../lib/meters-used'
import { useMeters } from './useMeters'
import { useSave } from './useSave'

interface Option extends ComboboxItem {
  detail?: string
}
type PickerProps = Omit<SelectProps, 'data' | 'value' | 'onChange' | 'searchable' | 'filter' | 'renderOption' | 'limit'>
export interface RecordPickerProps extends PickerProps {
  value?: string | null
  onChange?(value: string | null): void
}

const matches = (option: Option, words: string[]) => {
  const text = `${option.label} ${option.detail ?? ''}`.toLocaleLowerCase()
  return words.every((w) => text.includes(w))
}
const LIMIT = 60

/** The base of the pickers: a search box over labels and their details. */
export function RecordPicker({ options, loading, ...props }: RecordPickerProps & {
  options: (Option | { group: string; items: Option[] })[] | undefined
  loading?: boolean
}) {
  const { clearable = true, value } = props
  return (
    <Select
      searchable
      clearable
      // Keeps a long name clear of the button and the arrow. Mantine leaves room only for its own smaller button.
      styles={clearable && value ? { input: { paddingInlineEnd: 76, textOverflow: 'ellipsis' } } : undefined}
      nothingFoundMessage="No match"
      limit={LIMIT}
      maxDropdownHeight={320}
      checkIconPosition="right"
      placeholder={options === undefined || loading ? 'Loading…' : 'Search'}
      data={(options ?? []) as SelectProps['data']}
      filter={({ options: all, search }) => {
        const words = search.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
        return all.flatMap((o): ComboboxParsedItem[] => {
          if (!('group' in o)) return matches(o, words) ? [o] : []
          const items = o.items.filter((i) => matches(i, words))
          return items.length ? [{ ...o, items }] : []
        })
      }}
      renderOption={({ option, checked }) => (
        <Group justify="space-between" wrap="nowrap" mih={36} flex={1}>
          <Stack gap={0}>
            <Text>{option.label}</Text>
            {(option as Option).detail && (
              <Text size="sm" c="dimmed">
                {(option as Option).detail}
              </Text>
            )}
          </Stack>
          {checked && <IconCheck size={18} aria-hidden />}
        </Group>
      )}
      {...props}
    />
  )
}

const KINDS = { component: 'Equipment', system: 'Systems', location: 'Locations' } as const

/** What work is for: a unit, a system, a location or the whole vessel. */
export function TargetPicker({ value, onChange, only, includeRetired, ...props }: Omit<RecordPickerProps, 'value' | 'onChange'> & {
  value?: TaskTarget | null
  onChange?(target: TaskTarget | null): void
  /** Offers one kind alone, as a component picker does. */
  only?: 'component' | 'system' | 'location'
  includeRetired?: boolean
}) {
  const targets = useTargets()
  const current = value && targetValue(value)
  const option = (t: { value: string; name: string; detail: string; retired: boolean }): Option => ({
    value: t.value, label: t.name, detail: [t.retired && 'Retired', t.detail].filter(Boolean).join(' · ')
  })
  const offered = targets?.filter((t) => includeRetired || !t.retired || t.value === current)
  const group = (kind: keyof typeof KINDS) => ({ group: KINDS[kind], items: (offered ?? []).filter((t) => t.kind === kind).map(option) })
  const options =
    offered &&
    (only
      ? group(only).items
      : [...offered.filter((t) => t.kind === 'vessel').map(option), ...(['component', 'system', 'location'] as const).map(group).filter((g) => g.items.length)])
  return <RecordPicker {...props} options={options} value={current ?? null} onChange={(v) => onChange?.(parseTarget(v))} />
}

/** One unit of equipment, by ID. */
export function ComponentPicker({ value, onChange, ...props }: RecordPickerProps & { includeRetired?: boolean }) {
  return (
    <TargetPicker {...props} only="component" value={value ? { kind: 'component', id: value } : null} onChange={(t) => onChange?.(t?.id ?? null)} />
  )
}

const ADD = 'add:'
/** A person or organization. A name that isn't listed can be added on the spot. */
export function PartyPicker({ value, onChange, none, ...props }: RecordPickerProps & {
  /** Also offers this choice for "nobody", with the value `none`. */
  none?: string
}) {
  const { data: parties } = useRecords('shipkeeperParties')
  const [search, setSearch] = useState('')
  const save = useSave()
  const name = search.trim()
  const listed = [...(parties ?? [])]
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .map((p): Option => ({ value: p.id, label: p.displayName, detail: p.kind === 'person' ? 'Person' : 'Organization' }))
  const isNew = none === undefined && parties && name !== '' && !listed.some((p) => p.label.toLocaleLowerCase() === name.toLocaleLowerCase())
  const options: Option[] = [
    ...(none ? [{ value: 'none', label: none }] : []),
    ...listed,
    ...(isNew ? [{ value: `${ADD}organization`, label: `Add “${name}”`, detail: 'As an organization' }, { value: `${ADD}person`, label: `Add “${name}”`, detail: 'As a person' }] : [])
  ]
  async function choose(picked: string | null) {
    if (!picked?.startsWith(ADD)) return onChange?.(picked)
    const id = uuid()
    const saved = await save.record('shipkeeperParties', id, { revision: 0, displayName: name, kind: picked.slice(ADD.length) as 'person' })
    if (saved) {
      toast.success(`${name} added to People.`)
      onChange?.(id)
    }
  }
  return (
    <RecordPicker
      {...props}
      options={parties && options}
      value={value}
      onChange={(v) => void choose(v)}
      searchValue={search}
      onSearchChange={setSearch}
      disabled={props.disabled || save.busy}
      error={props.error ?? (save.error ? `Could not add this name. ${save.error.message}` : undefined)}
    />
  )
}

/** A meter, optionally only those that measure one quantity. Blanks in an owner-defined quantity match any. */
export function MeterPicker({ value, onChange, quantity, first, ...props }: RecordPickerProps & {
  quantity?: { kind: string; unit?: string; name?: string | null }
  /** Lists the meters that this uses before all others (D86). */
  first?: TaskTarget | null
}) {
  const like = (wanted: string | null | undefined, has: string | null | undefined) => !wanted?.trim() || wanted.trim().toLocaleLowerCase() === has?.toLocaleLowerCase()
  const meters = useMeters()
  const { data: units } = useRecords('shipkeeperComponents')
  const all = meters &&
    [...meters.values()]
      .filter(({ meter }) => !quantity || meter.id === value || (meter.quantity.kind === quantity.kind && (quantity.kind !== 'custom' || (like(quantity.unit, meter.quantity.unit) && like(quantity.name, meter.quantity.name)))))
      .sort((a, b) => a.meter.displayName.localeCompare(b.meter.displayName))
      .map(({ meter, unit }): Option => ({
        value: meter.id, label: meter.displayName, detail: [meter.quantity.name ?? unit.symbol, meter.path].filter(Boolean).join(' · ')
      }))
  const own = first?.kind === 'component' && meters && units ? metersUsed(first.id!, units, [...meters.values()].map((i) => i.meter)).map((m) => m.id) : []
  const options = all && own.length > 0 && all.length > own.length
    ? [{ group: 'Its own', items: own.flatMap((id) => all.find((o) => o.value === id) ?? []) }, { group: 'Other meters', items: all.filter((o) => !own.includes(o.value)) }]
    : all
  return <RecordPicker {...props} options={options} value={value} onChange={onChange} />
}
