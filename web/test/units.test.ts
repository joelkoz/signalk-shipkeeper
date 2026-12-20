import { describe, expect, it } from 'vitest'
import { amountText, arithmetic, displayUnit, formatAmount, parseAmount, parseDecimal } from '../src/lib/units'

const HOUR = 3600
const hours = displayUnit({ kind: 'runtime', unit: 's' })
const server = (formula: string, inverseFormula: string, symbol: string, displayFormat = '0.0') => ({
  units: 'm3', displayUnits: { formula, inverseFormula, symbol, displayFormat }
})

describe('standard units (D18)', () => {
  it.each([
    [{ kind: 'runtime', unit: 's' }, 2450 * HOUR, '2,450 h'],
    [{ kind: 'distance', unit: 'm' }, 18520, '10 nmi'],
    [{ kind: 'cycles', unit: 'count' }, 1234, '1,234 cycles'],
    [{ kind: 'volume', unit: 'm3' }, 0.25, '250 L'],
    [{ kind: 'custom', unit: 'kWh' }, 12.5, '12.5 kWh']
  ] as const)('shows %o', (quantity, stored, text) => {
    expect(formatAmount(stored, displayUnit(quantity))).toBe(text)
  })
  it('returns the stored value exactly for what was shown', () => {
    for (let h = 0; h < 5000; h += 0.1) expect(parseAmount(h.toFixed(1), hours)).toBe(Number((Number(h.toFixed(1)) * HOUR).toPrecision(12)))
    expect(parseAmount(amountText(2450 * HOUR, hours), hours)).toBe(2450 * HOUR)
  })
  it('never shows negative zero', () => expect(formatAmount(-1, hours)).toBe('0 h'))
})

describe("the server's unit preferences", () => {
  it('shows gallons and reads them back', () => {
    const gallons = displayUnit({ kind: 'volume', unit: 'm3' }, server('value * 264.172', 'value / 264.172', 'gal'))
    expect(formatAmount(1, gallons)).toBe('264.2 gal')
    expect(parseAmount('264.172', gallons)).toBeCloseTo(1, 10)
  })
  it('shortens the spelled-out hour that Signal K sends by default', () => {
    const meta = { units: 's', displayUnits: { formula: 'value * 0.0002777777777777778', inverseFormula: 'value / 0.0002777777777777778', symbol: 'hour', displayFormat: '0.0' } }
    const unit = displayUnit({ kind: 'runtime', unit: 's' }, meta)
    expect(formatAmount(920 * HOUR, unit)).toBe('920 h')
    expect(parseAmount('920', unit)).toBe(920 * HOUR)
  })
  it.each([
    ['a duration that is not a number', { units: 's', displayUnits: { formula: 'formatDurationHMS(value)', inverseFormula: 'value', symbol: 'x' } }],
    ['a formula with no inverse', { units: 's', displayUnits: { formula: 'value / 60', symbol: 'min' } }],
    ['an inverse that does not match', { units: 's', displayUnits: { formula: 'value / 60', inverseFormula: 'value', symbol: 'min' } }],
    ['another base unit', { units: 'h', displayUnits: { formula: 'value * 60', inverseFormula: 'value / 60', symbol: 'min' } }],
    ['no metadata', null]
  ])('falls back to hours for %s', (_, meta) => {
    expect(displayUnit({ kind: 'runtime', unit: 's' }, meta).symbol).toBe('h')
  })
})

describe('formulas', () => {
  it.each([['(value - 32) * 5 / 9', 212, 100], ['value * 1.8 + 32', 100, 212], ['-value + 2e1', 5, 15], ['10 - 4 - value', 1, 5]])('works out %s', (formula, value, result) => {
    expect(arithmetic(formula)!(value)).toBeCloseTo(result, 10)
  })
  it.each(['alert(1)', 'value; 1', 'value ^ 2', 'value *', '(value', 'other', ''])('refuses %s', (formula) => {
    expect(arithmetic(formula)).toBeNull()
  })
})

describe('typed numbers', () => {
  it.each([['1,234.5', 1234.5], ['1.234,5', 1234.5], ['1 234', 1234], ['12,5', 12.5], ['1,234', 1234], ['920', 920], ['.5', 0.5]])('reads %s', (text, value) => {
    expect(parseDecimal(text)).toBe(value)
  })
  it('tells blank from nonsense', () => {
    expect(parseDecimal('  ')).toBeNull()
    expect(parseDecimal('12h')).toBeNaN()
  })
})
