// D88: a form that asks for the reading of a meter with a Signal K path starts
// with what Signal K shows at that moment.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let units = 0
const runtime = { kind: 'runtime' }
beforeAll(async () => {
  app = await startApp({ env: { TZ: 'UTC' } })
})
afterAll(() => app?.close())

const feed = (path: string, hours: number, secondsAgo = 0) => new Promise<void>((done, fail) => {
  const socket = new WebSocket(`${app.signalk.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${app.signalk.token('admin')}`)
  const update = { timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(), values: [{ path, value: hours * HOUR }] }
  socket.on('error', fail).on('open', () => socket.send(JSON.stringify({ updates: [update] }), () => (socket.close(), done())))
})
const meter = (id: string) => app.api.read('shipkeeperMeters', id)
const task = (id: string) => app.api.read('shipkeeperTasks', id)
const readings = async (meterId: string) => (await app.api.ok('listReadings', { meterId })).map((r: any) => r.physicalReading / HOUR)

/** A unit whose meter was read at `stored` hours, and now shows `shown`. */
async function unit(name: string, stored: number, shown: number, sourceMode = 'signalk') {
  const { create, ok } = app.api
  const path = `propulsion.unit${++units}.runTime`
  const systemIds = [await create('shipkeeperSystems', { name: `System ${units}` })]
  const id = await create('shipkeeperComponents', { displayName: name, locationId: await create('shipkeeperLocations', { name: `Space ${units}` }), systemIds })
  const meterId = await create('shipkeeperMeters', { displayName: `${name} hours`, componentId: id, quantity: runtime, sourceMode, path })
  await feed(path, stored, 600)
  await settles(async () => (await meter(meterId)).physicalReading).toBe(stored * HOUR)
  const show = async (hours: number) => {
    await feed(path, hours)
    await settles(async () => (await ok('getCurrentReading', { meterId })).physicalReading).toBe(hours * HOUR)
  }
  await show(shown)
  return { id, meterId, path, target: { kind: 'component', id }, show }
}
async function completing(id: string, size: Size = 'desktop') {
  const page = await app.open(`#/tasks/${id}`, { size })
  await page.getByRole('button', { name: 'Complete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm completion' }).waitFor()
  return page
}
const reading = (page: Page) => page.getByRole('dialog').getByRole('textbox', { name: 'Meter reading' })
const confirm = async (page: Page) => {
  await page.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('Service recorded.').waitFor()
}

it.each(['phone', 'desktop'] as Size[])('D88: completes a task with what a read-only meter shows now, on a %s', async (size) => {
  const u = await unit(`Engine ${size}`, 900, 908)
  const id = await app.api.create('shipkeeperTasks', { title: 'Change the belt', target: u.target })
  const page = await completing(id, size)
  await page.getByRole('dialog').getByText('908 h', { exact: true }).waitFor()
  await page.getByText(/^From Signal K, /).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `current-value-${size}`)
  // Opening the form has recorded nothing, and the number stays while the engine runs on.
  expect(await readings(u.meterId)).toEqual([900])
  await u.show(908.5)
  await page.getByRole('dialog').getByText('908 h', { exact: true }).waitFor()
  await confirm(page)
  expect((await task(id)).completion.reading).toMatchObject({ physicalReading: 908 * HOUR, quality: 'actual' })
  expect(await readings(u.meterId)).toEqual([908, 900])
  await page.context().close()
})

it('D88: starts with it where a person may type, and keeps what they type', async () => {
  const u = await unit('Genset', 100, 104, 'signalkWithFallback')
  const [first, second] = [await app.api.create('shipkeeperTasks', { title: 'Look', target: u.target }), await app.api.create('shipkeeperTasks', { title: 'Look again', target: u.target })]
  const page = await completing(first)
  expect(await reading(page).inputValue()).toBe('104')
  await page.getByText(/^From Signal K, /).waitFor()
  await page.getByText('This reading is added to the meter, and other schedules on it will use it too.').waitFor()
  expect(await page.getByRole('checkbox', { name: 'Update current meter reading' }).count()).toBe(0)
  // Only today's: an earlier day has a reading of its own.
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-1))
  expect(await reading(page).inputValue()).toBe('')
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day())
  expect(await reading(page).inputValue()).toBe('104')
  await confirm(page)
  expect(await meter(u.meterId)).toMatchObject({ physicalReading: 104 * HOUR, source: 'signalk' })
  await page.context().close()

  const again = await completing(second)
  // The meter has this one already.
  expect(await again.getByRole('checkbox', { name: 'Update current meter reading' }).isChecked()).toBe(false)
  await reading(again).fill('105')
  await again.getByText(/Last accepted: 104 h/).waitFor()
  await confirm(again)
  expect(await meter(u.meterId)).toMatchObject({ physicalReading: 105 * HOUR, source: 'manual' })
  await again.context().close()
})

