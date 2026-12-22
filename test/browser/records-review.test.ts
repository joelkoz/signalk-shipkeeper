// What a review of these views found. Each of these failed before it was fixed.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, expectNoSideScroll, startApp } from './app.js'
import { choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { csv, downloaded, question, region, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
const yearly = { kind: 'elapsed', interval: 1, unit: 'year' }
const schedule = (title: string, more: object = {}) =>
  app.api.create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title, calendar: yearly }, ...more })
const meter = (displayName: string) => app.api.create('shipkeeperMeters', { displayName, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
const service = async (title: string, completion: object = {}) =>
  (await app.api.ok('recordService', { title, target: vessel, completion: { serviceDate: '2026-02-01', dateQuality: 'actual', ...completion } })).task.id as string
const read = (id: string) => app.api.read('shipkeeperTasks', id)
const revision = async (id: string) => (await read(id)).revision as number
/** Work completed from a task, with the next one not yet due. */
async function completed(title: string, completion: object = {}) {
  const definitionId = await schedule(title)
  await app.api.ok('recordService', { definitionId, completion: { serviceDate: '2024-04-01', dateQuality: 'actual' } })
  const { task } = await app.api.ok('createNextOccurrence', { definitionId })
  await app.api.ok('completeTask', { taskId: task.id, expectedRevision: await revision(task.id), completion: { serviceDate: '2026-02-01', dateQuality: 'actual', ...completion } })
  return { definitionId, taskId: task.id as string }
}
/** A schedule whose outstanding task any later service would contradict. */
async function outstanding(title: string) {
  const definitionId = await schedule(title)
  await app.api.ok('recordService', { definitionId, completion: { serviceDate: '2024-04-01', dateQuality: 'actual' } })
  await app.api.ok('createNextOccurrence', { definitionId })
  return definitionId
}

beforeAll(async () => {
  app = await startApp()
  ids.yard = await app.api.create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.invoice = await upload(app, 'Yard invoice', 'invoice.txt', 'text')
  ids.second = await app.api.create('shipkeeperDocuments', { title: 'Second paper', type: 'report', sourceKind: 'external', locator: 'Binder 3' })
  ids.third = await app.api.create('shipkeeperDocuments', { title: 'Third paper', type: 'report', sourceKind: 'external', locator: 'Binder 4' })
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const hash = (page: Page) => new URL(page.url()).hash
/** Holds matching requests until released. */
async function hold(page: Page, url: string | RegExp, method = 'POST') {
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  let held = 0
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback()
    held++
    await gate
    await route.continue().catch(() => {})
  })
  return { release, count: () => held }
}
const setDate = async (page: Page, date: string) => {
  await choose(page, 'How well the service date is known', 'Exact date')
  await page.getByLabel('Service date', { exact: true }).fill(date)
}
const correct = async (id: string, options: Parameters<App['open']>[1] = {}) => {
  const page = await app.open(`#/history/${id}`, options)
  await page.getByRole('button', { name: 'Correct details' }).click()
  await page.getByLabel('Service notes').waitFor()
  return page
}
const save = (page: Page) => page.getByRole('button', { name: 'Save corrections' }).click()

it('1: says a service still needs a decision to someone who has left, and leads to it', async () => {
  const definitionId = await outstanding('Service the life raft')
  const page = await app.open(`#/history/new?schedule=${definitionId}`)
  await setDate(page, '2026-04-01')
  const gate = await hold(page, /signalk-shipkeeper\/history$/)
  await page.getByRole('button', { name: 'Record service' }).click()
  await settles(gate.count).toBe(1)
  page.on('dialog', (d) => void d.accept())
  await page.getByRole('link', { name: 'People', exact: true }).click()
  gate.release()
  const notice = page.getByRole('alert').filter({ hasText: 'Not recorded yet' })
  await notice.getByText(/Service the life raft needs your decision first/).waitFor()
  expect(await page.getByText('Your earlier change was saved.').count()).toBe(0)
  // Its first entry may have opened by now.
  expect(hash(page)).toMatch(/^#\/people(\/|$)/)
  await notice.getByRole('link', { name: 'Review and decide' }).click()
  await page.getByRole('heading', { name: 'Review a past service' }).waitFor()
  await page.context().close()
})

it.each([null, 'reader'] as const)('2: keeps a service being entered while %s is signed in', async (someone) => {
  const page = await app.open('#/history/new')
  await choose(page, 'Kind of service', 'Other task')
  await page.getByLabel('Task done').fill('Polished the rails')
  await page.getByLabel('Service notes').fill('Two coats.')
  await app.signIn(page.context(), someone)
  if (someone) await page.getByText('reader', { exact: true }).waitFor()
  else await page.getByRole('heading', { name: 'Sign in to ShipKeeper' }).waitFor()
  await app.signIn(page.context(), 'writer')
  await page.getByText('writer', { exact: true }).waitFor()
  await settles(() => page.getByLabel('Task done').isVisible()).toBe(true)
  expect(await page.getByLabel('Task done').inputValue()).toBe('Polished the rails')
  expect(await page.getByLabel('Service notes').inputValue()).toBe('Two coats.')
  await page.context().close()
})

it('3: keeps a correction readable when the completion is undone elsewhere', async () => {
  const { taskId } = await completed('Grease the rudder')
  const page = await correct(taskId)
  await page.getByLabel('Service notes').fill('Bearing was dry.')
  await app.api.ok('undoCompletion', { taskId, expectedRevision: await revision(taskId) }, 'second')
  await page.getByText('This completion was undone').waitFor()
  expect(await page.getByLabel('Service notes').inputValue()).toBe('Bearing was dry.')
  expect(await page.getByRole('button', { name: 'Save corrections' }).isDisabled()).toBe(true)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByText('This task is not completed').waitFor()
  await page.context().close()
})

it('3: stops showing a service that was deleted elsewhere, but keeps a correction to it', async () => {
  const id = await service('Entered by mistake')
  const reading = await app.open(`#/history/${id}`)
  await region(reading, 'Change this record').waitFor()
  const correcting = await correct(id)
  await correcting.getByLabel('Service notes').fill('Copy me.')
  await app.api.ok('deleteServiceEntry', { taskId: id, expectedRevision: await revision(id) }, 'second')
  await reading.getByText('This record no longer exists.').waitFor()
  expect(await region(reading, 'Change this record').count()).toBe(0)
  await correcting.getByText('This service was deleted').waitFor()
  expect(await correcting.getByLabel('Service notes').inputValue()).toBe('Copy me.')
  await reading.context().close()
  await correcting.context().close()
})

it('4: adding a document keeps one that someone else linked meanwhile', async () => {
  const id = await service('Service the winches', { documentIds: [ids.invoice] })
  const page = await correct(id)
  const gate = await hold(page, '**/documents/*/content?*')
  await page.getByRole('button', { name: 'Add a document' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'winch photo.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await dialog.getByRole('textbox', { name: 'Type' }).or(dialog.getByRole('combobox', { name: 'Type' })).first().fill('photo')
  await dialog.getByRole('button', { name: 'Upload' }).click()
  await settles(gate.count).toBe(1)
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: id, documentId: ids.second }, 'second')
  await page.getByText(/^Second paper/).first().waitFor()
  gate.release()
  await dialog.waitFor({ state: 'detached' })
  await save(page)
  await page.getByText('Service corrected.').waitFor()
  expect((await read(id)).documentIds).toHaveLength(3)
  expect((await read(id)).documentIds).toEqual(expect.arrayContaining([ids.invoice, ids.second]))
  await page.context().close()
})

it('4: keeping my edits keeps what each person linked and unlinked', async () => {
  const id = await service('Service the furler', { documentIds: [ids.invoice] })
  const page = await correct(id)
  await pick(page, 'Documents', 'Third')
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: id, documentId: ids.second }, 'second')
  await app.api.ok('unlinkDocument', { ownerKind: 'task', ownerId: id, documentId: ids.invoice }, 'second')
  await page.getByText('This was changed elsewhere').waitFor()
  await settles(async () => (await page.getByRole('button', { name: 'Keep my edits' }).click(), page.getByText('This was changed elsewhere').count())).toBe(0)
  await save(page)
  await page.getByText('Service corrected.').waitFor()
  expect([...(await read(id)).documentIds].sort()).toEqual([ids.second!, ids.third!].sort())
  await page.context().close()
})

const startUpload = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })
  await page.getByRole('textbox', { name: 'Type' }).or(page.getByRole('combobox', { name: 'Type' })).first().fill('report')
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
}
const titles = async () => Object.values<any>(await app.api.list('shipkeeperDocuments')).map((d) => d.title)

