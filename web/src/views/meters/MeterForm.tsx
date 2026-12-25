import { AGE_UNITS, type AgeUnit, ageParts } from './age'
import { ViewOnly } from '../../components/ViewOnly'
import { Autocomplete, Checkbox, Input, Radio, Select, Stack, Text, TextInput } from '@mantine/core'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { request } from '../../api/client'
import { useRecords } from '../../api/queries'
import type { Meter } from '../../api/types'
import { SaveForm } from '../../components/SaveForm'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { numberProblem } from '../../lib/numbers'
import { parseDecimal } from '../../lib/units'
import { uuid } from '../../lib/uuid'
import { useDiscard } from '../records/useDiscard'
import { QUANTITY } from '../schedules/TermsFields'
import { MODES } from './MeterDetail'
import { MONTHLY, ReminderFields, ReminderForm, type ReminderValues, checkReminder, saveReminder, useReminders } from './Reminder'
import classes from './Meters.module.css'

type Kind = Meter['quantity']['kind']
const UNIT: Record<string, string> = { runtime: 's', distance: 'm', volume: 'm3' }

/**
 * Adds a meter to a piece of equipment, or edits how it is read. It opens in a
 * dialog over the equipment or the meter (D17).
 */
export function MeterForm({ meter, component, onSaved, onCancel }: {
  meter: Meter | null
  /** The equipment a new meter measures. An existing one keeps its own. */
  component?: string
  onSaved(id: string): void
  onCancel(): void
}) {
  return <Form meter={meter} component={component} onSaved={onSaved} onCancel={onCancel} />
}

/** Numeric paths this vessel reports now, with their units where known. */
function usePaths(enabled: boolean) {
  return useQuery({
    queryKey: ['static', 'paths'],
    enabled,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { status, body } = await request('/signalk/v1/api/vessels/self', { signal })
      if (status !== 200 || typeof body !== 'object' || body === null) throw new Error(`HTTP ${status}`)
      const found: { path: string; units?: string }[] = []
      const walk = (node: Record<string, unknown>, path: string[]) => {
        if (typeof node.value === 'number') found.push({ path: path.join('.'), units: (node.meta as { units?: string } | undefined)?.units })
        for (const [key, child] of Object.entries(node)) {
          if (child && typeof child === 'object' && !['meta', 'values', 'value'].includes(key)) walk(child as Record<string, unknown>, [...path, key])
        }
      }
      walk(body as Record<string, unknown>, [])
      return found.sort((a, b) => a.path.localeCompare(b.path))
    }
  })
}

