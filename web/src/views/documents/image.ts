// Finds out what is in an image file before it is shown.
import { useEffect, useState } from 'react'

/** A browser needs four bytes for each pixel, so a small file can still exhaust a tablet. */
const MAX_PIXELS = 120_000_000
/** What is shown without anyone asking for it stays well below that. */
const MAX_UNASKED_PIXELS = 50_000_000
const SVG = 'image/svg+xml'

/**
 * An address for an image element, which never runs a script. An SVG gets a
 * data address, because someone can open the image in a tab of its own. There a
 * script would run, and from a blob address it would run as ShipKeeper.
 */
function useAddress(blob: Blob | undefined): string | null {
  const [address, setAddress] = useState<string | null>(null)
  useEffect(() => {
    setAddress(null)
    if (!blob) return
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

export interface ImageFile {
  /** For an image element, and nothing else. */
  address: string
  width: number
  height: number
  /** A drawing, which stays sharp at any size. */
  vector: boolean
  /** Part of it is missing or unreadable. */
  damaged: boolean
}
type Found = ImageFile | 'unreadable' | 'tooLarge' | 'onlyAsked'
/** What a file turns out to be. Null until that is known, and while there is no file. With `unasked`, a large one that could still be shown is 'onlyAsked'. */
export function useImage(blob: Blob | undefined): Exclude<Found, 'onlyAsked'> | null
export function useImage(blob: Blob | undefined, unasked: true): Found | null
export function useImage(blob: Blob | undefined, unasked = false): Found | null {
  const address = useAddress(blob)
  const [seen, setSeen] = useState<{ address: string; found: Found } | null>(null)
  useEffect(() => {
    if (!address || !blob) return
    let current = true
    const tell = (found: Found) => current && setSeen({ address, found })
    const vector = blob.type === SVG
    // The size is known before the browser unpacks the image, which it does only once it is shown.
    const probe = new Image()
    probe.onerror = () => tell('unreadable')
    probe.onload = async () => {
      const { naturalWidth: width, naturalHeight: height } = probe
      if (!vector && width * height > MAX_PIXELS) return tell('tooLarge')
      if (!vector && unasked && width * height > MAX_UNASKED_PIXELS) return tell('onlyAsked')
      tell({ address, width, height, vector, damaged: !vector && (await isDamaged(blob)) })
    }
    probe.src = address
    return () => void (current = false)
  }, [address, blob, unasked])
  return seen && seen.address === address ? seen.found : null
}
