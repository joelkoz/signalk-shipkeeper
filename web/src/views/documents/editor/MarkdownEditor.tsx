// Edits a Markdown text: formatted, or as it is written (D114).
import { Alert, Button, Group, Input, Modal, Stack, Text, Textarea } from '@mantine/core'
import { IconCode, IconPhoto, IconPlus, IconTextSize } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { Component, type ReactNode, useEffect, useRef, useState } from 'react'
import { useRecords } from '../../../api/queries'
import { RecordPicker } from '../../../components/pickers'
import { PendingState } from '../../../components/states'
import { capitalized, imageType, isMarkdown, markdownLink } from '../../../lib/files'
import { AddDocument } from '../AddDocument'
import classes from './Editor.module.css'
import type { FormattedEditorHandle } from './FormattedEditor'

export interface MarkdownEditorProps {
  label: string
  /** The stored text. Another one, such as a newer version, starts the editor again. */
  stored: string
  value: string
  onChange(text: string): void
  /** The stored text as the formatted view writes it, or null while it was not opened there. Save it first if it differs. */
  onTidied(text: string | null): void
  /** Whether something was typed that `onChange` has not told of yet. It must count as unsaved. */
  onTyping?(typing: boolean): void
  disabled?: boolean
  error?: string | null
}

export function MarkdownEditor({ label, stored, value, onChange, onTidied, onTyping = () => {}, disabled = false, error }: MarkdownEditorProps) {
  // Loaded on first use, and as a query so that a failure offers to try again.
  const loaded = useQuery({ queryKey: ['code', 'editor'], queryFn: async () => (await import('./FormattedEditor')).default, staleTime: Infinity })
  /** `unfit` is the text that the formatted view would change. */
  const [view, setView] = useState<{ source: boolean; unfit: string | null }>({ source: false, unfit: null })
  /** The text the formatted view starts with, and a number that starts it again. */
  const [start, setStart] = useState({ text: value, turn: 0 })
  const [inserting, setInserting] = useState(false)
  const formatted = useRef<FormattedEditorHandle>(null)
  const source = useRef<HTMLTextAreaElement>(null)
  /** What the formatted view made of the text before anybody changed it. */
  const untouched = useRef<string | null>(null)
  const latest = useRef(value)

  // The person took over a newer version, or put something back. Neither view knows of it yet.
  if (value !== latest.current) {
    latest.current = value
    untouched.current = null
    setStart((s) => ({ text: value, turn: s.turn + 1 }))
    setView((v) => (v.source ? v : { source: false, unfit: null }))
  }
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Before the form reads its values. The focus may not have moved, as when Enter sends it.
    const form = box.current?.closest('form')
    const flush = () => formatted.current?.flush()
    form?.addEventListener('submit', flush, true)
    return () => form?.removeEventListener('submit', flush, true)
  }, [])
  const changed = (text: string) => {
    latest.current = text
    onChange(text)
  }
  function toSource(unfit: string | null) {
    formatted.current?.flush()
    onTidied(null)
    setView({ source: true, unfit })
  }
  function toFormatted() {
    untouched.current = null
    setStart((s) => ({ text: value, turn: s.turn + 1 }))
    setView({ source: false, unfit: null })
  }
  function insert(markdown: string) {
    setInserting(false)
    if (!view.source) return formatted.current?.insert(markdown)
    const box = source.current!
    const [from, to] = [box.selectionStart, box.selectionEnd]
    // The box counts a line end of Windows as one character, unlike `value`.
    changed(box.value.slice(0, from) + markdown + box.value.slice(to))
  }
  const tools = (
    <>
      <Button variant="default" size="compact-md" className={classes.tool} onClick={() => setInserting(true)} disabled={disabled} leftSection={<IconPhoto size={18} aria-hidden />}>Photo</Button>
      {view.source ? (
        <Button variant="default" size="compact-md" className={classes.tool} onClick={toFormatted} disabled={disabled} leftSection={<IconTextSize size={18} aria-hidden />}>View formatted</Button>
      ) : (
        <Button variant="default" size="compact-md" className={classes.tool} onClick={() => toSource(null)} disabled={disabled} leftSection={<IconCode size={18} aria-hidden />}>View source</Button>
      )}
    </>
  )
  const Formatted = loaded.data
  return (
    <Input.Wrapper ref={box} label={label} error={error} labelElement="div">
      {view.unfit !== null && view.unfit === value && (
        <Alert color="yellow" mb="xs" role="status">
          The formatted view would change how this text reads, for example because it has HTML, footnotes or comments. It can be edited here, as it is written.
        </Alert>
      )}
      {view.source ? (
        <div className={classes.formatted}>
          <div className={classes.bar}>{tools}</div>
          <Textarea
            ref={source} aria-label={label} value={value} onChange={(event) => changed(event.currentTarget.value)} disabled={disabled} spellCheck
            classNames={{ input: classes.source }} rows={12}
          />
        </div>
      ) : !Formatted ? (
        <Stack gap="xs">
          <PendingState queries={[loaded]} what="the editor" />
          {loaded.error && <Button variant="default" onClick={() => toSource(null)}>Edit as source</Button>}
        </Stack>
      ) : (
        <Guard key={start.turn} onBroken={() => toSource(value)}><Formatted
          ref={formatted} text={start.text} label={label} disabled={disabled} tools={tools}
          onReady={(tidied) => {
            untouched.current = tidied
            if (start.text === stored) onTidied(tidied)
          }}
          onUnfit={() => toSource(start.text)}
          onTyping={onTyping}
          // Taking a change back leaves the text as this view writes it, and that is no change.
          onChange={(text) => changed(text === untouched.current ? start.text : text)}
        /></Guard>
      )}
      {inserting && <InsertPhoto onClose={() => setInserting(false)} onChosen={insert} />}
    </Input.Wrapper>
  )
}

