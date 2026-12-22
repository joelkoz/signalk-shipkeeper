import { useState } from 'react'
import { useRecords } from '../../api/queries'
import { reflects } from '../../api/saving'
import type { Schedule, TaskTarget } from '../../api/types'
import { ruleMeter } from '../../lib/meters-used'
import { type Search, back, link, navigate } from '../../app/router'
import { field } from '../../components/field'
import { parseTarget } from '../../components/names'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { TargetPicker } from '../../components/pickers'
import { SaveForm } from '../../components/SaveForm'
import { useDraft } from '../../components/useDraft'
import type { MeterInfo } from '../../components/useMeters'
import { Lookups } from '../../components/Lookups'
import { ViewOnly } from '../../components/ViewOnly'
import { unitOn } from '../../lib/procedure'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import classes from './Schedules.module.css'
import { SettingsFields, checkSettings, settingsOf, toSettings } from './SettingsFields'
import { TERM_FIELDS, checkTerms, quantityOf, toProcedure, toValues, unitFor } from './terms'
import { TermsFields } from './TermsFields'
import { useAmounts } from './useAmounts'

/** Adds an owner's own schedule for a unit, a system, a location or the vessel (D09). */
export function NewSchedule({ search }: { search: Search<'newSchedule'> }) {
  return (
    <div className={classes.form}>
      <PageHeader title="Add a schedule" subtitle="A task that comes back by date, by usage or both." back={{ label: 'Schedules', href: link('schedules') }} />
      <ViewOnly />
      <Panel>
        <Lookups>{(meters) => <Form meters={meters} search={search} />}</Lookups>
      </Panel>
    </div>
  )
}

function Form({ meters, search }: { meters: Map<string, MeterInfo>; search: Search<'newSchedule'> }) {
  const [id] = useState(uuid)
  const save = useSave()
  const draft = useDraft({
    values: { target: parseTarget(search.target) as TaskTarget | null, ...toValues(null), ...settingsOf(null, null) },
    revision: 0,
    validate: (v) => ({ ...checkTerms(v), ...checkSettings(v), ...(v.target ? {} : { target: 'Choose what this is for' }) })
  })
  const { form } = draft
  const v = form.getValues()
  const { data: units } = useRecords('shipkeeperComponents')
  // The meter its equipment has for this, which the server binds when none is chosen (D84).
  const rule = v.target?.kind === 'component' && v.usageKind !== 'none' && units
    ? ruleMeter(v.target.id!, units, [...meters.values()].map((i) => i.meter), quantityOf(v))
    : undefined
  const chosen = v.meterId ? meters.get(v.meterId) : rule && meters.get(rule.id)
  // A meter counts only while it measures what the interval is in.
  const meter = v.usageKind !== 'none' && unitOn({ usage: { quantity: quantityOf(v), interval: 1 } }, chosen) ? chosen : undefined
  const amounts = useAmounts(form, ['usageInterval', 'usageLead'], unitFor(v, meter), v.usageKind)
  form.watch('usageKind', ({ value }) => {
    // A meter that measures something else would not be saved, so it must not stay on screen.
    const { meterId } = form.getValues()
    if (meterId && meters.get(meterId)?.meter.quantity.kind !== value) form.setFieldValue('meterId', null)
  })
  form.watch('meterId', ({ value }) => {
    // An owner-defined meter names its own quantity.
    const { kind, unit, name } = meters.get(value ?? '')?.meter.quantity ?? {}
    if (kind !== 'custom') return
    form.setFieldValue('usageUnit', unit!)
    form.setFieldValue('usageName', name!)
  })
  const has = { calendar: v.calendarKind !== 'none', usage: v.usageKind !== 'none' }
  return (
        <SaveForm
          draft={draft}
          save={save}
          sticky
          action="Add schedule"
          fieldNames={{ ...TERM_FIELDS, 'target.id': 'target' }}
          onCancel={() => back(link('schedules'))}
          onSubmit={async (values) => {
            const procedure = toProcedure(values, amounts('usageInterval'))
            const settings = toSettings({ ...values, meterId: meter && values.meterId ? values.meterId : null }, has, amounts('usageLead'))
            const sent = { target: values.target!, ownProcedure: procedure, ...settings }
            // Sent without a meter, it is stored with its equipment's.
            const matches = settings.meterId === null ? (stored: Schedule) => reflects(stored, { ...sent, meterId: stored.meterId }) : undefined
            if (!(await save.record('shipkeeperDefinitions', id, { revision: 0, ...sent }, matches))) return
            draft.done()
            navigate(link('schedule', { id }), { replace: true })
          }}
        >
          <TargetPicker label="For" required {...field(form, 'target')} />
          <TermsFields draft={draft} meter={meter} />
          <SettingsFields draft={draft} has={has} unit={unitFor(v, meter)} quantity={v.usageKind === 'none' ? undefined : quantityOf(v)} ruleMeter={rule} target={v.target} />
        </SaveForm>
  )
}