it('5: never sends an upload again once it was stopped and discarded', async () => {
  const page = await app.open('#/documents')
  let posts = 0
  await page.route('**/documents/*/content?*', async (route) => {
    if (++posts === 1) return route.abort('connectionreset')
    await route.continue()
  })
  const check = await hold(page, /resources\/shipkeeperDocuments\/[0-9a-f-]{36}$/, 'GET')
  await startUpload(page, 'private letter.txt')
  // The answer was lost, and the app is about to find out what happened.
  await settles(check.count).toBe(1)
  await page.getByRole('button', { name: 'Stop upload' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  // It has left, so nothing may promise that it was not saved.
  await page.getByRole('dialog', { name: 'Close while saving?' }).getByRole('button', { name: 'Close', exact: true }).last().click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  check.release()
  await page.getByText(/^The upload was stopped|added to Documents|earlier change was saved/).first().waitFor()
  expect(posts).toBe(1)
  expect(await titles()).not.toContain('private letter')
  await page.context().close()
})

it('10: says so when the file had already arrived, and keeps a title changed before trying again', async () => {
  const page = await app.open('#/documents')
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  let arrived = false
  await page.route('**/documents/*/content?*', async (route) => {
    const response = await route.fetch()
    arrived = true
    await gate
    await route.fulfill({ response }).catch(() => {})
  })
  await startUpload(page, 'survey.txt')
  await settles(() => arrived).toBe(true)
  await page.getByRole('button', { name: 'Stop upload' }).click()
  await page.getByText('The file had already arrived when you stopped, so it is in Documents.').waitFor()
  release()
  await page.unroute('**/documents/*/content?*')
  await page.getByLabel('Title').fill('Hull survey')
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('heading', { name: 'Hull survey', level: 1 }).waitFor()
  expect((await titles()).filter((t) => /survey/i.test(t))).toEqual(['Hull survey'])
  await page.context().close()
})

it('18: a different file brings its own title, but not over one that was typed', async () => {
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  const file = (name: string, mimeType = 'text/plain') => page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name, mimeType, buffer: Buffer.from('x') })
  await file('invoice-A.jpg', 'image/jpeg')
  await file('invoice-B.txt')
  expect(await page.getByLabel('Title').inputValue()).toBe('invoice-B')
  await page.getByLabel('Title').fill('Rigging')
  await file('invoice-C.txt')
  expect(await page.getByLabel('Title').inputValue()).toBe('Rigging')
  await page.context().close()
})

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export service history' })
it('6: a report names no document that was left out, with or without a ZIP', async () => {
  const id = await service('Repair the galley tap', { documentIds: [ids.invoice, ids.second] })
  const page = await app.open('#/history?search=galley')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).getByLabel('Include supporting documents (ZIP)').check()
  await dialog(page).getByRole('checkbox', { name: 'Yard invoice' }).uncheck()
  await dialog(page).getByLabel('Include supporting documents (ZIP)').uncheck()
  const { content } = await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  const [row] = csv(content)
  expect(row).toMatchObject({ 'Service ID': id, 'Documents': 'Second paper', 'Document IDs': ids.second })
  expect(content.toString()).not.toContain('Yard invoice')
  await page.context().close()
})

