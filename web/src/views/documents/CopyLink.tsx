import { Button, Modal, Text, TextInput } from '@mantine/core'
import { IconCopy } from '@tabler/icons-react'
import { useState } from 'react'
import type { Document } from '../../api/types'
import { toast } from '../../components/toast'
import { copyText } from '../../lib/clipboard'
import { imageType, isMarkdown, markdownLink } from '../../lib/files'

/** Copies what shows or links this document in a Markdown document, so that nobody has to type its ID. */
export function CopyLink({ document: d }: { document: Document }) {
  const [failed, setFailed] = useState(false)
  const text = markdownLink(d)
  async function copy() {
    if (!(await copyText(text))) return setFailed(true)
    toast.success(imageType(d) && !isMarkdown(d) ? 'Link copied. Paste it into a Markdown document to show this image there.' : 'Link copied. Paste it into a Markdown document.')
  }
  return (
    <>
      <Button variant="default" onClick={() => void copy()} leftSection={<IconCopy size={18} aria-hidden />}>Copy link</Button>
      <Modal opened={failed} onClose={() => setFailed(false)} title="Copy this link">
        <Text mb="sm">This browser did not let ShipKeeper copy it. Copy it from here, and paste it into a Markdown document.</Text>
        <TextInput aria-label="Link" readOnly value={text} data-autofocus onFocus={(event) => event.currentTarget.select()} />
      </Modal>
    </>
  )
}