it('D88: starts both boxes with it when a schedule counts by another meter', async () => {
  const [engine, genset] = [await unit('Main engine', 900, 912), await unit('Shore genset', 50, 57, 'signalkWithFallback')]
  const schedule = await app.api.create('shipkeeperDefinitions', {
    target: engine.target, meterId: engine.meterId, readingMeterId: genset.meterId, ownProcedure: { title: 'Oil change', usage: { quantity: runtime, interval: 100 * HOUR } }
  })
  await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 800 * HOUR })
  const { task: made } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
  const page = await completing(made.id)
  await page.getByRole('dialog').getByText('912 h', { exact: true }).waitFor()
  expect(await page.getByRole('textbox', { name: 'Reading of Shore genset hours' }).inputValue()).toBe('57')
  await confirm(page)
  expect((await task(made.id)).completion).toMatchObject({ reading: { physicalReading: 912 * HOUR }, secondReading: { physicalReading: 57 * HOUR, source: 'signalk' } })
  expect((await app.api.ok('getForecast', { definitionId: schedule })).due.usage).toBe(1012 * HOUR)
  await page.context().close()
})

it('D88: leaves out a lower number, and says so', async () => {
  const u = await unit('Tender', 300, 301, 'signalkWithFallback')
  await u.show(4)
  const id = await app.api.create('shipkeeperTasks', { title: 'Flush it', target: u.target })
  const page = await completing(id)
  expect(await reading(page).inputValue()).toBe('')
  await page.getByText(/Signal K shows 4 h now/).waitFor()
  await page.context().close()
})

it('D88: reads the meter again if the server restarted meanwhile', async () => {
  const u = await unit('Water maker', 20, 24, 'signalkWithFallback')
  const id = await app.api.create('shipkeeperTasks', { title: 'Rinse it', target: u.target })
  const page = await completing(id)
  // Stands for a restart, after which the suggestion is unknown.
  await page.route('**/complete', async (route) => {
    const body = route.request().postDataJSON()
    body.completion.observationId = '00000000-0000-4000-8000-000000000000'
    await route.continue({ postData: JSON.stringify(body) })
  }, { times: 1 })
  await u.show(25)
  await page.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('The meter was read again.').waitFor()
  await page.getByText('Total usage for this service goes from 24 h to 25 h.').waitFor()
  await page.getByRole('button', { name: 'Use the current details' }).click()
  expect(await reading(page).inputValue()).toBe('25')
  await confirm(page)
  expect((await task(id)).completion.reading.physicalReading).toBe(25 * HOUR)
  await page.context().close()
})

