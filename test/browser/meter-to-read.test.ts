// Tasks that ask for a meter reading (D86), and reminders to read a meter (D87).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { block, pick, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let units = 0
const runtime = { kind: 'runtime' }
const monthly = { kind: 'elapsed', interval: 1, unit: 'month' }
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
beforeAll(async () => {
  // A fixed zone, so a time of day falls on the date meant.
  app = await startApp({ env: { TZ: 'UTC' } })
})
afterAll(() => app?.close())

/** A unit with an hour meter that is read by hand, `hours` two days ago. */
async function unit(name: string, hours?: number) {
  const { create, ok } = app.api
  const n = ++units
  const systemIds = [await create('shipkeeperSystems', { name: `System ${n}` })]
  const id = await create('shipkeeperComponents', { displayName: name, locationId: await create('shipkeeperLocations', { name: `Space ${n}` }), systemIds })
  const meterId = await create('shipkeeperMeters', { displayName: `${name} hours`, componentId: id, quantity: runtime, sourceMode: 'manual' })
  if (hours !== undefined) await ok('recordReading', { meterId, physicalReading: hours * HOUR, observedAt: ago(2) })
  return { id, meterId, target: { kind: 'component', id } }
}
const meter = (id: string) => app.api.read('shipkeeperMeters', id)
const task = (id: string) => app.api.read('shipkeeperTasks', id)
const servicesOf = async (definitionId: string) => Object.values<any>(await app.api.list('shipkeeperTasks', { definitionId, state: 'completed' }))
const reminder = (u: Awaited<ReturnType<typeof unit>>, title: string) =>
  app.api.create('shipkeeperDefinitions', { target: u.target, ownProcedure: { title, calendar: monthly }, readingMeterId: u.meterId, completedByReading: true })
async function completing(id: string, size: Size = 'desktop') {
  const page = await app.open(`#/tasks/${id}`, { size })
  await page.getByRole('button', { name: 'Complete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm completion' }).waitFor()
  return page
}
const boxes = (page: Page) => page.getByRole('dialog').getByRole('textbox', { name: /reading/i })
const confirm = (page: Page) => page.getByRole('button', { name: 'Confirm completion' }).click()

it.each(['phone', 'desktop'] as Size[])('D86: asks once for the meter of its own equipment, starting empty, on a %s', async (size) => {
  const u = await unit(`Genset ${size}`, 100)
  const id = await app.api.create('shipkeeperTasks', { title: 'Write the log', target: u.target, readingMeterId: u.meterId })
  const page = await completing(id, size)
  expect(await boxes(page).count()).toBe(1)
  expect(await boxes(page).inputValue()).toBe('')
  await page.getByText(/Last accepted: 100 h/).waitFor()
  // Nothing to choose about it: it is needed, and always reaches the meter.
  expect(await page.getByRole('radiogroup', { name: /reading/i }).count()).toBe(0)
  expect(await page.getByRole('checkbox', { name: 'Update current meter reading' }).count()).toBe(0)
  await confirm(page)
  await page.getByText('Enter the reading', { exact: true }).waitFor()
  expect((await task(id)).state).toBe('pending')
  await expectNoSideScroll(page)
  await shot(page, `meter-to-read-${size}`)
  await boxes(page).fill('104.5')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(await meter(u.meterId)).toMatchObject({ physicalReading: 104.5 * HOUR })
  expect((await task(id)).completion.reading).toMatchObject({ meterId: u.meterId, physicalReading: 104.5 * HOUR, quality: 'actual' })
  await page.context().close()
})

it('D86: counts the same number as a new reading', async () => {
  const u = await unit('Quiet pump', 40)
  const id = await app.api.create('shipkeeperTasks', { title: 'Check the pump', target: { kind: 'vessel' }, readingMeterId: u.meterId })
  const before = await meter(u.meterId)
  const page = await completing(id)
  await boxes(page).fill('40')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  const after = await meter(u.meterId)
  expect(after.physicalReading).toBe(40 * HOUR)
  expect(after.observedAt > before.observedAt).toBe(true)
  await page.context().close()
})

