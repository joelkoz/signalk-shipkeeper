import { ViewOnly } from '../../components/ViewOnly'
import { Text, TextInput, Textarea } from '@mantine/core'
import { useState } from 'react'
import { useRecord, useRecords } from '../../api/queries'
import type { Component } from '../../api/types'
import { type Search, back, link, navigate } from '../../app/router'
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
import { linkEntries, linkErrors, linksOf, mergeLinks } from '../../lib/links'
import { uuid } from '../../lib/uuid'
import forms from './Form.module.css'
import { LinksField } from './LinksField'
import { LocationPicker, ModelPicker, SystemsPicker } from './pickers'

type FormSearch = Search<'newComponent'> & Search<'editComponent'>

/** Adds a unit, or edits one. */
export function ComponentForm({ id, search }: { id: string | null; search: FormSearch }) {
  const existing = useRecord('shipkeeperComponents', id)
  const units = useRecords('shipkeeperComponents')
  if (id !== null) {
    return (
      <QueryState query={existing} what="this equipment" header={<PageHeader title="Edit equipment" back={{ label: 'Equipment', href: link('component', { ...search, id }) }} />}>
        {(unit) => <Form unit={unit} start={valuesOf(unit)} search={search} />}
      </QueryState>
    )
  }
  return (
    <QueryState query={units} what="equipment" header={<PageHeader title="New component" back={{ label: 'Equipment', href: link('equipment') }} />}>
      {(all) => <NewUnit parent={all.find((u) => u.id === search.parent)} search={search} />}
    </QueryState>
  )
}

function NewUnit({ parent, search }: { parent?: Component; search: FormSearch }) {
  // A part is usually where its assembly is, and in the same systems. These stay as they were when the form opened.
  const [start] = useState(() => ({
    ...valuesOf(null),
    parentComponentId: parent?.id ?? null,
    locationId: search.location ?? parent?.locationId ?? null,
    systemIds: search.system ? [search.system] : (parent?.systemIds ?? [])
  }))
  return <Form unit={null} parent={parent} start={start} search={search} />
}

const valuesOf = (u: Component | null) => ({
  displayName: u?.displayName ?? '',
  modelId: u?.modelId ?? null,
  locationId: u?.locationId ?? null,
  systemIds: u?.systemIds ?? [],
  parentComponentId: u?.parentComponentId ?? null,
  serialNumber: u?.serialNumber ?? '',
  installedOn: u?.installedOn ?? '',
  removedOn: u?.removedOn ?? '',
  notes: u?.notes ?? '',
  links: linkEntries(u?.links ?? [])
})

function Form({ unit, parent, start, search }: { unit: Component | null; parent?: Component; start: ReturnType<typeof valuesOf>; search: FormSearch }) {
  const [id] = useState(() => unit?.id ?? uuid())
  const vessel = useVessel()
  const save = useSave()
  const needed = unit?.status !== 'retired'
  const draft = useDraft({
    values: start,
    revision: unit?.revision ?? 0,
    merge: { links: mergeLinks },
    validate: (v) => ({
      ...(v.displayName.trim() ? {} : { displayName: 'Enter a name' }),
      ...(needed && !v.locationId ? { locationId: 'Choose a location' } : {}),
      ...(needed && !v.systemIds.length ? { systemIds: 'Choose at least one system' } : {}),
      ...linkErrors(v.links)
    })
  })
  const { form } = draft
  const home = link('component', { ...search, id })
  const leave = () => back(unit ? home : link('equipment'))
  return (
    <div className={forms.form}>
      <PageHeader
        title={unit ? `Edit ${unit.displayName}` : parent ? `Add a component to ${parent.displayName}` : 'New component'}
        back={unit ? { label: unit.displayName, href: home } : { label: 'Equipment', href: link('equipment') }}
      />
      <ViewOnly />
      <Panel>
        <SaveForm
          draft={draft}
          save={save}
          sticky
          action={unit ? 'Save changes' : 'Add component'}
          onCancel={leave}
          onSubmit={async (v) => {
            const { modelId, removedOn, ...rest } = v
            const record = { ...rest, revision: draft.revision, serialNumber: v.serialNumber.trim() || null, installedOn: v.installedOn || null, notes: v.notes.trim() || null, links: linksOf(v.links) }
            // Only a retired unit has a removal date to correct.
            const removal = unit?.status === 'retired' ? { removedOn: removedOn || null } : {}
            if (!(await save.record('shipkeeperComponents', id, unit ? { ...record, ...removal } : { ...record, modelId }))) return
            draft.done()
            toast.success(unit ? 'Changes saved.' : `${v.displayName.trim()} added.`)
            unit ? leave() : navigate(link('component', { id, view: search.view }), { replace: true })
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
          <Textarea
            label="Notes"
            description="What is worth knowing about this unit, such as settings, normal values and quirks."
            autosize
            minRows={2}
            {...form.getInputProps('notes')}
          />
          <LinksField description="Where else this unit is found on your Signal K server, such as its live values." {...field(form, 'links')} />
        </SaveForm>
      </Panel>
    </div>
  )
}
