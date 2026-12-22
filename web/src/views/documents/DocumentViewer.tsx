// Shows a Markdown document or an image inside the app.
import { Button, Group, Modal, Text } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { IconDownload } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { fileUrl } from '../../api/files'
import { useFileText } from '../../api/queries'
import type { Document } from '../../api/types'
import { useLayout } from '../../app/layout'
import { EmptyState, PendingState } from '../../components/states'
import { formatBytes } from '../../lib/files'
import classes from './DocumentViewer.module.css'
import { ImageView } from './ImageView'

/** A page this long already takes a phone seconds to lay out. */
const MAX_TEXT_BYTES = 1_000_000
/** Well above any phone's photo. The browser holds all of it in memory. */
const MAX_IMAGE_BYTES = 60_000_000

/** `image` is the media type of an image. Without one, the document is Markdown. */
export function DocumentViewer({ document: d, image, opened, onClose }: { document: Document; image: string | null; opened: boolean; onClose(): void }) {
  const compact = useLayout() === 'compact'
  /** A phone on its side. */
  const low = useMediaQuery('(max-height: 30em)')
  const bytes = d.byteLength ?? 0
  return (
    <Modal opened={opened} onClose={onClose} title={d.title} size={image ? '75rem' : 'xl'} fullScreen={compact || low}>
      <Group justify="space-between" className={classes.about}>
        <Text c="dimmed" size="sm">{d.originalFilename} · {formatBytes(bytes)}</Text>
        <Button variant="default" component="a" href={fileUrl(d.id)} download={d.originalFilename ?? true} leftSection={<IconDownload size={18} aria-hidden />}>
          Download original
        </Button>
      </Group>
      {bytes > (image ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES) ? (
        <EmptyState title="Too large to show here">Download the original to open it.</EmptyState>
      ) : image ? (
        <ImageView document={d} type={image} />
      ) : (
        <Content id={d.id} />
      )}
    </Modal>
  )
}

function Content({ id }: { id: string }) {
  const text = useFileText(id)
  // Loaded on first use, and as a query so that a failure offers to try again.
  const formatter = useQuery({ queryKey: ['code', 'markdown'], queryFn: async () => (await import('./MarkdownText')).MarkdownText, staleTime: Infinity })
  if (text.data === undefined || !formatter.data) return <PendingState queries={[text, formatter]} what="this document" />
  if (!text.data.trim()) return <EmptyState title="This document is empty" />
  const Formatted = formatter.data
  return <Formatted text={text.data} />
}
