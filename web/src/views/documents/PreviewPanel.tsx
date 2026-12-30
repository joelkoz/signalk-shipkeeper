// What is in a document, at a glance, on its page (D117).
import { Button, Group, Skeleton, Stack, Text } from '@mantine/core'
import { IconPencil, IconVersions } from '@tabler/icons-react'
import { type ReactNode, type RefObject, useMemo, useRef, useState } from 'react'
import { useFile, useFileStart, useFileText, useOperation } from '../../api/queries'
import type { Document } from '../../api/types'
import { read } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { Panel } from '../../components/Panel'
import { ErrorState, PendingState } from '../../components/states'
import { MAX_IMAGE_BYTES, MAX_MEMO_BYTES, isPlainText } from '../../lib/files'
import { startOf } from '../../lib/markdown'
import { useSession } from '../../session/session'
import { EditMemo } from './editor/EditMemo'
import { Versions, savedText } from './editor/Versions'
import { FirstLines } from './FirstLines'
import { useImage } from './image'
import { useMarkdown } from './markdown-code'
import { OpenDocument, useViewer, viewLabel } from './OpenDocument'
import classes from './PreviewPanel.module.css'

interface Shown {
  document: Document
  /** The button that opened the viewer, which takes the focus back. */
  opener: RefObject<HTMLButtonElement | null>
}

/** Nothing for any other document than a text or an image, or for one that cannot be shown here. */
export function PreviewPanel({ document: d, opener }: Shown) {
  const viewer = useViewer(d)
  if (viewer?.image) return <ImagePreview document={d} type={viewer.image} opener={opener} />
  if (d.memoId !== null) return <MemoPreview document={d} memoId={d.memoId} opener={opener} />
  if (viewer && !viewer.pdf) return <Panel title="Preview"><TextStart document={d} opener={opener} /></Panel>
  return d.sourceKind !== 'external' && d.available !== false && isPlainText(d) ? <PlainPreview document={d} /> : null
}

/** Below what is shown, with the way to all of it on the right. */
function Foot({ document: d, opener, viewable, button, children }: Shown & { viewable: boolean; button?: RefObject<HTMLButtonElement | null>; children?: ReactNode }) {
  if (!viewable && !children) return null
  return (
    <Group gap="sm">
      {children}
      {viewable && (
        <Button
          ref={button} variant="default" ml="auto" aria-haspopup="dialog" aria-label={`View: ${d.title}`}
          onClick={(event) => {
            opener.current = event.currentTarget
            read({ id: d.id })
          }}
        >
          View
        </Button>
      )}
    </Group>
  )
}

/** A text with versions: also who changed it last, and the way to change it (D113). */
function MemoPreview({ document: d, memoId, opener }: Shown & { memoId: string }) {
  const { canWrite } = useSession()
  const versions = useOperation('listMemoRevisions', { memoId })
  const vessel = useVessel()
  const [open, setOpen] = useState<'edit' | 'versions' | null>(null)
  const latest = versions.data?.[0]
  return (
    <Panel title="Preview">
      <Stack>
        {(latest || versions.isPending) && (
          // The line has its place before it is known. Until then it holds something as long, which nobody sees or hears.
          <Text c="dimmed" style={latest ? undefined : { visibility: 'hidden' }}>
            {!latest ? 'Dec 30, 2026, 10:00 PM by someone' : latest.revision === 1 ? savedText(latest, vessel?.timeZone ?? 'UTC') : `Version ${latest.revision}, saved ${savedText(latest, vessel?.timeZone ?? 'UTC')}`}.
            {d.readOnly && ' Read only. To edit the text, turn that off under Description.'}
          </Text>
        )}
        <TextStart document={d} opener={opener}>
          {canWrite && !d.readOnly && <Button variant="default" onClick={() => setOpen('edit')} leftSection={<IconPencil size={18} aria-hidden />}>Edit text</Button>}
          <Button variant="default" onClick={() => setOpen('versions')} leftSection={<IconVersions size={18} aria-hidden />}>Versions{versions.data ? ` (${versions.data.length})` : ''}</Button>
        </TextStart>
      </Stack>
      {open === 'edit' && <EditMemo memoId={memoId} title={d.title} onClose={() => setOpen(null)} />}
      {open === 'versions' && <Versions memoId={memoId} document={d} readOnly={d.readOnly !== false} onClose={() => setOpen(null)} />}
    </Panel>
  )
}

/** Holds the place of a text. How many lines a short one needs is a guess. */
function Waiting({ bytes }: { bytes: number }) {
  const lines = Math.min(7, Math.max(1, Math.ceil(bytes / 25)))
  return <div role="status" aria-label="Loading this text" style={{ height: `${lines * 1.5}rem` }}><Skeleton height="100%" /></div>
}

/** The first lines of a Markdown text. `children` are the other buttons below it. */
function TextStart({ document: d, opener, children }: Shown & { children?: ReactNode }) {
  const bytes = d.byteLength ?? 0
  const large = bytes > MAX_MEMO_BYTES
  return (
    <Stack>
      {large ? (
        <>
          <Text c="dimmed">This text is too large to show here. {viewLabel(d, null)} offers it as a download.</Text>
          <Foot document={d} opener={opener} viewable={false}>{children}</Foot>
        </>
      ) : (
        <LoadedText document={d} bytes={bytes} opener={opener}>{children}</LoadedText>
      )}
    </Stack>
  )
}

