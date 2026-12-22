import { describe, expect, it } from 'vitest'
import { headingName, withoutComments } from '../src/lib/markdown'

describe('comments in Markdown', () => {
  it.each([
    ['a <!-- b --> c', 'a  c'],
    ['<!--\n## Old section\n\n- `old` *text*\n-->\nNow', '\nNow'],
    ['<!-- `x` --><!-- https://a.example/x -->b', 'b'],
    ['<!-->a<!--->b', 'ab'],
    ['it`s <!-- b --> here', 'it`s  here'],
    ['```\n<!-- a -->\n```\n<!-- b -->c', '```\n<!-- a -->\n```\nc'],
    ['1. > ~~~html\n<!-- a -->\n~~~~\n<!-- b -->c', '1. > ~~~html\n<!-- a -->\n~~~~\nc'],
    ['````\n```\n<!-- a -->\n````', '````\n```\n<!-- a -->\n````'],
    ['```\r\n<!-- a -->\r\n```\r\n<!-- b -->c', '```\r\n<!-- a -->\r\n```\r\nc']
  ])('hides them in %j', (text, shown) => expect(withoutComments(text)).toBe(shown))
  it.each(['Use `<!-- x -->` here', '``a ` <!-- b -->``', '\\<!-- shown -->', '    <!-- code -->', 'a <!-- never ends', '--> <!--', '```\n<!-- never closed -->', '&lt;!-- x --&gt;', ''])('leaves %j alone', (text) =>
    expect(withoutComments(text)).toBe(text)
  )
  it.each([
    ['open comments', '<!--'.repeat(250_000)],
    ['open comments before an end', `${'<!--'.repeat(250_000)}-->`],
    ['comments on one line', '<!--a-->'.repeat(125_000)],
    ['backticks', '` <!-- '.repeat(140_000) + '-->'],
    ['backticks of every length', `${Array.from({ length: 1400 }, (_, i) => '`'.repeat(i + 1)).join(' ')}<!-- a -->`],
    ['fences', '```\n'.repeat(250_000) + '-->'],
    ['list marks', `${'- '.repeat(500_000)}<!-- a -->`],
    ['spaces', `${' '.repeat(1_000_000)}<!-- a -->`]
  ])('takes no longer for a megabyte of %s', (_, text) => {
    const start = performance.now()
    withoutComments(text)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

it.each([
  ['Step by step', 'step-by-step'],
  ['Oil & filter', 'oil--filter'],
  ['Два насоса', 'два-насоса'],
  ['Zündung (V8)', 'zündung-v8']
])('names the heading %s as %s', (title, name) => expect(headingName(title)).toBe(name))