it('D86: asks for a second reading only when the schedule counts by another meter', async () => {
  const [engine, genset] = [await unit('Main engine', 900), await unit('Shore genset', 50)]
  const schedule = await app.api.create('shipkeeperDefinitions', {
    target: engine.target, meterId: engine.meterId, readingMeterId: genset.meterId, ownProcedure: { title: 'Oil change', usage: { quantity: runtime, interval: 100 * HOUR } }
  })
  await app.api.ok('recordService', { definitionId: schedule, completion: { serviceDate: app.api.day(-90), dateQuality: 'actual', reading: { meterId: engine.meterId, quality: 'actual', physicalReading: 800 * HOUR } } })
  const { task: made } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
  const page = await completing(made.id)
  expect(await boxes(page).count()).toBe(2)
  // The one that sets when it is due is offered as before. The other has to be read.
  expect(await boxes(page).nth(0).inputValue()).toBe('900')
  const second = page.getByRole('textbox', { name: 'Reading of Shore genset hours' })
  expect(await second.inputValue()).toBe('')
  await confirm(page)
  await page.getByText('Enter the reading', { exact: true }).waitFor()
  await second.fill('55')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(await meter(genset.meterId)).toMatchObject({ physicalReading: 55 * HOUR })
  await page.goto(`${page.url().split('#')[0]}#/history/${made.id}`)
  await page.getByText('Also read').waitFor()
  await page.getByRole('link', { name: 'Shore genset hours' }).waitFor()
  await page.context().close()
})

it('D86: starts again when the meter to read changes elsewhere, and keeps the rest', async () => {
  const [a, b] = [await unit('Port pump', 10), await unit('Starboard pump', 20)]
  const engine = await unit('Old engine', 900)
  const schedule = await app.api.create('shipkeeperDefinitions', {
    target: engine.target, meterId: engine.meterId, readingMeterId: a.meterId, ownProcedure: { title: 'Change belts', usage: { quantity: runtime, interval: 100 * HOUR } }
  })
  await app.api.ok('recordService', { definitionId: schedule, completion: { serviceDate: app.api.day(-90), dateQuality: 'actual', reading: { meterId: engine.meterId, quality: 'actual', physicalReading: 800 * HOUR } } })
  const { task: made } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
  const page = await completing(made.id)
  await page.getByRole('textbox', { name: 'Reading of Port pump hours' }).fill('11')
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Two belts')
  await app.api.edit('shipkeeperTasks', made.id, { readingMeterId: b.meterId })
  const box = page.getByRole('textbox', { name: 'Reading of Starboard pump hours' })
  await box.waitFor()
  expect(await box.inputValue()).toBe('')
  expect(await page.getByRole('textbox', { name: 'Notes' }).inputValue()).toBe('Two belts')
  await page.context().close()
})

it('D87: deletes a reminder with its task, so that a meter on the wrong unit can go too', async () => {
  const u = await unit('Wrong unit')
  const id = await reminder(u, 'Read the wrong unit')
  const { task: made } = await app.api.ok('createNextOccurrence', { definitionId: id })
  const page = await app.open(`#/schedules/${id}`)
  await page.getByRole('button', { name: 'Delete this schedule' }).click()
  await page.getByText('Its open and canceled tasks are deleted too').waitFor()
  await page.getByRole('button', { name: 'Delete schedule' }).click()
  await page.getByText('Schedule deleted.').waitFor()
  expect(Object.keys(await app.api.list('shipkeeperTasks', { definitionId: id }))).not.toContain(made.id)
  await app.api.ok('removeRecord', { type: 'meters', id: u.meterId, expectedRevision: (await meter(u.meterId)).revision })
  await page.context().close()
})

