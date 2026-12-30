import { Button, Text } from '@mantine/core'
import { IconExternalLink, IconFileText, IconFileTypePdf, IconPhoto } from '@tabler/icons-react'
import { type RefObject, useLayoutEffect, useRef } from 'react'
import { fileUrl } from '../../api/files'
import type { Document } from '../../api/types'
import { read, useReading } from '../../app/router'
import { useOpenSection } from '../../components/Panel'
import { imageType, isMarkdown, isPdf, rareFormat, webAddress } from '../../lib/files'
import { DocumentViewer } from './DocumentViewer'
import classes from './Documents.module.css'
import { useShowsImage } from './shows-image'
import { showsPdf } from './shows-pdf'

/** How this browser shows a document inside the app. Without an image type, and unless it is a PDF, that is as Markdown. Null if it cannot. */
export function useViewer(document: Document): { image: string | null; pdf: boolean } | null {
  const pdf = isPdf(document)
  const image = pdf || isMarkdown(document) ? null : imageType(document)
  const showsImage = useShowsImage(image)
  if (document.sourceKind === 'external' || document.available === false) return null
  return (pdf ? showsPdf() : isMarkdown(document) || showsImage) ? { image, pdf } : null
}

/** What the button that opens the viewer is called. A Markdown text that ShipKeeper keeps is a note, also if it was uploaded (D129). */
export const viewLabel = (document: Document, image: string | null) => (image ? 'View Image' : document.sourceKind === 'memo' ? 'View Note' : 'View Document')

/**
 * Shows Markdown, images and PDFs here, opens any other file or web address in a new tab, or says why it cannot.
 * Another button on the page can open the viewer too. It names itself in `opener`, and gets the focus back.
 */
export function OpenDocument({ document, variant = 'default', opener }: { document: Document; variant?: string; opener?: RefObject<HTMLButtonElement | null> }) {
  const address = webAddress(document.locator)
  const viewer = useViewer(document)
  const button = (href: string, label: string) => (
    <Button variant={variant} component="a" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${document.title}, in a new tab`} rightSection={<IconExternalLink size={18} aria-hidden />}>
      {label}
    </Button>
  )
  if (document.sourceKind === 'external') return address ? button(address, 'Open link') : null
  if (document.available === false) return <Text className={classes.missing}>File missing from the server</Text>
  if (!viewer) return button(fileUrl(document.id), 'Open file')
  return <View key={document.id} document={document} {...viewer} variant={variant} opener={opener} />
}

function View({ document, image, pdf, variant, opener }: { document: Document; image: string | null; pdf: boolean; variant: string; opener?: RefObject<HTMLButtonElement | null> }) {
  const label = viewLabel(document, image)
  const Icon = pdf ? IconFileTypePdf : image ? IconPhoto : IconFileText
  const wanted = useReading()?.id === document.id
  // Its section too, as after Back. The focus goes to the button there once this is closed.
  useOpenSection(wanted)
  const button = useRef<HTMLButtonElement>(null)
  const opened = useRef(false)
  // The dialog would give the focus back to what had it before. That is not this
  // button if a link or Back opened the dialog along with the page.
  useLayoutEffect(() => {
    if (opened.current && !wanted) {
      const other = opener?.current
      ;(other?.isConnected ? other : button.current!).focus({ preventScroll: true })
      if (opener) opener.current = null
    }
    opened.current = wanted
  }, [wanted])
  return (
    <>
      <Button ref={button} variant={variant} onClick={() => read({ id: document.id })} aria-haspopup="dialog" aria-label={`${label}: ${document.title}`} rightSection={<Icon size={18} aria-hidden />}>
        {label}
      </Button>
      <DocumentViewer document={document} image={image} pdf={pdf} opened={wanted} onClose={() => read(undefined)} />
    </>
  )
}

/** Why an image opens elsewhere. Nothing for any other file, or where the browser can show it. */
export function NotShownHere({ file }: { file: Pick<Document, 'mediaType' | 'originalFilename'> }) {
  const image = imageType(file)
  const shows = useShowsImage(image)
  if (!image || shows !== false) return null
  return (
    <Text c="dimmed" size="sm">
      This browser cannot show {rareFormat(image)} images here. Open file hands it to another program. Recent Apple devices can show it, and a copy saved as JPEG can be viewed on any device.
    </Text>
  )
}
