import type { ComboboxItem, ComboboxParsedItem, OptionsFilter } from '@mantine/core'

const fold = (text: string | null | undefined) => (text ?? '').normalize('NFC').toLocaleLowerCase()
/** What can stand around a word without being part of it. In “#2” and “50%” the sign is, as symbols such as + and ° are. */
const PUNCTUATION = /[^\P{P}#%]|[`´]/u
function bare(word: string): string {
  const letters = [...word]
  let [from, to] = [0, letters.length]
  while (from < to && PUNCTUATION.test(letters[from]!)) from++
  while (to > from && PUNCTUATION.test(letters[to - 1]!)) to--
  return letters.slice(from, to).join('')
}
/** The words of a search, without the punctuation around them, as src/service/search.ts has it (D111). One of punctuation alone looks for that. */
export function wordsOf(search: string | undefined): string[] {
  const typed = fold(search).split(/\s+/).filter(Boolean)
  const words = typed.map(bare).filter(Boolean)
  return [...new Set(words.length ? words : typed)]
}
/** Whether every word of a search occurs somewhere in these texts, in any order and ignoring case, as the server searches (D100). */
export function finds(search: string | undefined, ...texts: (string | null | undefined)[]): boolean {
  const folded = texts.map(fold)
  return wordsOf(search).every((word) => folded.some((text) => text.includes(word)))
}

const AROUND = 50
/** Words far apart each get a piece of their own, up to this many. */
const PIECES = 3
/** The text around each word of the search that is in none of the `shown` texts, as the server quotes it. */
export function excerptOf(search: string, text: string, ...shown: (string | null | undefined)[]): string {
  const plain = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  const folded = fold(plain)
  const words = wordsOf(search).filter((word) => !shown.some((text) => fold(text).includes(word)))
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

/** Finds choices in a list as every other search does (D100), by their label and what is beneath it. A filter has to keep to the limit itself. */
export const byWords: OptionsFilter = ({ options, search, limit }) => {
  const fits = (option: ComboboxItem & { detail?: string }) => finds(search, option.label, option.detail)
  let left = limit
  const take = (items: ComboboxItem[]) => {
    const taken = items.filter(fits).slice(0, left)
    left -= taken.length
    return taken
  }
  return options.flatMap((o): ComboboxParsedItem[] => {
    if (!('group' in o)) return take([o])
    const items = take(o.items)
    return items.length ? [{ ...o, items }] : []
  })
}
