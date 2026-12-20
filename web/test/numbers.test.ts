import { describe, expect, it } from 'vitest'
import { numberProblem, readNumber } from '../src/lib/numbers'
import { amountText, displayUnit, parseAmount } from '../src/lib/units'

const read = (text: string, locale: string) => {
  const r = readNumber(text, locale)
  return r.kind === 'number' ? r.text : r.kind
}
const EVERYWHERE = ['en-US', 'de-DE', 'fr-FR', 'de-CH', 'en-IN']

describe('numbers as people write them', () => {
  it.each(EVERYWHERE)('reads what is clear the same way in %s', (locale) => {
    for (const [text, value] of [
      ['920', '920'], ['0', '0'], ['007', '7'], ['.5', '0.5'], ['-12.5', '-12.5'], ['\u22123', '-3'], [' 40 ', '40'],
      ['12,5', '12.5'], ['12.5', '12.5'], ['1,2345', '1.2345'], ['1234,567', '1234.567'],
      ['0,125', '0.125'], ['0.125', '0.125'], ['-0,125', '-0.125'],
      ['1,234.5', '1234.5'], ['1.234,5', '1234.5'], ['1,234,567', '1234567'], ['1.234.567', '1234567'], ['12,34,567', '1234567'],
      ['1 234', '1234'], ["1'234.50", '1234.50'], ['1\u202f234,567', '1234.567'], ['1,234,567.125', '1234567.125']
    ] as const) expect(read(text, locale), text).toBe(value)
    for (const text of ['', '  ']) expect(read(text, locale)).toBe('blank')
    for (const text of ['12h', '1 2', '12 5', '1,23.456,7', '12,34.5', '1.2.3', '1,,2', '.', '-', '1-2', '1e3', '1,234.5.6']) expect(read(text, locale), text).toBe('invalid')
  })
  it.each([
    ['1,234', 'en-US', '1234'], ['1.234', 'en-US', '1.234'],
    ['1,234', 'de-DE', 'unclear'], ['1.234', 'de-DE', 'unclear'], ['-12,500', 'fr-FR', 'unclear'],
    // Switzerland groups with an apostrophe, so a comma there could be either.
    ['1,234', 'de-CH', 'unclear'], ['1.234', 'de-CH', '1.234']
  ])('reads %s in %s as %s', (text, locale, value) => expect(read(text, locale)).toBe(value))
  it('suggests two entries, each of which is clear', () => {
    expect(numberProblem('1,234', 'de-DE')).toBe('This can be read two ways. Enter 1234 or 1,2340.')
    expect([read('1234', 'de-DE'), read('1,2340', 'de-DE')]).toEqual(['1234', '1.2340'])
    expect([numberProblem('12h'), numberProblem(''), numberProblem('0,125')]).toEqual(['Enter a number', undefined, undefined])
  })
  it('reads its own text back', () => {
    const unit = { ...displayUnit({ kind: 'custom', unit: 'kWh' }), decimals: 3 }
    for (const amount of [1.234, 12.345, 0.125, 999.999, 1234]) expect(parseAmount(amountText(amount, unit), unit)).toBe(amount)
  })
})
