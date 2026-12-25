// The sections that list records, on the detail pages of every tab. Each can be closed (D118).
// The page of a unit has tests of its own in unit-sections. Set SHOTS_DIR to keep pictures.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { equip, every, openAt } from './boat.js'
import { DETAIL, block, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { upload } from './records.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create, ok, read, day } = app.api
  e = await equip(app.api)
  const engine = { kind: 'component', id: e.port }
  const yard = (ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' }))
  const manual = (ids.manual = await upload(app, 'Pump notes', 'pump.md', `See [the starboard engine](#/equipment/${e.starboard}).`, 'manual', 'text/markdown'))
  const { revision } = await read('shipkeeperDocuments', manual)
  await create('shipkeeperDocuments', { revision, partyId: yard }, manual)
  ids.spare = await create('shipkeeperDocuments', { title: 'Yard quote', type: 'quote', sourceKind: 'external', locator: 'Binder 4' })

  ids.job = await create('shipkeeperTasks', { title: 'Overhaul the cooling', target: engine, assigneeId: yard, due: { date: day(9) } })
  for (const title of ['Drain the coolant', 'Fit the new hoses']) await create('shipkeeperTasks', { title, target: engine, parentTaskId: ids.job })
  await ok('linkDocument', { ownerKind: 'task', ownerId: ids.job, documentId: manual })
  const { task } = await ok('recordService', { definitionId: e.portOil, completion: { dateQuality: 'actual', serviceDate: day(-40), performerId: yard, documentIds: [manual], reading: { meterId: e.portHours, quality: 'actual', physicalReading: 900 * HOUR } } })
  ids.service = task.id
  await ok('linkDocument', { ownerKind: 'model', ownerId: e.diesel, documentId: manual })
  await ok('linkDocument', { ownerKind: 'template', ownerId: e.templates.oil, documentId: manual, section: '4.2' })

  // A schedule of its own for the engine, one that is retired, and those that ask for a reading.
  ids.own = await create('shipkeeperDefinitions', { target: engine, ownProcedure: every(null, 6, 'Rinse the raw water side') })
  ids.asking = await create('shipkeeperDefinitions', { target: engine, ownProcedure: every(null, 12, 'Log the hours'), readingMeterId: e.portHours })
  ids.reminder = await create('shipkeeperDefinitions', { target: engine, ownProcedure: every(null, 1, 'Read the hours'), readingMeterId: e.portHours, completedByReading: true })
  const old = await create('shipkeeperComponents', { displayName: 'Wing engine', modelId: e.diesel, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
  ids.oldTarget = `component:${old}`
  await ok('retireComponent', { componentId: old, expectedRevision: 1 })
  await ok('adjustMeterOffset', { meterId: e.portHours, expectedRevision: (await read('shipkeeperMeters', e.portHours)).revision, offset: 5 * HOUR, reason: 'The counter came with hours on it' })

  const place = { kind: 'location', id: e.locations.engineRoom }
  await create('shipkeeperTasks', { title: 'Paint the bilge', target: place })
  ids.incident = await create('shipkeeperIncidents', { title: 'Overheated off the cape', targets: [engine, place], taskIds: [ids.job, ids.service], documentIds: [manual] })
  await ok('addIncidentNote', { incidentId: ids.incident, title: 'First look', notedOn: day(-1), content: 'The strainer was full of weed.' })
})
afterEach(() => app.closePages())
afterAll(() => app?.close())

/** Each kind of page, the sections that can be closed, and those that always stay open. */
const PAGES: [name: string, path: () => string, folds: string[], stays: string[]][] = [
  ['task', () => `#/tasks/${ids.job}`, ['Incidents', 'Documents', 'Steps'], ['Details']],
  ['service', () => `#/history/${ids.service}`, ['Incidents', 'Documents'], ['Service', 'About the task', 'Change this record']],
  ['location', () => `#/equipment/locations/${e.locations.engineRoom}`, ['Outstanding tasks', 'Equipment', 'Incidents', 'Documents'], []],
  ['system', () => `#/equipment/systems/${e.systems.propulsion}`, ['Outstanding tasks', 'Equipment', 'Incidents', 'Documents'], []],
  ['equipment-type', () => `#/equipment/models/${e.diesel}`, ['Recommended maintenance', 'Manuals', 'Units'], []],
  ['recommendation', () => `#/equipment/models/${e.diesel}/recommendations/${e.templates.oil}`, ['Where this comes from'], ['Remove this recommendation']],
  ['meter', () => `#/equipment/meters/${e.portHours}`, ['Reminder to read it', 'Schedules that use it', 'Schedules that ask for a reading', 'Recent readings', 'Counter changes'], ['Now', 'Settings']],
  ['schedule', () => `#/schedules/${e.portOil}`, ['Past services'], ['Next due', 'What and how often', 'Starting point', 'Settings']],
  ['schedules-of-model', () => `#/schedules/models/${e.diesel}`, ['Recommended maintenance'], []],
  ['schedules-of-rule', () => `#/schedules/recommendations/${e.templates.oil}`, ['Units', 'Retired', 'Where this comes from'], ['What and how often']],
  ['schedules-of-unit', () => `#/schedules/for/component:${e.port}`, ['Schedules'], []],
  ['schedules-of-retired', () => `#/schedules/for/${ids.oldTarget}`, ['Schedules', 'Retired'], []],
  ['document', () => `#/documents/${ids.manual}`, ['Used by'], ['Description', 'Preview', 'Remove this document']],
  ['person', () => `#/people/${ids.yard}`, ['Assigned tasks', 'Services done', 'Documents'], ['Remove']],
  ['incident', () => `#/incidents/${ids.incident}`, ['Still to do', 'Notes and repairs', 'Documents'], ['What happened', 'Cause']]
]
const fold = (page: Page, title: string) => page.locator(DETAIL).getByRole('button', { name: `${title} section`, exact: true })
const isOpen = (page: Page, title: string) => fold(page, title).getAttribute('aria-expanded')
const titles = (page: Page) => page.locator(DETAIL).getByRole('button', { name: / section$/ }).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.replace(/ section$/, '')))
const loaded = async (page: Page, first: string) => {
  await fold(page, first).waitFor()
  await settles(() => page.locator(`${DETAIL} [role=status][aria-label^="Loading"]`).count()).toBe(0)
}
/** The whole page from its top, with the focus nowhere. */
const picture = async (page: Page, name: string) => {
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    scrollTo(0, 0)
  })
  await page.mouse.move(0, 0)
  await shot(page, name, true)
}