it('7: choices cannot change while the file is prepared', async () => {
  await service('Repair the windvane', { cost: '75', currency: 'USD', documentIds: [ids.invoice] })
  const page = await app.open('#/history?search=windvane')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).getByText(/\$75\.00/).waitFor()
  const gate = await hold(page, '**/history/export')
  const download = page.waitForEvent('download')
  await dialog(page).getByRole('button', { name: 'Download CSV' }).click()
  await settles(gate.count).toBe(1)
  for (const control of await dialog(page).locator('input').all()) expect(await control.isDisabled()).toBe(true)
  gate.release()
  await download
  await page.context().close()
})

it('13: an export stays open when the window narrows', async () => {
  const id = await service('Replace the bilge hose')
  const page = await app.open(`#/history/${id}`)
  await page.getByRole('region', { name: 'History' }).getByRole('checkbox', { name: /^Select Replace the bilge hose/ }).check()
  await page.getByRole('button', { name: 'Export selected' }).click()
  await dialog(page).getByLabel('Costs', { exact: true }).uncheck()
  await page.setViewportSize({ width: 768, height: 1024 })
  await settles(() => page.getByRole('region', { name: 'History' }).count()).toBe(0)
  expect(await dialog(page).getByLabel('Costs', { exact: true }).isChecked()).toBe(false)
  await page.context().close()
})

