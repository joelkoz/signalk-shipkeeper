// Shows a Markdown document inside the app.
import { Button, Group, Modal, Text } from '@mantine/core'
import { IconDownload } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { fileUrl } from '../../api/files'
import { useFileText } from '../../api/queries'
import type { Document } from '../../api/types'
import { useLayout } from '../../app/layout'
import { EmptyState, PendingState } from '../../components/states'
import { formatBytes } from '../../lib/files'
import classes from './DocumentViewer.module.css'

/** A page this long already takes a phone seconds to lay out. */
const MAX_SHOWN_BYTES = 1_000_000

export function DocumentViewer({ document: d, opened, onClose }: { document: Document; opened: boolean; onClose(): void }) {
  const compact = useLayout() === 'compact'
  const bytes = d.byteLength ?? 0
  return (
    <Modal opened={opened} onClose={onClose} title={d.title} size="xl" fullScreen={compact}>
      <Group justify="space-between" className={classes.about}>
        <Text c="dimmed" size="sm">{d.originalFilename} · {formatBytes(bytes)}</Text>
        <Button variant="default" component="a" href={fileUrl(d.id)} download={d.originalFilename ?? true} leftSection={<IconDownload size={18} aria-hidden />}>
          Download original
        </Button>
      </Group>
      {bytes > MAX_SHOWN_BYTES ? (
        <EmptyState title="Too large to show here">Download the original to read it.</EmptyState>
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
