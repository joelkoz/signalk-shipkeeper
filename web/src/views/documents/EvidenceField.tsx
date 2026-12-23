import { Button, CloseButton, Input, Stack, Text } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { type ReactNode, useState } from 'react'
import { useRecords } from '../../api/queries'
import { RecordPicker } from '../../components/pickers'
import { capitalized } from '../../lib/files'
import { AddDocument } from './AddDocument'
import classes from './Documents.module.css'
import { kept } from './types'
import type { Followers } from './useFollowers'

/**
 * Links indexed documents to a service or a new task, and adds new ones without
 * leaving the form (D43, D89). `onChange` takes an update, because an upload can finish after
 * the list has changed.
 */
export function EvidenceField({ value: chosen, onChange, error, already = [], saved = 'this service', performerId, followers, description = 'One invoice can support several services. Choose it again for each.' }: {
  value: string[]
  onChange(update: (ids: string[]) => string[]): void
  error?: ReactNode
  /** Linked to the task before, and staying. */
  already?: string[]
  /** What the form saves. */
  saved?: string
  description?: string
  /** Who did the work, as the form has it now. Left out for work that is not done. */
  performerId?: string | null
  /** Holds the documents added here that go along with who did the work, for the form to save. */
  followers?: Followers
}) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const { data: parties } = useRecords('shipkeeperParties')
  const [adding, setAdding] = useState(false)
  /** Who it is from once the form is saved. */
  const personOf = (id: string) => {
    const now = documents?.find((d) => d.id === id)?.partyId
    const follower = followers?.find(id)
    const then = follower && now === follower.given ? performerId : now
    return parties?.find((p) => p.id === then)?.displayName
  }
  // One linked elsewhere meanwhile is named once. Sending it again changes nothing.
  const value = chosen.filter((id) => !already.includes(id))
  const add = (id: string) => onChange((now) => (now.includes(id) ? now : [...now, id]))
  const options = documents?.filter((d) => !chosen.includes(d.id) && !already.includes(d.id)).sort((a, b) => a.title.localeCompare(b.title)).map((d) => ({ value: d.id, label: d.title, detail: `${capitalized(d.type)} · ${kept(d)}` }))
  return (
    <Stack gap="xs" align="stretch">
      <RecordPicker
        label="Documents" description={description} options={options}
        placeholder={documents?.length === 0 ? 'No documents yet' : 'Search to link one'} value={null} onChange={(id) => id && add(id)} error={error}
      />
      {already.length > 0 && documents && (
        <Text c="dimmed" size="sm">Already with this task: {documents.filter((d) => already.includes(d.id)).map((d) => d.title).join(', ')}.</Text>
      )}
      {value.length > 0 && (
        <ul className={classes.linked} aria-label="Linked documents">
          {value.map((id) => {
            const title = documents?.find((d) => d.id === id)?.title ?? (documents ? 'Document since removed' : '…')
            return (
              <li key={id}>
                <span>
                  {title}
                  {personOf(id) && <Text c="dimmed" size="sm">From or with {personOf(id)}</Text>}
                </span>
                <CloseButton size={44} aria-label={`Unlink ${title}`} onClick={() => (followers?.leave(id), onChange((now) => now.filter((x) => x !== id)))} />
              </li>
            )
          })}
        </ul>
      )}
      <Input.Wrapper>
        <Button variant="default" onClick={() => setAdding(true)} leftSection={<IconPlus size={18} aria-hidden />}>
          Add a document
        </Button>
      </Input.Wrapper>
      {adding && (
        <AddDocument
          note={`It is saved in Documents at once, and linked when you save ${saved}.`}
          onClose={() => setAdding(false)}
          performerId={performerId}
          onAdded={(id, { title, partyId }, chosen) => {
            if (!chosen) followers?.keep({ id, title, given: partyId })
            add(id)
            setAdding(false)
          }}
        />
      )}
    </Stack>
  )
}
