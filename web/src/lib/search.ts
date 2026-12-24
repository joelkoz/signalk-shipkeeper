const fold = (text: string | null | undefined) => (text ?? '').normalize('NFC').toLocaleLowerCase()
/** Whether every word of a search occurs somewhere in these texts, in any order and ignoring case, as the server searches (D100). */
export function finds(search: string | undefined, ...texts: (string | null | undefined)[]): boolean {
  const folded = texts.map(fold)
  return fold(search).split(/\s+/).every((word) => folded.some((text) => text.includes(word)))
}

const AROUND = 50
/** The text around the first word of the search that is in none of the `shown` texts, as the server quotes it. */
export function excerptOf(search: string, text: string, ...shown: (string | null | undefined)[]): string {
  const plain = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  const word = fold(search).split(/\s+/).find((w) => w && !finds(w, ...shown)) ?? ''
  const at = Math.max(0, fold(plain).indexOf(word))
  const from = at <= AROUND ? 0 : plain.indexOf(' ', at - AROUND) + 1 || at
  const cut = plain.lastIndexOf(' ', at + word.length + AROUND)
  const to = at + word.length + AROUND >= plain.length ? plain.length : Math.max(cut, at + word.length)
  return `${from > 0 ? '… ' : ''}${plain.slice(Math.min(from, at), to)}${to < plain.length ? ' …' : ''}`
}
