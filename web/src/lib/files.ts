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
/** The server takes all of these for one folder: other capitals, encoded letters, doubled slashes and its `index.html`. */
function folder(path: string): string {
  let text = path
  try {
    text = decodeURIComponent(path)
  } catch {
    // Not encoded, so it is the path itself.
  }
  return text.replace(/\/+/g, '/').replace(/\/(index\.html)?$/i, '').toLowerCase()
}
/**
 * An address in this app, such as `#/tasks`, given as that or as a full address
 * that opens it. `here` is the app's own. Null for anything else, also on the same
 * server. Says nothing about whether there is such a page, or whether a document may
 * lead to it. So an address that this returns must never be used as a web address.
 */
export function ownAddress(href: string, here: string): string | null {
  if (href.startsWith('#/')) return href
  try {
    const [to, own] = [new URL(href), new URL(here)]
    return to.origin === own.origin && folder(to.pathname) === folder(own.pathname) && to.hash.startsWith('#/') ? to.hash : null
  } catch {
    return null
  }
}
/** Any mark that would format a title, or end it early. */
const MARKS = /[\\`*_[\]<>~|&]|:(?=\/\/)/g
/** A link to a document, ready to paste into Markdown. An image is shown there. */
export const markdownLink = (d: { id: string; title: string; mediaType: string | null; originalFilename: string | null }) =>
  `${imageType(d) && !isMarkdown(d) ? '!' : ''}[${d.title.replace(/\s+/g, ' ').trim().replace(MARKS, '\\$&')}](#/documents/${d.id})`
/** Well above any phone's photo. The browser holds all of it in memory. */
export const MAX_IMAGE_BYTES = 60_000_000
/** Larger Markdown stays a file, which cannot be edited (D113). It is not shown here either, because it already takes a phone seconds to lay out. */
export const MAX_MEMO_BYTES = 1024 * 1024
/** By name as well as type, because browsers often upload Markdown as plain text or without a type. */
export const isMarkdown = (file: { mediaType: string | null; originalFilename: string | null }) =>
  /^text\/(x-)?markdown$/i.test(file.mediaType ?? '') || /\.(md|markdown)$/i.test(file.originalFilename ?? '')
/**
 * Whether the server sends a file as a PDF. It goes by the stored type alone, spelled
 * exactly like this. Anything else, also a file that is only named `.pdf`, is sent in a
 * sandbox, and most of it as a download.
 */
export const isPdf = (file: { mediaType: string | null }) => file.mediaType === 'application/pdf'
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
/** The name of a format that only some browsers show. */
export const rareFormat = (type: string) => (/tiff/.test(type) ? 'TIFF' : 'HEIC')
/** Shown by some browsers only, which are mostly Apple's. */
export const isRareImage = (type: string) => /heic|heif|tiff/.test(type)
export const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)
