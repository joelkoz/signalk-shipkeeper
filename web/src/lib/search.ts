const fold = (text: string | null | undefined) => (text ?? '').normalize('NFC').toLocaleLowerCase()
/** Whether every word of a search occurs somewhere in these texts, in any order and ignoring case, as the server searches (D100). */
export function finds(search: string | undefined, ...texts: (string | null | undefined)[]): boolean {
  const folded = texts.map(fold)
  return fold(search).split(/\s+/).every((word) => folded.some((text) => text.includes(word)))
}
