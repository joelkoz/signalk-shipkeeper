// The one way to search. Every word has to occur, in any order and in any of the
// fields searched (D100).

/**
 * Ignores case, and whether an accent is part of its letter or a character of its
 * own, as in file names from a Mac. SQLite does neither, so text is compared here.
 */
export const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase()

/** Where each character of the folded text is in the text. Folding makes a few letters longer. */
function placesIn(text: string, folded: string): (at: number) => number {
  if (folded.length === text.length) return (at) => at
  const places: number[] = []
  let at = 0
  for (const letter of text) {
    for (let i = 0; i < letter.toLocaleLowerCase().length; i++) places.push(at)
    at += letter.length
  }
  return (i) => places[i] ?? text.length
}

/** A piece of a field in which words of the search were found. */
export interface Excerpt {
  field: string
  text: string
  /** Which part of a text file, from 1. Only for the content of a document (D108). */
  part?: number
  /** For a note of an incident: what it is called, and its text (D115). */
  note?: string
  memoId?: string
}
/** A piece of a long text that is searched by itself, with its folded form kept beside it. */
export interface Part {
  text: string
  folded: string
}
type Text = string | null | undefined
/** A field that decides itself which words are in it, and what to quote for them. */
export interface Field {
  has(word: string): boolean
  quote(words: string[]): string
}
function textField(text: string): Field {
  const folded = fold(text)
  return { has: (word) => folded.includes(word), quote: (words) => excerptOf(text, words) }
}

/** Characters shown on each side of a word that was found. */
const AROUND = 60
/** Words far apart in one text each get a piece of their own, up to this many. */
const PIECES = 3

/** What can stand around a word without being part of it. In “#2” and “50%” the sign is, as symbols such as + and ° are. */
const PUNCTUATION = /[^\P{P}#%]|[`´]/u
function bare(word: string): string {
  const letters = [...word]
  let [from, to] = [0, letters.length]
  while (from < to && PUNCTUATION.test(letters[from]!)) from++
  while (to > from && PUNCTUATION.test(letters[to - 1]!)) to--
  return letters.slice(from, to).join('')
}
/**
 * Each different word of a search, folded, without the punctuation around it (D111).
 * None for an empty search, which finds everything. One of punctuation alone looks
 * for that, because it must not find everything too. web/src/lib/search.ts does the same.
 */
export function wordsOf(search: string | undefined): string[] {
  const typed = fold(search ?? '').split(/\s+/).filter(Boolean)
  const words = typed.map(bare).filter(Boolean)
  return [...new Set(words.length ? words : typed)]
}

/** The text around the first occurrence of each of these words, with … where something is left out. */
export function excerptOf(original: string, words: string[]): string {
  const text = original.normalize('NFC')
  const folded = fold(text)
  const place = placesIn(text, folded)
  const pieces: Array<[from: number, to: number]> = []
  const found = words
    .map((word) => [folded.indexOf(word), word.length] as const)
    .filter(([at]) => at >= 0)
    .map(([at, length]) => [place(at), place(at + length) - place(at)] as const)
    .sort(([a], [b]) => a - b)
  for (const [at, length] of found) {
    const last = pieces.at(-1)
    const [from, to] = [Math.max(0, at - AROUND), Math.min(text.length, at + length + AROUND)]
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else if (pieces.length < PIECES) pieces.push([from, to])
  }
  // Starts and ends between words, unless that would cut off what was found.
  const parts = pieces.map(([from, to]) => {
    const piece = text.slice(from, to)
    const start = from === 0 ? 0 : piece.slice(0, AROUND).search(/\s/) + 1
    const tail = to === text.length ? -1 : piece.slice(-AROUND).search(/\s\S*$/)
    const end = tail < 0 ? piece.length : piece.length - Math.min(AROUND, piece.length) + tail
    return piece.slice(start, end).replace(/\s+/g, ' ').trim()
  })
  if (!pieces.length) return ''
  return `${pieces[0]![0] > 0 ? '… ' : ''}${parts.join(' … ')}${pieces.at(-1)![1] < text.length ? ' …' : ''}`
}

/**
 * A search for these words. It gives null for a record that lacks any of them.
 * For one that has them all, it gives an excerpt for each word that is not in
 * the `shown` fields, which every list has in sight. A record found by something
 * else would look like a mistake without it. `content` is looked at last, for the
 * words that nothing else has, and the excerpt says in which part they are.
 */
export function finder(search: string | undefined): (shown: Text[], others?: Record<string, Text | Field>, content?: Part[]) => Excerpt[] | null {
  const words = wordsOf(search)
  if (!words.length) return () => []
  return (shown, others = {}, content = []) => {
    const inSight = shown.map((text) => fold(text ?? ''))
    const hidden = Object.entries(others).flatMap(([field, value]) => (value ? [{ field, ...(typeof value === 'string' ? textField(value) : value), words: [] as string[] }] : []))
    const rest: string[] = []
    for (const word of words) {
      if (inSight.some((text) => text.includes(word))) continue
      const place = hidden.find((h) => h.has(word))
      if (place) place.words.push(word)
      else rest.push(word)
    }
    const inside = placesOf(rest, content)
    if (!inside) return null
    return [
      ...hidden.filter((h) => h.words.length).map(({ field, quote, words }) => ({ field, text: quote(words) })),
      ...inside.map(({ part, words }) => ({ field: 'content', part: part + 1, text: excerptOf(content[part]!.text, words) }))
    ]
  }
}

/** The part that has all of these words, or else the first one with each. Null if one is in none. */
function placesOf(words: string[], content: Part[]): Array<{ part: number; words: string[] }> | null {
  if (!words.length) return []
  const together = content.findIndex(({ folded }) => words.every((word) => folded.includes(word)))
  if (together >= 0) return [{ part: together, words }]
  const places = new Map<number, string[]>()
  for (const word of words) {
    const part = content.findIndex(({ folded }) => folded.includes(word))
    if (part < 0) return null
    places.set(part, [...(places.get(part) ?? []), word])
  }
  return [...places].sort(([a], [b]) => a - b).map(([part, words]) => ({ part, words }))
}

/** Whether any field, or several together, have every word. For lists that show every field they search. */
export const matcher = (search: string | undefined) => {
  const find = finder(search)
  return (...texts: Text[]) => find(texts) !== null
}
