// Notes that something went wrong, at the moment it does (D115). Only the title is needed.
import { useState } from 'react'
import { serverNow } from '../../api/client'
import type { Incident } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { FormDialog, useDialogClose } from '../../components/FormDialog'
import { SaveForm } from '../../components/SaveForm'
import { LoadingState } from '../../components/states'
import { toast } from '../../components/toast'
import { useDraft } from '../../components/useDraft'
import { useSave } from '../../components/useSave'
import { uuid } from '../../lib/uuid'
import { EvidenceField } from '../documents/EvidenceField'
import { type IncidentValues, checkIncident, newValues, recordOf } from './form'
import { IncidentFields } from './IncidentFields'

export function LogIncident({ onClose, onLogged, targets }: { onClose(): void; onLogged(id: string): void; targets?: Incident['targets'] }) {
  const vessel = useVessel()
  return (
    <FormDialog opened onClose={onClose} title="Log incident" size="lg">
      {vessel ? <Form timeZone={vessel.timeZone} targets={targets} onLogged={onLogged} /> : <LoadingState rows={4} />}
    </FormDialog>
  )
}

function Form({ timeZone, targets, onLogged }: { timeZone: string; targets?: Incident['targets']; onLogged(id: string): void }) {
  const [id] = useState(uuid)
  const [initial] = useState(() => newValues(serverNow(), timeZone, targets))
  const draft = useDraft<IncidentValues>({ values: initial, revision: 0, validate: checkIncident })
  const { form } = draft
  const save = useSave()
  const close = useDialogClose()
  async function submit(v: IncidentValues) {
    if (!(await save.record('shipkeeperIncidents', id, { revision: 0, ...recordOf(v, null, timeZone), documentIds: [...v.documentIds!].sort() }))) return
    draft.done()
    toast.success('Incident logged.')
    onLogged(id)
  }
  return (
    <SaveForm draft={draft} save={save} onSubmit={submit} onCancel={close} action="Log incident" fieldNames={{ startedOn: 'day', startedAt: 'time' }}>
      <IncidentFields form={form} quick />
      <EvidenceField value={form.values.documentIds!} onChange={(update) => form.setValues((now) => ({ documentIds: update(now.documentIds!) }))} saved="the incident" description="Such as a photo of what went wrong." error={form.errors.documentIds} />
    </SaveForm>
  )
}
