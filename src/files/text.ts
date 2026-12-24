// Files that hold plain text (D104).

const TEXT_TYPE = /^(text\/|application\/(json|xml|yaml|x-yaml|toml|csv|gpx\+xml)\b|[\w.+-]+\/[\w.-]+\+(json|xml)\b)/i
const TEXT_NAME = /\.(md|markdown|txt|text|csv|tsv|log|json|ya?ml|xml|html?|ini|gpx|eml)$/i
/** Types that say nothing about the file, so its name has to. */
const VAGUE = /^(application\/octet-stream)?$/i

export function isText(mediaType: string | null, filename: string | null): boolean {
  const type = (mediaType ?? '').trim()
  return TEXT_TYPE.test(type) || (VAGUE.test(type) && TEXT_NAME.test(filename ?? ''))
}
export function isPdf(mediaType: string | null, filename: string | null): boolean {
  const type = (mediaType ?? '').trim()
  return /^application\/(x-)?pdf\b/i.test(type) || (VAGUE.test(type) && /\.pdf$/i.test(filename ?? ''))
}

/** A Markdown text up to this size is kept in the database, where it can be edited (D112). */
export const MAX_MEMO_BYTES = 1024 * 1024
/** By its type, or else its name, because browsers often upload Markdown as plain text. web/src/lib/files.ts does the same. */
export const isMarkdown = (mediaType: string | null, filename: string | null) =>
  /^text\/(x-)?markdown$/i.test((mediaType ?? '').trim()) || /\.(md|markdown)$/i.test(filename ?? '')
/** The text of these bytes, or null if writing it out again would not give exactly the same bytes. */
export function exactText(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_MEMO_BYTES || bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/** Text in UTF-8, or in UTF-16 if it says so, or else in the encoding that old Windows programs used. */
export function decodeText(bytes: Uint8Array): string {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe && 'utf-16le') || (bytes[0] === 0xfe && bytes[1] === 0xff && 'utf-16be')
  if (utf16) return new TextDecoder(utf16).decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** Cuts a long text into parts of about this many characters, at the ends of lines where there are any. */
export function splitText(text: string, size: number): string[] {
  const parts: string[] = []
  let at = 0
  while (text.length - at > size) {
    // Looked for only in this part. In a file that is one long line, a search back to its start would take seconds.
    const window = text.slice(at, at + size + 1)
    const line = at + window.lastIndexOf('\n')
    const space = at + window.lastIndexOf(' ')
    const end = line > at + size / 2 ? line + 1 : space > at + size / 2 ? space + 1 : at + size
    parts.push(text.slice(at, end))
    at = end
  }
  parts.push(text.slice(at))
  return parts
}
