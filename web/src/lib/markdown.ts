/** Lists and quotes may come before a fence. */
const FENCE = /[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t>]+)*(`{3,}|~{3,})([^\n]*)/y
const INDENTED = / {4}| {0,3}\t/y
const MARK = /\\[^\n]|`+|<!--|\n/g
const RUN = /`+|\n/g

/** Where the inline code that starts with `length` backticks before `from` ends. `from` if it does not, on its line. */
function codeEnd(text: string, from: number, length: number): number {
  RUN.lastIndex = from
  for (let run = RUN.exec(text); run && run[0] !== '\n'; run = RUN.exec(text)) if (run[0].length === length) return RUN.lastIndex
  return from
}

/**
 * Markdown without its HTML comments, which may span paragraphs and hold any
 * formatting. Keeps those in code, and one that never ends, so that nothing
 * meant to be read is lost. Takes time in proportion to the text, whatever is in it.
 */
export function withoutComments(text: string): string {
  const lastEnd = text.lastIndexOf('-->')
  let kept = ''
  let from = 0
  let fence = ''
  let at = 0
  let newLine = true
  while (at < lastEnd) {
    if (newLine) {
      newLine = false
      FENCE.lastIndex = INDENTED.lastIndex = at
      const [, mark = '', rest = ''] = FENCE.exec(text) ?? []
      let code = fence !== '' || INDENTED.test(text)
      if (fence) {
        if (mark.startsWith(fence) && !rest.trim()) fence = ''
      } else if (mark && !(mark[0] === '`' && rest.includes('`'))) {
        fence = mark
        code = true
      }
      if (code) {
        const end = text.indexOf('\n', at)
        if (end < 0) break
        at = end + 1
        newLine = true
        continue
      }
    }
    MARK.lastIndex = at
    const found = MARK.exec(text)
    if (!found) break
    at = MARK.lastIndex
    if (found[0] === '\n') newLine = true
    else if (found[0][0] === '`') at = codeEnd(text, at, found[0].length)
    else if (found[0] === '<!--') {
      const end = text.indexOf('-->', found.index + 2)
      if (end < 0) break
      kept += text.slice(from, found.index)
      from = at = end + 3
    }
  }
  return kept + text.slice(from)
}

/** The name that links inside a document use for a heading, in any script. */
export const headingName = (title: string) =>
  title.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replace(/ /g, '-')
