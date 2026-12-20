import { Autocomplete, TextInput } from '@mantine/core'
import type { UseFormReturnType } from '@mantine/form'
import { useRecords } from '../../api/queries'
import { knownTypes } from './types'

export interface Description extends Record<string, unknown> {
  title: string
  type: string
  documentRevision: string
  locator: string
}
export const checkDescription = (v: Description, external: boolean) => ({
  ...(v.title.trim() ? {} : { title: 'Give it a title' }),
  ...(v.type.trim() ? {} : { type: 'Say what kind of document it is' }),
  ...(external && !v.locator.trim() ? { locator: 'Say where to find it' } : {})
})

/** What describes a document, the same for uploads and for documents kept elsewhere. */
export function DescriptionFields({ form, external }: { form: UseFormReturnType<Description>; external: boolean }) {
  const { data } = useRecords('shipkeeperDocuments')
  return (
    <>
      <TextInput label="Title" {...form.getInputProps('title')} />
      <Autocomplete label="Type" size="md" data={knownTypes(data)} placeholder="Invoice, manual, photo…" {...form.getInputProps('type')} />
      {external && (
        <TextInput label="Where it is" description="A web address, a folder or a shelf aboard. ShipKeeper keeps this as text and never opens it for you." {...form.getInputProps('locator')} />
      )}
      <TextInput label="Edition" description="Optional. The revision printed on the document." {...form.getInputProps('documentRevision')} />
    </>
  )
}
