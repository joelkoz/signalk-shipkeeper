import { Button, Group, Slider, Text } from '@mantine/core'
import { useElementSize } from '@mantine/hooks'
import type { UseQueryResult } from '@tanstack/react-query'
import { type PointerEvent, type UIEvent, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useFile } from '../../api/queries'
import type { Document } from '../../api/types'
import { EmptyState, ErrorState, LoadingState, QueryState } from '../../components/states'
import classes from './ImageView.module.css'
import { useImage } from './image'
import { type Point, usePinch } from './pinch'

/** A mouse that moved further than this was dragging, not clicking. */
const DRAG_PX = 4

/** An uploaded image, fitted to the dialog or as large as someone makes it. */
export function ImageView({ document: d, type }: { document: Document; type: string }) {
  const file = useFile(d.id, type)
  return (
    <QueryState query={file} what="this image">
      {/* Every download starts afresh. */}
      {(blob) => <Picture key={file.dataUpdatedAt} blob={blob} alt={d.title} file={file} />}
    </QueryState>
  )
}

function Picture({ blob, alt, file }: { blob: Blob; alt: string; file: UseQueryResult<Blob, Error> }) {
  const image = useImage(blob)
  const retry = () => void file.refetch()
  const bad = image === 'unreadable' || (typeof image === 'object' && image?.damaged)

  // Only a person asks for an image again, after being told that it is damaged.
  if (!image || (bad && file.isFetching)) return <LoadingState label="Loading this image" />
  if (bad && file.error) return <ErrorState error={file.error} what="this image" retry={retry} />
  if (image === 'unreadable') {
    return (
      <div role="alert">
        <EmptyState title="Could not show this image" action={<Button variant="default" onClick={retry}>Try again</Button>}>
          The file may be damaged, or in a format this browser does not know.
        </EmptyState>
      </div>
    )
  }
  if (image === 'tooLarge') return <EmptyState title="Too large to show here">Download the original to open it.</EmptyState>
  return (
    <>
      {image.damaged && (
        <Group role="alert" gap="xs" mb="sm">
          <Text size="sm">This file seems to be damaged. Part of the image may be missing.</Text>
          <Button variant="default" onClick={retry}>Try again</Button>
        </Group>
      )}
      <Frame address={image.address} alt={alt} size={image} vector={image.vector} />
    </>
  )
}

/** The part of the image that is in the middle, as fractions of its size. */
const middleOf = (e: HTMLElement): Point => ({
  x: (e.scrollLeft + e.clientWidth / 2) / e.scrollWidth,
  y: (e.scrollTop + e.clientHeight / 2) / e.scrollHeight
})

