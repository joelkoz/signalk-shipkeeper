import { Button, Checkbox, Modal, Select, Stack } from '@mantine/core'
import { useLayout } from '../../app/layout'
import { parseTarget, targetValue } from '../../components/names'
import { PartyPicker, TargetPicker } from '../../components/pickers'
import { CATEGORY, PRIORITY, SEVERITY, STATUS, UNASSESSED, UNASSIGNED, UNCLASSIFIED, options } from '../../lib/words'
import type { Filters } from './criteria'
import classes from './Work.module.css'

interface FilterProps {
  /** Canceled work is no longer due, so it has no status to filter by. */
  canceled?: boolean
  value: Filters
  onChange(value: Filters): void
}

/** The filter controls. `inline` puts them in a row with the labels as placeholders. */
export function FilterFields({ value, onChange, inline = false, canceled = false }: FilterProps & { inline?: boolean }) {
  const set = (change: Filters) => onChange({ ...value, ...change })
  const named = (label: string) => ({
    ...(inline ? { 'aria-label': label, placeholder: label } : { label, placeholder: 'Any' }),
    className: inline ? classes.filter : undefined
  })
  const choice = (key: 'status' | 'severity' | 'priority' | 'category', label: string, data: { value: string; label: string }[]) => (
    <Select {...named(label)} data={data} value={value[key] ?? null} onChange={(v) => set({ [key]: v ?? undefined })} clearable />
  )
  return (
    <>
      {!canceled && choice('status', 'Status', options(STATUS))}
      {choice('severity', 'Severity', options(SEVERITY, [{ value: 'none', label: UNASSESSED }]))}
      {choice('priority', 'Priority', options(PRIORITY))}
      {choice('category', 'Category', options(CATEGORY, [{ value: 'none', label: UNCLASSIFIED }]))}
      <PartyPicker {...named('Assigned to')} none={UNASSIGNED} value={value.assignee ?? null} onChange={(v) => set({ assignee: v ?? undefined })} />
      <TargetPicker {...named('For')} value={parseTarget(value.target)} onChange={(t) => set({ target: t ? targetValue(t) : undefined, exact: undefined })} />
      {value.target?.startsWith('component:') && (
        <Checkbox label="Include its parts" checked={!value.exact} onChange={(event) => set({ exact: event.currentTarget.checked ? undefined : true })} />
      )}
    </>
  )
}

/** The same controls in their own panel, full screen on phones. Changes apply at once. */
export function FilterPanel({ opened, onClose, total, ...props }: FilterProps & { opened: boolean; onClose(): void; total?: number }) {
  const compact = useLayout() === 'compact'
  return (
    <Modal opened={opened} onClose={onClose} title="Filters" fullScreen={compact}>
      <Stack>
        <FilterFields {...props} />
        <Button onClick={onClose}>{total === undefined ? 'Show tasks' : `Show ${total} ${total === 1 ? 'task' : 'tasks'}`}</Button>
      </Stack>
    </Modal>
  )
}
