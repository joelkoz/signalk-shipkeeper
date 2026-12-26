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
  // The panel beside a chart is a page of its own in the same folder (D126).
  here = here.replace(/\/panel\.html(?=[?#]|$)/, '/')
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
const TEXT_TYPE = /^(text\/|application\/(json|xml|yaml|x-yaml|toml|csv|sql|x-sh|javascript|x-ndjson)\b|[\w.+-]+\/[\w.-]+\+(json|xml)\b)/i
const TEXT_NAME = /\.(txt|text|csv|tsv|log|json|jsonl|geojson|ya?ml|toml|xml|gpx|kml|html?|css|js|py|sh|sql|ini|cfg|conf|properties|eml|nmea)$/i
/** Media that a name like the above does not make a text, and formatted text that needs a program of its own. */
const NO_TEXT = /^((image|audio|video|font)\/|(text|application)\/(x-)?rtf\b)/i
/**
 * Whether a file is meant to be plain text, by its type or its name: Windows calls a CSV
 * an Excel file. Not for Markdown, images and PDFs. What is in it can still turn out to be
 * something else, which `textStart` finds out.
 */
export function isPlainText(file: { mediaType: string | null; originalFilename: string | null }): boolean {
  const type = file.mediaType ?? ''
  if (isMarkdown(file) || isPdf(file) || imageType(file) || NO_TEXT.test(type)) return false
  return TEXT_TYPE.test(type) || TEXT_NAME.test(file.originalFilename ?? '')
}
/** How much of a text file is read for a look at how it begins. */
export const TEXT_START_BYTES = 16_384
const utf16Of = (bytes: Uint8Array) => (bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null)
/**
 * Text in UTF-8, or in UTF-16 if it says so, or else in the encoding of old Windows
 * programs. src/files/text.ts does the same. With `cut`, the last character may be incomplete.
 */
export function decodeText(bytes: Uint8Array, cut = false): string {
  const decode = (encoding: string, fatal = false) => new TextDecoder(encoding, { fatal }).decode(bytes, { stream: cut })
  const utf16 = utf16Of(bytes)
  if (utf16) return decode(utf16)
  try {
    return decode('utf-8', true)
  } catch {
    return decode('windows-1252')
  }
}
/** How a text file begins, from its first bytes. `cut` says that these are not all of it. Null if this is no text. */
export function textStart(bytes: Uint8Array, cut: boolean): { text: string; cut: boolean } | null {
  if (!utf16Of(bytes) && bytes.includes(0)) return null
  const text = decodeText(bytes, cut)
  // Log files can have some, for colors.
  const strange = text.match(/[\u0000-\u0008\u000e-\u001a\u001c-\u001f\ufffd]/g)?.length ?? 0
  if (strange > 3 && strange > text.length * 0.03) return null
  const lines = text.replace(/\r\n?/g, '\n')
  // Seven lines hold much less, at any width.
  return { text: lines.slice(0, 4000), cut: cut || lines.length > 4000 }
}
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