it('16: refuses a file that would cover other services than were counted', async () => {
  await service('Test the smoke alarm')
  const page = await app.open('#/history?search=smoke')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).getByRole('status').filter({ hasText: /^1 service/ }).waitFor()
  // Another service arrives between the press and the server's answer.
  await page.route('**/history/export', async (route) => {
    await service('Replace the smoke alarm battery')
    await route.continue()
  })
  await dialog(page).getByRole('button', { name: 'Download CSV' }).click()
  await dialog(page).getByText(/changed since they were counted/).waitFor()
  await page.unroute('**/history/export')
  await dialog(page).getByRole('status').filter({ hasText: /^2 services/ }).waitFor()
  expect(csv((await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())).content)).toHaveLength(2)
  await page.context().close()
})

const reading = (page: Page) => page.getByRole('textbox', { name: 'Meter reading' })
it('8: the meter of a past reading can be corrected', async () => {
  const [port, starboard] = [await meter('Port hours'), await meter('Starboard hours')]
  await app.api.create('shipkeeperMeters', { displayName: 'Dock cycles', quantity: { kind: 'cycles' }, sourceMode: 'manual' })
  const id = await service('Adjust the valves', { reading: { meterId: port, quality: 'actual', physicalReading: 640 * HOUR } })
  const page = await correct(id)
  expect(await reading(page).inputValue()).toBe('640')
  const field = page.getByRole('combobox', { name: 'Meter', exact: true }).or(page.getByRole('textbox', { name: 'Meter', exact: true })).first()
  await field.click()
  expect(await page.getByRole('option', { name: /Dock cycles/ }).count()).toBe(0)
  await page.getByRole('option', { name: /Starboard hours/ }).click()
  expect(await reading(page).inputValue()).toBe('640')
  await save(page)
  await page.getByText('Service corrected.').waitFor()
  expect((await read(id)).completion.reading).toMatchObject({ meterId: starboard, quality: 'actual', physicalReading: 640 * HOUR })
  await page.context().close()
})

