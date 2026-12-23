import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, expectNoSideScroll, startApp } from './app.js'
import { LIST, choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, region, question } from './records.js'

let app: App
const ids: Record<string, string> = {}
const service = async (title: string, target: string, completion: object, more: object = {}) =>
  (await app.api.ok('recordService', { title, target: { kind: 'component', id: ids[target] }, completion, ...more })).task.id as string

beforeAll(async () => {
  app = await startApp()
  const { create } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.room = await create('shipkeeperLocations', { name: 'Engine Room' })
  const unit = (displayName: string, more: object = {}) => create('shipkeeperComponents', { displayName, locationId: ids.room, systemIds: [ids.system], ...more })
  ids.port = await unit('Port Engine')
  ids.starboard = await unit('Starboard Engine')
  ids.pump = await unit('Raw Water Pump', { parentComponentId: ids.port })
  ids.impeller = await unit('Impeller', { parentComponentId: ids.pump })
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.mechanic = await create('shipkeeperParties', { kind: 'person', displayName: 'Sam Rivera' })
  ids.invoice = await create('shipkeeperDocuments', { title: 'Yard invoice 1042', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  // D79: the January 2026 example.
  ids.first = await service('Change oil', 'port', { serviceDate: '2026-01-01', dateQuality: 'actual', cost: '300', currency: 'USD', performerId: ids.yard, documentIds: [ids.invoice] }, { category: 'maintenance' })
  ids.last = await service('Clean heat exchanger', 'port', { serviceDate: '2026-01-31', dateQuality: 'estimated', cost: '40', currency: 'EUR' })
  ids.february = await service('Replace thermostat', 'port', { serviceDate: '2026-02-01', dateQuality: 'actual', cost: '0', currency: 'USD', notes: 'The old one was stuck open, so the engine ran cold.' }, { category: 'repair', assigneeId: ids.mechanic })
  ids.undatedPort = await service('Align shaft', 'port', { dateQuality: 'unknown' })
  ids.undatedStarboard = await service('Align shaft', 'starboard', { dateQuality: 'unknown' })
  ids.part = await service('Replace impeller', 'impeller', { serviceDate: '2025-06-01', dateQuality: 'actual', cost: '40', currency: 'USD', documentIds: [ids.invoice] })
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const shown = (page: Page) => page.locator(`${LIST} a[href*="#/history/"]`).evaluateAll((links) => links.flatMap((a) => /#\/history\/([0-9a-f-]{36})/.exec(a.getAttribute('href')!)?.[1] ?? []))
const address = (page: Page) => new URLSearchParams(new URL(page.url()).hash.split('?')[1])
/** Opens the filter panel where the filters are not already on the page. */
async function withFilters(page: Page, act: () => Promise<void>) {
  const button = page.getByRole('button', { name: /^Filters/ })
  const panel = await button.isVisible()
  if (panel) {
    await button.click()
    // Opening moves the focus, which would close a list opened too soon.
    await settles(() => page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null)).toBe(true)
  }
  await act()
  if (panel) await page.getByRole('dialog').getByRole('button', { name: /^Show/ }).click()
}

it.each(ALL)('D79, D42: filters by service date with undated work apart, on a %s', async (size) => {
  const page = await app.open('#/history', { size })
  await page.getByText('6 services', { exact: true }).waitFor()
  await page.getByText('€40.00 and $340.00').waitFor()
  await page.getByText('2 without a recorded cost').waitFor()
  expect(await shown(page)).toEqual([ids.february, ids.last, ids.first, ids.part, ...[ids.undatedPort, ids.undatedStarboard].reverse()])
  await page.getByText('Undated', { exact: true }).waitFor()
  await expectNoSideScroll(page)

  await withFilters(page, async () => {
    expect(await page.getByLabel('Include undated records').count()).toBe(0)
    await pick(page, 'Equipment', 'Port Engine')
    await page.getByLabel('Include its parts').uncheck()
    await page.getByLabel('From').fill('2026-01-01')
    await page.getByLabel('Through').fill('2026-01-31')
    await page.getByLabel('Include undated records').waitFor()
    expect(await page.getByLabel('Include undated records').isChecked()).toBe(false)
  })
  await settles(() => shown(page)).toEqual([ids.last, ids.first])
  await page.getByText('2 services', { exact: true }).waitFor()
  await withFilters(page, () => page.getByLabel('Include undated records').check())
  await settles(() => shown(page)).toEqual([ids.last, ids.first, ids.undatedPort])
  expect(Object.fromEntries(address(page))).toEqual({ component: ids.port, exact: 'true', from: '2026-01-01', through: '2026-01-31', undated: 'true' })

  // The address alone restores the list, and Back returns to it from a service.
  await page.reload()
  await settles(() => shown(page)).toEqual([ids.last, ids.first, ids.undatedPort])
  await page.locator(`${LIST} a[href*="${ids.first}"]`).click()
  await page.getByRole('heading', { name: 'Change oil', level: 1 }).waitFor()
  if (size === 'phone') await page.locator('main header').getByRole('link', { name: 'History' }).click()
  await settles(() => shown(page)).toEqual([ids.last, ids.first, ids.undatedPort])

  // Clearing both dates shows all four and forgets the undated choice.
  await page.getByRole('button', { name: /Remove filter: From/ }).click()
  await page.getByRole('button', { name: /Remove filter: Through/ }).click()
  await settles(() => shown(page)).toEqual([ids.february, ids.last, ids.first, ids.undatedPort])
  expect(address(page).has('undated')).toBe(false)
  await page.context().close()
})

it('D57: totals cover the parts on a unit until they are left out', async () => {
  const page = await app.open(`#/history?component=${ids.port}`)
  await page.getByText('€40.00 and $340.00').waitFor()
  await page.getByText('Covers this unit and the parts on it now').waitFor()
  await withFilters(page, () => page.getByLabel('Include its parts').uncheck())
  await page.getByText('€40.00 and $300.00').waitFor()
  expect(await shown(page)).not.toContain(ids.part)
  await page.context().close()
})

it.each(ALL)('D100: finds a service by its notes and shows them, on a %s', async (size) => {
  const page = await app.open('#/history', { size })
  await page.getByRole('searchbox', { name: 'Search tasks, equipment and notes' }).fill('cold thermostat port')
  await settles(() => shown(page)).toEqual([ids.february])
  await page.locator(LIST).getByText('Service notes: The old one was stuck open, so the engine ran cold.').waitFor()
  await expectNoSideScroll(page)
  // What is in sight needs no explanation.
  await page.getByRole('searchbox').fill('thermostat')
  // Together, because the list is empty while the next one loads.
  await settles(async () => [await shown(page), await page.locator(LIST).getByText('Service notes:').count()]).toEqual([[ids.february], 0])
  await page.context().close()
})

it('searches, filters by person and category, and orders by entry', async () => {
  const page = await app.open('#/history')
  await page.getByRole('searchbox').fill('starboard')
  await settles(() => shown(page)).toEqual([ids.undatedStarboard])
  await page.getByRole('searchbox').fill('')
  await settles(async () => (await shown(page)).length).toBe(6)
  await withFilters(page, () => pick(page, 'Done by', 'Harbor'))
  await settles(() => shown(page)).toEqual([ids.first])
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await withFilters(page, () => pick(page, 'Assigned to', 'Sam'))
  await settles(() => shown(page)).toEqual([ids.february])
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await withFilters(page, async () => {
    await page.getByRole('combobox', { name: 'Category' }).click()
    await page.getByRole('option', { name: 'Unclassified' }).click()
  })
  await settles(async () => (await shown(page)).length).toBe(4)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
  await settles(() => shown(page)).toEqual([ids.part, ids.undatedStarboard, ids.undatedPort, ids.february, ids.last, ids.first])
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByLabel('From').fill('2026-03-01')
  await page.getByLabel('Through').fill('2026-01-01')
  await page.getByText('Must not be before the start date').first().waitFor()
  await page.context().close()
})

it('D26: corrects a service in place, and D25: asks about the task it affects', async () => {
  const { create, ok, read } = app.api
  const meterId = await create('shipkeeperMeters', { displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'component', id: ids.port }, meterId, ownProcedure: { title: 'Oil change', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  const { task } = await ok('recordService', { definitionId: schedule, completion: { serviceDate: '2026-03-01', dateQuality: 'actual', reading: { meterId, quality: 'actual', physicalReading: 920 * HOUR } } })
  await ok('createNextOccurrence', { definitionId: schedule })
  const page = await app.open(`#/history/${task.id}`, { size: 'phone' })
  await page.getByRole('button', { name: 'Correct details' }).click()
  const reading = page.getByRole('textbox', { name: 'Meter reading' })
  expect(await reading.inputValue()).toBe('920')
  await reading.fill('925')
  await withFilters(page, () => pick(page, 'Done by', 'Harbor'))
  await expectNoSideScroll(page)
  await page.getByRole('button', { name: 'Save corrections' }).click()
  await page.getByText('The outstanding task needs your decision').waitFor()
  expect(await read('shipkeeperTasks', task.id)).toMatchObject({ completion: { performerId: ids.yard, serviceDate: '2026-03-01', reading: { physicalReading: 925 * HOUR } } })
  expect((await ok('listServiceHistory', { search: 'Oil change' })).items.filter((i: any) => i.task.title === 'Oil change')).toHaveLength(1)
  expect(await page.getByRole('link', { name: 'Review' }).getAttribute('href')).toBe(`#/schedules/${schedule}/review`)
  const { revision } = await read('shipkeeperDefinitions', schedule)
  const pending = (await read('shipkeeperDefinitions', schedule)).schedule.conflict.taskId
  await ok('resolveScheduleConflict', { definitionId: schedule, expectedRevision: revision, taskRevision: (await read('shipkeeperTasks', pending)).revision, resolution: 'reschedule' })
  await settles(() => page.getByText('The outstanding task needs your decision').count()).toBe(0)
  expect((await ok('getForecast', { definitionId: schedule })).due.usage).toBe(1025 * HOUR)
  await page.context().close()
})

it('D26: keeps the draft when the service is corrected elsewhere', async () => {
  const id = await service('Flush coolant', 'port', { serviceDate: '2026-04-01', dateQuality: 'actual' })
  const page = await app.open(`#/history/${id}`)
  await page.getByRole('button', { name: 'Correct details' }).click()
  await page.getByLabel('Service notes').fill('Used the long-life type.')
  const { revision } = await app.api.read('shipkeeperTasks', id)
  await app.api.ok('correctService', { taskId: id, expectedRevision: revision, cost: '55', currency: 'USD' }, 'second')
  await page.getByText('This was changed elsewhere').waitFor()
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await page.getByRole('button', { name: 'Save corrections' }).click()
  await page.getByText('Service corrected.').waitFor()
  expect((await app.api.read('shipkeeperTasks', id)).completion).toMatchObject({ notes: 'Used the long-life type.', cost: '55', currency: 'USD' })
  await page.context().close()
})

it.each(ALL)('D27: undoes a mistaken completion and names the occurrence it cancels, on a %s', async (size) => {
  const { create, ok, read } = app.api
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'component', id: ids.starboard }, ownProcedure: { title: `Service ${size} filters`, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  await ok('recordService', { definitionId: schedule, completion: { serviceDate: '2025-02-01', dateQuality: 'actual' } })
  const { task } = await ok('createNextOccurrence', { definitionId: schedule })
  await ok('completeTask', { taskId: task.id, expectedRevision: (await read('shipkeeperTasks', task.id)).revision, completion: { serviceDate: '2026-02-01', dateQuality: 'actual', documentIds: [ids.invoice] } })
  const { task: next } = await ok('createNextOccurrence', { definitionId: schedule })
  const page = await app.open(`#/history/${task.id}`, { size })
  const actions = region(page, 'Change this record')
  expect(await actions.getByRole('button', { name: 'Delete entry' }).count()).toBe(0)
  await actions.getByText('This began as a task, so it cannot be deleted. Undo the completion instead.').waitFor()
  await expectNoSideScroll(page)
  await actions.getByRole('button', { name: 'Undo completion' }).click()
  const asked = question(page)
  await asked.getByText(/The next occurrence, Service .* filters, due Feb 1, 2027, is already on the task list\. It will be canceled/).waitFor()
  await asked.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect((await read('shipkeeperTasks', task.id)).state).toBe('completed')
  await actions.getByRole('button', { name: 'Undo completion' }).click()
  await page.getByRole('button', { name: 'Undo and cancel the next one' }).click()
  await settles(() => new URL(page.url()).hash).toBe(`#/tasks/${task.id}`)
  expect(await read('shipkeeperTasks', task.id)).toMatchObject({ state: 'pending', completion: null, documentIds: [], due: { date: '2026-02-01' } })
  expect((await read('shipkeeperTasks', next.id)).state).toBe('canceled')
  expect((await read('shipkeeperDocuments', ids.invoice!)).title).toBe('Yard invoice 1042')
  await page.context().close()
})

it('D81: deletes a duplicate entry, keeping the other and the shared invoice', async () => {
  const { create, ok, read } = app.api
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'component', id: ids.pump }, ownProcedure: { title: 'Check pump seals', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const enter = async () => (await ok('recordService', { definitionId: schedule, completion: { serviceDate: '2026-05-10', dateQuality: 'actual', documentIds: [ids.invoice] } })).task.id
  const [kept, duplicate] = [await enter(), await enter()]
  const page = await app.open(`#/history/${duplicate}`)
  const actions = region(page, 'Change this record')
  expect(await actions.getByRole('button', { name: 'Undo completion' }).count()).toBe(0)
  await actions.getByText(/Delete the entry instead/).waitFor()
  await actions.getByRole('button', { name: 'Delete entry' }).click()
  await question(page).getByText(/the link to 1 document\. The document itself stays in Documents/).waitFor()
  await question(page).getByRole('button', { name: 'Delete entry' }).click()
  // Another entry opens in its place.
  await settles(() => new URL(page.url()).hash).toMatch(new RegExp(`^#/history/(?!${duplicate})`))
  expect((await ok('listServiceHistory', { search: 'pump seals' })).items.map((i: any) => i.task.id)).toEqual([kept])
  expect((await read('shipkeeperTasks', kept)).documentIds).toEqual([ids.invoice])
  expect((await ok('getForecast', { definitionId: schedule })).due.date).toBe('2027-05-10')
  await page.context().close()
})

it('D27: offers a follow-up, and a read-only account no changes', async () => {
  const page = await app.open(`#/history/${ids.first}`)
  expect(await page.getByRole('link', { name: 'Create follow-up' }).getAttribute('href')).toBe(`#/tasks/new?followUp=${ids.first}`)
  await app.api.ok('createFollowUp', { taskId: ids.first, title: 'Oil still leaks' })
  await page.getByText('Other tasks refer to this entry.').waitFor()
  await page.getByRole('link', { name: 'Oil still leaks' }).waitFor()
  await page.context().close()
  const guest = await app.open(`#/history/${ids.first}`, { as: 'reader' })
  await guest.getByRole('heading', { name: 'About the task' }).waitFor()
  expect(await guest.getByRole('heading', { name: 'Change this record' }).count()).toBe(0)
  await guest.context().close()
})

// Entering past work

const open = (path: string, size: (typeof ALL)[number]) => app.open(path, { size })
it.each(ALL)('D43, D42: starts unknown, finds what is recorded and links evidence added in place, on a %s', async (size) => {
  const { create, ok, read } = app.api
  const title = `Test the bilge alarm ${size}`
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const page = await open('#/history/new', size)
  await pick(page, 'Schedule', title)
  await page.getByText('Nothing similar is recorded').waitFor()
  await page.getByText('No date will be recorded.').waitFor()
  await page.getByRole('button', { name: 'Add a document' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'alarm_test.txt', mimeType: 'text/plain', buffer: Buffer.from('Alarm sounded.') })
  expect(await dialog.getByLabel('Title').inputValue()).toBe('alarm test')
  await dialog.getByRole('textbox', { name: 'Type' }).or(dialog.getByRole('combobox', { name: 'Type' })).first().fill('Report')
  await expectNoSideScroll(page)
  await dialog.getByRole('button', { name: 'Upload' }).click()
  await dialog.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const first = (await ok('listServiceHistory', { search: title })).items
  expect(first).toHaveLength(1)
  expect(first[0].task).toMatchObject({ definitionId: schedule, backfilled: true, completion: { serviceDate: null, dateQuality: 'unknown', reading: null, performerId: null, cost: null } })
  const [document] = first[0].task.documentIds
  expect(await read('shipkeeperDocuments', document)).toMatchObject({ title: 'alarm test', type: 'report', originalFilename: 'alarm_test.txt' })

  // The next one from the same paper reuses the document, and an undated twin is questioned.
  await page.getByRole('button', { name: 'Enter another from the same documents' }).click()
  await pick(page, 'Schedule', title)
  await region(page, /^Already in your records/).getByRole('link', { name: new RegExp(title) }).waitFor()
  await page.getByRole('button', { name: 'Record service' }).click()
  await question(page).getByRole('button', { name: 'Go back' }).click()
  await choose(page, 'How well the service date is known', 'Estimate')
  await page.getByLabel('Service date', { exact: true }).fill('2026-05-10')
  await page.getByRole('button', { name: 'Record service' }).click()
  await question(page).getByRole('button', { name: 'Record another' }).click()
  await page.getByText('Service recorded').waitFor()
  const both = (await ok('listServiceHistory', { search: title })).items
  expect(both.map((i: any) => i.task.documentIds)).toEqual([[document], [document]])
  expect((await ok('getForecast', { definitionId: schedule })).due).toMatchObject({ date: '2027-05-10', dateQuality: 'estimated' })
  await page.context().close()
})

it('D43, D28: enters other work with an unknown performer, keeping entries when the server refuses', async () => {
  const page = await app.open('#/history/new')
  await choose(page, 'Kind of service', 'Other task')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Say what was done').waitFor()
  await page.getByLabel('Task done').fill('Change oil')
  await pick(page, 'For', 'Port Engine')
  await region(page, /^Already in your records/).getByRole('link', { name: /Change oil/ }).waitFor()
  await page.getByLabel('Task done').fill('Paint the block')
  await page.getByLabel('Cost').fill('250')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Choose one').waitFor()
  await pick(page, 'Currency', 'USD')
  await choose(page, 'How well the service date is known', 'Exact date')
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(3))
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service cannot be in the future').waitFor()
  expect(await page.getByLabel('Cost').inputValue()).toBe('250')
  await page.getByLabel('Service date', { exact: true }).fill('2024-06-01')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByRole('link', { name: 'Open the record' }).click()
  await page.getByRole('heading', { name: 'Paint the block', level: 1 }).waitFor()
  const [item] = (await app.api.ok('listServiceHistory', { search: 'Paint the block' })).items
  expect(item.task.completion).toMatchObject({ serviceDate: '2024-06-01', cost: '250', currency: 'USD', performerId: null })
  await page.context().close()
})

it('D66, D43: asks which counter a past reading came from after a replacement', async () => {
  const { create, ok, read } = app.api
  const meterId = await create('shipkeeperMeters', { displayName: 'Generator hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  await ok('recordReading', { meterId, physicalReading: 2450 * HOUR, observedAt: '2026-06-01T12:00:00Z' })
  await ok('confirmMeterReset', { meterId, expectedRevision: (await read('shipkeeperMeters', meterId)).revision, kind: 'replacement', effectiveAt: '2026-06-02T12:00:00Z', reason: 'Screen failed', finalCumulative: 2450 * HOUR, initialPhysical: 0 })
  await ok('recordReading', { meterId, physicalReading: 150 * HOUR, observedAt: '2026-11-01T12:00:00Z' })
  const before = await read('shipkeeperMeters', meterId)
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, meterId, ownProcedure: { title: 'Generator oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  const page = await app.open(`#/history/new?schedule=${schedule}`)
  await choose(page, 'How well the reading is known', 'Actual')
  await page.getByRole('textbox', { name: 'Meter reading' }).fill('2400')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Choose the counter, or set the reading to Unknown').waitFor()
  await page.getByLabel(/^Original counter/).check()
  await page.getByText('2,400 h', { exact: true }).waitFor()
  // A date settles it, so the question goes away.
  await choose(page, 'How well the service date is known', 'Exact date')
  await page.getByLabel('Service date', { exact: true }).fill('2026-08-01')
  await settles(() => page.getByText('Which counter showed this reading?').count()).toBe(0)
  await page.getByRole('textbox', { name: 'Meter reading' }).fill('100')
  await page.getByText('2,550 h', { exact: true }).waitFor()
  await choose(page, 'How well the service date is known', 'Unknown')
  await page.getByLabel(/^Replacement counter/).check()
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const [item] = (await ok('listServiceHistory', { search: 'Generator oil' })).items
  expect(item.task.completion.reading).toMatchObject({ physicalReading: 100 * HOUR, cumulativeReading: 2550 * HOUR })
  expect(await read('shipkeeperMeters', meterId)).toEqual(before)
  await page.context().close()
})

it('D25, D43: says nothing is recorded yet when outstanding work needs a decision', async () => {
  const { create, ok } = app.api
  const schedule = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Service life raft', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  await ok('recordService', { definitionId: schedule, completion: { serviceDate: '2024-04-01', dateQuality: 'actual' } })
  await ok('createNextOccurrence', { definitionId: schedule })
  const page = await app.open(`#/history/new?schedule=${schedule}`)
  await region(page, /^Already in your records/).getByRole('link', { name: /Service life raft.*To do/ }).waitFor()
  await choose(page, 'How well the service date is known', 'Exact date')
  await page.getByLabel('Service date', { exact: true }).fill('2026-04-01')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByRole('alert').getByText('Nothing has been recorded yet').waitFor()
  expect((await ok('listServiceHistory', { search: 'life raft' })).total).toBe(1)
  expect(await page.getByRole('link', { name: 'Review and decide' }).getAttribute('href')).toBe(`#/schedules/${schedule}/review`)
  // A second entry for the same schedule has to wait.
  await page.getByRole('button', { name: 'Enter another' }).click()
  await pick(page, 'Schedule', 'Service life raft')
  await page.getByText('Review this schedule first').waitFor()
  expect(await page.getByRole('button', { name: 'Record service' }).isDisabled()).toBe(true)
  await page.context().close()
})

it('keeps the filters close together, one under another', async () => {
  const page = await app.open('#/history', { size: 'desktop' })
  await page.getByRole('button', { name: /^Filters/ }).click()
  const dialog = page.getByRole('dialog')
  const box = async (label: string) => (await dialog.getByLabel(label, { exact: true }).first().boundingBox())!
  const [from, through] = [await box('From'), await box('Through')]
  // The field below starts about one label's height after the one above ends.
  expect(through.y - (from.y + from.height)).toBeLessThan(48)
  await page.context().close()
})
