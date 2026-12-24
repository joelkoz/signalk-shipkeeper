import { beforeAll, describe, expect, it, vi } from 'vitest'

let looksAlike: (a: string, b: string) => boolean
beforeAll(async () => {
  // The router reads the address as it loads.
  const location = new URL('http://boat.local/signalk-shipkeeper/#/')
  vi.stubGlobal('window', { location, history: { state: null, replaceState() {} }, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) })
  vi.stubGlobal('location', location)
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { style: {}, dataset: {} }, body: { dataset: {} }, querySelector: () => null })
  vi.stubGlobal('history', { state: null, replaceState() {} })
  ;({ looksAlike } = await import('../src/views/documents/MarkdownText'))
})

// The formatted view of the editor writes a text in its own way. That may only
// replace the text if nobody who reads it could tell (D114).
describe('texts that look the same', () => {
  it.each([
    ['another mark for lists', '* a\n* b', '- a\n- b'],
    ['a line break in another form', 'one  \ntwo', 'one\\\ntwo'],
    ['lines that were only wrapped', 'one\ntwo', 'one two'],
    ['escaped marks', 'about ~5 < 6', 'about \\~5 \\< 6'],
    ['the width of a table', '|a|b|\n|---|---|\n|1|2|', '| a | b |\n| - | - |\n| 1 | 2 |'],
    ['line ends of Windows', '# A\r\n\r\nb\r\n', '# A\n\nb']
  ])('%s', (_, a, b) => expect(looksAlike(a, b)).toBe(true))
  it.each([
    ['a lost line break', 'one  \ntwo', 'one\ntwo'],
    ['a lost link', '[a](https://x.example)', 'a'],
    ['a link to somewhere else', '[a](https://x.example/a_b)', '[a](https://x.example/ab)'],
    ['a box that is ticked', '- [ ] a', '- [x] a'],
    ['another heading', '# a', '## a'],
    ['another picture', '![a](#/documents/1)', '![a](#/documents/2)'],
    ['a comment that shows', 'a\n\n<!-- b -->', 'a\n\n\\<!-- b -->'],
    ['words that ran together', '**a** b', '**a**b'],
    ['paragraphs that became one', 'a\n\nb', 'a b']
  ])('not %s', (_, a, b) => expect(looksAlike(a, b)).toBe(false))
})
