// Shows a Markdown document, an image or a PDF inside the app.
import { Button, Group, Modal, Text } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { IconChevronLeft, IconDownload, IconExternalLink } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { fileUrl } from '../../api/files'
import { useFileText } from '../../api/queries'
import type { Document } from '../../api/types'
import { useLayout } from '../../app/layout'
import { back, link, useReading } from '../../app/router'
import { EmptyState, PendingState } from '../../components/states'
import { MAX_IMAGE_BYTES, formatBytes } from '../../lib/files'
import classes from './DocumentViewer.module.css'
import { ImageView } from './ImageView'
import { PdfView } from './PdfView'

/** A page this long already takes a phone seconds to lay out. */
const MAX_TEXT_BYTES = 1_000_000

/** `image` is the media type of an image. Without one, and unless it is a PDF, the document is Markdown. Whatever opened it takes the focus back. */
export function DocumentViewer({ document: d, image, pdf, opened, onClose }: { document: Document; image: string | null; pdf: boolean; opened: boolean; onClose(): void }) {
  const compact = useLayout() === 'compact'
  /** A phone on its side. */
  const low = useMediaQuery('(max-height: 30em)')
  const bytes = d.byteLength ?? 0
  const reading = useReading()
  // Kept while the dialog closes.
  const from = useRef<string>(undefined)
  if (reading) from.current = reading.from
  // For printing, which leaves out the page beneath.
  useEffect(() => {
    if (!opened) return
    document.body.dataset.viewing = ''
    return () => void delete document.body.dataset.viewing
  }, [opened])
  /** Both buttons fit beside each other on a phone. */
  const narrow = pdf && compact ? 'xs' : undefined
  const top = (
    <>
      {from.current !== undefined && (
        <Button variant="subtle" className={`${classes.back} ${classes.unprinted}`} onClick={() => back(link('documents'))} leftSection={<IconChevronLeft size={18} aria-hidden />}>
          Back to {from.current}
        </Button>
      )}
      <Group justify="space-between" className={classes.about}>
        <Text c="dimmed" size="sm">{d.originalFilename} · {formatBytes(bytes)}</Text>
        <Group gap="xs" className={classes.unprinted}>
          {pdf && (
            <Button variant="default" px={narrow} component="a" href={fileUrl(d.id)} target="_blank" rel="noopener noreferrer" leftSection={<IconExternalLink size={18} aria-hidden />}>
              Open in new tab
            </Button>
          )}
          <Button variant="default" px={narrow} component="a" href={fileUrl(d.id)} download={d.originalFilename ?? true} leftSection={<IconDownload size={18} aria-hidden />}>
            Download original
          </Button>
        </Group>
      </Group>
    </>
  )
  return (
    // Mantine's dialogs stop the browser from zooming the page, which someone may need to read a document.
    <Modal opened={opened} onClose={onClose} title={d.title} size={image || pdf ? '75rem' : 'xl'} fullScreen={compact || low} returnFocus={false} removeScrollProps={{ allowPinchZoom: true }} classNames={{ inner: classes.sheet, content: `${classes.sheet} ${pdf ? classes.tall : ''}`, body: pdf ? classes.fills : undefined, overlay: classes.unprinted, close: classes.unprinted }}>
      {pdf ? <div className={classes.bar}>{top}</div> : top}
      {pdf ? (
        <PdfView document={d} />
      ) : bytes > (image ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES) ? (
        <EmptyState title="Too large to show here">Download the original to open it.</EmptyState>
      ) : image ? (
        <ImageView document={d} type={image} />
      ) : (
        <Content document={d} />
      )}
    </Modal>
  )
}

function Content({ document: d }: { document: Document }) {
  const text = useFileText(d.id)
  // Loaded on first use, and as a query so that a failure offers to try again.
  const formatter = useQuery({ queryKey: ['code', 'markdown'], queryFn: async () => (await import('./MarkdownText')).MarkdownText, staleTime: Infinity })
  if (text.data === undefined || !formatter.data) return <PendingState queries={[text, formatter]} what="this document" />
  if (!text.data.trim()) return <EmptyState title="This document is empty" />
  const Formatted = formatter.data
  return <Formatted text={text.data} document={d} />
}
