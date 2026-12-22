import { Button, Group, Text } from '@mantine/core'
import { useElementSize } from '@mantine/hooks'
import { IconMaximize, IconMinimize } from '@tabler/icons-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { type PointerEvent, type UIEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useFile } from '../../api/queries'
import type { Document } from '../../api/types'
import { EmptyState, ErrorState, LoadingState, QueryState } from '../../components/states'
import classes from './ImageView.module.css'

/** A browser needs four bytes for each pixel, so a small file can still exhaust a tablet. */
const MAX_PIXELS = 120_000_000
/** A mouse that moved further than this was dragging, not clicking. */
const DRAG_PX = 4
const SVG = 'image/svg+xml'

/** An uploaded image, fitted to the dialog or at full size. */
export function ImageView({ document: d, type }: { document: Document; type: string }) {
  const file = useFile(d.id, type)
  return (
    <QueryState query={file} what="this image">
      {/* Every download starts afresh. */}
      {(blob) => <Picture key={file.dataUpdatedAt} blob={blob} alt={d.title} file={file} />}
    </QueryState>
  )
}

/**
 * An address for an image element, which never runs a script. An SVG gets a
 * data address, because someone can open the image in a tab of its own. There a
 * script would run, and from a blob address it would run as ShipKeeper.
 */
function useAddress(blob: Blob): string | null {
  const [address, setAddress] = useState<string | null>(null)
  useEffect(() => {
    if (blob.type !== SVG) {
      const url = URL.createObjectURL(blob)
      setAddress(url)
      return () => URL.revokeObjectURL(url)
    }
    const reader = new FileReader()
    reader.onload = () => setAddress(reader.result as string)
    reader.readAsDataURL(blob)
    return () => reader.abort()
  }, [blob])
  return address
}

/**
 * Whether part of the image is missing or unreadable. An image element does not
 * say so: it shows what it could read, which may be nothing. Safari does not
 * say so here either.
 */
const isDamaged = (blob: Blob) =>
  createImageBitmap(blob).then(
    (bitmap) => (bitmap.close(), false),
    () => true
  )

interface Size {
  width: number
  height: number
}
function Picture({ blob, alt, file }: { blob: Blob; alt: string; file: UseQueryResult<Blob, Error> }) {
  const address = useAddress(blob)
  const [seen, setSeen] = useState<(Size & { damaged: boolean }) | 'unreadable' | null>(null)
  const vector = blob.type === SVG
  const tooLarge = ({ width, height }: Size) => !vector && width * height > MAX_PIXELS
  const retry = () => void file.refetch()
  const bad = seen === 'unreadable' || (seen !== null && seen.damaged)

  // Only a person asks for an image again, after being told that it is damaged.
  if (!address || (bad && file.isFetching)) return <LoadingState label="Loading this image" />
  if (bad && file.error) return <ErrorState error={file.error} what="this image" retry={retry} />
  if (seen === 'unreadable') {
    return (
      <div role="alert">
        <EmptyState title="Could not show this image" action={<Button variant="default" onClick={retry}>Try again</Button>}>
          The file may be damaged, or in a format this browser does not know.
        </EmptyState>
      </div>
    )
  }
  // The size is known before the browser unpacks the image, which it does only once it is shown.
  if (!seen) {
    const look = async (size: Size) => setSeen({ ...size, damaged: !vector && !tooLarge(size) && (await isDamaged(blob)) })
    return (
      <>
        <LoadingState label="Loading this image" />
        <img hidden src={address} alt="" onError={() => setSeen('unreadable')} onLoad={({ currentTarget: e }) => void look({ width: e.naturalWidth, height: e.naturalHeight })} />
      </>
    )
  }
  if (tooLarge(seen)) return <EmptyState title="Too large to show here">Download the original to open it.</EmptyState>
  return (
    <>
      {seen.damaged && (
        <Group role="alert" gap="xs" mb="sm">
          <Text size="sm">This file seems to be damaged. Part of the image may be missing.</Text>
          <Button variant="default" onClick={retry}>Try again</Button>
        </Group>
      )}
      <Frame address={address} alt={alt} size={seen} vector={vector} />
    </>
  )
}