it.each(['a replaced counter', 'an adjusted offset'])('D88: goes on with %s while the form is open, and saves', async (change) => {
  const u = await unit(`Pump with ${change}`, 100, 108)
  const id = await app.api.create('shipkeeperTasks', { title: 'Grease it', target: u.target })
  const page = await completing(id)
  await page.getByRole('dialog').getByText('108 h', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Two shots')
  const { revision: expectedRevision } = await meter(u.meterId)
  if (change === 'a replaced counter') {
    await app.api.ok('confirmMeterReset', { meterId: u.meterId, expectedRevision, kind: 'replacement', effectiveAt: new Date().toISOString(), reason: 'New counter', finalCumulative: 108 * HOUR, initialPhysical: 0, reviewedIds: [] })
  } else await app.api.ok('adjustMeterOffset', { meterId: u.meterId, expectedRevision, offset: 50 * HOUR, reason: 'Hours before' })
  await page.getByRole('button', { name: 'Use the current details' }).click()
  await confirm(page)
  const { reading: saved, notes } = (await task(id)).completion
  expect([saved.physicalReading / HOUR, saved.cumulativeReading / HOUR]).toEqual(change === 'a replaced counter' ? [0, 108] : [108, 158])
  expect(notes).toBe('Two shots')
  await page.context().close()
})

it('D88: opens with the stored reading when the current one cannot be had', async () => {
  const u = await unit('Bow thruster', 10, 12, 'signalkWithFallback')
  const id = await app.api.create('shipkeeperTasks', { title: 'Check it', target: u.target })
  const page = await app.open(`#/tasks/${id}`)
  await page.route('**/current', (route) => route.fulfill({ status: 500, json: { code: 'internalError', message: 'No' } }))
  await page.getByRole('button', { name: 'Complete' }).click()
  await reading(page).waitFor()
  expect(await reading(page).inputValue()).toBe('10')
  await page.getByText(/Last accepted: 10 h/).waitFor()
  await page.context().close()
})

it('D88: starts Enter reading with it, for today only', async () => {
  const u = await unit('Windlass', 60, 66, 'signalkWithFallback')
  const page = await app.open(`#/equipment/meters/${u.meterId}`)
  await page.getByRole('button', { name: 'Enter reading' }).click()
  await reading(page).waitFor()
  expect(await reading(page).inputValue()).toBe('66')
  await page.getByText(/^From Signal K, .* Last time it was 60 h\.$/).waitFor()
  const at = page.getByLabel('Read at')
  const opened = await at.inputValue()
  await at.fill(`${app.api.day(-2)}T10:00`)
  expect(await reading(page).inputValue()).toBe('')
  await reading(page).fill('66')
  await at.fill(`${app.api.day(-2)}T10:30`)
  expect(await reading(page).inputValue()).toBe('66')
  await reading(page).fill('')
  await at.fill(opened)
  expect(await reading(page).inputValue()).toBe('66')
  await page.getByRole('button', { name: 'Save reading' }).click()
  await page.getByText('Reading saved.').waitFor()
  expect(await meter(u.meterId)).toMatchObject({ physicalReading: 66 * HOUR, source: 'manual' })

  await u.show(5)
  await page.getByRole('button', { name: 'Enter reading' }).click()
  await page.getByText(/Signal K shows 5 h now/).waitFor()
  expect(await reading(page).inputValue()).toBe('')
  await page.context().close()
})

it('D86, D88: starts a reading the task asks for with it, and checks the second one again', async () => {
  const [engine, genset] = [await unit('Old engine', 900, 912), await unit('Old genset', 50, 57, 'signalkWithFallback')]
  const check = await app.api.create('shipkeeperTasks', { title: 'Look at the hours', target: engine.target, readingMeterId: genset.meterId })
  const one = await completing(check)
  expect(await reading(one).inputValue()).toBe('57')
  await confirm(one)
  expect((await task(check)).completion.reading).toMatchObject({ physicalReading: 57 * HOUR })
  await one.context().close()

  await genset.show(58)
  const schedule = await app.api.create('shipkeeperDefinitions', {
    target: engine.target, meterId: engine.meterId, readingMeterId: genset.meterId, ownProcedure: { title: 'Oil change', usage: { quantity: runtime, interval: 100 * HOUR } }
  })
  await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 800 * HOUR })
  const { task: made } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
  const page = await completing(made.id)
  const second = page.getByRole('textbox', { name: 'Reading of Old genset hours' })
  expect(await second.inputValue()).toBe('58')
  // Asked for another meter meanwhile, and back again. Each starts with its own value, and the rest stays.
  const other = await unit('New genset', 30, 33, 'signalkWithFallback')
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Two belts')
  await app.api.edit('shipkeeperTasks', made.id, { readingMeterId: other.meterId })
  const swapped = page.getByRole('textbox', { name: 'Reading of New genset hours' })
  await swapped.waitFor()
  expect(await swapped.inputValue()).toBe('33')
  await app.api.edit('shipkeeperTasks', made.id, { readingMeterId: genset.meterId })
  await second.waitFor()
  expect(await second.inputValue()).toBe('58')
  expect(await page.getByRole('textbox', { name: 'Notes' }).inputValue()).toBe('Two belts')
  await genset.show(59)
  await page.route('**/complete', async (route) => {
    const body = route.request().postDataJSON()
    body.completion.secondReading.observationId = '00000000-0000-4000-8000-000000000000'
    await route.continue({ postData: JSON.stringify(body) })
  }, { times: 1 })
  await page.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('Old genset hours: 58 h → 59 h.').waitFor()
  await page.getByRole('button', { name: 'Use the current details' }).click()
  expect(await second.inputValue()).toBe('59')
  await confirm(page)
  expect((await task(made.id)).completion.secondReading.physicalReading).toBe(59 * HOUR)
  await page.context().close()
})
