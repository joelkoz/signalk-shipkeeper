import { ViewOnly } from '../../components/ViewOnly'
import { Text, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useRecord, useRecords } from '../../api/queries'
import type { Component } from '../../api/types'
import { back, link, navigate, useRoute } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { field } from '../../components/field'
import { PageHeader } from '../../components/PageHeader'
import { Panel } from '../../components/Panel'
import { ComponentPicker } from '../../components/pickers'
import { SaveForm } from '../../components/SaveForm'
import { QueryState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import forms from './Form.module.css'
import { LocationPicker, ModelPicker, SystemsPicker } from './pickers'

/** Adds a unit, or edits one. */
export default function ComponentFormView() {
  const route = useRoute('newComponent', 'editComponent')
  const existing = useRecord('shipkeeperComponents', route.name === 'editComponent' ? route.params.id : null)
  const units = useRecords('shipkeeperComponents')
  if (route.name === 'editComponent') {
    return (
      <QueryState query={existing} what="this equipment">
        {(unit) => <Form unit={unit} start={valuesOf(unit)} />}
      </QueryState>
    )
  }
  const { search } = route
  return (
    <QueryState query={units} what="equipment">
      {(all) => <NewUnit parent={all.find((u) => u.id === search.parent)} search={search} />}
    </QueryState>
  )
}

function NewUnit({ parent, search }: { parent?: Component; search: { system?: string; location?: string } }) {
  // A part is usually where its assembly is, and in the same systems. These stay as they were when the form opened.
  const [start] = useState(() => ({
    ...valuesOf(null),
    parentComponentId: parent?.id ?? null,
    locationId: search.location ?? parent?.locationId ?? null,
    systemIds: search.system ? [search.system] : (parent?.systemIds ?? [])
  }))
  return <Form unit={null} parent={parent} start={start} />
}

const valuesOf = (u: Component | null) => ({
  displayName: u?.displayName ?? '',
  modelId: u?.modelId ?? null,
  locationId: u?.locationId ?? null,
  systemIds: u?.systemIds ?? [],
  parentComponentId: u?.parentComponentId ?? null,
  serialNumber: u?.serialNumber ?? '',
  installedOn: u?.installedOn ?? '',
  removedOn: u?.removedOn ?? ''
})

function Form({ unit, parent, start }: { unit: Component | null; parent?: Component; start: ReturnType<typeof valuesOf> }) {
  const [id] = useState(() => unit?.id ?? uuid())
  const vessel = useVessel()
  const save = useSave()
  const needed = unit?.status !== 'retired'
  const draft = useDraft({
    values: start,
    revision: unit?.revision ?? 0,
    validate: (v) => ({
      ...(v.displayName.trim() ? {} : { displayName: 'Enter a name' }),
      ...(needed && !v.locationId ? { locationId: 'Choose a location' } : {}),
      ...(needed && !v.systemIds.length ? { systemIds: 'Choose at least one system' } : {})
    })
  })
  const { form } = draft
  const leave = () => back(unit ? link('component', { id }) : link('equipment'))
  return (
    <div className={forms.form}>
      <PageHeader
        title={unit ? `Edit ${unit.displayName}` : parent ? `Add a part of ${parent.displayName}` : 'Add equipment'}
        back={unit ? { label: unit.displayName, href: link('component', { id }) } : { label: 'Equipment', href: link('equipment') }}
      />
      <ViewOnly />
      <Panel>
        <SaveForm
          draft={draft}
          save={save}
          sticky
          action={unit ? 'Save changes' : 'Add equipment'}
          onCancel={leave}
          onSubmit={async (v) => {
            const { modelId, removedOn, ...rest } = v
            const record = { ...rest, revision: draft.revision, serialNumber: v.serialNumber.trim() || null, installedOn: v.installedOn || null }
            // Only a retired unit has a removal date to correct.
            const removal = unit?.status === 'retired' ? { removedOn: removedOn || null } : {}
            if (!(await save.record('shipkeeperComponents', id, unit ? { ...record, ...removal } : { ...record, modelId }))) return
            draft.done()
            toast.success(unit ? 'Changes saved.' : `${v.displayName.trim()} added.`)
            unit ? leave() : navigate(link('component', { id }), { replace: true })
          }}
        >
          <TextInput label="Name" description="What you call it aboard, such as Port Engine." required {...form.getInputProps('displayName')} />
          <LocationPicker label="Location" required={needed} {...field(form, 'locationId')} />
          <SystemsPicker label="Systems" required={needed} {...field(form, 'systemIds')} />
          {unit ? (
            <div>
              <Text>Model</Text>
              <Text c="dimmed">
                {[unit.manufacturer, unit.modelNumber, unit.variant].filter(Boolean).join(' ') || 'None'}.{' '}
                {unit.status === 'installed' && <a href={link('changeModel', { id })}>{unit.modelId ? 'Change the model' : 'Choose a model'}</a>}
              </Text>
            </div>
          ) : (
            <ModelPicker
              label="Model"
              description="Brings the manuals and recommended maintenance of this model. You can choose it later."
              {...field(form, 'modelId')}
            />
          )}
          <TextInput label="Serial number" autoComplete="off" {...form.getInputProps('serialNumber')} />
          <ComponentPicker
            label="Part of"
            description="The unit this is attached to or built into, if any."
            {...field(form, 'parentComponentId')}
          />
          <TextInput type="date" label="Installed on" max={vessel?.today} {...form.getInputProps('installedOn')} />
          {unit?.status === 'retired' && <TextInput type="date" label="Removed on" max={vessel?.today} {...form.getInputProps('removedOn')} />}
        </SaveForm>
      </Panel>
    </div>
  )
}
