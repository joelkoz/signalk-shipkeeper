import { Text } from '@mantine/core'
import { fileUrl } from '../../api/files'
import { useServedPdf } from '../../api/queries'
import type { Document } from '../../api/types'
import { QueryState } from '../../components/states'
import classes from './DocumentViewer.module.css'

/** An uploaded PDF in the browser's own viewer. Only for a document that `isPdf`, in a browser that `showsPdf`. */
export function PdfView({ document: d }: { document: Document }) {
  const served = useServedPdf(d.id)
  return (
    <QueryState query={served} what="this PDF">
      {() => (
        <>
          {/* Its own address, not a copy, so that the viewer knows the file's name. The page has more room without the list of pages. */}
          <iframe src={`${fileUrl(d.id)}#navpanes=0`} title={d.title} className={`${classes.pdf} ${classes.unprinted}`} />
          {/* The dialog cannot see the Tab key inside the viewer. This keeps the focus from leaving at its end. */}
          <span tabIndex={0} aria-hidden onFocus={(event) => event.currentTarget.closest('[role="dialog"]')!.querySelector('button')!.focus()} />
          <Text className={classes.printed}>To print this PDF, open it in a new tab.</Text>
        </>
      )}
    </QueryState>
  )
}
