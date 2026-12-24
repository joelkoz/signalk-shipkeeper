const fold = (text: string | null | undefined) => (text ?? '').normalize('NFC').toLocaleLowerCase()
/** Whether every word of a search occurs somewhere in these texts, in any order and ignoring case, as the server searches (D100). */
export function finds(search: string | undefined, ...texts: (string | null | undefined)[]): boolean {
  const folded = texts.map(fold)
  return fold(search).split(/\s+/).every((word) => folded.some((text) => text.includes(word)))
}

const AROUND = 50
/** Words far apart each get a piece of their own, up to this many. */
const PIECES = 3
/** The text around each word of the search that is in none of the `shown` texts, as the server quotes it. */
export function excerptOf(search: string, text: string, ...shown: (string | null | undefined)[]): string {
  const plain = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  const folded = fold(plain)
  const words = fold(search).split(/\s+/).filter((word) => word && !finds(word, ...shown))
  const pieces: [from: number, to: number][] = []
  for (const [at, length] of words.map((word) => [folded.indexOf(word), word.length] as const).filter(([at]) => at >= 0).sort(([a], [b]) => a - b)) {
    // Starts and ends between words, unless that would cut off what was found.
    const space = at <= AROUND ? -1 : plain.indexOf(' ', at - AROUND)
    const from = at <= AROUND ? 0 : space >= 0 && space < at ? space + 1 : at
    const end = at + length
    const to = end + AROUND >= plain.length ? plain.length : Math.max(end, plain.lastIndexOf(' ', end + AROUND))
    const last = pieces.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else if (pieces.length < PIECES) pieces.push([from, to])
  }
  if (!pieces.length) return ''
  return `${pieces[0]![0] > 0 ? '… ' : ''}${pieces.map(([from, to]) => plain.slice(from, to)).join(' … ')}${pieces.at(-1)![1] < plain.length ? ' …' : ''}`
}
