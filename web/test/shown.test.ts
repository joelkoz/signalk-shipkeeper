import { expect, it } from 'vitest'
import { looksTheSame } from '../src/lib/shown'

it('sees past revisions at any depth, and nothing else', () => {
  const review = (revision: number, title = 'Oil') => ({ taskRevision: revision, tasks: [{ taskId: 't', revision, title }] })
  expect(looksTheSame(review(1), review(2))).toBe(true)
  expect(looksTheSame(review(1), review(1, 'Belts'))).toBe(false)
  expect(looksTheSame({ a: 1, b: undefined }, { a: 1 })).toBe(true)
  expect(looksTheSame({ documentIds: ['a'] }, { documentIds: ['a', 'b'] })).toBe(false)
  expect(looksTheSame({ notes: null }, { notes: '' })).toBe(false)
})
