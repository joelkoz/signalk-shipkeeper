import { CloseButton, Group, SegmentedControl, Stack, Text, TextInput, Textarea, Input } from '@mantine/core'
import type { UseFormReturnType } from '@mantine/form'
import type { Incident } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { targetValue, useTargets } from '../../components/names'
import { TargetPicker } from '../../components/pickers'
import { formatDate } from '../../lib/dates'
import { inPanel } from '../../lib/embedded'
import { CERTAINTY, INCIDENT_STATUS, options } from '../../lib/words'
import classes from '../documents/Documents.module.css'
import { type IncidentValues, sameTarget } from './form'

/** `quick` is for the moment it happens: no status and no cause, which nobody knows yet. */
export function IncidentFields({ form, quick = false }: { form: UseFormReturnType<IncidentValues>; quick?: boolean }) {
  const vessel = useVessel()
  const { status, causeCertainty } = form.values
  return (
    <>
      <TextInput label="What went wrong" placeholder="Bilge alarm at anchor" data-autofocus {...form.getInputProps('title')} />
      {!quick && (
        <Input.Wrapper label="Status" labelElement="div" description={ABOUT_STATUS[status]}>
          <SegmentedControl fullWidth mt={4} aria-label="Status" value={status} onChange={(v) => form.setFieldValue('status', v as Incident['status'])} data={options(INCIDENT_STATUS)} />
        </Input.Wrapper>
      )}
      <Group grow align="flex-start" preventGrowOverflow={false} wrap={inPanel.yes ? 'nowrap' : 'wrap'}>
        <TextInput
          type="date" label="Date" max={vessel?.today} {...form.getInputProps('day')}
          description={vessel?.differs ? `Today aboard is ${formatDate(vessel.today)} (${vessel.timeZone}).` : undefined}
        />
        <TextInput type="time" label="Time" description={inPanel.yes ? undefined : 'Leave it empty if you only know the day.'} {...form.getInputProps('time')} />
      </Group>
      <Textarea label="What happened" autosize minRows={quick ? 3 : 4} maxLength={4000} description={quick ? undefined : 'In short, as it is understood now. The notes have the rest.'} {...form.getInputProps('summary')} />
      {!quick && (
        <>
          <Input.Wrapper label="Cause" labelElement="div" description="Suspected is a guess that fits. Confirmed was measured, seen or proven by the repair.">
            <SegmentedControl fullWidth mt={4} aria-label="How sure the cause is" value={causeCertainty} onChange={(v) => form.setFieldValue('causeCertainty', v as Incident['causeCertainty'])} data={options(CERTAINTY)} />
          </Input.Wrapper>
          {causeCertainty !== 'unknown' && <Textarea aria-label="Cause" autosize minRows={2} maxLength={4000} {...form.getInputProps('cause')} />}
        </>
      )}
      <Involved value={form.values.targets} onChange={(targets) => form.setFieldValue('targets', targets)} error={form.errors.targets} />
    </>
  )
}
const ABOUT_STATUS = {
  open: 'Still a problem, or still being looked into.',
  watching: 'A fix is in place, but has not proven itself yet.',
  closed: 'You trust that it is over. It can be opened again.'
}

/** Any number of units, systems and places. None is the boat as a whole. */
function Involved({ value, onChange, error }: { value: Incident['targets']; onChange(value: Incident['targets']): void; error?: React.ReactNode }) {
  const targets = useTargets()
  const name = (t: Incident['targets'][number]) => targets?.find((x) => x.value === targetValue(t))?.name ?? '…'
  return (
    <Stack gap="xs">
      <TargetPicker
        label="Equipment and places" description="Everything involved, also what only suffered from it. Leave it empty for the boat as a whole." placeholder="Search to add one" error={error} includeRetired value={null}
        onChange={(t) => {
          if (t && t.kind !== 'vessel' && t.id && !value.some((x) => sameTarget(x, t as typeof x))) onChange([...value, { kind: t.kind, id: t.id }])
        }}
      />
      {value.length > 0 && (
        <ul className={classes.linked} aria-label="Involved">
          {value.map((t) => (
            <li key={targetValue(t)}>
              <Text span>{name(t)}</Text>
              <CloseButton size={44} aria-label={`Leave out ${name(t)}`} onClick={() => onChange(value.filter((x) => !sameTarget(x, t)))} />
            </li>
          ))}
        </ul>
      )}
    </Stack>
  )
}
