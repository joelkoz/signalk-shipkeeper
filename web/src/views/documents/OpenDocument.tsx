import { Button, Text } from '@mantine/core'
import { IconExternalLink, IconFileText, IconPhoto } from '@tabler/icons-react'
import { useState } from 'react'
import { fileUrl } from '../../api/files'
import type { Document } from '../../api/types'
import { imageType, isMarkdown, webAddress } from '../../lib/files'
import { DocumentViewer } from './DocumentViewer'
import classes from './Documents.module.css'
import { useShowsImage } from './shows-image'

/** Shows Markdown and images here, opens any other file or web address in a new tab, or says why it cannot. */
export function OpenDocument({ document, variant = 'default' }: { document: Document; variant?: string }) {
  const [viewing, setViewing] = useState(false)
  const address = webAddress(document.locator)
  const image = isMarkdown(document) ? null : imageType(document)
  const showsImage = useShowsImage(image)
  const button = (href: string, label: string) => (
    <Button variant={variant} component="a" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${document.title}, in a new tab`} rightSection={<IconExternalLink size={18} aria-hidden />}>
      {label}
    </Button>
  )
  if (document.sourceKind === 'external') return address ? button(address, 'Open link') : null
  if (document.available === false) return <Text className={classes.missing}>File missing from the server</Text>
  if (!isMarkdown(document) && !showsImage) return button(fileUrl(document.id), 'Open file')
  return (
    <>
      <Button variant={variant} onClick={() => setViewing(true)} aria-haspopup="dialog" aria-label={`View Document: ${document.title}`} rightSection={image ? <IconPhoto size={18} aria-hidden /> : <IconFileText size={18} aria-hidden />}>
        View Document
      </Button>
      <DocumentViewer document={document} image={image} opened={viewing} onClose={() => setViewing(false)} />
    </>
  )
}

/** Why an image opens elsewhere. Nothing for any other file, or where the browser can show it. */
export function NotShownHere({ file }: { file: Pick<Document, 'mediaType' | 'originalFilename'> }) {
  const image = imageType(file)
  const shows = useShowsImage(image)
  if (!image || shows !== false) return null
  const format = /tiff/.test(image) ? 'TIFF' : 'HEIC'
  return (
    <Text c="dimmed" size="sm">
      This browser cannot show {format} images here. Open file hands it to another program. Recent Apple devices can show it, and a copy saved as JPEG can be viewed on any device.
    </Text>
  )
}
