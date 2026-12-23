import { Button, Checkbox, Stack, Text } from '@mantine/core'
import { useState } from 'react'
import type { Document } from '../../api/types'
import { FormDialog } from '../../components/FormDialog'
import { type Filters, chosenTypes, typeChoices } from './filters'

export const documentsText = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`

/** What the numbers beside the choices count, if not every document. */
export const countedAmong = (search: string | undefined, other: boolean) =>
  other ? 'Counts only documents that match the other filters.' : search ? `Counts only documents that match “${search}”.` : undefined

/** Chooses the types to list, full screen on phones. Changes apply at once. */
export function TypeFilter({ documents, filters: { search, type, person }, total, onChange, onClose }: {
  documents: Document[]
  filters: Filters
  total: number
  onChange(types: string[]): void
  onClose(): void
}) {
  // One that finds nothing stays while this is open, so that it can be chosen again.
  const [atFirst] = useState(type)
  const choices = typeChoices(documents, { search, person }, [...(atFirst ?? []), ...(type ?? [])])
  return (
    <FormDialog opened onClose={onClose} title="Document types">
      <Stack>
        {choices.length === 0 ? (
          <Text>{search ? `No documents match “${search}”.` : 'No documents match the other filters.'}</Text>
        ) : (
          <Checkbox.Group
            label="Show only these types" description={countedAmong(search, person !== undefined)}
            value={chosenTypes(documents, type).map((t) => t.key)}
            onChange={(keys) => onChange(choices.filter((c) => keys.includes(c.key)).map((c) => c.name))}
          >
            {choices.map((c) => (
              <Checkbox key={c.key} value={c.key} label={`${c.name} (${c.count})`} style={{ overflowWrap: 'anywhere' }} />
            ))}
          </Checkbox.Group>
        )}
        <Button onClick={onClose}>Show {documentsText(total)}</Button>
      </Stack>
    </FormDialog>
  )
}
