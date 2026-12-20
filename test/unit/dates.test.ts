import { describe, expect, it } from 'vitest'
import {
  addDays,
  addInterval,
  additionalMissed,
  dateAt,
  isFixed,
  isLocalDate,
  nextFixedAfter,
  type FixedRule
} from '../../src/domain/dates.js'

const monthly = (firstDate: string): FixedRule => ({ kind: 'fixedMonthly', firstDate })
const annual = (firstDate: string): FixedRule => ({ kind: 'fixedAnnual', firstDate })

/** The first `count` scheduled dates, found by stepping from each date to the next. */
function walk(rule: FixedRule, count: number): string[] {
  const dates = [rule.firstDate]
  while (dates.length < count) dates.push(nextFixedAfter(rule, dates.at(-1)!))
  return dates
}

describe('isLocalDate', () => {
  it.each(['2026-12-20', '2027-01-01', '2027-12-31', '2028-02-29', '2000-02-29'])('accepts %s', (date) => {
    expect(isLocalDate(date)).toBe(true)
  })

  it.each([
    ['February 29 in a common year', '2027-02-29'],
    ['February 29 in a century year that is not a leap year', '2100-02-29'],
    ['February 30', '2028-02-30'],
    ['April 31', '2026-04-31'],
    ['month zero', '2026-00-10'],
    ['month thirteen', '2026-13-01'],
    ['day zero', '2026-05-00'],
    ['day thirty-two', '2026-01-32'],
    ['missing zero padding', '2026-5-1'],
    ['a two-digit year', '26-05-10'],
    ['another separator', '2026/05/10'],
    ['US order', '05-10-2026'],
    ['a timestamp', '2026-05-10T00:00:00Z'],
    ['a leading space', ' 2026-05-10'],
    ['a trailing newline', '2026-05-10\n'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined],
    ['a number', 20260510],
    ['a Date object', new Date('2026-05-10T00:00:00Z')]
  ])('rejects %s', (_name, value) => {
    expect(isLocalDate(value)).toBe(false)
  })
})

describe('addDays', () => {
  it.each([
    ['crosses a year end', '2026-12-31', 1, '2027-01-01'],
    ['includes February 29 in a leap year', '2028-02-28', 1, '2028-02-29'],
    ['passes from February 28 to March 1 in a common year', '2027-02-28', 1, '2027-03-01'],
    ['moves back for a lead time', '2027-01-10', -14, '2026-12-27'],
    ['returns the same date for zero days', '2026-05-10', 0, '2026-05-10'],
    ['counts calendar days across a daylight saving change', '2026-03-07', 2, '2026-03-09']
  ])('%s', (_name, from, days, expected) => {
    expect(addDays(from, days)).toBe(expected)
  })
})

describe('addInterval for elapsed rules (D37)', () => {
  it.each([
    ['adds days across a month end', '2026-01-30', 3, 'day', '2026-02-02'],
    ['adds weeks as seven days each', '2026-12-20', 2, 'week', '2027-01-03'],
    ['adds a month and keeps the day', '2026-05-10', 1, 'month', '2026-06-10'],
    ['adds months across a year end', '2026-11-15', 3, 'month', '2027-02-15'],
    ['adds months landing on December', '2026-10-05', 2, 'month', '2026-12-05'],
    ['adds more than twelve months', '2026-10-05', 18, 'month', '2028-04-05'],
    ['adds a year and keeps the month and day', '2026-05-10', 1, 'year', '2027-05-10'],
    ['clamps January 31 plus a month to February 28', '2027-01-31', 1, 'month', '2027-02-28'],
    ['clamps January 31 plus a month to February 29 in a leap year', '2028-01-31', 1, 'month', '2028-02-29'],
    ['clamps March 31 plus a month to April 30', '2027-03-31', 1, 'month', '2027-04-30'],
    ['restores the 31st when the target month has one', '2027-01-31', 2, 'month', '2027-03-31'],
    ['clamps February 29 plus a year to February 28', '2028-02-29', 1, 'year', '2029-02-28'],
    ['keeps February 29 plus four years', '2028-02-29', 4, 'year', '2032-02-29'],
    ['does not move February 28 to a leap day', '2027-02-28', 1, 'year', '2028-02-28']
  ] as const)('%s', (_name, from, interval, unit, expected) => {
    expect(addInterval(from, interval, unit)).toBe(expected)
  })

  it('gives twelve months and one year the same result', () => {
    expect(addInterval('2028-02-29', 12, 'month')).toBe('2029-02-28')
  })
})

