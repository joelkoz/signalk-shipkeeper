// The words of the panel beside a chart (D126).
import { describe, expect, it } from 'vitest'
import { activityText, byActivity, newestFirst } from '../src/lib/activity'
import { dueBriefly } from '../src/lib/due'
import { typedText } from '../src/lib/typed-text'
import { displayUnit } from '../src/lib/units'

const today = '2027-03-05'
const meter = { meter: { displayName: 'Hours', currentOffset: 0 }, unit: displayUnit({ kind: 'runtime' } as never) }
const at = (status: string, more: object = {}) => ({ status, physicalDue: 1200 * 3600, remainingUsage: null, reasons: [], ...more }) as never

describe('what matters about a due point', () => {
  const cases: [string, unknown, unknown, string | null][] = [
    ['nothing without a deadline', null, at('undated'), null],
    ['a date', { date: '2027-03-07' }, at('upcoming'), 'In 2 days'],
    ['today', { date: today }, at('due'), 'Due today'],
    ['a date that has passed', { date: '2027-03-02' }, at('overdue'), '3 days overdue'],
    ['hours', { meterId: 'm', usage: 1200 * 3600 }, at('overdue', { remainingUsage: -14 * 3600 }), '14 h overdue'],
    ['only the hours, once they have run out before the date', { date: '2027-04-04', meterId: 'm', usage: 1200 * 3600 }, at('overdue', { remainingUsage: -14 * 3600 }), '14 h overdue'],
    ['both while both are to come', { date: '2027-03-07', meterId: 'm', usage: 1200 * 3600 }, at('upcoming', { remainingUsage: 86 * 3600 }), 'In 2 days · 86 h remaining'],
    ['that it is uncertain', { meterId: 'm', usage: 1200 * 3600 }, at('uncertain'), 'Uncertain']
  ]
  it.each(cases)('says %s', (_, due, evaluation, words) => {
    expect(dueBriefly(due as never, evaluation as never, today, meter as never)).toBe(words)
  })
})

it('keeps the lines of a typed note, and leaves Markdown alone', () => {
  expect(typedText('Swapped the switch.\nRan it twice.\r\n\r\nStill slow.  \nTry again\n')).toBe('Swapped the switch.  \nRan it twice.\n\nStill slow.  \nTry again')
  expect(typedText('  One line ')).toBe('One line')
})

describe('the latest activity of an incident', () => {
  const vessel = { today, timeZone: 'UTC' }
  const text = (kind: string, on: string, when: string | null = null, status = 'open') => activityText({ status, lastActivity: { kind, on, at: when } } as never, vessel).replace(/\u202f/g, ' ')
  it('is said in a few words', () => {
    expect(text('note', today, '2027-03-05T14:14:00Z')).toMatch(/^Note today, .*14/)
    expect(text('note', '2027-03-04')).toBe('Note yesterday')
    expect(text('started', '2027-02-10')).toMatch(/^Started .*2027/)
    expect(text('task', '2027-03-04')).toBe('Work done yesterday')
    expect(text('status', '2027-03-04', null, 'closed')).toBe('Closed yesterday')
    expect(text('status', '2027-03-04', null, 'watching')).toBe('Being watched since yesterday')
    expect(activityText({ status: 'open', lastActivity: null } as never, vessel)).toBe('Date unknown')
  })
  it('puts the latest first, a moment before its day alone, and those without a date last', () => {
    const all = [['none', null], ['old', { on: '2027-01-01', at: null }], ['day', { on: today, at: null }], ['noon', { on: today, at: '2027-03-05T12:00:00Z' }], ['one', { on: today, at: '2027-03-05T13:00:00Z' }]].map(([title, lastActivity]) => ({ title, lastActivity }))
    expect([...all].sort(byActivity as never).map((i) => i.title)).toEqual(['one', 'noon', 'day', 'old', 'none'])
  })
})

describe('the notes and repairs of an incident', () => {
  const note = (id: string, notedOn: string | null) => ({ id, notedOn })
  const service = (id: string, serviceDate: string | null, recordedAt: string) => ({ id, completion: { serviceDate, recordedAt } })
  const order = (notes: object[], tasks: object[]) => newestFirst(notes as never, tasks as never).map((e) => e.key)

  it('are listed with the newest first, the work of a day above its notes, and undated ones last', () => {
    // As the server gives them: the notes from the oldest on, and the tasks in no useful order.
    const notes = [note('alarm', '2027-02-01'), note('morning', '2027-02-03'), note('evening', '2027-02-03'), note('latest', '2027-02-09'), note('undated', null), note('undated later', null)]
    const tasks = [
      service('second repair', '2027-02-03', '2027-02-05T09:00:00Z'), service('undated repair', null, '2027-02-20T09:00:00Z'), { id: 'still to do', completion: null },
      service('first repair', '2027-02-03', '2027-02-04T09:00:00Z'), service('between', '2027-02-05', '2027-02-21T09:00:00Z')
    ]
    const before = structuredClone([notes, tasks])
    const expected = ['latest', 'between', 'second repair', 'first repair', 'evening', 'morning', 'alarm', 'undated repair', 'undated later', 'undated']
    expect(order(notes, tasks)).toEqual(expected)
    expect(order(notes, [...tasks].reverse())).toEqual(expected)
    expect([notes, tasks]).toEqual(before)
  })
  it('can be none', () => expect(order([], [])).toEqual([]))
})
