import { describe, expect, it } from 'vitest'
import { type LinkEntry, linkEntries, linkErrors, linkProblems, linksOf, newLink } from '../src/lib/links'
import { excerptOf } from '../src/lib/search'

const path = (target: string, label = ''): LinkEntry => ({ kind: 'signalkPath', target, label })
const resource = (target: string): LinkEntry => ({ kind: 'signalkResource', target, label: '' })

describe('links in a form (D110)', () => {
  it('leaves out rows that were never filled in, and gives back what it was given', () => {
    expect(linksOf([newLink(), path(' a.b ', ' Volts '), path(' ', ' ')])).toEqual([{ kind: 'signalkPath', target: 'a.b', label: 'Volts' }])
    const stored = [{ kind: 'signalkResource' as const, target: 'wiring/7', label: null }]
    expect(linksOf(linkEntries(stored))).toEqual(stored)
  })
  it('says what is wrong with each row', () => {
    const problems = linkProblems([path('a.b'), path('a/b'), path('vessels.self.a'), resource('wiring'), resource('wiring/a b'), path(' a.b'), path('', 'Volts'), newLink()])
    expect(problems.map((p) => p?.split(' ').slice(0, 3).join(' ') ?? null)).toEqual([null, 'Write the path', 'Write the path', 'Write the type', null, 'This is in', 'Write the path', null])
    expect(linkErrors([path('a.b')])).toEqual({})
    expect(linkErrors([path('a/b')])).toHaveProperty('links')
  })
})

describe('the words around a match', () => {
  it('quotes the word that is not in sight, between words', () => {
    const text = `${'Grease it every spring. '.repeat(6)}The breaker is behind the panel. ${'Check the oil. '.repeat(6)}`
    const quote = excerptOf('windlass BREAKER', text, 'Windlass')
    expect(quote).toMatch(/^… .*The breaker is behind the panel\..* …$/)
    expect(quote.length).toBeLessThan(130)
    for (const word of quote.split(' ')) expect(['…', ...text.split(' ')]).toContain(word)
    expect(excerptOf('breaker', 'The\nbreaker')).toBe('The breaker')
    expect(excerptOf('45', `${'x'.repeat(200)}45${'y'.repeat(200)}`)).toContain('45')
  })
})
