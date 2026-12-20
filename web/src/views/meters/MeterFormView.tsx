import { AGE_UNITS, type AgeUnit, ageParts } from './age'
import { ViewOnly } from '../../components/ViewOnly'
import { Autocomplete, Radio, Select, Stack, TextInput } from '@mantine/core'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { request } from '../../api/client'
import { useRecord } from '../../api/queries'
import type { Meter } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { SaveForm } from '../../components/SaveForm'
import { QueryState } from '../../components/states'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { numberProblem } from '../../lib/numbers'
import { parseDecimal } from '../../lib/units'
import { uuid } from '../../lib/uuid'
import { QUANTITY } from '../schedules/TermsFields'
import { MODES } from './MeterDetail'
import classes from './Meters.module.css'

type Kind = Meter['quantity']['kind']
const UNIT: Record<string, string> = { runtime: 's', distance: 'm', volume: 'm3' }

/** Adds a meter, or edits how it is read. */
export default function MeterFormView() {
  const route = useRoute('newMeter', 'editMeter')
  const existing = useRecord('shipkeeperMeters', route.name === 'editMeter' ? route.params.id : null)
  return (
    <div className={classes.form}>
      {route.name === 'newMeter' ? <Form meter={null} /> : <QueryState query={existing} what="this meter">{(m) => <Form meter={m} />}</QueryState>}
    </div>
  )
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

function Form({ meter }: { meter: Meter | null }) {
  const [id] = useState(() => meter?.id ?? uuid())
  const save = useSave()
  const age = meter?.maxAgeSeconds ?? null
  const limit = age === null ? null : ageParts(age)
  const draft = useDraft({
    values: {
      displayName: meter?.displayName ?? '',
      kind: (meter?.quantity.kind ?? 'runtime') as Kind,
      customName: meter?.quantity.name ?? '',
      customUnit: meter?.quantity.kind === 'custom' ? (meter.quantity.unit ?? '') : '',
      sourceMode: (meter?.sourceMode ?? 'manual') as Meter['sourceMode'],
      path: meter?.path ?? '',
      age: limit ? String(limit.amount) : '',
      ageUnit: limit?.unit ?? ('day' as AgeUnit)
    },
    revision: meter?.revision ?? 0,
    validate: (v) => ({
      ...(v.displayName.trim() ? {} : { displayName: 'Enter a name' }),
      ...(v.kind === 'custom' && !v.customName.trim() ? { customName: 'Enter what is measured' } : {}),
      ...(v.kind === 'custom' && !v.customUnit.trim() ? { customUnit: 'Enter the unit' } : {}),
      ...(v.sourceMode !== 'manual' && !v.path.trim() ? { path: 'Choose a Signal K path' } : {}),
      ...(v.age.trim() && !((parseDecimal(v.age) ?? 0) > 0) ? { age: numberProblem(v.age) ?? 'Enter a number above zero' } : {})
    })
  })
  const { form } = draft
  const v = form.getValues()
  const connected = v.sourceMode !== 'manual'
  const paths = usePaths(connected)
  // Paths in another unit would be refused, so they are not offered. One without units might fit.
  const fitting = (paths.data ?? []).filter((p) => p.units === undefined || p.units === (v.kind === 'custom' ? v.customUnit.trim() : UNIT[v.kind]))
  const home = meter ? link('meter', { id }) : link('meters')
  return (
    <>
      <PageHeader title={meter ? `Edit ${meter.displayName}` : 'Add a meter'} back={{ label: meter ? meter.displayName : 'Meters', href: home }} />
      <ViewOnly />
      <Panel>
        <SaveForm
          draft={draft}
          save={save}
          sticky
          action={meter ? 'Save changes' : 'Add meter'}
          fieldNames={{ quantity: 'kind', 'quantity.kind': 'kind', 'quantity.unit': 'customUnit', 'quantity.name': 'customName', maxAgeSeconds: 'age' }}
          onCancel={() => back(home)}
          onSubmit={async (values) => {
            const amount = parseDecimal(values.age)
            const saved = await save.record('shipkeeperMeters', id, {
              revision: draft.revision,
              displayName: values.displayName.trim(),
              quantity: values.kind === 'custom' ? { kind: 'custom', name: values.customName.trim(), unit: values.customUnit.trim() } : { kind: values.kind },
              sourceMode: values.sourceMode,
              path: values.sourceMode === 'manual' ? null : values.path.trim(),
              maxAgeSeconds: amount === null ? null : Math.max(1, Math.round(amount * AGE_UNITS[values.ageUnit]))
            })
            if (!saved) return
            draft.done()
            meter ? back(home) : navigate(link('meter', { id }), { replace: true })
          }}
        >
          <TextInput label="Name" description="Such as Port engine hours." required {...form.getInputProps('displayName')} />
          <Select
            label="Measures"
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
          <div className={classes.pair}>
            <TextInput label="Reading counts as old after" description="Leave empty for never." inputMode="decimal" autoComplete="off" {...form.getInputProps('age')} />
            <Select label="Counted in" allowDeselect={false} data={[{ value: 'day', label: 'Days' }, { value: 'hour', label: 'Hours' }, { value: 'minute', label: 'Minutes' }, { value: 'second', label: 'Seconds' }]} {...form.getInputProps('ageUnit')} />
          </div>
        </SaveForm>
      </Panel>
    </>
  )
}
