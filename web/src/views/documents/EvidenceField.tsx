import { Button, CloseButton, Input, Stack, Text } from '@mantine/core'
import { IconPlus } from '@tabler/icons-react'
import { type ReactNode, useState } from 'react'
import { useRecords } from '../../api/queries'
import { RecordPicker } from '../../components/pickers'
import { capitalized } from '../../lib/files'
import { AddDocument } from './AddDocument'
import classes from './Documents.module.css'
import { kept } from './types'

/**
 * Links indexed documents to a service or a new task, and adds new ones without
 * leaving the form (D43, D89). `onChange` takes an update, because an upload can finish after
 * the list has changed.
 */
export function EvidenceField({ value: chosen, onChange, error, already = [], saved = 'this service', description = 'One invoice can support several services. Choose it again for each.' }: {
  value: string[]
  onChange(update: (ids: string[]) => string[]): void
  error?: ReactNode
  /** Linked to the task before, and staying. */
  already?: string[]
  /** What the form saves. */
  saved?: string
  description?: string
}) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const [adding, setAdding] = useState(false)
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
                <span>{title}</span>
                <CloseButton size={44} aria-label={`Unlink ${title}`} onClick={() => onChange((now) => now.filter((x) => x !== id))} />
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
          onAdded={(id) => {
            add(id)
            setAdding(false)
          }}
        />
      )}
    </Stack>
  )
}
