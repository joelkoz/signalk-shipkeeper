import { describe, expect, it } from 'vitest'
import { dateIn, daysBetween, deadlineText, untilMidnight } from '../src/lib/dates'
import { dueLines, duePoints, usageLine } from '../src/lib/due'
import { formatMoney, parseMoney } from '../src/lib/money'
import { displayUnit } from '../src/lib/units'

const H = 3600
const unit = displayUnit({ kind: 'runtime', unit: 's' })
const meter = (offset: number) => ({ meter: { displayName: 'Port', currentOffset: offset * H }, unit })
const line = (physicalDue: number | null, remaining: number | null, offset: number, due: number) => {
  const l = usageLine(due * H, { physicalDue: physicalDue === null ? null : physicalDue * H, remainingUsage: remaining === null ? null : remaining * H }, meter(offset))
  return `${l.due} · ${l.remaining}`
}

describe('service thresholds (D67)', () => {
  it.each([
    [250, 100, 2450, 2700, 'Due at 250 h (2,700 h cumulative) · 100 h remaining'],
    [250, 100, 0, 250, 'Due at 250 h · 100 h remaining'],
    [250, 0, 2450, 2700, 'Due at 250 h (2,700 h cumulative) · Due now'],
    [250, -5, 2450, 2700, 'Due at 250 h (2,700 h cumulative) · 5 h overdue'],
    [null, -50, 2450, 2400, 'Due at 2,400 h cumulative · 50 h overdue'],
    [250, null, 0, 250, 'Due at 250 h · remaining usage unknown'],
    [250, -0.001, 0, 250, 'Due at 250 h · under 0.1 h overdue']
  ])('physical %s, remaining %s, offset %s, due %s', (physical, remaining, offset, due, text) => {
    expect(line(physical, remaining, offset, due)).toBe(text)
  })
  it('names a threshold alone, never as a negative reading', () => {
    const due = (usage: number, usageQuality: 'actual' | 'estimated') => ({ date: null, meterId: 'm', usage: usage * H, usageQuality })
    expect(duePoints(due(2700, 'estimated'), '2027-01-01', meter(2450))).toEqual([{ text: 'Due at 250 h (2,700 h cumulative)', estimated: true }])
    expect(duePoints(due(2400, 'actual'), '2027-01-01', meter(2450))).toEqual([{ text: 'Due at 2,400 h cumulative', estimated: false }])
  })
  it('shows a combined schedule as separate lines, marking only the estimated one', () => {
    const due = { date: '2027-03-01', dateQuality: 'estimated' as const, meterId: 'm', usage: 250 * H, usageQuality: 'actual' as const, dueNowAt: null }
    const evaluation = { physicalDue: 250 * H, remainingUsage: 100 * H } as never
    const lines = dueLines(due, evaluation, '2027-02-27', meter(0))
    expect(lines.map((l) => [l.remaining, l.estimated])).toEqual([['in 2 days', true], ['100 h remaining', false]])
  })
})

describe('dates', () => {
  it('compares calendar dates across daylight saving', () => expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2))
  it.each([['2027-01-10', 'due today'], ['2027-01-11', 'due tomorrow'], ['2027-01-09', '1 day overdue'], ['2028-01-10', 'in about 12 months']])('%s is %s', (date, text) => {
    expect(deadlineText(date, '2027-01-10')).toBe(text)
  })
  it("uses the vessel's date, not the browser's", () => {
    expect(dateIn('2027-01-02T00:30:00Z', 'UTC')).toBe('2027-01-02')
    expect(dateIn('2027-01-02T00:30:00Z', 'America/New_York')).toBe('2027-01-01')
    expect(untilMidnight(new Date('2027-01-01T23:59:00Z'), 'UTC')).toBe(60_000)
  })
})

describe('money', () => {
  it('keeps every digit', () => {
    expect(formatMoney('123456789012.1234', 'USD')).toContain('123,456,789,012.1234')
    expect(formatMoney('0', 'USD')).toContain('0.00')
  })
  it.each([['1,250.00', '1250.00'], ['1.250,50', '1250.50'], ['40', '40'], ['0,125', '0.125'], ['1,234', '1234'], ['12.34567', null], ['-5', null], ['', null]])('reads %s', (text, value) => {
    expect(parseMoney(text)).toBe(value)
  })
})
