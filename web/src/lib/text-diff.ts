// What changed between two versions of a text.

export interface Piece {
  kind: 'same' | 'added' | 'removed'
  text: string
}
/** Beyond this many comparisons, a changed stretch is shown as replaced. Two texts of 2,000 different lines take a moment on a phone. */
const MAX_WORK = 4_000_000

/** The shortest way from one list to the other, by their longest common part. */
function compare(before: string[], after: string[]): Piece[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++
  const [a, b] = [before.slice(start, before.length - end), after.slice(start, after.length - end)]
  const pieces: Piece[] = []
  const add = (kind: Piece['kind'], text: string) => {
    const last = pieces.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) pieces.push({ kind, text })
  }
  add('same', before.slice(0, start).join(''))
  if (a.length * b.length > MAX_WORK) {
    add('removed', a.join(''))
    add('added', b.join(''))
  } else {
    const width = b.length + 1
    /** The length of the longest common part of what follows each pair of places. */
    const common = new Uint32Array((a.length + 1) * width)
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!)
      }
    }
    let [i, j] = [0, 0]
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) add('same', (j++, a[i++]!))
      else if (j === b.length || (i < a.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) add('removed', a[i++]!)
      else add('added', b[j++]!)
    }
  }
  add('same', before.slice(before.length - end).join(''))
  return pieces
}
const lines = (text: string) => text.replace(/\r\n/g, '\n').match(/[^\n]*\n|[^\n]+$/g) ?? []
const words = (text: string) => text.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []

/** By line, and by word within lines that were changed. A paragraph is one line in Markdown. */
export function textDiff(before: string, after: string): Piece[] {
  const pieces = compare(lines(before), lines(after))
  return pieces.flatMap((piece, i) => {
    const next = pieces[i + 1]
    if (piece.kind === 'removed' && next?.kind === 'added') {
      const inside = compare(words(piece.text), words(next.text))
      const same = inside.reduce((sum, p) => sum + (p.kind === 'same' ? p.text.trim().length : 0), 0)
      // Two unrelated paragraphs share a few words, and would be unreadable mixed together.
      return same * 3 >= Math.min(piece.text.length, next.text.length) ? inside : [piece, next]
    }
    if (piece.kind === 'added' && pieces[i - 1]?.kind === 'removed') return []
    return [piece]
  })
}
