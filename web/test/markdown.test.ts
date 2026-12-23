import { beforeAll, describe, expect, it, vi } from 'vitest'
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

describe('pages that a document can link to', () => {
  const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  let shownPage: typeof import('../src/app/router').shownPage
  beforeAll(async () => {
    vi.stubGlobal('window', { location: { hash: '' } })
    ;({ shownPage } = await import('../src/app/router'))
    vi.unstubAllGlobals()
  })
  it.each([
    '#/', '#/tasks', '#/tasks?status=overdue&category=repair', `#/tasks/${ID}`, `#/history/${ID}`, `#/documents/${ID}`, `#/equipment/${ID}`, `#/equipment/systems/${ID}`,
    `#/equipment/meters/${ID}`, `#/schedules/${ID}`, '#/schedules/for/vessel', `#/people/${ID}`, '#/settings/generation'
  ])('includes %s', (address) => expect(shownPage(address)?.to).toBe(address))
  it('keeps a target', () => expect(shownPage(`#/schedules/for/component:${ID}`)?.to).toBe(`#/schedules/for/component%3A${ID}`))
  it('drops what the page does not know', () => expect(shownPage(`#/tasks/${ID}?evil=https://evil.example&status=nonsense`)?.to).toBe(`#/tasks/${ID}`))
  it.each([
    '#/nowhere', '#/documents/..', '#/documents/%2e%2e', `#/documents/..%2F..%2F${ID}`, `#/documents/${ID}%2Fcontent`, `#/documents/${ID}/content`, '#/documents/https:%2F%2Fevil.example', '#/documents/%',
    `#/documents/${ID.toUpperCase()}`, '#/tasks/leak.jpg', '#//evil.example', '#/plugins/signalk-shipkeeper',
    // Forms, which a document has no business opening.
    '#/tasks/new?for=vessel', `#/tasks/${ID}/edit`, '#/equipment/new', `#/equipment/${ID}/retire`, `#/equipment/${ID}/replace`, `#/equipment/${ID}/model`, `#/schedules/${ID}/review`, `#/schedules/recommendations/${ID}/edit`, '#/history/new'
  ])('leaves out %s', (address) => expect(shownPage(address)).toBeNull())
})