it.each(PAGES.flatMap((p) => (['desktop', 'narrow'] as const).map((size) => [p[0], size, p] as const)))('D118: closes the sections that list records on the page of a %s (%s)', async (name, size, [, path, folds, stays]) => {
  // In Light on one and Dark on the other.
  const page = await openAt(app, path(), size as Size | 'narrow', size === 'narrow')
  await loaded(page, folds[0]!)
  await settles(() => titles(page)).toEqual(folds)
  for (const title of stays) await block(page, title).first().waitFor()
  for (const title of folds) expect(await isOpen(page, title), title).toBe('true')
  await expectNoSideScroll(page)
  await picture(page, `${name}-open-${size}`)
  for (const title of folds) {
    const section = fold(page, title).locator('xpath=ancestor::section[1]')
    const heading = section.getByRole('heading', { level: 2 })
    const [before, height] = [await heading.textContent(), (await section.boundingBox())!.height]
    await fold(page, title).click()
    expect(await isOpen(page, title), title).toBe('false')
    expect(await heading.textContent(), title).toBe(before)
    expect(await section.getByRole('listitem').count(), title).toBe(0)
    expect((await section.boundingBox())!.height, title).toBeLessThan(height)
  }
  await expectNoSideScroll(page)
  await picture(page, `${name}-closed-${size}`)
  // It is remembered, and nothing that was hidden is lost.
  await page.reload()
  await loaded(page, folds[0]!)
  await settles(() => titles(page)).toEqual(folds)
  for (const title of folds) expect(await isOpen(page, title), title).toBe('false')
  const rows = () => page.locator(DETAIL).getByRole('listitem').count()
  const left = await rows()
  for (const title of folds) await fold(page, title).click()
  await settles(rows).toBeGreaterThan(left)
})