/** Whatever goes wrong inside the formatted view, the text goes on as source. */
class Guard extends Component<{ onBroken(): void; children: ReactNode }> {
  state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  componentDidCatch() {
    this.props.onBroken()
  }
  render = () => (this.state.broken ? null : this.props.children)
}

/** A photo that is in ShipKeeper, or a new one, which is stored first (D93). */
function InsertPhoto({ onClose, onChosen }: { onClose(): void; onChosen(markdown: string): void }) {
  const { data: documents } = useRecords('shipkeeperDocuments')
  const [adding, setAdding] = useState(false)
  const pictures = documents?.filter((d) => imageType(d) && !isMarkdown(d)).sort((a, b) => a.title.localeCompare(b.title))
  if (adding) {
    return (
      <AddDocument
        note="It is saved in Documents at once, and shown in this text." onClose={() => setAdding(false)}
        onAdded={(id, { title, originalFilename }) => onChosen(markdownLink({ id, title, mediaType: null, originalFilename }))}
      />
    )
  }
  return (
    <Modal opened onClose={onClose} title="Insert a photo" size="md" closeButtonProps={{ 'aria-label': 'Close', size: 44 }}>
      <Stack>
        <RecordPicker
          label="Photo in ShipKeeper" placeholder={pictures?.length === 0 ? 'No photos yet' : 'Search'} value={null}
          options={pictures?.map((d) => ({ value: d.id, label: d.title, detail: capitalized(d.type) }))}
          onChange={(id) => {
            const chosen = pictures?.find((d) => d.id === id)
            if (chosen) onChosen(markdownLink(chosen))
          }}
        />
        <Group>
          <Button variant="default" onClick={() => setAdding(true)} leftSection={<IconPlus size={18} aria-hidden />}>Add a new photo</Button>
        </Group>
        <Text c="dimmed" size="sm">The text only names the photo. Removing the photo from Documents takes it out of the text too.</Text>
      </Stack>
    </Modal>
  )
}
