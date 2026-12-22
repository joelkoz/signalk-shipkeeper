/** "1.2 MB", in the units phones and computers show for files. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`
  const units = ['kB', 'MB', 'GB']
  let value = bytes / 1000
  let i = 0
  for (; value >= 999.5 && i < units.length - 1; i++) value /= 1000
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${units[i]}`
}
/** An address a browser may open. Anything else, such as a shelf or a file path, is shown as text. */
export function webAddress(locator: string | null): string | null {
  try {
    const url = new URL(locator ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
/** Where a link inside a document may lead. One relative to the file has nowhere to go. */
export const linkAddress = (href: string): string | null => webAddress(href) ?? (/^(mailto|tel):/i.test(href) ? href : null)
/** By name as well as type, because browsers often upload Markdown as plain text or without a type. */
export const isMarkdown = (file: { mediaType: string | null; originalFilename: string | null }) =>
  /^text\/(x-)?markdown$/i.test(file.mediaType ?? '') || /\.(md|markdown)$/i.test(file.originalFilename ?? '')
const IMAGE_NAMES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff'
}
const IMAGE_TYPES = new Set(Object.values(IMAGE_NAMES))
/** Other spellings that browsers and programs use. */
const IMAGE_ALIASES: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-png': 'image/png', 'image/x-ms-bmp': 'image/bmp' }
/** The media type of an image, from the type stored with it or else its name. Null for anything else. Always one of those above, never what a file claims. */
export function imageType(file: { mediaType: string | null; originalFilename: string | null }): string | null {
  const stored = (file.mediaType ?? '').toLowerCase()
  const type = IMAGE_ALIASES[stored] ?? stored
  if (IMAGE_TYPES.has(type)) return type
  const extension = /\.([a-z]+)$/i.exec(file.originalFilename ?? '')?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(IMAGE_NAMES, extension) ? IMAGE_NAMES[extension]! : null
}
/** Shown by some browsers only, which are mostly Apple's. */
export const isRareImage = (type: string) => /heic|heif|tiff/.test(type)
export const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)