function Form({ meter, component, onSaved, onCancel }: { meter: Meter | null; component?: string; onSaved(id: string): void; onCancel(): void }) {
  const [id] = useState(() => meter?.id ?? uuid())
  const save = useSave()
  const [reminderId] = useState(uuid)
  const reminding = useSave()
  const reminders = useReminders(id)
  /** The reminder that is still to be added, once its meter is saved. */
  const [left, setLeft] = useState<{ meter: Pick<Meter, 'id' | 'displayName' | 'componentId'>; values: ReminderValues } | null>(null)
  const age = meter?.maxAgeSeconds ?? null
  const limit = age === null ? null : ageParts(age)
  const draft = useDraft({
    values: {
      displayName: meter?.displayName ?? '',
      componentId: meter ? meter.componentId : (component ?? null),
      kind: (meter?.quantity.kind ?? 'runtime') as Kind,
      customName: meter?.quantity.name ?? '',
      customUnit: meter?.quantity.kind === 'custom' ? (meter.quantity.unit ?? '') : '',
      sourceMode: (meter?.sourceMode ?? 'manual') as Meter['sourceMode'],
      path: meter?.path ?? '',
      age: limit ? String(limit.amount) : '',
      ageUnit: limit?.unit ?? ('day' as AgeUnit),
      remind: false,
      ...MONTHLY
    },
    revision: meter?.revision ?? 0,
    validate: (v) => ({
      ...(v.displayName.trim() ? {} : { displayName: 'Enter a name' }),
      ...(v.componentId ? {} : { componentId: 'Choose the equipment it measures' }),
      ...(v.kind === 'custom' && !v.customName.trim() ? { customName: 'Enter what is measured' } : {}),
      ...(v.kind === 'custom' && !v.customUnit.trim() ? { customUnit: 'Enter the unit' } : {}),
      ...(v.sourceMode !== 'manual' && !v.path.trim() ? { path: 'Choose a Signal K path' } : {}),
      ...(v.age.trim() && !((parseDecimal(v.age) ?? 0) > 0) ? { age: numberProblem(v.age) ?? 'Enter a number above zero' } : {}),
      ...(offers(v) && v.remind ? checkReminder(v) : {})
    })
  })
  /** Only a meter read by hand alone needs someone to remember it (D87). */
  function offers(v: { sourceMode: Meter['sourceMode'] }) {
    return v.sourceMode === 'manual' && reminders?.length === 0
  }
  const { form } = draft
  const v = form.getValues()
  const connected = v.sourceMode !== 'manual'
  const paths = usePaths(connected)
  // Paths in another unit would be refused, so they are not offered. One without units might fit.
  const fitting = (paths.data ?? []).filter((p) => p.units === undefined || p.units === (v.kind === 'custom' ? v.customUnit.trim() : UNIT[v.kind]))
  const cancel = useDiscard(draft, onCancel)
  const units = useRecords('shipkeeperComponents')
  if (left) return <ReminderForm meter={left.meter} started={{ id: reminderId, values: left.values, save: reminding }} onSaved={() => onSaved(id)} onCancel={() => onSaved(id)} />
  return (
    <>
      <ViewOnly />
        <SaveForm
          draft={draft}
          save={reminding.busy ? reminding : save}
          action={meter ? 'Save changes' : 'Add meter'}
          fieldNames={{ quantity: 'kind', 'quantity.kind': 'kind', 'quantity.unit': 'customUnit', 'quantity.name': 'customName', maxAgeSeconds: 'age' }}
          onCancel={() => void cancel()}
          onSubmit={async (values) => {
            const amount = parseDecimal(values.age)
            const saved = await save.record('shipkeeperMeters', id, {
              revision: draft.revision,
              displayName: values.displayName.trim(),
              componentId: values.componentId!,
              quantity: values.kind === 'custom' ? { kind: 'custom', name: values.customName.trim(), unit: values.customUnit.trim() } : { kind: values.kind },
              sourceMode: values.sourceMode,
              path: values.sourceMode === 'manual' ? null : values.path.trim(),
              maxAgeSeconds: amount === null ? null : Math.max(1, Math.round(amount * AGE_UNITS[values.ageUnit]))
            })
            if (!saved) return
            draft.done()
            if (offers(values) && values.remind) {
              const added = { id, displayName: values.displayName.trim(), componentId: values.componentId! }
              const reminder = { every: values.every, period: values.period }
              if (!(await saveReminder(reminding, reminderId, added, reminder))) return setLeft({ meter: added, values: reminder })
            }
            onSaved(id)
          }}
        >
          <TextInput label="Name" description="Such as Port engine hours." required data-autofocus {...form.getInputProps('displayName')} />
          <TextInput
            label="Equipment it measures"
            readOnly
            value={units.data?.find((u) => u.id === v.componentId)?.displayName ?? ''}
            description="Its schedules, and those of its subcomponents, use this meter. A meter stays with its equipment: to put it on another unit, delete it and add it there."
          />
          <Select
            label="Counts"
            allowDeselect={false}
            description={meter ? 'This cannot change once the meter has readings or schedules.' : undefined}
            data={Object.entries(QUANTITY).map(([value, label]) => ({ value, label }))}
            {...form.getInputProps('kind')}
          />
          {v.kind === 'custom' && (
            <div className={classes.pair}>
              <TextInput label="What is measured" required {...form.getInputProps('customName')} />
              <TextInput label="Unit" required {...form.getInputProps('customUnit')} />
            </div>
          )}
          <Radio.Group label="Where readings come from" {...form.getInputProps('sourceMode')}>
            <Stack gap={0} mt="xs">
              {Object.entries(MODES).map(([value, { label, description }]) => <Radio key={value} value={value} label={label} description={description} />)}
            </Stack>
          </Radio.Group>
          {connected && (
            <Autocomplete
              label="Signal K path"
              required
              description={paths.isError ? 'The boat’s paths could not be loaded. You can still type one.' : 'Choose one that the boat reports now, or type it.'}
              limit={50}
              maxDropdownHeight={320}
              data={[...new Set(fitting.map((p) => p.path))]}
              {...form.getInputProps('path')}
            />
          )}
          {offers(v) && (
            <Stack gap="xs">
              <Checkbox label="Remind me to read this meter" description="Adds a task that comes back a set time after each reading." {...form.getInputProps('remind', { type: 'checkbox' })} />
              {v.remind && <ReminderFields form={form} />}
            </Stack>
          )}
          {v.sourceMode === 'signalk' && !!reminders?.length && (
            <Text c="dimmed">It keeps its reminder to be read by hand. Suspend or delete that schedule if you no longer need it.</Text>
          )}
          {/* One label for the pair, and one line, as in "4 Minutes": the unit belongs to the number. */}
          <Input.Wrapper id={`${id}-age`} label="Reading counts as old after" description={connected ? 'Leave empty for never. Allow for more than a day, and for the time that the equipment may sit idle.' : 'Leave empty for never.'}>
            <div className={classes.age}>
              <TextInput
                id={`${id}-age`} aria-describedby={`${id}-age-description`} inputMode="decimal" autoComplete="off" {...form.getInputProps('age')}
              />
              <Select aria-label="Counted in" allowDeselect={false} data={[{ value: 'day', label: 'Days' }, { value: 'hour', label: 'Hours' }, { value: 'minute', label: 'Minutes' }, { value: 'second', label: 'Seconds' }]} {...form.getInputProps('ageUnit')} />
            </div>
          </Input.Wrapper>
        </SaveForm>
    </>
  )
}
