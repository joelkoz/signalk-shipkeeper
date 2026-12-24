import { Autocomplete, Switch, TextInput } from '@mantine/core'
import type { UseFormReturnType } from '@mantine/form'
import { useRecords } from '../../api/queries'
import { PartyPicker } from '../../components/pickers'
import { knownTypes } from './types'

export interface Description extends Record<string, unknown> {
  title: string
  type: string
  documentRevision: string
  locator: string
  /** Who it is from, or who a conversation is with. */
  partyId: string | null
  /** Only for a Markdown text (D113). */
  readOnly?: boolean
}
export const checkDescription = (v: Description, external: boolean) => ({
  ...(v.title.trim() ? {} : { title: 'Give it a title' }),
  ...(v.type.trim() ? {} : { type: 'Say what kind of document it is' }),
  ...(external && !v.locator.trim() ? { locator: 'Say where to find it' } : {})
})

/** What describes a document, the same for uploads and for documents kept elsewhere. */
export function DescriptionFields({ form, external, text = false, filledIn = false, onParty }: {
  form: UseFormReturnType<Description>
  external: boolean
  /** Its text could be edited, so that can be turned on and off. */
  text?: boolean
  /** The person shown was not chosen here, but is who did the work. */
  filledIn?: boolean
  onParty?(): void
}) {
  const { data } = useRecords('shipkeeperDocuments')
  return (
    <>
      <TextInput label="Title" {...form.getInputProps('title')} />
      <Autocomplete label="Type" size="md" data={knownTypes(data)} placeholder="Invoice, manual, photo…" {...form.getInputProps('type')} />
      <PartyPicker
        label="From or with" placeholder="Not known" error={form.errors.partyId} value={form.values.partyId}
        description={filledIn ? 'This is who did the work. Change it if the document is from someone else.' : 'Optional. The person or company it is from, or that emails are with.'}
        onChange={(partyId) => {
          onParty?.()
          form.setFieldValue('partyId', partyId)
        }}
      />
      {external && (
        <TextInput label="Where it is" description="A web address, a folder or a shelf aboard. ShipKeeper keeps this as text and never opens it for you." {...form.getInputProps('locator')} />
      )}
      <TextInput label="Edition" description="Optional. The revision printed on the document." {...form.getInputProps('documentRevision')} />
      {text && (
        <Switch
          label="Read only" description="Protects the text. Turn it off for notes that you want to keep up to date, and leave it on for messages and papers from others."
          {...form.getInputProps('readOnly', { type: 'checkbox' })}
        />
      )}
    </>
  )
}
