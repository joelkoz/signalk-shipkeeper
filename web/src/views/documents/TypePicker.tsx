import { Select, TextInput } from '@mantine/core'
import { type ReactNode, useState } from 'react'
import { useRecords } from '../../api/queries'
import classes from './Documents.module.css'
import { knownTypes, sameType } from './types'

/** No type can be this, because types are stored without spaces around them. */
const NEW = ' new'
/**
 * What kind of document it is: one of the usual types or of those in use. A new
 * one is named in a box of its own, so that a slip never makes one. What is
 * shown is always what the form holds, so nothing typed here is dropped.
 */
export function TypePicker({ value, onChange, error }: { value: string; onChange(type: string): void; error?: ReactNode }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const [naming, setNaming] = useState(false)
  const known = knownTypes(documents)
  const listed = known.find((t) => sameType(t, value))
  // One that no document has yet, such as the first owner notes.
  const types = value && !listed && !naming ? [...known, value].sort((a, b) => a.localeCompare(b)) : known
  function choose(picked: string | null) {
    if (picked === null || (picked === NEW && naming)) return
    setNaming(picked === NEW)
    onChange(picked === NEW ? '' : picked)
  }
  return (
    <>
      <Select
        label="Type" placeholder="Choose one" allowDeselect={false} maxDropdownHeight={360} checkIconPosition="right" classNames={{ options: classes.types }} scrollAreaProps={{ classNames: { viewport: classes.typesScroll } }}
        data={[...types.map((t) => ({ value: t, label: t })), { value: NEW, label: 'New type…' }]}
        value={naming ? NEW : (listed ?? (value || null))} onChange={choose} error={naming ? undefined : error}
      />
      {naming && (
        <TextInput
          label="Name of the new type" autoFocus error={error} value={value} onChange={(event) => onChange(event.currentTarget.value)}
          // It stays in place when it turns out to be there already, so that no button moves away from a finger.
          description={listed ? `“${listed}” is in the list already, so that one is used.` : 'It is in the list from then on.'}
        />
      )}
    </>
  )
}
