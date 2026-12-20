import { Button, Text } from '@mantine/core'
import { IconExternalLink } from '@tabler/icons-react'
import { fileUrl } from '../../api/files'
import type { Document } from '../../api/types'
import { webAddress } from '../../lib/files'
import classes from './Documents.module.css'

/** Opens the file or the web address in a new tab, or says why it cannot. */
export function OpenDocument({ document, variant = 'default' }: { document: Document; variant?: string }) {
  const address = webAddress(document.locator)
  const button = (href: string, label: string) => (
    <Button variant={variant} component="a" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${document.title}, in a new tab`} rightSection={<IconExternalLink size={18} aria-hidden />}>
      {label}
    </Button>
  )
  if (document.sourceKind === 'external') return address ? button(address, 'Open link') : null
  if (document.available === false) return <Text className={classes.missing}>File missing from the server</Text>
  return button(fileUrl(document.id), 'Open file')
}