it('D86: asks when a reading from an earlier day was taken', async () => {
  const u = await unit('Water maker', 10)
  const id = await app.api.create('shipkeeperTasks', { title: 'Flush it', target: u.target, readingMeterId: u.meterId })
  const page = await completing(id)
  await page.getByRole('textbox', { name: 'Service date' }).fill(app.api.day(-1))
  await boxes(page).fill('12')
  await confirm(page)
  await page.getByText('Enter the time').waitFor()
  await page.getByLabel('Read at').fill('09:30')
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(await meter(u.meterId)).toMatchObject({ physicalReading: 12 * HOUR, observedAt: `${app.api.day(-1)}T09:30:00.000Z` })
  await page.context().close()
})

it('D86: offers the meters of its equipment first, for a task and for a schedule', async () => {
  const u = await unit('Windlass')
  await unit('Another winch')
  const page = await app.open(`#/tasks/new?for=component:${u.id}`)
  await page.getByRole('textbox', { name: 'Title' }).fill('Grease it')
  await page.getByRole('combobox', { name: 'Meter to read' }).or(page.getByRole('textbox', { name: 'Meter to read' })).first().click()
  await settles(() => page.getByRole('option').filter({ visible: true }).first().textContent()).toContain('Windlass hours')
  await page.getByRole('option', { name: /Windlass hours/ }).filter({ visible: true }).first().click()
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByText('Task added.').waitFor()
  await page.getByRole('link', { name: 'Windlass hours' }).waitFor()

  await page.goto(`${page.url().split('#')[0]}#/schedules/new?target=component:${u.id}`)
  await page.getByRole('textbox', { name: 'Task to be done' }).fill('Inspect it')
  await pick(page, 'Repeats by date', 'A set time after each service').catch(async () => {
    await page.getByRole('combobox', { name: 'Repeats by date' }).click()
    await page.getByRole('option', { name: 'A set time after each service' }).click()
  })
  await page.getByRole('textbox', { name: 'Every' }).fill('6')
  await pick(page, 'Meter to read', 'Windlass hours')
  await page.getByRole('button', { name: 'Add schedule' }).click()
  await page.getByRole('heading', { level: 1, name: 'Inspect it' }).waitFor()
  await page.getByRole('link', { name: 'Windlass hours' }).waitFor()
  // The meter says who asks for it.
  await page.getByRole('link', { name: 'Windlass hours' }).click()
  await block(page, 'Schedules that ask for a reading').getByText('Inspect it').waitFor()
  await page.context().close()
})

