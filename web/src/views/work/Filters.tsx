import { Button, Checkbox, Modal, Select, Stack } from '@mantine/core'
import { useLayout } from '../../app/layout'
import { ExplainedSelect } from '../../components/Explained'
import { parseTarget, targetValue } from '../../components/names'
import { PartyPicker, TargetPicker } from '../../components/pickers'
import { CATEGORY, PRIORITY, SEVERITY, STATUS, UNASSESSED, UNASSIGNED, UNCLASSIFIED, options } from '../../lib/words'
import type { Filters } from './criteria'

interface FilterProps {
  /** Canceled work is no longer due, so it has no status to filter by. */
  canceled?: boolean
  value: Filters
  onChange(value: Filters): void
}

function FilterFields({ value, onChange, canceled = false }: FilterProps) {
  const set = (change: Filters) => onChange({ ...value, ...change })
  const named = (label: string) => ({ label, placeholder: 'Any' })
  const chosen = (key: 'status' | 'severity' | 'priority' | 'category', data: { value: string; label: string }[]) => ({
    data, value: value[key] ?? null, onChange: (v: string | null) => set({ [key]: v ?? undefined }), clearable: true
  })
  return (
    <>
      {!canceled && <Select {...named('Status')} {...chosen('status', options(STATUS))} />}
      <ExplainedSelect topic="Severity" placeholder="Any" {...chosen('severity', options(SEVERITY, [{ value: 'none', label: UNASSESSED }]))} />
      <ExplainedSelect topic="Priority" placeholder="Any" {...chosen('priority', options(PRIORITY))} />
      <Select {...named('Category')} {...chosen('category', options(CATEGORY, [{ value: 'none', label: UNCLASSIFIED }]))} />
      <PartyPicker {...named('Assigned to')} none={UNASSIGNED} value={value.assignee ?? null} onChange={(v) => set({ assignee: v ?? undefined })} />
      <TargetPicker {...named('For')} value={parseTarget(value.target)} onChange={(t) => set({ target: t ? targetValue(t) : undefined, exact: undefined })} />
      {value.target?.startsWith('component:') && (
        <Checkbox label="Include its subcomponents" checked={!value.exact} onChange={(event) => set({ exact: event.currentTarget.checked ? undefined : true })} />
      )}
    </>
  )
}

/** The filter controls in their own panel, full screen on phones. Changes apply at once. */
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
