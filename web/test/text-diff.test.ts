import { describe, expect, it } from 'vitest'
import { textDiff } from '../src/lib/text-diff'

const changes = (a: string, b: string) => textDiff(a, b).filter((p) => p.kind !== 'same').map((p) => [p.kind, p.text])
const back = (a: string, b: string, kind: string) => textDiff(a, b).filter((p) => p.kind === 'same' || p.kind === kind).map((p) => p.text).join('')

describe('what changed between two versions (D112)', () => {
  it('names the words that changed inside a paragraph, and nothing around them', () => {
    expect(changes('Idles at 600 rpm.\nWarm.\n', 'Idles at 650 rpm.\nWarm.\n')).toEqual([['removed', '600'], ['added', '650']])
    expect(changes('One\nTwo\n', 'One\nNew\nTwo\n')).toEqual([['added', 'New\n']])
    expect(changes('Same\r\ntext\r\n', 'Same\ntext\n')).toEqual([])
    expect(changes('', 'a')).toEqual([['added', 'a']])
  })
  it('shows unrelated paragraphs one after the other, and not mixed', () => {
    expect(changes('The pump leaks.\n', 'Batteries were charged on Monday in the yard.\n')).toEqual([['removed', 'The pump leaks.\n'], ['added', 'Batteries were charged on Monday in the yard.\n']])
  })
  it.each([
    ['a\nb\nc\n', 'c\nb\na\n'],
    ['x y z\n\nq\n', 'x z y\nq'],
    ['# T\n\n- a\n- b\n', '# T\n\n- a 1\n- c\n- b\n']
  ])('always adds up to both texts', (a, b) => {
    expect([back(a, b, 'removed'), back(a, b, 'added')]).toEqual([a, b])
  })
  it('takes no longer than a moment for long texts', () => {
    const lines = (word: string) => Array.from({ length: 20_000 }, (_, i) => `${word} ${i}\n`).join('')
    const started = performance.now()
    expect(changes(lines('one'), lines('two'))).toHaveLength(2)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})