describe('isFixed', () => {
  it('recognizes monthly and annual rules', () => {
    expect([isFixed(monthly('2027-01-01')), isFixed(annual('2027-01-01'))]).toEqual([true, true])
  })
  it('excludes elapsed rules and a missing rule', () => {
    expect([isFixed({ kind: 'elapsed', interval: 1, unit: 'month' }), isFixed(null)]).toEqual([false, false])
  })
})

describe('fixed monthly and annual dates (D37)', () => {
  it('returns a January 31 monthly rule to the last day of each month', () => {
    expect(walk(monthly('2027-01-31'), 6)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
      '2027-06-30'
    ])
  })

  it('uses February 29 for a January 31 rule in a leap year and then returns to the 31st', () => {
    const rule = monthly('2027-01-31')
    expect(nextFixedAfter(rule, '2028-01-31')).toBe('2028-02-29')
    expect(nextFixedAfter(rule, '2028-02-29')).toBe('2028-03-31')
  })

  it('returns a monthly rule on the 30th to the 30th after February', () => {
    expect(walk(monthly('2027-01-30'), 3)).toEqual(['2027-01-30', '2027-02-28', '2027-03-30'])
  })

  it('returns a February 29 annual rule to the leap day in each leap year', () => {
    expect(walk(annual('2028-02-29'), 6)).toEqual([
      '2028-02-29',
      '2029-02-28',
      '2030-02-28',
      '2031-02-28',
      '2032-02-29',
      '2033-02-28'
    ])
  })

  it('keeps a February 29 start on the 29th of the following months', () => {
    expect(walk(monthly('2028-02-29'), 3)).toEqual(['2028-02-29', '2028-03-29', '2028-04-29'])
  })

  it('carries a monthly rule across a year end', () => {
    expect(nextFixedAfter(monthly('2027-01-15'), '2027-12-15')).toBe('2028-01-15')
  })
})

describe('next aligned date (D37, D38)', () => {
  it('is the first date when asked about an earlier day', () => {
    expect(nextFixedAfter(monthly('2027-01-31'), '2026-06-30')).toBe('2027-01-31')
  })
  it('is strictly after a date that is itself scheduled', () => {
    expect(nextFixedAfter(monthly('2026-01-01'), '2026-04-01')).toBe('2026-05-01')
  })
  it('is the scheduled date itself on the day before', () => {
    expect(nextFixedAfter(monthly('2026-01-01'), '2026-03-31')).toBe('2026-04-01')
  })
  it('falls later in the same month when the scheduled day has not passed', () => {
    expect(nextFixedAfter(monthly('2026-01-20'), '2026-04-10')).toBe('2026-04-20')
  })
  it('falls later in the same year when the annual date has not passed', () => {
    expect(nextFixedAfter(annual('2024-05-01'), '2026-04-30')).toBe('2026-05-01')
  })
  it('moves to the next year once the annual date has passed', () => {
    expect(nextFixedAfter(annual('2024-05-01'), '2026-05-12')).toBe('2027-05-01')
  })
  it('finds the shortened February date from the day before it', () => {
    expect(nextFixedAfter(monthly('2027-01-31'), '2028-02-28')).toBe('2028-02-29')
  })
})

