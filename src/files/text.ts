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
