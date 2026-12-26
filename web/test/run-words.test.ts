import { describe, expect, it } from 'vitest'
import { countsText, dueText, outcomeText } from '../src/views/settings/words'

const none = { createdCount: 0, reactivatedCount: 0, raisedCount: 0, reusedCount: 0, forecastCount: 0, skippedCount: 0, failedCount: 0 }

describe('what a run did, in words (D70, D125)', () => {
  it.each([
    [{}, 'No tasks are due now'],
    [{ raisedCount: 2 }, '2 tasks are raised to High'],
    [{ createdCount: 1, raisedCount: 1 }, '1 task is created now and 1 task is raised to High'],
    [{ createdCount: 3, reactivatedCount: 1, raisedCount: 2 }, '3 tasks are created now, 1 task comes back to the task list and 2 tasks are raised to High']
  ])('says what %o would change', (counts, text) => expect(dueText({ ...none, ...counts })).toBe(text))

  it('never hides that a run raised priorities', () => {
    const run = { ...none, outcome: 'succeeded' as const, reusedCount: 4 }
    expect([outcomeText(run), countsText(run)]).toEqual(['Succeeded, no new tasks', '4 already a task'])
    expect([outcomeText({ ...run, raisedCount: 2 }), countsText({ ...run, raisedCount: 2 })]).toEqual(['Succeeded', '2 raised to High · 4 already a task'])
  })
})