it.each(['phone', 'desktop'] as Size[])('D87: offers a reminder with a new meter that is read by hand, on a %s', async (size) => {
  const n = ++units
  const id = await app.api.create('shipkeeperComponents', {
    displayName: `Dinghy ${size}`, locationId: await app.api.create('shipkeeperLocations', { name: `Space ${n}` }), systemIds: [await app.api.create('shipkeeperSystems', { name: `System ${n}` })]
  })
  const page = await app.open(`#/equipment/${id}`, { size })
  await page.getByRole('button', { name: 'Add meter' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Outboard hours')
  const remind = page.getByRole('checkbox', { name: 'Remind me to read this meter' })
  await page.getByText('Signal K, or by hand').click()
  expect(await remind.count()).toBe(0)
  await page.getByText('Entered by hand', { exact: true }).click()
  await remind.click()
  expect(await remind.isChecked()).toBe(true)
  expect(await page.getByRole('textbox', { name: 'Every' }).inputValue()).toBe('1')
  await expectNoSideScroll(page)
  await shot(page, `reminder-${size}`)
  await page.getByRole('dialog').getByRole('button', { name: 'Add meter' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: /Outboard hours/ }).first().click()
  // Never read, so it is due now.
  await block(page, 'Reminder to read it').getByText('Read Outboard hours').waitFor()
  await block(page, 'Reminder to read it').getByText('Every month').waitFor()
  const [made] = Object.values<any>(await app.api.list('shipkeeperDefinitions')).filter((d) => d.target.id === id)
  expect(made).toMatchObject({ completedByReading: true, target: { kind: 'component', id }, procedure: { title: 'Read Outboard hours', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  await page.context().close()
})

it('D87: adds a reminder to a meter that is there, and any newer reading completes it', async () => {
  const u = await unit('Fire pump', 5)
  const page = await app.open(`#/equipment/meters/${u.meterId}`)
  await page.getByRole('button', { name: 'Add reminder' }).click()
  await page.getByRole('dialog', { name: 'Remind me to read it' }).getByRole('button', { name: 'Add reminder' }).click()
  await page.getByText('Reminder added.').waitFor()
  const [made] = Object.values<any>(await app.api.list('shipkeeperDefinitions')).filter((d) => d.readingMeterId === u.meterId)
  const { task: open } = await app.api.ok('createNextOccurrence', { definitionId: made.id })
  await page.getByRole('button', { name: 'Enter reading' }).click()
  await page.getByText('also completes your reminder').waitFor()
  await page.getByRole('dialog').getByRole('textbox', { name: /reading/i }).fill('6')
  await page.getByRole('button', { name: 'Save reading' }).click()
  await page.getByText('Reading saved.').waitFor()
  expect(await task(open.id)).toMatchObject({ state: 'completed', completion: { serviceDate: app.api.day(), reading: { physicalReading: 6 * HOUR } } })
  // One from before leaves it alone.
  await app.api.ok('recordReading', { meterId: u.meterId, physicalReading: 5.5 * HOUR, observedAt: ago(1) })
  expect(await servicesOf(made.id)).toHaveLength(1)
  await page.context().close()
})

it('D87: keeps its meter and the way it repeats when it is edited', async () => {
  const u = await unit('Bilge blower', 5)
  const id = await reminder(u, 'Read the blower')
  const page = await app.open(`#/schedules/${id}/edit`)
  expect(await page.getByRole('combobox', { name: 'Repeats by date' }).or(page.getByRole('textbox', { name: 'Repeats by date' })).first().isDisabled()).toBe(true)
  expect(await page.getByText('Repeats by usage').count()).toBe(0)
  const { task: open } = await app.api.ok('createNextOccurrence', { definitionId: id })
  await page.goto(`${page.url().split('#')[0]}#/tasks/${open.id}/edit`)
  expect(await page.getByRole('combobox', { name: 'Meter to read' }).or(page.getByRole('textbox', { name: 'Meter to read' })).first().isDisabled()).toBe(true)
  await page.context().close()
})

it('D87: says that the meter was saved when its reminder was not', async () => {
  const u = await unit('Heater')
  await app.api.ok('removeRecord', { type: 'meters', id: u.meterId, expectedRevision: 1 })
  const page = await app.open(`#/equipment/${u.id}`)
  let refuse = true
  await page.route(/shipkeeperDefinitions\//, (route) => (refuse && route.request().method() !== 'GET' ? route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }) : route.continue()))
  await page.getByRole('button', { name: 'Add meter' }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Heater count')
  await page.getByRole('checkbox', { name: 'Remind me to read this meter' }).click()
  await page.getByRole('textbox', { name: 'Every' }).fill('2')
  await page.getByRole('dialog').getByRole('button', { name: 'Add meter' }).click()
  await page.getByText('The meter was saved, but not its reminder').waitFor()
  await page.getByText('Refused for this test.').waitFor()
  refuse = false
  expect(await page.getByRole('textbox', { name: 'Every' }).inputValue()).toBe('2')
  await page.getByRole('button', { name: 'Add reminder' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  expect(Object.values<any>(await app.api.list('shipkeeperMeters')).filter((m) => m.displayName === 'Heater count')).toHaveLength(1)
  expect(Object.values<any>(await app.api.list('shipkeeperDefinitions')).filter((d) => d.target.id === u.id)).toMatchObject([{ procedure: { calendar: { interval: 2 } } }])
  await page.context().close()
})