const hourly = (title: string, meterId: string) =>
  app.api.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: { title, usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
it('8: an old reading can stay on the meter it came from', async () => {
  const [before, now] = [await meter('Generator, old panel'), await meter('Generator, new panel')]
  const definitionId = await hourly('Generator oil', before)
  await app.api.edit('shipkeeperDefinitions', definitionId, { meterId: now })
  const page = await app.open(`#/history/new?schedule=${definitionId}`)
  await setDate(page, '2025-05-01')
  await pick(page, 'Meter', 'old panel')
  await choose(page, 'How well the reading is known', 'Actual')
  await reading(page).fill('2400')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const [item] = (await app.api.ok('listServiceHistory', { search: 'Generator oil' })).items
  expect(item.task.completion.reading).toMatchObject({ meterId: before, physicalReading: 2400 * HOUR })
  expect((await app.api.ok('getForecast', { definitionId })).due.usage).toBeNull()
  await page.context().close()
})

it('8: a typed reading does not follow the schedule to another meter', async () => {
  const [first, next] = [await meter('Watermaker, first'), await meter('Watermaker, second')]
  const definitionId = await hourly('Watermaker service', first)
  const page = await app.open(`#/history/new?schedule=${definitionId}`)
  await choose(page, 'How well the reading is known', 'Actual')
  await reading(page).fill('310')
  await app.api.edit('shipkeeperDefinitions', definitionId, { meterId: next })
  await page.getByText('You had entered 310 h for Watermaker, first.').waitFor()
  expect(await reading(page).inputValue()).toBe('')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Enter the reading, or choose Unknown').waitFor()
  // It can still be kept on the meter it came from.
  await pick(page, 'Meter', 'first')
  await reading(page).fill('310')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const [item] = (await app.api.ok('listServiceHistory', { search: 'Watermaker service' })).items
  expect(item.task.completion.reading).toMatchObject({ meterId: first, physicalReading: 310 * HOUR })
  await page.context().close()
})

it('11: a pause after a space does not join two words', async () => {
  const page = await app.open('#/history')
  const box = page.getByRole('searchbox')
  await box.pressSequentially('oil ')
  await settles(() => hash(page)).toContain('search=oil')
  // The list has answered, so the address has come back to the box.
  await page.getByRole('status').filter({ hasText: /service/ }).first().waitFor()
  await box.pressSequentially('filter')
  expect(await box.inputValue()).toBe('oil filter')
  await settles(() => hash(page)).toContain('search=oil+filter')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await settles(() => box.inputValue()).toBe('')
  await page.context().close()
})

it('12: undoing says that the meter keeps the reading', async () => {
  const meterId = await meter('Tender hours')
  const definitionId = await hourly('Tender service', meterId)
  await app.api.ok('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'dueNow' })
  const { task } = await app.api.ok('createNextOccurrence', { definitionId })
  await app.api.ok('completeTask', {
    taskId: task.id, expectedRevision: await revision(task.id),
    completion: { serviceDate: app.api.day(), dateQuality: 'actual', updateCurrentMeter: true, reading: { meterId, quality: 'actual', physicalReading: 9999 * HOUR, observedAt: new Date().toISOString() } }
  })
  const page = await app.open(`#/history/${task.id}`)
  await page.getByRole('button', { name: 'Undo completion' }).click()
  await question(page).getByText(/Tender hours keeps the reading of 9,999 h/).waitFor()
  expect(await question(page).getByRole('link', { name: 'correct it in the meter' }).getAttribute('href')).toBe(`#/equipment/meters/${meterId}`)
  await page.context().close()
})

it('20: shows and corrects the scheduled date a service was for', async () => {
  const definitionId = await schedule('Renew the insurance', { ownProcedure: { title: 'Renew the insurance', calendar: { kind: 'fixedAnnual', firstDate: '2024-06-01' } } })
  const { task } = await app.api.ok('recordService', { definitionId, fixedDate: '2024-06-01', completion: { serviceDate: '2024-05-20', dateQuality: 'actual' } })
  const page = await app.open(`#/history/${task.id}`)
  await region(page, 'Service').getByText('Scheduled date it was for').waitFor()
  await region(page, 'Service').getByText('Jun 1, 2024').waitFor()
  await page.getByRole('button', { name: 'Correct details' }).click()
  const field = page.getByLabel('Scheduled date it was for')
  expect(await field.inputValue()).toBe('2024-06-01')
  await field.fill('2024-06-02')
  await save(page)
  await page.getByText('This is not one of the scheduled dates').waitFor()
  await field.fill('2025-06-01')
  await save(page)
  await page.getByText('Service corrected.').waitFor()
  expect((await read(task.id)).completion).toMatchObject({ fixedDate: '2025-06-01', serviceDate: '2024-05-20' })
  // Clearing it counts the work for none.
  await page.getByRole('button', { name: 'Correct details' }).click()
  await field.fill('')
  await save(page)
  await settles(async () => (await read(task.id)).completion.fixedDate).toBeNull()
  await page.context().close()
})

it('14, 22, 23: questions an undated twin, and keeps entries while a match is checked', async () => {
  const definitionId = await schedule('Check the rigging')
  await app.api.ok('recordService', { definitionId, completion: { dateQuality: 'unknown' } })
  const page = await app.open(`#/history/new?schedule=${definitionId}`)
  await setDate(page, '2026-03-03')
  await pick(page, 'Done by', 'Harbor')
  const [tab] = await Promise.all([page.waitForEvent('popup'), region(page, /^Already in your records/).getByRole('link').first().click()])
  await tab.getByRole('heading', { name: 'Check the rigging', level: 1 }).waitFor()
  await tab.close()
  expect(await page.getByLabel('Service date', { exact: true }).inputValue()).toBe('2026-03-03')
  await page.getByRole('button', { name: 'Record service' }).click()
  await question(page).getByText(/may be the same task/).waitFor()
  await question(page).getByRole('button', { name: 'Record another' }).click()
  await page.getByRole('button', { name: 'Enter another', exact: true }).click()
  await pick(page, 'Schedule', 'Check the rigging')
  expect(await page.getByPlaceholder('Not known').inputValue()).toBe('')
  await page.context().close()
})

// From a service to the pages it leads to

it.each(['phone', 'desktop'] as const)('D27: creates a follow-up from a service, on a %s', async (size) => {
  const title = `Stop the leak ${size}`
  const id = await service(title)
  const page = await app.open(`#/history/${id}`, { size })
  await page.getByRole('link', { name: 'Create follow-up' }).click()
  await page.getByRole('heading', { name: 'Add follow-up' }).waitFor()
  await expectNoSideScroll(page)
  await page.getByRole('button', { name: 'Add task' }).click()
  await settles(() => hash(page)).toMatch(/^#\/tasks\/[0-9a-f-]{36}/)
  const followUp = /tasks\/([0-9a-f-]{36})/.exec(hash(page))![1]!
  expect(await read(followUp)).toMatchObject({ title, state: 'pending', followUpOfTaskId: id, parentTaskId: null })
  expect((await read(id)).state).toBe('completed')
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history/${id}`)
  await region(page, 'About the task').getByText('Followed up by').waitFor()
  await page.context().close()
})

it.each(['phone', 'desktop'] as const)('D25: settles a conflict from a corrected service, on a %s', async (size) => {
  const definitionId = await outstanding(`Inspect the keel ${size}`)
  const [item] = (await app.api.ok('listServiceHistory', { search: `keel ${size}` })).items
  const page = await correct(item.task.id, { size })
  await page.getByLabel('Service date', { exact: true }).fill('2024-06-15')
  await save(page)
  await page.getByText('The outstanding task needs your decision').waitFor()
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('heading', { name: 'Review a past service' }).waitFor()
  await page.getByRole('radio', { name: /Keep the task with the new due point/ }).check()
  await page.getByRole('button', { name: 'Save decision' }).click()
  await settles(async () => (await app.api.read('shipkeeperDefinitions', definitionId)).schedule.conflict).toBeNull()
  expect((await app.api.ok('getForecast', { definitionId })).due.date).toBe('2025-06-15')
  await page.context().close()
})

it('D64: attaches a new document while completing a task, and Escape closes one dialog at a time', async () => {
  const taskId = await app.api.create('shipkeeperTasks', { title: 'Replace the anode', target: vessel })
  const page = await app.open(`#/tasks/${taskId}`, { size: 'phone' })
  await page.getByRole('button', { name: 'Complete' }).click()
  const completing = page.getByRole('dialog', { name: 'Complete task' })
  await completing.getByRole('button', { name: 'More details' }).click()
  await completing.getByRole('button', { name: 'Add a document' }).click()
  const adding = page.getByRole('dialog', { name: 'Add a document' })
  await adding.waitFor()
  await page.keyboard.press('Escape')
  await adding.waitFor({ state: 'detached' })
  expect(await completing.isVisible()).toBe(true)
  expect(await question(page).count()).toBe(0)
  await completing.getByRole('button', { name: 'Add a document' }).click()
  await adding.locator('input[type=file]').first().setInputFiles({ name: 'old anode.txt', mimeType: 'text/plain', buffer: Buffer.from('pixels') })
  await adding.getByRole('textbox', { name: 'Type' }).or(adding.getByRole('combobox', { name: 'Type' })).first().fill('photo')
  await adding.getByRole('button', { name: 'Upload' }).click()
  await adding.waitFor({ state: 'detached' })
  await completing.getByRole('button', { name: 'Unlink old anode' }).waitFor()
  await pick(page, 'Documents', 'Second')
  await expectNoSideScroll(page)
  await completing.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('Service recorded.').waitFor()
  const { documentIds } = await read(taskId)
  expect(documentIds).toHaveLength(2)
  expect(documentIds).toContain(ids.second)
  await page.context().close()
})

it('D27: undoing keeps a document linked before the work was done', async () => {
  const taskId = await app.api.create('shipkeeperTasks', { title: 'Reseat the hatch', target: vessel })
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: taskId, documentId: ids.second })
  await app.api.ok('completeTask', { taskId, expectedRevision: await revision(taskId), completion: { serviceDate: '2026-02-01', dateQuality: 'actual', documentIds: [ids.invoice] } })
  const page = await app.open(`#/history/${taskId}`)
  await page.getByRole('button', { name: 'Undo completion' }).click()
  await question(page).getByText(/along with the link to 1 document\. The document itself stays in Documents/).waitFor()
  await question(page).getByText('Documents linked before the task was done stay with it.').waitFor()
  await question(page).getByRole('button', { name: 'Undo completion' }).click()
  await settles(() => hash(page)).toBe(`#/tasks/${taskId}`)
  expect(await read(taskId)).toMatchObject({ state: 'pending', documentIds: [ids.second] })
  await page.context().close()
})
