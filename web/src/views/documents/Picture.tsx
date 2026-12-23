// An uploaded image inside the text of a document (D93).
import { Button } from '@mantine/core'
import { type ReactNode, type RefObject, use, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { explain } from '../../api/errors'
import { useFile, useRecords } from '../../api/queries'
import type { Document } from '../../api/types'
import { link } from '../../app/router'
import { MAX_IMAGE_BYTES, imageType, isMarkdown, rareFormat } from '../../lib/files'
import { AppLink, InLink, leadsTo, scrollerOf } from './AppLink'
import classes from './DocumentViewer.module.css'
import { useImage } from './image'
import { useShowsImage } from './shows-image'

/** Any other image stays where it is. It is never fetched, so all there is to show is its description. */
export function Picture({ alt = '', src = '' }: { alt?: string; src?: string }) {
  const page = leadsTo(src)?.page
  if (page?.name === 'document') return <Uploaded id={page.params.id} alt={alt} />
  return <span className={classes.picture}>{alt ? `Image not shown: ${alt}` : 'Image not shown'}</span>
}

/** Whether it is in view, or less than half a screen away. */
function useNear(target: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), { root: scrollerOf(target.current!), rootMargin: '50% 0px' })
    observer.observe(target.current!)
    return () => observer.disconnect()
  }, [])
  return near
}

/** Why there is no picture of a document to show, if that is known without its file. */
function whyNot(d: Document | undefined, type: string | null, shows: boolean | undefined): string | null {
  if (!d) return 'This document is no longer in ShipKeeper. It was removed, or uploaded again as a new one.'
  if (d.sourceKind === 'external') return 'This document is kept elsewhere, so there is no image to show.'
  if (d.available === false) return 'The file is missing from the server.'
  if (!type) return 'This document is not an image.'
  if (shows === false) return `This browser cannot show ${rareFormat(type)} images.`
  return (d.byteLength ?? 0) > MAX_IMAGE_BYTES ? TOO_LARGE : null
}
const TOO_LARGE = 'This image is too large to show here.'

/**
 * Loads once it is almost in view, and stops if it is passed before it has
 * arrived. The frame has its size from the start, so that nothing moves.
 */
function Uploaded({ id, alt }: { id: string; alt: string }) {
  const frame = useRef<HTMLSpanElement>(null)
  const inLink = use(InLink)
  const near = useNear(frame)
  /** What has arrived stays, so that scrolling back needs no download. */
  const [arrived, setArrived] = useState(false)
  const documents = useRecords('shipkeeperDocuments', undefined, { enabled: near || arrived })
  const found = documents.data?.find((d) => d.id === id)
  const type = found && !isMarkdown(found) ? imageType(found) : null
  const shows = useShowsImage(type)
  // A list from before an upload does not have it yet.
  const problem = documents.data && (found || !documents.isFetching) ? whyNot(found, type, shows) : null
  const file = useFile((near || arrived) && type && shows && !problem ? id : null, type ?? '')
  const image = useImage(file.data)
  useEffect(() => {
    if (file.data) setArrived(true)
  }, [file.data])
  const name = alt || found?.title || 'Image'

  const shown = image && typeof image === 'object' ? image : null
  const failed = documents.data ? file : documents
  let trouble: { why: string; retry?(): void } | null = null
  if (problem) trouble = { why: problem }
  else if (failed.error && !failed.isFetching && !shown) trouble = { why: `This image could not be loaded. ${explain(failed.error)}`, retry: () => void failed.refetch() }
  else if (image === 'tooLarge') trouble = { why: TOO_LARGE }
  else if (image === 'unreadable' && !file.isFetching) trouble = { why: 'The file may be damaged, or in a format this browser does not know.', retry: () => void file.refetch() }

  /** Someone asked for it again. Its button stays until that is settled, so that the keyboard keeps its place. */
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (asked && shown) setAsked(false)
  }, [asked, shown])
  // Passing it stops the download, and with it what was asked for.
  useEffect(() => {
    if (!near) setAsked(false)
  }, [near])
  const busy = asked && near && !trouble && !shown
  const again = !inLink && (busy || !!trouble?.retry)
  /** Whether the button has the focus. React reports no blur for a button that it removes. */
  const held = useRef(false)
  // Without this the page would have the focus, and the keys would no longer scroll the text.
  useLayoutEffect(() => {
    if (again || !held.current) return
    held.current = false
    if (document.activeElement === document.body) frame.current!.querySelector('a')?.focus({ preventScroll: true })
  }, [again])

  let content: ReactNode
  if (trouble || busy) {
    const retry = trouble?.retry
    content = (
      <span className={classes.untold}>
        <strong>{name}</strong>
        <span role={asked ? 'status' : undefined}>{trouble ? trouble.why : 'Trying again…'}</span>
        {again && <Button variant="default" aria-disabled={busy || undefined} onFocus={() => (held.current = true)} onBlur={() => (held.current = false)} onClick={() => retry && (setAsked(true), retry())}>Try again</Button>}
        {!inLink && found && <AppLink to={link('document', { id })} className={classes.opens}>Open its document</AppLink>}
      </span>
    )
  } else {
    const inside = shown ? <img src={shown.address} alt={name} decoding="async" data-vector={shown.vector || undefined} /> : <span className={classes.waiting}>{name}</span>
    content = (
      <>
        {inLink ? <span className={classes.whole}>{inside}</span> : <AppLink to={link('document', { id })} className={classes.whole}>{inside}</AppLink>}
        {shown?.damaged && <span className={classes.damaged}>This file seems to be damaged. Part of the image may be missing.</span>}
      </>
    )
  }
  return <span ref={frame} className={classes.framed} data-place data-shown={shown ? true : undefined}>{content}</span>
}
