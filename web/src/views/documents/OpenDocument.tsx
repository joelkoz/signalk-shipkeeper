import { Button, Text } from '@mantine/core'
import { IconExternalLink, IconFileText } from '@tabler/icons-react'
import { useState } from 'react'
import { fileUrl } from '../../api/files'
import type { Document } from '../../api/types'
import { isMarkdown, webAddress } from '../../lib/files'
import { DocumentViewer } from './DocumentViewer'
import classes from './Documents.module.css'

/** Shows Markdown here, opens any other file or web address in a new tab, or says why it cannot. */
export function OpenDocument({ document, variant = 'default' }: { document: Document; variant?: string }) {
  const [viewing, setViewing] = useState(false)
  const address = webAddress(document.locator)
  const button = (href: string, label: string) => (
    <Button variant={variant} component="a" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${document.title}, in a new tab`} rightSection={<IconExternalLink size={18} aria-hidden />}>
      {label}
    </Button>
  )
  if (document.sourceKind === 'external') return address ? button(address, 'Open link') : null
  if (document.available === false) return <Text className={classes.missing}>File missing from the server</Text>
  if (!isMarkdown(document)) return button(fileUrl(document.id), 'Open file')
  return (
    <>
      <Button variant={variant} onClick={() => setViewing(true)} aria-haspopup="dialog" aria-label={`View Document: ${document.title}`} rightSection={<IconFileText size={18} aria-hidden />}>
        View Document
      </Button>
      <DocumentViewer document={document} opened={viewing} onClose={() => setViewing(false)} />
    </>
  )
}
