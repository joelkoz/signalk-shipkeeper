import { Button, Stack } from '@mantine/core'
import type { Document, Party } from '../../api/types'
import { FormDialog } from '../../components/FormDialog'
import { RecordPicker } from '../../components/pickers'
import { type Filters, NOBODY, personCounts } from './filters'
import { countedAmong, documentsText } from './TypeFilter'

/** The choice of documents that name nobody. */
const NOBODY_NAMED = 'Nobody named'

/** The person in the address as a filter in use. */
export function personText(person: string, parties: Party[] | undefined): string {
  if (person === NOBODY) return NOBODY_NAMED
  if (!parties) return '…'
  return `From or with ${parties.find((p) => p.id === person)?.displayName ?? 'someone since removed'}`
}

/** Chooses whose documents to list, full screen on phones. A change applies at once (D98). */
export function PersonFilter({ documents, parties, filters: { search, type, person }, total, onChange, onClose }: {
  documents: Document[]
  parties: Party[] | undefined
  filters: Filters
  total: number
  onChange(person: string | undefined): void
  onClose(): void
}) {
  const counts = personCounts(documents, { search, type })
  // Someone without documents would only lead to an empty list.
  const options = parties && [
    { value: NOBODY, label: NOBODY_NAMED, detail: documentsText(counts.get(NOBODY)!) },
    ...parties.filter((p) => counts.has(p.id) || p.id === person).sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((p) => ({ value: p.id, label: p.displayName, detail: documentsText(counts.get(p.id) ?? 0) }))
  ]
  return (
    <FormDialog opened onClose={onClose} title="Person or organization">
      <Stack>
        <RecordPicker
          label="From or with" placeholder="Anyone" description={countedAmong(search, Boolean(type?.length))} options={options}
          value={person ?? null} onChange={(chosen) => onChange(chosen ?? undefined)}
        />
        <Button onClick={onClose}>Show {documentsText(total)}</Button>
      </Stack>
    </FormDialog>
  )
}
