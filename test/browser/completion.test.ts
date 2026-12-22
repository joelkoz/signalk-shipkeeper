import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
beforeAll(async () => {
  // A fixed zone, so a time of day falls on the date meant.
  app = await startApp({ env: { TZ: 'UTC' } })
  const { create } = app.api
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.invoice = await create('shipkeeperDocuments', { title: 'Yard invoice 1042', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
})
afterAll(() => app?.close())

const read = (h: number, meterId: string) => app.api.ok('recordReading', { meterId, physicalReading: h * HOUR, observedAt: new Date().toISOString() })
const meterOf = (id: string) => app.api.read('shipkeeperMeters', id)

/** A 100 h oil change last done at 800 h, with the meter at `reading`. */
async function oilChange(reading = 920, meter: object = {}) {
  const { create, ok, day } = app.api
  const meterId = await create('shipkeeperMeters', { displayName: 'Engine hours', quantity: { kind: 'runtime' }, sourceMode: 'manual', ...meter })
  const schedule = await create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: { title: 'Oil change', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  await ok('recordService', { definitionId: schedule, completion: { serviceDate: day(-90), dateQuality: 'actual', reading: { meterId, quality: 'actual', physicalReading: 800 * HOUR } } })
  if (reading) await read(reading, meterId)
  const { task } = await ok('createNextOccurrence', { definitionId: schedule })
  return { meterId, schedule, task: task.id as string }
}
const forecast = async (definitionId: string) => (await app.api.ok('getForecast', { definitionId })).due.usage
async function openDialog(task: string, options: Parameters<App['open']>[1] = {}) {
  const page = await app.open(`#/tasks/${task}`, options)
  await page.getByRole('button', { name: 'Complete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm completion' }).waitFor()
  return page
}
const reading = (page: Page) => page.getByRole('textbox', { name: 'Meter reading' })
const updateMeter = (page: Page) => page.getByRole('checkbox', { name: 'Update current meter reading' })
const confirm = (page: Page) => page.getByRole('button', { name: 'Confirm completion' }).click()

it.each(['phone', 'tablet', 'desktop'] as Size[])('D64: accepts the suggested reading on a %s, recording no new observation', async (size) => {
  const { meterId, schedule, task } = await oilChange()
  const before = await meterOf(meterId)
  const page = await openDialog(task, { size })
  expect(await reading(page).inputValue()).toBe('920')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect((await app.api.read('shipkeeperTasks', task)).state).toBe('pending')
  await page.getByRole('button', { name: 'Complete' }).click()
  expect(await reading(page).inputValue()).toBe('920')
  expect(await updateMeter(page).isDisabled()).toBe(true)
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  await page.getByText('Due at 1,020 h · 100 h remaining').waitFor()
  expect(await forecast(schedule)).toBe(1020 * HOUR)
  expect(await app.api.read('shipkeeperTasks', task)).toMatchObject({ id: task, state: 'completed', completion: { recorderId: 'writer', performerId: null } })
  expect(await meterOf(meterId)).toEqual(before)
  await page.context().close()
})

it('D64: clears the suggestion for an earlier date, and keeps every detail through the fold', async () => {
  const { schedule, task } = await oilChange()
  const page = await openDialog(task)
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-7))
  expect(await reading(page).inputValue()).toBe('')
  await choose(page, 'How well the reading is known', 'Estimate')
  await reading(page).fill('905')
  expect(await updateMeter(page).isDisabled()).toBe(true)
  const details = page.getByRole('button', { name: 'More details' })
  await details.click()
  await pick(page, 'Done by', 'Harbor')
  await page.getByLabel('Cost').fill('1,250.00')
  await pick(page, 'Currency', 'USD')
  await pick(page, 'Documents', 'invoice')
  await details.click()
  await details.click()
  expect(await page.getByLabel('Cost').inputValue()).toBe('1,250.00')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  const { items } = await app.api.ok('listServiceHistory', { search: 'oil change', from: app.api.day(-7), through: app.api.day(-7) })
  expect(items.map((i: any) => i.task)).toEqual([
    expect.objectContaining({
      id: task, documentIds: [ids.invoice],
      completion: expect.objectContaining({ serviceDate: app.api.day(-7), performerId: ids.yard, cost: '1250.00', currency: 'USD', reading: expect.objectContaining({ quality: 'estimated', physicalReading: 905 * HOUR }) })
    })
  ])
  expect((await app.api.ok('getForecast', { definitionId: schedule })).due).toMatchObject({ usage: 1005 * HOUR, usageQuality: 'estimated' })
  // The currency is offered next time, to this account only.
  const next = await oilChange()
  for (const [user, currency] of [['writer', 'USD'], ['second', '']] as const) {
    await app.signIn(page.context(), user)
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${next.task}`)
    await page.reload()
    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('button', { name: 'More details' }).click()
    expect(await page.getByRole('combobox', { name: 'Currency' }).or(page.getByRole('textbox', { name: 'Currency' })).first().inputValue()).toBe(currency)
  }
  await page.context().close()
})

it('D53: keeps the entries while the dialog is resized across every layout, and saves once', async () => {
  const { schedule, task } = await oilChange()
  const page = await openDialog(task, { size: 'phone' })
  await reading(page).fill('931')
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByLabel('Notes').fill('Drained warm')
  for (const size of [{ width: 844, height: 390 }, { width: 1440, height: 900 }, { width: 820, height: 1180 }]) {
    await page.setViewportSize(size)
    expect([await reading(page).inputValue(), await page.getByLabel('Notes').inputValue()]).toEqual(['931', 'Drained warm'])
  }
  expect((await app.api.read('shipkeeperTasks', task)).state).toBe('pending')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  const { items } = await app.api.ok('listServiceHistory')
  expect(items.filter((i: any) => i.task.definitionId === schedule && i.task.completion.notes === 'Drained warm')).toHaveLength(1)
  await page.context().close()
})

it.each([[true, 935], [false, 920]])('D65: with the meter update %s, the meter ends at %i h', async (update, hours) => {
  const { meterId, schedule, task } = await oilChange()
  const before = await meterOf(meterId)
  const page = await openDialog(task)
  await reading(page).fill('935')
  expect(await updateMeter(page).isChecked()).toBe(true)
  // Estimating it, or moving the date, turns the update off. Coming back restores it.
  await choose(page, 'How well the reading is known', 'Estimate')
  expect(await updateMeter(page).isDisabled()).toBe(true)
  await choose(page, 'How well the reading is known', 'Actual')
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-1))
  expect(await updateMeter(page).isChecked()).toBe(false)
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day())
  if (!update) await updateMeter(page).uncheck()
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  const after = await meterOf(meterId)
  expect(after.physicalReading).toBe(hours * HOUR)
  if (!update) expect(after.observedAt).toBe(before.observedAt)
  expect(await forecast(schedule)).toBe(1035 * HOUR)
  await page.context().close()
})

it('D65: an older manual reading never replaces one that arrived while the dialog was open', async () => {
  const { meterId, task } = await oilChange()
  const page = await openDialog(task)
  await reading(page).fill('930')
  await read(940, meterId)
  expect(await reading(page).inputValue()).toBe('930')
  await confirm(page)
  await page.getByText('Service recorded').waitFor()
  expect((await meterOf(meterId)).physicalReading).toBe(940 * HOUR)
  await page.context().close()
})

it('D66, D67: enters the physical reading and shows the cumulative total beside it', async () => {
  const { meterId, schedule, task } = await oilChange(920)
  const { revision } = await meterOf(meterId)
  await app.api.ok('confirmMeterReset', { meterId, expectedRevision: revision, kind: 'replacement', effectiveAt: new Date().toISOString(), reason: 'New counter', finalCumulative: 2450 * HOUR, initialPhysical: 0 })
  await read(150, meterId)
  const page = await openDialog(task, { size: 'phone' })
  expect(await reading(page).inputValue()).toBe('150')
  await page.getByText('2,600 h', { exact: true }).waitFor()
  await reading(page).fill('155')
  await page.getByText('2,605 h', { exact: true }).waitFor()
  await confirm(page)
  await page.getByText('Service recorded').waitFor()
  expect((await meterOf(meterId)).cumulativeReading).toBe(2605 * HOUR)
  expect(await forecast(schedule)).toBe(2705 * HOUR)
  await page.getByText('Due at 255 h (2,705 h cumulative) · 100 h remaining').waitFor()
  await page.context().close()
})

it('D66: asks which counter it was when the date cannot say, and keeps the answer', async () => {
  const { meterId, schedule, task } = await oilChange(0)
  const noon = (days: number) => `${app.api.day(days)}T12:00:00.000Z`
  await app.api.ok('recordReading', { meterId, physicalReading: 900 * HOUR, observedAt: noon(-3) })
  await app.api.ok('confirmMeterReset', { meterId, expectedRevision: (await meterOf(meterId)).revision, kind: 'replacement', effectiveAt: noon(-1), reason: 'New counter', finalCumulative: 2450 * HOUR, initialPhysical: 0 })
  const page = await openDialog(task)
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-1))
  await reading(page).fill('150')
  await confirm(page)
  const counters = page.getByRole('radiogroup', { name: 'Which counter showed this reading?' })
  await counters.waitFor()
  expect((await app.api.read('shipkeeperTasks', task)).state).toBe('pending')
  await counters.getByRole('radio', { name: /^Replacement counter, from/ }).check()
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect((await app.api.read('shipkeeperTasks', task)).completion.reading).toMatchObject({ physicalReading: 150 * HOUR, cumulativeReading: 2600 * HOUR })
  expect(await forecast(schedule)).toBe(2700 * HOUR)
  await page.context().close()
})

it('shows a problem with a hidden detail by opening the details', async () => {
  const { task } = await oilChange()
  const page = await openDialog(task)
  await page.route('**/complete', (route) => route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'No', fields: { 'completion.documentIds': 'That document is gone' } } }))
  await confirm(page)
  await page.getByText('That document is gone').waitFor()
  expect(await page.getByRole('button', { name: 'More details' }).getAttribute('aria-expanded')).toBe('true')
  await page.context().close()
})

it('D15, D64: suggests nothing from a stale meter, and leaves the next reading unknown', async () => {
  const { meterId, schedule, task } = await oilChange(0, { maxAgeSeconds: 3600 })
  await app.api.ok('recordReading', { meterId, physicalReading: 910 * HOUR, observedAt: new Date(Date.now() - 5 * HOUR * 1000).toISOString() })
  const page = await openDialog(task)
  expect(await reading(page).inputValue()).toBe('')
  await page.getByText(/Last accepted: 910 h/).waitFor()
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(await forecast(schedule)).toBeNull()
  await page.context().close()
})

it('D19: shows a Signal K feed as a fixed value', async () => {
  const { create, ok } = app.api
  const path = 'propulsion.port.runTime'
  const meterId = await create('shipkeeperMeters', { displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path })
  const { WebSocket } = await import('ws')
  const feed = (hours: number, secondsAgo: number) => new Promise<void>((done, fail) => {
    const socket = new WebSocket(`${app.signalk.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${app.signalk.token('admin')}`)
    socket.on('error', fail).on('open', () => socket.send(JSON.stringify({ updates: [{ timestamp: new Date(Date.now() - secondsAgo * 1000).toISOString(), values: [{ path, value: hours * HOUR }] }] }), () => (socket.close(), done())))
  })
  await feed(920, 60)
  await settles(async () => (await meterOf(meterId)).physicalReading).toBe(920 * HOUR)
  const schedule = await create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: { title: 'Port oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  await ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 800 * HOUR })
  const { task } = await ok('createNextOccurrence', { definitionId: schedule })
  const page = await openDialog(task.id)
  await page.getByText(/From Signal K/).waitFor()
  await page.getByRole('dialog').getByText('920 h', { exact: true }).waitFor()
  expect(await reading(page).count()).toBe(0)
  expect(await updateMeter(page).count()).toBe(0)
  // A reading typed for yesterday, and then given up, must not be what is saved for today.
  const date = page.getByLabel('Service date', { exact: true })
  await date.fill(app.api.day(-1))
  await reading(page).fill('850')
  await date.fill(app.api.day())
  // Nor may the number under review move when the nightly reading comes in.
  await page.route('**/shipkeeperMeters', async (route) => {
    const response = await route.fetch()
    const meters = await response.json()
    Object.assign(meters[meterId], { physicalReading: 921 * HOUR, cumulativeReading: 921 * HOUR, currentObservationId: randomUUID() })
    await route.fulfill({ response, json: meters })
  })
  await create('shipkeeperMeters', { displayName: 'Another', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  await settles(() => page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('/shipkeeperMeters')).length)).toBeGreaterThan(1)
  await page.getByRole('dialog').getByText('920 h', { exact: true }).waitFor()
  expect(await page.getByText('921 h').count()).toBe(0)
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(await forecast(schedule)).toBe(1020 * HOUR)
  await page.context().close()
})

describe('D01: losing the connection during a save', () => {
  it('says the outcome is unknown, then confirms it without recording twice', async () => {
    const { task } = await oilChange()
    const page = await openDialog(task)
    let drop = true
    const requests: string[] = []
    await page.route('**/complete', async (route) => {
      requests.push(route.request().postDataJSON().requestId)
      if (!drop) return route.continue()
      drop = false
      // The server commits, and the answer is lost along with the connection.
      await route.fetch()
      await app.signalk.stop()
      await route.abort()
    })
    const total = (await app.api.ok('listServiceHistory')).total
    await confirm(page)
    await page.getByText('Not confirmed yet').waitFor()
    await page.getByText('Not connected to the boat.').waitFor()
    expect(await page.getByText('Service recorded').count()).toBe(0)
    await app.signalk.start()
    await page.getByText('Service recorded.').waitFor({ timeout: 40_000 })
    expect(requests).toEqual([requests[0], requests[0]])
    expect((await app.api.ok('listServiceHistory')).total).toBe(total + 1)
    await page.context().close()
  }, 120_000)

  it('finds a new record by its ID, though the server turned its reading into a total', async () => {
    const { meterId } = await oilChange()
    await app.api.ok('adjustMeterOffset', { meterId, expectedRevision: (await meterOf(meterId)).revision, offset: 2450 * HOUR, reason: 'Old counter' })
    await app.api.edit('shipkeeperMeters', meterId, { displayName: 'Offset meter' })
    const page = await app.open('#/tasks/new')
    await page.getByLabel('Title').fill('Saved once')
    await pick(page, 'For', 'vessel', 'Vessel')
    await pick(page, 'Or due at a meter reading', 'Offset meter')
    await page.getByRole('textbox', { name: 'Due at reading' }).fill('1000')
    let puts = 0
    await page.route('**/resources/shipkeeperTasks/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      puts++
      await route.fetch()
      await route.abort()
    })
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByRole('heading', { name: 'Saved once' }).waitFor()
    expect(puts).toBe(1)
    const tasks = Object.values(await app.api.list('shipkeeperTasks'))
    expect(tasks.filter((t) => t.title === 'Saved once').map((t) => t.due.usage)).toEqual([3450 * HOUR])
    await page.context().close()
  })
})

describe('D25: late evidence against outstanding work', () => {
  async function conflict(completion: object = {}) {
    const change = await oilChange(985)
    await app.api.edit('shipkeeperTasks', change.task, { assigneeId: ids.yard, notes: 'Use the 15W-40' })
    const result = await app.api.ok('recordService', {
      definitionId: change.schedule,
      completion: { serviceDate: app.api.day(-5), dateQuality: 'actual', performerId: ids.yard, documentIds: [ids.invoice], reading: { meterId: change.meterId, quality: 'actual', physicalReading: 975 * HOUR }, ...completion }
    })
    expect(result.outcome).toBe('reviewRequired')
    return change
  }
  it('keeps the choice and reason when someone changes the task, and asks again', async () => {
    const { task, schedule } = await conflict()
    const page = await app.open(`#/schedules/${schedule}/review`)
    await page.getByRole('radio', { name: 'Cancel the task' }).check()
    await page.getByLabel('Reason').fill('Already done')
    await app.api.edit('shipkeeperTasks', task, { notes: 'Leave this one open' })
    await page.getByText('This changed while you were here').waitFor()
    expect(await page.getByRole('radio', { name: 'Cancel the task' }).isChecked()).toBe(true)
    expect(await page.getByLabel('Reason').inputValue()).toBe('Already done')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Save decision' }).click()
    await page.getByRole('heading', { name: 'Canceled' }).waitFor()
    await page.context().close()
  })
  it('marks an estimate, and shows a reading given as an observation', async () => {
    const estimated = await conflict({ dateQuality: 'estimated' })
    const page = await app.open(`#/schedules/${estimated.schedule}/review`)
    await page.getByText('Estimated').first().waitFor()
    const observed = await oilChange(0)
    await read(985, observed.meterId)
    const [{ id: observationId }] = await app.api.ok('listReadings', { meterId: observed.meterId })
    await app.api.ok('recordService', { definitionId: observed.schedule, completion: { serviceDate: app.api.day(-1), dateQuality: 'actual', observationId } })
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/schedules/${observed.schedule}/review`)
    await page.getByText('985 h', { exact: true }).waitFor()
    await page.context().close()
  })
  it.each([
    ['Keep the task with the new due point', 'pending', 'phone'],
    ['Cancel the task', 'canceled', 'tablet'],
    ['This service completed the task', 'completed', 'desktop']
  ] as const)('%s leaves one service at 975 h', async (choice, state, size) => {
    const { schedule, task } = await conflict()
    const page = await app.open(`#/tasks/${task}`, { size })
    await page.getByText('A past service needs review').waitFor()
    expect(await page.getByRole('button', { name: 'Complete' }).isDisabled()).toBe(true)
    if (size === 'phone') await page.setViewportSize({ width: 320, height: 700 })
    await page.getByRole('link', { name: 'Review', exact: true }).click()
    await page.getByText('Due at 900 h').waitFor()
    await page.getByText('Due at 1,075 h').waitFor()
    await page.getByText('Use the 15W-40').waitFor()
    await expectNoSideScroll(page)
    await page.getByRole('radio', { name: choice }).check()
    if (state === 'canceled') await page.getByLabel('Reason').fill('Already done')
    await page.getByRole('button', { name: 'Save decision' }).click()
    await page.getByText('Decision saved.').waitFor()
    expect(await app.api.read('shipkeeperTasks', task)).toMatchObject({ state, assigneeId: ids.yard, notes: 'Use the 15W-40' })
    const { items } = await app.api.ok('listServiceHistory', { search: 'oil change' })
    expect(items.filter((i: any) => i.task.definitionId === schedule && i.task.completion.reading.physicalReading === 975 * HOUR)).toHaveLength(1)
    expect(await forecast(schedule)).toBe(1075 * HOUR)
    await page.context().close()
  })
})

it('D18: gives a form one unit for its whole life, and never before it is known', async () => {
  const path = 'propulsion.starboard.runTime'
  await app.api.create('shipkeeperMeters', { displayName: 'Starboard hours', quantity: { kind: 'runtime' }, sourceMode: 'signalkWithFallback', path })
  const page = await app.open('#/more')
  let unit = { formula: 'value / 60', inverseFormula: 'value * 60', symbol: 'min' }
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/runTime/meta', async (route) => (await held, route.fulfill({ json: { units: 's', displayUnits: unit } })))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/new`)
  await page.getByRole('status', { name: 'Loading the form' }).waitFor()
  expect(await page.getByLabel('Title').count()).toBe(0)
  release()
  await page.getByLabel('Title').fill('Read in minutes')
  await pick(page, 'For', 'vessel', 'Vessel')
  await pick(page, 'Or due at a meter reading', 'Starboard')
  const due = page.getByRole('textbox', { name: 'Due at reading' })
  await due.fill('1500')
  unit = { formula: 'value / 3600', inverseFormula: 'value * 3600', symbol: 'h' }
  // Longer than usual, since the server restarts first and the page may be slow to notice.
  const again = page.waitForResponse('**/runTime/meta', { timeout: 90_000 })
  await app.signalk.stop()
  await page.getByText('Not connected to the boat.').waitFor()
  await app.signalk.start()
  await again
  await settles(() => page.getByText('Not connected to the boat.').count()).toBe(0)
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByRole('heading', { name: 'Read in minutes' }).waitFor()
  const task = Object.values(await app.api.list('shipkeeperTasks')).find((t) => t.title === 'Read in minutes')
  expect(task.due.usage).toBe(1500 * 60)
  await page.context().close()
}, 120_000)

describe('D84: a reading on work that no meter makes due', () => {
  it("D84: records the engine hours on a one-off repair, starting at the meter's reading", async () => {
    const { create, read: record } = app.api
    const systemId = await create('shipkeeperSystems', { name: 'Propulsion' })
    const locationId = await create('shipkeeperLocations', { name: 'Engine room' })
    const engine = await create('shipkeeperComponents', { displayName: 'Port engine', locationId, systemIds: [systemId] })
    const hours = await create('shipkeeperMeters', { displayName: 'Port engine hours', componentId: engine, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    await create('shipkeeperMeters', { displayName: 'Port engine starts', componentId: engine, quantity: { kind: 'cycles' }, sourceMode: 'manual' })
    await read(1234, hours)
    const hose = await create('shipkeeperTasks', { title: 'Replace leaking hose', target: { kind: 'component', id: engine } })
    const page = await app.open(`#/tasks/${hose}`, { size: 'desktop' })
    await page.getByRole('button', { name: 'Complete' }).click()
    const dialog = page.getByRole('dialog')
    // Hours come first among the engine's meters.
    await settles(() => dialog.getByRole('combobox', { name: 'Meter' }).inputValue()).toBe(hours)
    await settles(() => dialog.getByRole('textbox', { name: 'Meter reading' }).inputValue()).toBe('1234')
    await dialog.getByRole('button', { name: 'Confirm completion' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await record('shipkeeperTasks', hose)).completion.reading).toMatchObject({ meterId: hours, quality: 'actual', cumulativeReading: 1234 * HOUR })
    await page.context().close()
  })
})
