import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react'

export interface Point {
  x: number
  y: number
}
/** Makes what is under `from` this many times larger, and brings it under `to`. */
export type Pinch = (factor: number, to: Point, from: Point) => void

/** A notch of a mouse wheel counts for no more than this. A trackpad's steps are smaller. */
const WHEEL_STEP = 25

const between = ([a, b]: Touch[]) => ({
  x: (a!.clientX + b!.clientX) / 2,
  y: (a!.clientY + b!.clientY) / 2,
  apart: Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY)
})

/** Whether someone zoomed the page itself. The image may then fill the screen, so a pinch has to lead out again. */
const pageZoomed = () => (window.visualViewport?.scale ?? 1) > 1.01

/**
 * Pinching with two fingers or on a trackpad, instead of the browser's own zoom.
 * The listeners are not React's, because those cannot stop the browser.
 */
export function usePinch(ref: RefObject<HTMLElement | null>, onPinch: Pinch) {
  const latest = useRef(onPinch)
  useLayoutEffect(() => void (latest.current = onPinch))
  useEffect(() => {
    const e = ref.current!
    let fingers: ReturnType<typeof between> | null = null
    let scale = 1
    /** Whether Safari's gesture is for the image. That is decided once, or the image would jump when a page zoom ends halfway. */
    let gesture = false
    /** Those that touch the image. A thumb may rest beside it, and nothing here tells when that is lifted. */
    const two = (event: TouchEvent) => {
      const ours = [...event.touches].filter((touch) => e.contains(touch.target as Node))
      return ours.length === 2 ? between(ours) : null
    }
    const onTouches = (event: TouchEvent) => {
      fingers = pageZoomed() ? null : two(event)
      if (fingers && event.cancelable) event.preventDefault()
    }
    const onTouchMove = (event: TouchEvent) => {
      if (!fingers) return
      const from = fingers
      fingers = two(event)
      // Once the browser is scrolling, it cannot be stopped.
      if (!fingers || !event.cancelable) return
      event.preventDefault()
      latest.current(fingers.apart / (from.apart || 1), fingers, from)
    }
    // Chrome, Edge and Firefox report a trackpad as a wheel with the Ctrl key.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || pageZoomed()) return
      event.preventDefault()
      const at = { x: event.clientX, y: event.clientY }
      latest.current(Math.exp(-Math.max(-WHEEL_STEP, Math.min(WHEEL_STEP, event.deltaY)) / 100), at, at)
    }
    // Safari has events of its own, on a tablet in addition to the touches.
    const onGesture = (event: Event) => {
      if (event.type === 'gesturestart') gesture = !pageZoomed()
      if (!gesture) return
      event.preventDefault()
      const { scale: now, clientX: x, clientY: y } = event as Event & { scale: number; clientX: number; clientY: number }
      if (event.type === 'gesturechange' && !fingers) latest.current(now / scale, { x, y }, { x, y })
      scale = now
    }
    // The browser decides this before a touch begins.
    const onPageZoom = () => void (e.style.touchAction = pageZoomed() ? 'pan-x pan-y pinch-zoom' : '')
    onPageZoom()
    window.visualViewport?.addEventListener('resize', onPageZoom)
    const listeners = { touchstart: onTouches, touchend: onTouches, touchcancel: onTouches, touchmove: onTouchMove, wheel: onWheel, gesturestart: onGesture, gesturechange: onGesture }
    const all = Object.entries(listeners) as [string, EventListener][]
    for (const [type, listener] of all) e.addEventListener(type, listener, { passive: false })
    return () => {
      window.visualViewport?.removeEventListener('resize', onPageZoom)
      for (const [type, listener] of all) e.removeEventListener(type, listener)
    }
  }, [ref])
}
