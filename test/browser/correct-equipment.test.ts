// Moving finished work to the equipment it was really done on (D122).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, LIST, pick, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { region } from './records.js'

let app: App
const ids: Record<string, string> = {}
const SIZES: Size[] = ['phone', 'desktop']
const unit = (id: string) => ({ kind: 'component', id })
const service = async (title: string, target: object, completion: object = {}, more: object = {}) =>
  (await app.api.ok('recordService', { title, target, completion: { serviceDate: '2026-04-01', dateQuality: 'actual', ...completion }, ...more })).task.id as string
const task = (id: string) => app.api.read('shipkeeperTasks', id)
const correct = async (id: string, change: object) => app.api.ok('correctService', { taskId: id, expectedRevision: (await task(id)).revision, ...change }, 'second')

beforeAll(async () => {
  app = await startApp()
  const { create, ok, read } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.room = await create('shipkeeperLocations', { name: 'Engine Room' })
  const add = (displayName: string, more: object = {}) => create('shipkeeperComponents', { displayName, locationId: ids.room, systemIds: [ids.system], ...more })
  ids.port = await add('Port Engine')
  ids.starboard = await add('Starboard Engine')
  ids.portHours = await create('shipkeeperMeters', { componentId: ids.port, displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  ids.starboardHours = await create('shipkeeperMeters', { componentId: ids.starboard, displayName: 'Starboard hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  // The replacement has the name of the unit it took the place of, as it does by default, and takes over its meter.
  ids.oldPump = await add('Raw Water Pump', { serialNumber: 'P-100' })
  ids.pumpHours = await create('shipkeeperMeters', { componentId: ids.oldPump, displayName: 'Pump hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const { replacementId } = await ok('retireComponent', { componentId: ids.oldPump, expectedRevision: (await read('shipkeeperComponents', ids.oldPump)).revision, replacement: { displayName: 'Raw Water Pump', serialNumber: 'P-200', locationId: ids.room, systemIds: [ids.system] } })
  ids.newPump = replacementId
  ids.schedule = await create('shipkeeperDefinitions', { target: unit(ids.port), ownProcedure: { title: 'Change oil', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  ids.scheduled = (await ok('recordService', { definitionId: ids.schedule, completion: { serviceDate: '2026-02-01', dateQuality: 'actual' } })).task.id
})
afterEach(() => app.closePages())
afterAll(() => app?.close())

const form = (page: Page) => region(page, 'Correct details')
const target = (page: Page) => form(page).getByRole('combobox', { name: 'For' }).or(form(page).getByRole('textbox', { name: 'For' })).first()
const save = (page: Page) => page.getByRole('button', { name: 'Save corrections' }).click()
async function open(path: string, size: Size = 'desktop', as?: 'writer' | 'reader') {
  const page = await app.open(path, { size, as })
  return page
}
async function startCorrecting(id: string, size?: Size, query = '') {
  const page = await open(`#/history/${id}${query}`, size)
  await page.getByRole('button', { name: 'Correct details' }).click()
  await target(page).waitFor()
  return page
}
const listed = (page: Page) => page.locator(`${LIST} a[href*="#/history/"]`).evaluateAll((links) => links.flatMap((a) => /#\/history\/([0-9a-f-]{36})/.exec(a.getAttribute('href')!)?.[1] ?? []))

describe('Correct details', () => {
  it.each(SIZES)('moves one-off work to a retired unit, which is told apart from the one with the same name, on a %s', async (size) => {
    const id = await service(`Rebuild pump ${size}`, unit(ids.newPump!), { cost: '85', currency: 'USD', notes: 'New seals', reading: { meterId: ids.pumpHours, quality: 'actual', physicalReading: 40 * HOUR } })
    const page = await open(`#/history/${id}`, size)
    await region(page, 'Change this record').getByText('Fix what it was for, the date, reading, performer, cost, notes or documents. It stays one service.').waitFor()
    await page.getByRole('button', { name: 'Correct details' }).click()
    // The name alone fits two units.
    await settles(() => target(page).inputValue()).toBe('Raw Water Pump')
    await form(page).getByText('S/N P-200 · Engine Room').waitFor()
    await target(page).fill('P-100')
    await page.getByRole('option', { name: /Raw Water Pump.*Retired · S\/N P-100/ }).click()
    await form(page).getByText('Retired · S/N P-100 · Engine Room').or(form(page).getByText('Retired · S/N P-100')).first().waitFor()
    // Its meter moved to the replacement, so nothing is wrong with the reading.
    expect(await form(page).getByText('Check the meter reading').count()).toBe(0)
    await expectNoSideScroll(page)
    await shot(page, `correct-retired-${size}`)
    await save(page)
    await page.getByText('Service corrected. It is now for Raw Water Pump (retired).').waitFor()
    await page.locator(`${DETAIL} header`).getByText('Retired', { exact: true }).waitFor()
    expect(await task(id)).toMatchObject({ target: unit(ids.oldPump!), completion: { cost: '85', notes: 'New seals', serviceDate: '2026-04-01' } })
    await expectNoSideScroll(page)
    await shot(page, `corrected-retired-${size}`)
  })

  it.each(SIZES)('asks about a reading from a meter of the old unit, and leaves it unless told otherwise, on a %s', async (size) => {
    const reading = { meterId: ids.portHours, quality: 'actual', physicalReading: 920 * HOUR }
    const id = await service(`Replace belt ${size}`, unit(ids.port!), { reading })
    const page = await startCorrecting(id, size)
    const note = form(page).getByText('The reading is from Port hours, a meter of Port Engine. It stays with this service.')
    expect(await note.count()).toBe(0)
    await pick(page, 'For', 'Starboard')
    await note.waitFor()
    await expectNoSideScroll(page)
    await shot(page, `correct-reading-${size}`)
    // Back to the first unit, there is nothing to ask.
    await pick(page, 'For', 'Port Engine')
    await settles(() => note.count()).toBe(0)
    await pick(page, 'For', 'Starboard')
    await save(page)
    await page.getByText('Service corrected. It is now for Starboard Engine.').waitFor()
    expect(await task(id)).toMatchObject({ target: unit(ids.starboard!), completion: { reading: { meterId: ids.portHours, physicalReading: 920 * HOUR } } })

    // It was read on the other counter after all.
    await page.getByRole('button', { name: 'Correct details' }).click()
    await pick(page, 'Meter', 'Starboard hours')
    expect(await page.getByRole('textbox', { name: 'Meter reading' }).inputValue()).toBe('920')
    await save(page)
    await settles(async () => (await task(id)).completion.reading.meterId).toBe(ids.starboardHours)
    // And then there was none.
    await page.getByRole('button', { name: 'Correct details' }).click()
    await form(page).getByRole('combobox', { name: 'Meter', exact: true }).or(form(page).getByRole('textbox', { name: 'Meter', exact: true })).first().waitFor()
    await form(page).getByLabel('Clear selection').nth(1).click()
    await save(page)
    await settles(async () => (await task(id)).completion.reading).toBeNull()
  })

  it('keeps scheduled work with its schedule, and says why', async () => {
    for (const size of SIZES) {
      const page = await open(`#/history/${ids.scheduled}`, size)
      await region(page, 'Change this record').getByText('Fix the date, reading, performer, cost, notes or documents. It stays one service.').waitFor()
      await page.getByRole('button', { name: 'Correct details' }).click()
      await form(page).getByText('This service belongs to the schedule Change oil, so it stays with Port Engine.').waitFor()
      expect(await target(page).count()).toBe(0)
      await expectNoSideScroll(page)
      await shot(page, `correct-scheduled-${size}`)
      await form(page).getByLabel('Service notes').fill(`Seen on a ${size}`)
      await save(page)
      await page.getByText('Service corrected.', { exact: true }).waitFor()
      expect(await task(ids.scheduled!)).toMatchObject({ target: unit(ids.port!), completion: { notes: `Seen on a ${size}` } })
      await page.context().close()
    }
  })

  it('stays open beside a list that no longer has it, and says where it went', async () => {
    const [id, other] = [await service('Clean strainer', unit(ids.starboard!), { cost: '40', currency: 'USD' }), await service('Tighten mounts', unit(ids.starboard!), { cost: '2', currency: 'EUR' })]
    const query = `?component=${ids.starboard}&search=${encodeURIComponent('starboard')}`
    const page = await startCorrecting(id, 'desktop', query)
    await settles(async () => (await listed(page)).includes(id)).toBe(true)
    const before = (await listed(page)).length
    await pick(page, 'For', 'Port Engine')
    await save(page)
    await page.getByText('Service corrected. It is now for Port Engine.').waitFor()
    await settles(() => listed(page)).not.toContain(id)
    expect(await listed(page)).toContain(other)
    expect((await listed(page)).length).toBe(before - 1)
    await settles(() => page.locator(LIST).getByText('€2.00', { exact: true }).count()).toBeGreaterThan(0)
    // The service itself is still there, with its new equipment, and Back or the filters bring no surprise.
    expect(new URL(page.url()).hash).toBe(`#/history/${id}${query}`)
    await page.locator(`${DETAIL} header`).getByRole('link', { name: 'Port Engine' }).waitFor()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await settles(() => listed(page)).toContain(id)
  })

  it('leaves the list on a phone, where the filter stays for the way back', async () => {
    const id = await service('Paint block', unit(ids.starboard!))
    const page = await open(`#/history?component=${ids.starboard}`, 'phone')
    await page.locator(`${LIST} a[href*="${id}"]`).click()
    await page.getByRole('button', { name: 'Correct details' }).click()
    await pick(page, 'For', 'Vessel', 'The boat as a whole')
    await save(page)
    await page.getByText('Service corrected. It is now for Vessel.').waitFor()
    expect((await task(id)).target).toEqual({ kind: 'vessel' })
    await page.locator('main header').getByRole('link', { name: 'History' }).click()
    // The list is shown as it was until it is read again.
    await settles(async () => { const now = await listed(page); return now.length > 0 && !now.includes(id) }).toBe(true)
  })

  it('asks when two people correct it at once, and keeps what each of them changed', async () => {
    const id = await service('Align shaft', unit(ids.port!))
    // Someone else moves it while the notes are being written.
    let page = await startCorrecting(id)
    await form(page).getByLabel('Service notes').fill('Within 0.1 mm')
    await correct(id, { target: unit(ids.starboard!) })
    await page.getByText('This was changed elsewhere').waitFor()
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await settles(() => target(page).inputValue()).toBe('Starboard Engine')
    await save(page)
    await page.getByText('Service corrected.', { exact: true }).waitFor()
    expect(await task(id)).toMatchObject({ target: unit(ids.starboard!), completion: { notes: 'Within 0.1 mm' } })
    // And the other way round.
    page = await startCorrecting(id)
    await pick(page, 'For', 'Port Engine')
    await correct(id, { cost: '55', currency: 'USD' })
    await page.getByText('This was changed elsewhere').waitFor()
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await settles(() => target(page).inputValue()).toBe('Port Engine')
    await save(page)
    await page.getByText('Service corrected. It is now for Port Engine.').waitFor()
    expect(await task(id)).toMatchObject({ target: unit(ids.port!), completion: { cost: '55', notes: 'Within 0.1 mm' } })
  })

  it('keeps what was typed when someone else moves the service and its reading to another meter', async () => {
    const reading = (meterId: string, hours: number) => ({ meterId, quality: 'actual', physicalReading: hours * HOUR })
    const id = await service('Adjust valves', unit(ids.port!), { reading: reading(ids.portHours!, 700) })
    let page = await startCorrecting(id)
    await form(page).getByLabel('Service notes').fill('Two were tight')
    await correct(id, { target: unit(ids.starboard!), reading: reading(ids.starboardHours!, 710) })
    await page.getByText('This was changed elsewhere').waitFor()
    expect(await form(page).getByLabel('Service notes').inputValue()).toBe('Two were tight')
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await settles(() => target(page).inputValue()).toBe('Starboard Engine')
    await save(page)
    await page.getByText('Service corrected.', { exact: true }).waitFor()
    expect(await task(id)).toMatchObject({ target: unit(ids.starboard!), completion: { notes: 'Two were tight', reading: { meterId: ids.starboardHours, physicalReading: 710 * HOUR } } })

    // A number that was typed for one meter never ends up on another.
    page = await startCorrecting(id)
    await page.getByRole('textbox', { name: 'Meter reading' }).fill('715')
    await correct(id, { target: unit(ids.port!), reading: reading(ids.portHours!, 700) })
    await page.getByText('This was changed elsewhere').waitFor()
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await page.getByText('You had entered 715 h for Starboard hours. The meter of this service is Port hours now, so the reading was cleared.').waitFor()
    await page.getByRole('textbox', { name: 'Meter reading' }).fill('700')
    await save(page)
    await settles(async () => (await task(id)).target).toEqual(unit(ids.port!))
    expect((await task(id)).completion.reading).toMatchObject({ meterId: ids.portHours, physicalReading: 700 * HOUR })
  })

  it('is not offered to an account that may only read', async () => {
    const id = await service('Check anodes', unit(ids.port!))
    const page = await open(`#/history/${id}`, 'desktop', 'reader')
    await page.getByRole('heading', { name: 'About the task' }).waitFor()
    expect(await page.getByRole('button', { name: 'Correct details' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: /^Edit the/ }).count()).toBe(0)
  })
})

describe('the edit form of finished work', () => {
  /** The mark of a required field is part of its label, but not of its name. */
  const field = (page: Page, name: string) => {
    const place = page.locator(DETAIL)
    return place.getByRole('textbox', { name, exact: true }).or(place.getByRole('combobox', { name, exact: true })).or(place.getByLabel(name, { exact: true })).first()
  }

  it.each(SIZES)('offers only what can be saved, and leads to Correct details, on a %s', async (size) => {
    const job = await app.api.create('shipkeeperTasks', { title: `Yard period ${size}`, target: unit(ids.port!) })
    const id = await app.api.create('shipkeeperTasks', { title: `Seal hatch ${size}`, target: unit(ids.port!), parentTaskId: job, readingMeterId: ids.portHours, due: { date: '2026-05-01' } })
    await app.api.ok('completeTask', { taskId: id, expectedRevision: 1, completion: { serviceDate: '2026-05-02', dateQuality: 'actual', reading: { meterId: ids.portHours, quality: 'actual', physicalReading: (size === 'phone' ? 930 : 940) * HOUR, observedAt: '2026-05-02T12:00:00Z' } } })
    const page = await open(`#/history/${id}`, size)
    await page.getByRole('link', { name: 'Edit the title, category or assignee' }).click()
    await field(page, 'Title').waitFor()
    for (const gone of ['For', 'Due date', 'Or due at a meter reading', 'Meter to read', 'Part of']) expect(await field(page, gone).count(), gone).toBe(0)
    await page.getByText(/To change what it was for, the date, the reading or the cost, open the service and choose Correct details\./).waitFor()
    await expectNoSideScroll(page)
    await shot(page, `edit-finished-${size}`)
    await field(page, 'Title').fill(`Seal the hatch ${size}`)
    await field(page, 'Notes').fill('Two coats')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Task saved.').waitFor()
    expect(await task(id)).toMatchObject({ title: `Seal the hatch ${size}`, notes: 'Two coats', target: unit(ids.port!), parentTaskId: job, readingMeterId: ids.portHours, due: { date: '2026-05-01' } })

    await page.getByRole('link', { name: 'Edit the title, category or assignee' }).click()
    await page.getByRole('link', { name: 'the service', exact: true }).click()
    await page.getByRole('button', { name: 'Correct details' }).click()
    await target(page).waitFor()
  })

  it('has no title for scheduled work, and says so before it is opened', async () => {
    const page = await open(`#/history/${ids.scheduled}`)
    await page.getByRole('link', { name: 'Edit the category, assignee or notes' }).click()
    await page.getByText(/^The title and equipment come from the schedule\. To change the date, the reading or the cost, open the service/).waitFor()
    for (const gone of ['Title', 'For', 'Due date', 'Meter to read', 'Part of']) expect(await field(page, gone).count(), gone).toBe(0)
    await field(page, 'Notes').fill('Filter was tight')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Task saved.').waitFor()
    expect((await task(ids.scheduled!)).notes).toBe('Filter was tight')
  })

  it('keeps what was typed when the task is finished meanwhile, and says what can no longer change', async () => {
    const id = await app.api.create('shipkeeperTasks', { title: 'Oil the hinges', target: unit(ids.port!) })
    const page = await open(`#/tasks/${id}/edit`)
    // All that a finished task lacks is there while it is open.
    for (const name of ['For', 'Due date', 'Or due at a meter reading', 'Meter to read', 'Part of']) await field(page, name).waitFor()
    await field(page, 'Notes').fill('Use the light oil')
    await pick(page, 'For', 'Starboard')
    await app.api.ok('completeTask', { taskId: id, expectedRevision: 1, completion: { serviceDate: '2026-05-02', dateQuality: 'actual' } }, 'second')
    await settles(() => page.locator(LIST).locator(`a[href*="${id}"]`).count()).toBe(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('The work is done. Correct the service to change what it was for.').first().waitFor()
    expect(await field(page, 'Notes').inputValue()).toBe('Use the light oil')
    await pick(page, 'For', 'Port Engine')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Task saved.').waitFor()
    expect(await task(id)).toMatchObject({ state: 'completed', notes: 'Use the light oil', target: unit(ids.port!) })
  })
})
