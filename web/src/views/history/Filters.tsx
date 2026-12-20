import { Button, Checkbox, Select, Stack } from '@mantine/core'
import { LateInput } from '../../components/LateInput'
import { ComponentPicker, PartyPicker } from '../../components/pickers'
import { CATEGORY, UNASSIGNED, UNCLASSIFIED, options } from '../../lib/words'
import controls from '../records/Controls.module.css'
import { FormDialog } from '../../components/FormDialog'
import { type Filters, settle } from './criteria'
import classes from './History.module.css'
import { services } from './ServiceText'

interface FilterProps {
  value: Filters
  onChange(value: Filters): void
  /** What the server objected to, by filter. */
  errors?: Record<string, string>
}

/** Every filter except the search box, which is always on screen. */
export function FilterFields({ value, onChange, errors = {} }: FilterProps) {
  const set = (change: Filters) => onChange(settle({ ...value, ...change }))
  const dated = Boolean(value.from || value.through)
  return (
    <>
      <LateInput type="date" label="From" className={classes.filter} value={value.from ?? ''} onCommit={(from) => set({ from: from || undefined })} error={errors.from} />
      <LateInput type="date" label="Through" className={classes.filter} value={value.through ?? ''} onCommit={(through) => set({ through: through || undefined })} error={errors.through} />
      <ComponentPicker
        label="Equipment" className={classes.filter} placeholder="Any" includeRetired
        value={value.component ?? null} onChange={(component) => set({ component: component ?? undefined, exact: undefined })}
      />
      <Select
        label="Category" className={classes.filter} placeholder="Any" clearable data={options(CATEGORY, [{ value: 'none', label: UNCLASSIFIED }])}
        value={value.category ?? null} onChange={(category) => set({ category: (category ?? undefined) as Filters['category'] })}
      />
      <PartyPicker label="Done by" className={classes.filter} placeholder="Anyone" none="Nobody recorded" value={value.performer ?? null} onChange={(v) => set({ performer: v ?? undefined })} />
      <PartyPicker label="Assigned to" className={classes.filter} placeholder="Anyone" none={UNASSIGNED} value={value.assignee ?? null} onChange={(v) => set({ assignee: v ?? undefined })} />
      {dated && <Checkbox className={controls.row} label="Include undated records" checked={value.undated ?? false} onChange={(e) => set({ undated: e.currentTarget.checked || undefined })} />}
      {value.component && <Checkbox className={controls.row} label="Include its parts" checked={!value.exact} onChange={(e) => set({ exact: e.currentTarget.checked ? undefined : true })} />}
    </>
  )
}

/** The same controls in their own panel, full screen on phones. Changes apply at once. */
export function FilterPanel({ opened, onClose, total, ...props }: FilterProps & { opened: boolean; onClose(): void; total?: number }) {
  if (!opened) return null
  return (
    <FormDialog opened onClose={onClose} title="Filters">
      <Stack>
        <FilterFields {...props} />
        <Button onClick={onClose}>{total === undefined ? 'Show services' : `Show ${services(total)}`}</Button>
      </Stack>
    </FormDialog>
  )
}
