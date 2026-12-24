import { Autocomplete, type AutocompleteProps } from '@mantine/core'
import { IconSelector } from '@tabler/icons-react'
import { useState } from 'react'
import { useRecords } from '../../api/queries'
import { byWords } from '../../lib/search'
import { knownTypes, sameType } from './types'

/**
 * What kind of document it is: one of the types in use, or a new one. What the
 * box shows is always what is saved, so nothing typed here is ever dropped. The
 * list is whole when it opens, and is narrowed once someone types.
 */
export function TypePicker({ value, onChange, ...props }: Omit<AutocompleteProps, 'data' | 'value' | 'onChange'> & { value: string; onChange(type: string): void }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const [typing, setTyping] = useState(false)
  const known = knownTypes(documents)
  const listed = known.find((t) => sameType(t, value))
  return (
    <Autocomplete
      {...props} label="Type" size="md" placeholder="Choose or type one" maxDropdownHeight={320} data={known} value={value}
      // A message about this field puts the focus here, and the list would cover it.
      openOnFocus={false} rightSection={<IconSelector size={16} aria-hidden />} rightSectionPointerEvents="none"
      description={documents && value.trim() && !listed ? `“${value.trim()}” is a new type. It is added to the list once this is saved.` : undefined}
      filter={(input) => (typing ? (byWords(input as never) as never) : input.options)}
      onChange={(text) => (setTyping(true), onChange(text))}
      onOptionSubmit={() => setTyping(false)} onDropdownClose={() => setTyping(false)}
      onBlur={() => listed && listed !== value && onChange(listed)}
    />
  )
}