describe('additional missed dates (D38)', () => {
  const firstOfMonth = monthly('2026-01-01')

  it('counts three from January 1 through April 10', () => {
    expect(additionalMissed(firstOfMonth, '2026-01-01', '2026-04-10')).toBe(3)
  })
  it('excludes the due date itself', () => {
    expect(additionalMissed(firstOfMonth, '2026-01-01', '2026-01-01')).toBe(0)
  })
  it('counts none the day before the next scheduled date', () => {
    expect(additionalMissed(firstOfMonth, '2026-01-01', '2026-01-31')).toBe(0)
  })
  it('includes a date scheduled on the evaluation day', () => {
    expect(additionalMissed(firstOfMonth, '2026-01-01', '2026-02-01')).toBe(1)
  })
  it('counts none before the due date', () => {
    expect(additionalMissed(firstOfMonth, '2026-04-01', '2026-02-15')).toBe(0)
  })
  it('counts from a later due date, not from the first date of the rule', () => {
    expect(additionalMissed(firstOfMonth, '2026-03-01', '2026-06-15')).toBe(3)
  })
  it('counts shortened months on their last day', () => {
    // February 28, March 31 and April 30.
    expect(additionalMissed(monthly('2027-01-31'), '2027-01-31', '2027-04-30')).toBe(3)
  })
  it('does not count a 31st rule in April until the 30th', () => {
    expect(additionalMissed(monthly('2027-01-31'), '2027-01-31', '2027-04-29')).toBe(2)
  })
  it('counts annual dates across years', () => {
    expect(additionalMissed(annual('2024-05-01'), '2024-05-01', '2026-05-01')).toBe(2)
  })
})

describe('dateAt (D68)', () => {
  it('uses the server zone even when a browser elsewhere is on the previous day', () => {
    const instant = '2027-01-02T00:30:00Z'
    expect(dateAt(instant, 'UTC')).toBe('2027-01-02')
    expect(dateAt(instant, 'America/New_York')).toBe('2027-01-01')
  })
  it('gives the next day east of UTC', () => {
    expect(dateAt('2026-06-30T10:00:00Z', 'Pacific/Kiritimati')).toBe('2026-07-01')
  })
  it('handles a zone offset by half an hour', () => {
    expect(dateAt('2026-06-30T18:29:59Z', 'Asia/Kolkata')).toBe('2026-06-30')
    expect(dateAt('2026-06-30T18:30:00Z', 'Asia/Kolkata')).toBe('2026-07-01')
  })
  it('accepts a Date', () => {
    expect(dateAt(new Date('2028-02-29T12:00:00Z'), 'UTC')).toBe('2028-02-29')
  })

  // New York: EST is UTC-5, EDT is UTC-4. 2026 changes on March 8 and November 1.
  it.each([
    ['before midnight starting the spring change day', '2026-03-08T04:59:59Z', '2026-03-07'],
    ['at midnight starting the spring change day', '2026-03-08T05:00:00Z', '2026-03-08'],
    ['before midnight ending the spring change day', '2026-03-09T03:59:59Z', '2026-03-08'],
    ['at midnight ending the spring change day', '2026-03-09T04:00:00Z', '2026-03-09'],
    ['at midnight starting the autumn change day', '2026-11-01T04:00:00Z', '2026-11-01'],
    ['before midnight ending the autumn change day', '2026-11-02T04:59:59Z', '2026-11-01'],
    ['at midnight ending the autumn change day', '2026-11-02T05:00:00Z', '2026-11-02']
  ])('follows daylight saving in New York %s', (_name, instant, expected) => {
    expect(dateAt(instant, 'America/New_York')).toBe(expected)
  })

  it('follows southern daylight saving, where Sydney moves from UTC+10 to UTC+11 on October 4', () => {
    expect(dateAt('2026-10-03T14:00:00Z', 'Australia/Sydney')).toBe('2026-10-04')
    expect(dateAt('2026-10-04T12:59:59Z', 'Australia/Sydney')).toBe('2026-10-04')
    expect(dateAt('2026-10-04T13:00:00Z', 'Australia/Sydney')).toBe('2026-10-05')
  })
})
