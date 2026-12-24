import { describe, expect, it } from 'vitest'
import { excerptOf, finder, matcher, wordsOf } from '../../src/service/search.js'
import * as webapp from '../../web/src/lib/search'

describe('searching by word (D100)', () => {
  it('takes each different word once, ignoring case and spaces', () => {
    expect(wordsOf('  Oil  oil\tFILTER ')).toEqual(['oil', 'filter'])
    expect(wordsOf(undefined)).toEqual([])
  })

  it.each([['the server', wordsOf], ['the webapp', webapp.wordsOf]])('D111: leaves out the punctuation around a word and keeps what is inside it, in %s', (_, words) => {
    for (const [search, expected] of [
      ['Kestrel 900 (pump supply)', ['kestrel', '900', 'pump', 'supply']],
      ['“Class-T” 5/16, supply) supply', ['class-t', '5/16', 'supply']],
      ["'écluse', E\u0301cluse! ¿bomba?", ['écluse', 'bomba']],
      ['port - starboard', ['port', 'starboard']],
      ['wiringDevices/3f2a. electrical.dcdc.7.current;', ['wiringdevices/3f2a', 'electrical.dcdc.7.current']],
      // Symbols are part of what they stand beside.
      ['60° +5 (#2) 50%, #', ['60°', '+5', '#2', '50%', '#']],
      // Nothing but punctuation must not find everything, as an empty search does.
      ['"', ['"']],
      [' (?) -- (?) ', ['(?)', '--']],
      ['  ', []]
    ] as const) {
      expect(words(search), search).toEqual(expected)
    }
    // From the ends inward, and not from every place in it.
    const long = '('.repeat(200_000)
    expect(words(`${long}a${long}b`)).toEqual([`a${long}b`])
  })

  it('D111: lets a list of choices keep to its limit, across its groups too', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ value: `${i}`, label: `Pump ${i}`, detail: 'Forward' }))
    const find = (options: Parameters<typeof webapp.byWords>[0]['options'], search = '', limit = 60) => webapp.byWords({ options, search, limit })
    expect(find(items, 'forward, pump')).toEqual(items)
    expect(find(items, '', 20)).toEqual(items.slice(0, 20))
    const groups = ['Port', 'Starboard', 'Aft'].map((group) => ({ group, items }))
    expect(find(groups)).toEqual([groups[0], { group: 'Starboard', items: items.slice(0, 10) }])
    expect(find(groups, '“49”')).toEqual(groups.map(({ group }) => ({ group, items: [items[49]] })))
    expect(find(groups, 'gremlin')).toEqual([])
  })

  it('needs every word, in any order and any field', () => {
    const match = matcher('zinc PORT')
    expect(match('Port Engine', 'Heat exchanger zinc')).toBe(true)
    expect(match('zinc on the port side')).toBe(true)
    expect(match('Port Engine', null, undefined)).toBe(false)
    expect(matcher(' ')(null)).toBe(true)
  })

  it('explains only the words that are out of sight', () => {
    const find = finder('port impeller')
    expect(find(['Impeller, port side'], { notes: 'port impeller' })).toEqual([])
    expect(find(['Port Engine'], { notes: 'The impeller lost a vane' })).toEqual([{ field: 'notes', text: 'The impeller lost a vane' }])
    expect(find(['Port Engine'], { notes: null })).toBeNull()
    expect(finder('')(['x'], { notes: 'y' })).toEqual([])
  })

  it('D108: looks inside a long text last, in the part that has all of the rest if there is one', () => {
    const parts = ['Zinc is gone', 'A pump leaks', 'Zinc and pump'].map((text) => ({ text, folded: text.toLowerCase() }))
    expect(finder('pump')(['Pump log'], {}, parts)).toEqual([])
    expect(finder('pump zinc')(['Log'], {}, parts)).toEqual([{ field: 'content', part: 3, text: 'Zinc and pump' }])
    expect(finder('leaks zinc')(['Log'], {}, parts)).toEqual([{ field: 'content', part: 1, text: 'Zinc is gone' }, { field: 'content', part: 2, text: 'A pump leaks' }])
    expect(finder('leaks gremlin')(['Log'], {}, parts)).toBeNull()
  })

  it('cuts the text around the words, between words', () => {
    const filler = 'lorem ipsum dolor sit amet '.repeat(10)
    const text = `${filler}the impeller lost a vane ${filler}and the zinc was gone ${filler}`
    const excerpt = excerptOf(text, ['impeller', 'zinc'])
    expect(excerpt).toMatch(/^… .*impeller.* … .*zinc.* …$/)
    expect(excerpt.length).toBeLessThan(300)
    for (const word of excerpt.split(' ')) expect(['…', ...text.split(' ')]).toContain(word)
  })

  it('takes an accent as it comes, and finds its place after letters that grow', () => {
    expect(matcher('écluse')('E\u0301cluse.pdf')).toBe(true)
    expect(matcher('e\u0301cluse')('Écluse')).toBe(true)
    expect(excerptOf(`${'İ'.repeat(150)} pump leaks`, ['pump'])).toContain('pump leaks')
    expect(excerptOf('E\u0301cluse '.repeat(30) + 'pump', ['pump'])).toMatch(/pump$/)
  })

  it('never cuts off what was found in a text without spaces', () => {
    const excerpt = excerptOf(`${'x'.repeat(200)}AB-1234${'y'.repeat(200)}`, ['ab-1234'])
    expect(excerpt).toContain('AB-1234')
    expect(excerpt.length).toBeLessThan(150)
  })
})