const go = async (page: Page, hash: string, first: string) => {
  await page.evaluate((to) => void (location.hash = to), hash)
  await loaded(page, first)
}
it('D118: closes a section on one kind of page and not on another', async () => {
  const page = await openAt(app, `#/tasks/${ids.job}`, 'desktop')
  await loaded(page, 'Documents')
  await fold(page, 'Documents').click()
  await go(page, `#/history/${ids.service}`, 'Documents')
  await page.getByRole('heading', { name: 'Change engine oil', level: 1 }).waitFor()
  expect(await isOpen(page, 'Documents')).toBe('true')
  // A system and a location are the same kind of page.
  await go(page, `#/equipment/systems/${e.systems.propulsion}`, 'Equipment')
  await fold(page, 'Equipment').click()
  await go(page, `#/equipment/locations/${e.locations.engineRoom}`, 'Equipment')
  await page.getByRole('heading', { name: 'Engine Room', level: 1 }).waitFor()
  expect(await isOpen(page, 'Equipment')).toBe('false')
})

const refuse = (page: Page, path: string) => page.route(path, (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
it.each([
  ['task', () => `#/tasks/${ids.job}`, [['Steps', '**/resources/shipkeeperTasks?*', 'the steps'], ['Incidents', '**/resources/shipkeeperIncidents?*', 'the incidents'], ['Documents', '**/resources/shipkeeperDocuments', 'the documents']]],
  ['place', () => `#/equipment/locations/${e.locations.engineRoom}`, [['Outstanding tasks', '**/tasks/outstanding?*', 'tasks'], ['Equipment', '**/equipment/summaries*', 'what needs attention'], ['Documents', '**/documents/related?*', 'documents']]],
  ['equipment type', () => `#/equipment/models/${e.diesel}`, [['Recommended maintenance', '**/resources/shipkeeperTemplates?*', 'recommendations'], ['Manuals', '**/links/model/*', 'linked documents']]],
  ['meter', () => `#/equipment/meters/${e.portHours}`, [['Recent readings', '**/meters/*/readings?*', 'readings'], ['Counter changes', '**/meters/*/offsets*', 'counter changes']]],
  ['recommendation', () => `#/schedules/recommendations/${e.templates.oil}`, [['Units', '**/resources/shipkeeperLocations', 'names and meters'], ['Where this comes from', '**/links/template/*', 'linked documents']]],
  ['schedule', () => `#/schedules/${e.portOil}`, [['Past services', '**/resources/shipkeeperTasks?*', 'past services']]],
  ['person', () => `#/people/${ids.yard}`, [['Assigned tasks', '**/tasks/outstanding?*', 'assigned tasks'], ['Services done', '**/history?*', 'the services they did']]],
  ['document', () => `#/documents/${ids.manual}`, [['Used by', '**/resources/shipkeeperModels', 'where this is used']]],
  ['incident', () => `#/incidents/${ids.incident}`, [['Still to do', '**/resources/shipkeeperTasks', 'the tasks'], ['Notes and repairs', '**/resources/shipkeeperTasks', 'the repairs']]]
] as [string, () => string, [string, string, string][]][])('D118: says in a closed section what could not be loaded, on the page of a %s', async (name, path, sections) => {
  const page = await openAt(app, path(), 'desktop')
  await loaded(page, sections[0]![0])
  for (const [title] of sections) await fold(page, title).click()
  for (const pattern of new Set(sections.map(([, p]) => p))) await refuse(page, pattern)
  await page.reload()
  for (const [title, , what] of sections) {
    const section = fold(page, title).locator('xpath=ancestor::section[1]')
    await section.getByRole('alert').getByText(`Could not load ${what}`, { exact: true }).waitFor()
    expect(await isOpen(page, title), title).toBe('false')
    await section.getByRole('button', { name: 'Try again' }).waitFor()
  }
  await picture(page, `failed-${name.replace(' ', '-')}`)
})

it('D118: says that the tasks of an incident are still loading, and never that there are none', async () => {
  const page = await openAt(app, `#/incidents/${ids.incident}`, 'desktop')
  await loaded(page, 'Still to do')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/resources/shipkeeperTasks', async (route) => (await held, route.continue()))
  await page.reload()
  for (const [title, what] of [['Still to do', 'the tasks'], ['Notes and repairs', 'the repairs']] as const) {
    await block(page, title).getByRole('status', { name: `Loading ${what}` }).waitFor()
    expect(await block(page, title).getByRole('heading', { level: 2 }).textContent()).toBe(title)
  }
  answer()
  await settles(() => block(page, 'Still to do').getByRole('heading', { level: 2 }).textContent()).toBe('Still to do1')
  expect(await page.locator(DETAIL).getByText(/^Nothing/).count()).toBe(0)
})

it('D118: loses nothing that was typed or opened in a section', async () => {
  const page = await openAt(app, `#/schedules/recommendations/${e.templates.oil}`, 'desktop')
  await loaded(page, 'Where this comes from')
  await page.getByRole('button', { name: 'Link a document' }).click()
  await page.getByLabel('Page or section').fill('Chapter 7')
  for (const _ of [1, 2]) await fold(page, 'Where this comes from').click()
  expect(await page.getByLabel('Page or section').inputValue()).toBe('Chapter 7')

  await go(page, `#/incidents/${ids.incident}`, 'Notes and repairs')
  await page.getByRole('button', { name: /^First look/ }).click()
  await page.getByText('The strainer was full of weed.').waitFor()
  await fold(page, 'Notes and repairs').click()
  expect(await page.getByText('The strainer was full of weed.').isVisible()).toBe(false)
  // A note can be added while it is closed, and is counted.
  const heading = block(page, 'Notes and repairs').getByRole('heading', { level: 2 })
  const before = Number(/\d+$/.exec((await heading.textContent())!)![0])
  await page.getByRole('button', { name: 'Add note' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a note' })
  await dialog.getByLabel('Title').fill('Second look')
  await dialog.getByRole('textbox', { name: 'Text' }).click()
  await page.keyboard.type('Clean now.')
  await dialog.getByRole('button', { name: 'Add note' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  await settles(() => heading.textContent()).toBe(`Notes and repairs${before + 1}`)
  expect(await isOpen(page, 'Notes and repairs')).toBe('false')
  await fold(page, 'Notes and repairs').click()
  expect(await page.getByText('The strainer was full of weed.').isVisible()).toBe(true)
})

it('D118: tells how a change ended whose section was closed meanwhile', async () => {
  const page = await openAt(app, `#/tasks/${ids.job}`, 'desktop')
  await loaded(page, 'Documents')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/links/task/*', async (route) => (await held, route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } })))
  await page.getByRole('button', { name: 'Link an existing one' }).click()
  await page.getByRole('combobox', { name: 'Document' }).or(page.getByRole('textbox', { name: 'Document' })).first().fill('Yard quote')
  await page.getByRole('option', { name: /Yard quote/ }).click()
  await fold(page, 'Documents').click()
  answer()
  const section = block(page, 'Documents')
  await section.getByRole('alert').getByText('Refused for this test.').waitFor()
  await section.getByText('Yard quote is in Documents, but not linked to this yet.').waitFor()
  expect(await isOpen(page, 'Documents')).toBe('false')
  await picture(page, 'change-failed-in-closed-section')
  await page.unroute('**/links/task/*')
  await section.getByRole('button', { name: 'Link Yard quote' }).click()
  await settles(() => section.getByRole('heading', { level: 2 }).textContent()).toBe('Documents2')
  expect(await section.getByRole('alert').count()).toBe(0)
  await app.api.ok('unlinkDocument', { ownerKind: 'task', ownerId: ids.job, documentId: ids.spare })
})

it.each([['task', () => `#/tasks/${ids.job}`], ['incident', () => `#/incidents/${ids.incident}`]] as const)('D93, D118: Back opens the closed section of the text that was being read, on the page of a %s', async (_, path) => {
  const page = await openAt(app, path(), 'desktop')
  await loaded(page, 'Documents')
  const view = block(page, 'Documents').getByRole('button', { name: 'View Document: Pump notes' })
  await view.click()
  await page.getByRole('dialog', { name: 'Pump notes' }).getByRole('link', { name: 'the starboard engine' }).click()
  await page.getByRole('heading', { name: 'Starboard engine', level: 1 }).waitFor()
  // Closed by another tab, on a page of the same kind.
  await page.evaluate(() => localStorage.setItem('shipkeeper:closed-sections', '["task/documents","incident/documents"]'))
  await page.reload()
  await page.getByRole('heading', { name: 'Starboard engine', level: 1 }).waitFor()
  await page.goBack()
  await page.getByRole('dialog', { name: 'Pump notes' }).getByRole('link', { name: 'the starboard engine' }).waitFor()
  await page.keyboard.press('Escape')
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  expect(await isOpen(page, 'Documents')).toBe('true')
  await settles(() => view.evaluate((el) => el === document.activeElement)).toBe(true)
})
