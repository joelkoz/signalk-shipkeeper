import { describe, expect, it } from 'vitest'
import { fromLocal, toLocal } from '../src/lib/moment'
import { termsText } from '../src/lib/procedure'
import { displayUnit } from '../src/lib/units'
import { checkTerms, intervalOf, toValues } from '../src/views/schedules/terms'

const HOUR = 3600
const usage = (n: number) => ({ quantity: { kind: 'runtime' as const }, interval: n * HOUR })

describe('times aboard', () => {
  it('reads and writes the vessel’s clock, whatever the browser’s', () => {
    expect(toLocal('2026-12-20T05:30:00.000Z', 'America/New_York')).toBe('2026-12-20T00:30')
    expect(fromLocal('2026-12-20T00:30', 'America/New_York')).toBe('2026-12-20T05:30:00.000Z')
    expect(fromLocal('2026-07-01T09:15', 'Asia/Kolkata')).toBe('2026-07-01T03:45:00.000Z')
    expect(fromLocal('2026-07-01', 'UTC')).toBeNull()
  })
  it('comes back to the same time on both sides of a clock change', () => {
    for (const at of ['2026-03-08T01:59', '2026-03-08T03:01', '2026-11-01T00:30', '2026-11-01T02:30']) {
      expect(toLocal(fromLocal(at, 'America/New_York')!, 'America/New_York')).toBe(at)
    }
  })
})

describe('terms', () => {
  it('says how often in words', () => {
    expect(termsText({ title: 'x', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })).toBe('Every year')
    expect(termsText({ title: 'x', usage: usage(100), calendar: { kind: 'elapsed', interval: 12, unit: 'month' } })).toBe('Every 100 h or every 12 months, whichever comes first')
    expect(termsText({ title: 'x', calendar: { kind: 'fixedMonthly', firstDate: '2027-01-31' } })).toMatch(/^Every month on day 31, from /)
  })
  it('keeps an interval that the display rounds until someone edits it', () => {
    const original = { title: 'x', description: null, calendar: null, usage: { quantity: { kind: 'runtime' as const }, interval: 12345 } }
    const values = toValues(original)
    expect(values.usageInterval).toBe('3.4')
    expect(intervalOf(values, null, original)).toBe(12345)
    expect(intervalOf({ ...values, usageInterval: '3.5' }, null, original)).toBe(3.5 * HOUR)
  })
  it('needs an interval, and a sensible one', () => {
    const blank = { ...toValues(null), title: 'Oil' }
    expect(checkTerms(blank)).toHaveProperty('calendarKind')
    expect(checkTerms({ ...blank, usageKind: 'runtime', usageInterval: '0' })).toHaveProperty('usageInterval')
    expect(checkTerms({ ...blank, calendarKind: 'elapsed', calendarInterval: '1.5' })).toHaveProperty('calendarInterval')
    expect(checkTerms({ ...blank, calendarKind: 'fixedAnnual' })).toHaveProperty('firstDate')
    expect(checkTerms({ ...blank, usageKind: 'runtime', usageInterval: '100' })).toEqual({})
  })
})

it('shortens the server’s word for hours', () => {
  const server = { units: 's', displayUnits: { formula: 'value / 3600', inverseFormula: 'value * 3600', symbol: 'hour' } }
  expect(displayUnit({ kind: 'runtime', unit: 's' }, server).symbol).toBe('h')
})