function Frame({ address, alt, size, vector }: { address: string; alt: string; size: { width: number; height: number }; vector: boolean }) {
  const { ref: measure, width, height } = useElementSize()
  const frame = useRef<HTMLDivElement>(null)
  /** How large it was made. Null fits it to the window, and a drawing's 'full' is what Enlarge gives, whatever size the window has. */
  const [chosen, setChosen] = useState<number | 'full' | null>(null)
  const focus = useRef<Point>({ x: 0.5, y: 0.5 })
  /** The frame's size and place when the image was last put there. */
  const placed = useRef({ width: 0, height: 0, left: 0, top: 0 })
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  // An SVG without a size of its own fills the frame. Any SVG stays sharp, so it may grow to fit.
  const own = { width: size.width || width, height: size.height || height }
  const fits = Math.min(width / own.width, height / own.height, vector ? Infinity : 1) || 0
  // A photo's zoom counts its own pixels. A drawing has none, so there 1 is what fits.
  const min = vector ? 1 : fits || 1
  const full = vector ? Math.max(3, 1 / (fits || 1)) : min < 1 ? 1 : 3
  const max = vector ? full * 3 : 4
  // A window that grew may leave less room to zoom out. What was chosen counts again when it shrinks.
  const zoom = chosen === 'full' ? full : Math.min(max, Math.max(min, chosen ?? min))
  // Nothing shows until the frame has been measured.
  const scale = vector ? zoom * fits : fits && zoom
  const shown = { width: own.width * scale, height: own.height * scale }
  const moves = zoom > min && (shown.width > width || shown.height > height)
  // Each step of the slider enlarges by the same factor. Only what fits is step 0, however close full size is.
  const stepOf = (value: number) => (value > min ? Math.max(1, Math.round((100 * Math.log(value / min)) / Math.log(max / min))) : 0)
  // Low levels need the decimal, or a step would not show.
  const level = `${zoom < 0.2 ? Math.round(zoom * 1000) / 10 : Math.round(zoom * 100)}%`

  function place() {
    // A frame that is being laid out again can be empty for a moment, which says nothing about the place.
    if (!scale) return
    const e = frame.current!
    e.scrollTo(focus.current.x * e.scrollWidth - e.clientWidth / 2, focus.current.y * e.scrollHeight - e.clientHeight / 2)
    placed.current = { width: e.clientWidth, height: e.clientHeight, left: e.scrollLeft, top: e.scrollTop }
    // Near an edge something else is in the middle. A rounded pixel is not worth keeping: many steps would add up.
    const { x, y } = middleOf(e)
    if (Math.abs(x - focus.current.x) * e.scrollWidth > 1) focus.current.x = x
    if (Math.abs(y - focus.current.y) * e.scrollHeight > 1) focus.current.y = y
  }
  // It stays in the middle when a tablet is turned.
  useLayoutEffect(place, [scale, width, height])

  const zoomTo = (value: number) => setChosen(value <= min ? null : vector && value === full ? 'full' : Math.min(value, max))
  usePinch(frame, (factor, to, from) => {
    if (!scale) return
    const next = Math.min(max, Math.max(min, zoom * factor))
    const e = frame.current!
    const view = e.getBoundingClientRect()
    // The middle of what is in view, which scroll bars are not part of.
    const middle = { x: view.left + e.clientLeft + e.clientWidth / 2, y: view.top + e.clientTop + e.clientHeight / 2 }
    // From the place that was meant. The browser rounds the real one, which would add up over a pinch.
    focus.current = {
      x: focus.current.x + (from.x - middle.x - ((to.x - middle.x) * zoom) / next) / shown.width,
      y: focus.current.y + (from.y - middle.y - ((to.y - middle.y) * zoom) / next) / shown.height
    }
    // The next event starts from the new size.
    flushSync(() => zoomTo(next))
    // Two fingers can also move it without changing its size.
    place()
  })
  function onScroll({ currentTarget: e }: UIEvent<HTMLDivElement>) {
    const p = placed.current
    // The browser moved it, because the frame is changing. The effect above puts it back.
    if (e.clientWidth !== p.width || e.clientHeight !== p.height) return
    // Nor is it news where the effect put it, until someone moves it.
    if (e.scrollLeft === p.left && e.scrollTop === p.top) return
    focus.current = middleOf(e)
    placed.current = { ...p, left: e.scrollLeft, top: e.scrollTop }
  }
  const mouse = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      drag.current = null
      // A finger already scrolls.
      if (!moves || event.pointerType !== 'mouse' || event.button !== 0) return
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
  /** One press to fit it, and one to enlarge it. */
  const press = (label: string, value: number) => (
    <Button variant={zoom === value ? 'light' : 'default'} aria-pressed={zoom === value} px="sm" onClick={() => zoomTo(value)}>{label}</Button>
  )
  return (
    <div className={classes.view}>
      <div className={classes.space}>
        <div ref={measure} className={classes.size} />
        {/* Reachable by keyboard, so that the arrow keys can move the image. */}
        <div ref={frame} className={classes.frame} role="group" aria-label="Image" tabIndex={0} onScroll={onScroll} {...mouse}>
          {scale > 0 && (
            <img
              src={address} alt={alt} draggable={false} style={shown}
              data-click={moves ? 'move' : zoom < full ? 'enlarge' : 'fit'}
              onClick={(event) => {
                if (drag.current?.moved) return
                if (zoom >= full) return zoomTo(min)
                const box = event.currentTarget.getBoundingClientRect()
                focus.current = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
                zoomTo(full)
              }}
            />
          )}
        </div>
      </div>
      <div className={classes.tools}>
        <Text c="dimmed" size="sm" className={classes.pixels}>{vector ? 'Drawing' : `${size.width} × ${size.height} pixels`}</Text>
        <div className={classes.zoom}>
          <Slider
            classNames={{ root: classes.slider, trackContainer: classes.track, thumb: classes.thumb, mark: classes.mark }}
            thumbSize={24} thumbLabel="Zoom" thumbValueText={level} label={null} marks={[{ value: stepOf(full) }]}
            value={stepOf(zoom)}
            onChange={(step) => zoomTo(step === 0 ? min : step === stepOf(full) ? full : min * (max / min) ** (step / 100))}
          />
          <Text size="sm" className={classes.level}>{level}</Text>
        </div>
        <div className={classes.presses}>
          {press('Fit to window', min)}
          {press(vector || min === 1 ? 'Enlarge' : 'Full size', full)}
        </div>
      </div>
    </div>
  )
}