function Frame({ address, alt, size, vector }: { address: string; alt: string; size: Size; vector: boolean }) {
  const { ref: measure, width, height } = useElementSize()
  const frame = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  /** The part of the image that is in the middle, as fractions of its size. */
  const focus = useRef({ x: 0.5, y: 0.5 })
  /** The frame's size when the image was last put in place. */
  const placed = useRef({ width: 0, height: 0 })
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  // An SVG without a size of its own fills the frame. Any SVG stays sharp, so it may grow to fit.
  const own = { width: size.width || width, height: size.height || height }
  const fits = Math.min(width / own.width, height / own.height, vector ? Infinity : 1) || 0
  const scale = full ? (vector ? Math.max(1, fits * 3) : 1) : fits
  const enlarges = vector || fits < 1
  // It stays in the middle when a tablet is turned.
  useLayoutEffect(() => {
    const e = frame.current!
    e.scrollTo(focus.current.x * e.scrollWidth - e.clientWidth / 2, focus.current.y * e.scrollHeight - e.clientHeight / 2)
    placed.current = { width: e.clientWidth, height: e.clientHeight }
  }, [full, width, height])
  // The window grew, and there is nothing left to enlarge.
  useEffect(() => {
    if (!enlarges) setFull(false)
  }, [enlarges])

  function toggle(x = 0.5, y = 0.5) {
    focus.current = { x, y }
    setFull(!full)
  }
  function onScroll({ currentTarget: e }: UIEvent<HTMLDivElement>) {
    // The browser moved it, because the frame is changing. The effect above puts it back.
    if (e.clientWidth !== placed.current.width || e.clientHeight !== placed.current.height) return
    focus.current = { x: (e.scrollLeft + e.clientWidth / 2) / e.scrollWidth, y: (e.scrollTop + e.clientHeight / 2) / e.scrollHeight }
  }
  const mouse = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      drag.current = null
      // A finger already scrolls.
      if (!full || event.pointerType !== 'mouse' || event.button !== 0) return
      const e = event.currentTarget
      drag.current = { x: event.clientX, y: event.clientY, left: e.scrollLeft, top: e.scrollTop, moved: false }
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const d = drag.current
      if (!d || event.buttons === 0) return
      const [dx, dy] = [event.clientX - d.x, event.clientY - d.y]
      if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return
      if (!d.moved) event.currentTarget.setPointerCapture(event.pointerId)
      d.moved = true
      event.currentTarget.scrollTo(d.left - dx, d.top - dy)
    }
  }
  return (
    <div className={classes.view}>
      {/* Reachable by keyboard, so that the arrow keys can move the image. */}
      <div ref={frame} className={classes.frame} data-full={full || undefined} role="group" aria-label="Image" tabIndex={0} onScroll={onScroll} {...mouse}>
        <div ref={measure} className={classes.space} />
        {scale > 0 && (
          <img
            src={address} alt={alt} draggable={false} className={enlarges ? classes.enlarges : undefined}
            style={{ width: own.width * scale, height: own.height * scale }}
            onClick={(event) => {
              if (!enlarges || drag.current?.moved) return
              const box = event.currentTarget.getBoundingClientRect()
              toggle((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height)
            }}
          />
        )}
      </div>
      <div className={classes.tools}>
        <Text c="dimmed" size="sm">{vector ? 'Drawing' : `${size.width} × ${size.height} pixels`}</Text>
        {enlarges && (
          <Button variant="default" onClick={() => toggle()} leftSection={full ? <IconMinimize size={18} aria-hidden /> : <IconMaximize size={18} aria-hidden />}>
            {full ? 'Fit to window' : vector ? 'Enlarge' : 'Full size'}
          </Button>
        )}
      </div>
    </div>
  )
}
