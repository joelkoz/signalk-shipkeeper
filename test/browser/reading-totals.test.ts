// What a service reading counts for: the total on screen is the one that is stored (D66).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { choose, settles } from './helpers.js'
import type { Locator, Page } from './playwright.js'

let app: App
beforeAll(async () => {
  app = await startApp()
})
afterAll(() => app?.close())

const now = () => new Date().toISOString()
const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()
const read = (type: string, id: string) => app.api.read(`shipkeeper${type}`, id)
const revision = async (type: string, id: string) => (await read(type, id)).revision as number
const enter = (meterId: string, hours: number, observedAt = now()) => app.api.ok('recordReading', { meterId, physicalReading: hours * HOUR, observedAt })
const adjust = async (meterId: string, hours: number) =>
  app.api.ok('adjustMeterOffset', { meterId, expectedRevision: await revision('Meters', meterId), offset: hours * HOUR, reason: 'Old gauge' })
/** A 100 h job on a new meter, due now. */
async function metered(title: string, ...readings: number[]) {
  const meterId = await app.api.create('shipkeeperMeters', { displayName: `${title} hours`, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  for (const [i, hours] of readings.entries()) await enter(meterId, hours, ago(readings.length - i))
  const definitionId = await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, meterId, ownProcedure: { title, usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  await app.api.ok('setScheduleBaseline', { definitionId, expectedRevision: await revision('Definitions', definitionId), choice: 'dueNow' })
  const { task } = await app.api.ok('createNextOccurrence', { definitionId })
  return { meterId, definitionId, taskId: task.id as string }
}
const complete = async (taskId: string) => {
  const page = await app.open(`#/tasks/${taskId}`)
  await page.getByRole('button', { name: 'Complete', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Complete task' })
  const confirm = dialog.getByRole('button', { name: 'Confirm completion' })
  await confirm.waitFor()
  return { page, dialog, confirm }
}
const reading = (scope: Page | Locator) => scope.getByRole('textbox', { name: 'Meter reading' })
const total = (scope: Page | Locator) => scope.getByRole('status').filter({ hasText: 'Cumulative usage' })
const stored = async (taskId: string) => {
  const { physicalReading, cumulativeReading } = (await read('Tasks', taskId)).completion.reading
  return [physicalReading, cumulativeReading].map((v) => v && v / HOUR)
}

describe('completing while the meter is adjusted elsewhere', () => {
  it.each([['typed', '610', [610, 710]], ['suggested', null, [600, 700]]] as const)('asks about the offset, then stores the total on screen for a %s reading', async (kind, text, expected) => {
    const { meterId, taskId, definitionId } = await metered(`Change the ${kind} filter`, 600)
    const { page, dialog, confirm } = await complete(taskId)
    if (text) await reading(dialog).fill(text)
    const [physical, cumulative] = expected
    await total(dialog).getByText(`${physical} h`).waitFor()
    await adjust(meterId, 100)
    await dialog.getByRole('alert').getByText('Its offset is now 100 h.').waitFor()
    // Nothing moves until the person has agreed.
    await total(dialog).getByText(`${physical} h`).waitFor()
    expect(await confirm.isDisabled()).toBe(true)
    await dialog.getByRole('button', { name: 'Use the current details' }).click()
    await total(dialog).getByText(`${cumulative} h`).waitFor()
    expect(await reading(dialog).inputValue()).toBe(String(physical))
    await confirm.click()
    await page.getByText('Service recorded.').waitFor()
    expect(await stored(taskId)).toEqual(expected)
    expect((await read('Meters', meterId)).cumulativeReading).toBe(cumulative * HOUR)
    expect((await app.api.ok('getForecast', { definitionId })).due.usage).toBe((cumulative + 100) * HOUR)
    await page.context().close()
  })

  /** Presses Confirm, and adjusts the meter before the server hears of it. The page learns of it only from the answer. */
  const adjustUnderway = async (page: Page, confirm: Locator, meterId: string) => {
    let first = true
    await page.route('**/complete', async (route) => {
      if (first) await adjust(meterId, 100)
      first = false
      await route.continue()
    })
    await confirm.click()
  }

  it.each([
    ['typed', '610', /The offset of this meter has changed since. Check the total before you save./, [610, 710]],
    ['suggested', null, /The offset of this meter has changed. Check the total before you save./, [600, 700]]
  ] as const)('is refused by the server if the offset changes on the way, and asks with both totals, for a %s reading', async (kind, text, message, [physical, cumulative]) => {
    const { meterId, taskId } = await metered(`Change the ${kind} coolant`, 600)
    const { page, dialog, confirm } = await complete(taskId)
    if (text) await reading(dialog).fill(text)
    await adjustUnderway(page, confirm, meterId)
    await dialog.getByRole('alert').filter({ hasText: 'Not saved' }).getByText(message).waitFor()
    const notice = dialog.getByRole('alert').filter({ hasText: 'Something changed while this was open' })
    await notice.getByText(`Total usage for this service goes from ${physical} h to ${cumulative} h.`).waitFor()
    expect((await read('Tasks', taskId)).state).toBe('pending')
    expect(await confirm.isDisabled()).toBe(true)
    await notice.getByRole('button', { name: 'Use the current details' }).click()
    await total(dialog).getByText(`${cumulative} h`).waitFor()
    await confirm.click()
    await page.getByText('Service recorded.').waitFor()
    expect(await stored(taskId)).toEqual([physical, cumulative])
    await page.context().close()
  })
})

describe('completing while the counter is replaced elsewhere', () => {
  const replace = async (meterId: string, final: number, kind = 'replacement') =>
    app.api.ok('confirmMeterReset', { meterId, expectedRevision: await revision('Meters', meterId), kind, effectiveAt: now(), reason: 'New gauge', finalCumulative: final * HOUR, initialPhysical: 0 })
  const start = async (title: string, typed: string | null, kind?: string) => {
    const work = await metered(title, 930)
    const open = await complete(work.taskId)
    if (typed) await reading(open.dialog).fill(typed)
    await replace(work.meterId, 940, kind)
    const notice = open.dialog.getByRole('alert').filter({ hasText: 'Something changed while this was open' })
    await notice.getByText(kind === 'reset' ? 'The counter was reset.' : 'The counter was replaced.').waitFor()
    return { ...work, ...open, notice, go: () => notice.getByRole('button', { name: 'Use the current details' }).click() }
  }

  it('keeps a typed number on the old counter, with its total', async () => {
    const { page, dialog, confirm, notice, go, taskId, meterId, definitionId } = await start('Change the raw water pump', '935')
    await notice.getByText(/The number you typed stays with the old counter and its total/).waitFor()
    expect(await notice.getByText(/Total usage for this service goes/).count()).toBe(0)
    await go()
    await dialog.getByText(/This number is from the counter in use before it was replaced/).waitFor()
    await total(dialog).getByText('935 h').waitFor()
    expect(await dialog.getByRole('checkbox', { name: 'Update current meter reading' }).isDisabled()).toBe(true)
    await confirm.click()
    await page.getByText('Service recorded.').waitFor()
    expect(await stored(taskId)).toEqual([935, 935])
    expect((await app.api.ok('getForecast', { definitionId })).due.usage).toBe(1035 * HOUR)
    expect(await read('Meters', meterId)).toMatchObject({ physicalReading: 0, cumulativeReading: 940 * HOUR, reviewPending: false })
    await page.context().close()
  })

  it('counts a number typed after that on the new counter', async () => {
    const { page, dialog, confirm, go, taskId, meterId } = await start('Change the exhaust elbow', '935')
    // Typed before going on, but with the notice in view.
    await reading(dialog).fill('2')
    await go()
    await total(dialog).getByText('942 h').waitFor()
    await confirm.click()
    await page.getByText('Service recorded.').waitFor()
    expect(await stored(taskId)).toEqual([2, 942])
    expect(await read('Meters', meterId)).toMatchObject({ physicalReading: 2 * HOUR, cumulativeReading: 942 * HOUR })
    await page.context().close()
  })

  it.each(['replacement', 'reset'])('renews a suggestion from the new counter, and stores what it shows, after a %s', async (kind) => {
    const { page, dialog, confirm, notice, go, taskId } = await start(`Change the fan belt after a ${kind}`, null, kind)
    await notice.getByText('Total usage for this service goes from 930 h to 940 h.').waitFor()
    await go()
    expect(await reading(dialog).inputValue()).toBe('0')
    await total(dialog).getByText('940 h').waitFor()
    await confirm.click()
    await page.getByText('Service recorded.').waitFor()
    expect(await stored(taskId)).toEqual([0, 940])
    await page.context().close()
  })
})

it('records the suggested number as an estimate on the day the meter was adjusted', async () => {
  const { meterId, taskId } = await metered('Clean the injectors', 600)
  await adjust(meterId, 100)
  const { page, dialog, confirm } = await complete(taskId)
  expect(await reading(dialog).inputValue()).toBe('600')
  await choose(page, 'How well the reading is known', 'Estimate')
  await total(dialog).getByText('700 h').waitFor()
  await confirm.click()
  await page.getByText('Service recorded.').waitFor()
  expect((await read('Tasks', taskId)).completion.reading.quality).toBe('estimated')
  expect(await stored(taskId)).toEqual([600, 700])
  await page.context().close()
})

it.each([['1005', /The meter has readings waiting for review, so it keeps its value/], ['990', /The reading is lower than the last one/]])('says truthfully why a reading of %s h did not become current', async (text, message) => {
  const { meterId, taskId } = await metered(`Check the belts at ${text}`, 1000)
  const { page, dialog, confirm } = await complete(taskId)
  if (text === '1005') await enter(meterId, 49)
  await reading(dialog).fill(text)
  await confirm.click()
  await page.getByText(message).waitFor()
  expect(await read('Meters', meterId)).toMatchObject({ physicalReading: 1000 * HOUR, reviewPending: true })
  await page.context().close()
})

describe('a service whose reading counts toward no total', () => {
  const completed = async (title: string, hours: number) => {
    const work = await metered(title, 500)
    await app.api.ok('completeTask', {
      taskId: work.taskId, expectedRevision: await revision('Tasks', work.taskId),
      completion: { serviceDate: app.api.day(), dateQuality: 'actual', updateCurrentMeter: true, reading: { meterId: work.meterId, quality: 'actual', physicalReading: hours * HOUR, observedAt: now() } }
    })
    return work
  }
  const correct = async (taskId: string) => {
    const page = await app.open(`#/history/${taskId}`)
    await page.getByRole('button', { name: 'Correct details' }).click()
    await reading(page).waitFor()
    return page
  }

  it('can be counted again if its number was right, and a save that changes nothing says so', async () => {
    const { meterId, taskId, definitionId } = await completed('Change the oil', 600)
    const { revision: expectedRevision, currentObservationId } = await read('Meters', meterId)
    await app.api.ok('dismissHeldReadings', { meterId, expectedRevision, discard: 'lastAccepted', observationId: currentObservationId })
    expect(await stored(taskId)).toEqual([600, null])
    const page = await correct(taskId)
    const same = page.getByText('These details are the same as before.')
    const save = page.getByRole('button', { name: 'Save corrections' })
    await total(page).getByText('—').waitFor()
    await save.click()
    await same.waitFor()
    expect(await reading(page).inputValue()).toBe('600')
    await page.getByRole('checkbox', { name: 'Count this reading' }).check()
    await settles(() => same.count()).toBe(0)
    await total(page).getByText('600 h').waitFor()
    await save.click()
    await page.getByText('Service corrected.').waitFor()
    expect(await stored(taskId)).toEqual([600, 600])
    expect((await app.api.ok('getForecast', { definitionId })).due.usage).toBe(700 * HOUR)
    // The meter keeps the owner's decision.
    expect((await read('Meters', meterId)).physicalReading).toBe(500 * HOUR)
    await page.context().close()
  })

  it('leads to the meter while its reading still waits for review', async () => {
    const { taskId } = await completed('Change the gear oil', 60)
    const page = await correct(taskId)
    await page.getByText('This reading is waiting for review, so its total is unknown.').waitFor()
    await page.getByRole('link', { name: 'Review Change the gear oil hours' }).waitFor()
    expect(await page.getByRole('checkbox', { name: 'Count this reading' }).count()).toBe(0)
    await page.context().close()
  })
})