function LoadedText({ document: d, bytes, opener, children }: Shown & { bytes: number; children?: ReactNode }) {
  const text = useFileText(d.id, d.contentDigest)
  const formatter = useMarkdown()
  // After an edit the text before it stays until the new one is here, so that the page does not jump.
  const last = useRef<string>(undefined)
  if (text.data !== undefined) last.current = text.data
  const known = text.data ?? (text.error ? undefined : last.current)
  const start = useMemo(() => (known === undefined ? null : startOf(known)), [known])
  const Start = formatter.data?.MarkdownStart
  const failed = (known === undefined && text.error) || (!Start && formatter.error)
  let content: ReactNode
  let viewable = !failed
  if (failed) content = <PendingState queries={[text, formatter]} what="this text" />
  else if (known === undefined || !start || !Start) {
    content = <Waiting bytes={bytes} />
  } else {
    viewable = start.start !== ''
    content = viewable ? <Start text={start.start} cut={start.cut} /> : <Text c="dimmed">{known.trim() ? 'This document has nothing that can be shown, only comments or addresses.' : 'This document is empty.'}</Text>
  }
  return (
    <>
      {content}
      <Foot document={d} opener={opener} viewable={viewable}>{children}</Foot>
    </>
  )
}

/** The first lines of any other text file, exactly as written. The viewer does not show those, so its button is the one that the top has. */
function PlainPreview({ document: d }: { document: Document }) {
  const start = useFileStart(d.id)
  const { data } = start
  let content: ReactNode
  /** Nothing but blank lines is nothing to show. */
  const empty = data && !data.cut && !data.text.trim()
  if (data) content = !empty ? <FirstLines cut={data.cut} plain><pre><code>{data.text}</code></pre></FirstLines> : <Text c="dimmed">This document is empty.</Text>
  else if (data === null) content = <Text c="dimmed">This file does not seem to hold text, so there is no preview.</Text>
  else if (start.error) content = <PendingState queries={[start]} what="this text" />
  else content = <Waiting bytes={d.byteLength ?? 0} />
  return (
    <Panel title="Preview">
      <Stack>
        {content}
        {(data ? !empty : start.isPending) && <Group justify="flex-end"><OpenDocument document={d} /></Group>}
      </Stack>
    </Panel>
  )
}

/** A larger one is not loaded until someone asks for it, because opening the page alone would take that much. */
const MAX_UNASKED_BYTES = 30_000_000
/** What a drawing takes depends on what is drawn, which its size only hints at. */
const MAX_UNASKED_DRAWING_BYTES = 2_000_000

/** Ignores the second click of a double click, which would enlarge the image in the viewer that the first one opened, or close it. */
function ignoreSecondClick() {
  const ignore = (event: MouseEvent) => event.stopPropagation()
  window.addEventListener('click', ignore, true)
  setTimeout(() => window.removeEventListener('click', ignore, true), 500)
}

function ImagePreview({ document: d, type, opener }: Shown & { type: string }) {
  const bytes = d.byteLength ?? 0
  const large = bytes > (type === 'image/svg+xml' ? MAX_UNASKED_DRAWING_BYTES : MAX_UNASKED_BYTES)
  const file = useFile(large ? null : d.id, type)
  const image = useImage(file.data, true)
  const button = useRef<HTMLButtonElement>(null)
  /** The button gets the focus back. The keyboard and screen readers have it too, so the image is no second one. */
  function press() {
    button.current?.click()
    ignoreSecondClick()
  }
  const again = <Button variant="default" onClick={() => void file.refetch()}>Try again</Button>
  let content: ReactNode
  let viewable = false
  if (bytes > MAX_IMAGE_BYTES || image === 'tooLarge') content = <Text c="dimmed">This image is too large to show here. {viewLabel(d, type)} offers it as a download.</Text>
  else if (large || image === 'onlyAsked') {
    viewable = true
    content = <Text c="dimmed">This image is large, so it is shown only when you view it.</Text>
  } else if (file.error && !file.isFetching && (file.data === undefined || image === 'unreadable')) content = <ErrorState error={file.error} what="this image" retry={() => void file.refetch()} />
  else if (image === 'unreadable' && !file.isFetching) {
    content = (
      <Stack align="flex-start" gap="xs" role="alert">
        <Text>This image could not be shown. The file may be damaged, or in a format this browser does not know.</Text>
        {again}
      </Stack>
    )
  } else {
    viewable = true
    const shown = image && typeof image === 'object' ? image : null
    content = (
      <>
        <div className={classes.image}>
          {shown ? <img src={shown.address} alt={d.title} decoding="async" data-vector={shown.vector || undefined} onClick={press} /> : <div role="status" aria-label="Loading this image" className={classes.unknown}><Skeleton height="100%" /></div>}
        </div>
        {shown?.damaged && <Text c="dimmed">This file seems to be damaged. Part of the image may be missing.</Text>}
      </>
    )
  }
  return (
    <Panel title="Preview">
      <Stack>
        {content}
        <Foot document={d} opener={opener} viewable={viewable} button={button} />
      </Stack>
    </Panel>
  )
}
