// The sections that list records, on the detail pages of every tab. Each can be closed (D118).
// The page of a unit has tests of its own in unit-sections. Set SHOTS_DIR to keep pictures.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { equip, every, openAt } from './boat.js'
import { DETAIL, addTo, block, chooseType, settles, shot } from './helpers.js'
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
  ids.scheduled = (await ok('createNextOccurrence', { definitionId: e.portOil })).task.id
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
  ['scheduled-task', () => `#/tasks/${ids.scheduled}`, ['Documents', 'Past services'], ['Details', 'Steps']],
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
  ['scheduled task', () => `#/tasks/${ids.scheduled}`, [['Past services', '**/resources/shipkeeperTasks?*', 'past services']]],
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
  // The button in the heading goes on with it, and starts nothing new.
  await fold(page, 'Where this comes from').click()
  await page.getByRole('button', { name: 'Link a document' }).click()
  expect(await isOpen(page, 'Where this comes from')).toBe('true')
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
  await addTo(page, 'Documents', 'Link an existing one')
  await page.getByRole('combobox', { name: 'Document' }).or(page.getByRole('textbox', { name: 'Document' })).first().fill('Yard quote')
  await page.getByRole('option', { name: /Yard quote/ }).click()
  await fold(page, 'Documents').click()
  const section = block(page, 'Documents')
  // Nothing else can be added until it is known how this ends.
  const add = section.getByRole('button', { name: 'Add document' })
  await settles(() => add.isDisabled()).toBe(true)
  answer()
  await section.getByRole('alert').getByText('Refused for this test.').waitFor()
  await section.getByText('Yard quote is in Documents, but not linked to this yet.').waitFor()
  expect(await isOpen(page, 'Documents')).toBe('false')
  await settles(() => add.isDisabled()).toBe(false)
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

/** What can be added to a section, from its heading: the full name of the button, and what is seen of it. */
const ADDS: Record<string, Record<string, [name: string, text: string]>> = {
  task: { Documents: ['Add document', 'Add'], Steps: ['Add step', 'Add'] },
  'scheduled-task': { Documents: ['Add document', 'Add'] },
  service: { Documents: ['Add document', 'Add'] },
  location: { 'Outstanding tasks': ['Add task', 'Add'], Equipment: ['Add a component here', 'Add'], Incidents: ['Log incident', 'Log'] },
  system: { 'Outstanding tasks': ['Add task', 'Add'], Equipment: ['Add a component here', 'Add'], Incidents: ['Log incident', 'Log'] },
  'equipment-type': { 'Recommended maintenance': ['Add recommendation', 'Add'], Manuals: ['Link a document', 'Link'] },
  recommendation: { 'Where this comes from': ['Link a document', 'Link'] },
  schedule: { 'Past services': ['Record past service', 'Record'] },
  'schedules-of-model': { 'Recommended maintenance': ['Add recommendation', 'Add'] },
  'schedules-of-rule': { 'Where this comes from': ['Link a document', 'Link'] },
  'schedules-of-unit': { Schedules: ['Add schedule', 'Add'] },
  incident: { 'Still to do': ['Add task', 'Add'], 'Notes and repairs': ['Add note', 'Add'], Documents: ['Add document', 'Add'] },
  unit: {
    Meters: ['Add meter', 'Add'], Subcomponents: ['Add component', 'Add component'], 'Outstanding tasks': ['Add task', 'Add'],
    'Upcoming maintenance': ['Add schedule', 'Add'], 'Service history': ['Record past service', 'Record'], Incidents: ['Log incident', 'Log'], Documents: ['Add document', 'Add']
  }
}
/** The buttons and links in each section that can be closed: those in its heading, and any other that seems to add something. */
const buttons = (page: Page, also = '') => page.locator(DETAIL).locator('section:has(> div > h2, > div > div > h2)').evaluateAll((all, also) => all.flatMap((section) => {
  const head = section.firstElementChild!
  const fold = head.querySelector('button[aria-label$=" section"]')
  const title = fold?.getAttribute('aria-label')!.replace(/ section$/, '') ?? head.querySelector('h2')!.textContent!
  if (!fold && title !== also) return []
  // Without what only measures, or isn't seen.
  const parts = [...head.children].filter((el) => !el.hasAttribute('aria-hidden') && el.checkVisibility())
  const middle = (el: Element) => (({ top, bottom }) => (top + bottom) / 2)(el.getBoundingClientRect())
  const name = (el: Element) => el.getAttribute('aria-label') ?? el.textContent!.trim()
  const wide = (el: Element) => el.getBoundingClientRect().width
  return [{
    title,
    heading: [...head.querySelectorAll<HTMLElement>('a, button')].filter((el) => el !== fold && !el.closest('h2') && el.checkVisibility()).map((el) => ({
      name: name(el), text: el.innerText.trim(), beside: Math.abs(middle(el) - middle(head.querySelector('h2')!)) < 4,
      // Of the row that the names and buttons share, as the browser counts it.
      room: parts.reduce((sum, child) => sum + wide(child) + parseFloat(getComputedStyle(child).marginInlineStart), 0) + (parts.length - 1) * parseFloat(getComputedStyle(head).columnGap) <= wide(head) - 2 * parseFloat(getComputedStyle(head).paddingInlineStart),
      look: (({ color, backgroundColor, fontSize, fontWeight, height, paddingLeft }) => [color, backgroundColor, fontSize, fontWeight, height, paddingLeft].join())(getComputedStyle(el))
    })),
    body: [...section.querySelectorAll('a, button')].filter((el) => !head.contains(el) && !el.closest('li')).map(name).filter((n) => /^(Add|Link|Log|Record|Remind)\b/.test(n))
  }]
}), also)
/** How the first of these buttons looks. Those on every page are held against it. */
let look: string | undefined
const alike = async (page: Page, also?: string) => {
  for (const button of (await buttons(page, also)).flatMap((s) => s.heading)) expect(button.look, button.name).toBe((look ??= button.look))
}
it.each([...PAGES, ['unit', () => `#/equipment/${e.port}`, ['Meters', 'Subcomponents', 'Outstanding tasks', 'Upcoming maintenance', 'Service history', 'Incidents', 'Documents', 'Costs'], []] as (typeof PAGES)[number]])('D118: has what adds to a section in its heading, open or closed, on the page of a %s', async (name, path, folds) => {
  const page = await openAt(app, path(), 'desktop')
  await loaded(page, folds[0]!)
  await settles(() => titles(page)).toEqual(folds)
  const wanted = folds.map((title) => ({ title, heading: ADDS[name]?.[title] ? [ADDS[name][title]] : [], body: [] }))
  const found = async () => (await buttons(page)).map((s) => ({ ...s, heading: s.heading.map((b) => [b.name, b.text]) }))
  expect(await found()).toEqual(wanted)
  // They look the same everywhere.
  await alike(page)
  for (const title of folds) await fold(page, title).click()
  expect(await found()).toEqual(wanted)

  // On the smallest phone, in a font that takes less or more room and in large text, it goes beneath its heading only if there is no room beside it.
  await page.setViewportSize({ width: 320, height: 640 })
  for (const css of ['', '* { letter-spacing: -0.5px !important }', '* { letter-spacing: normal !important; font-family: Verdana, "DejaVu Sans", sans-serif !important }', 'html { font-size: 200% }']) {
    if (css) await page.addStyleTag({ content: css })
    await settles(async () => (await buttons(page)).flatMap((s) => s.heading.filter((b) => b.beside !== b.room).map((b) => b.name))).toEqual([])
    expect((await buttons(page)).map((s) => s.heading.map((b) => b.name))).toEqual(wanted.map((s) => s.heading.map((b) => b[0])))
    await settles(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    // It has to stay that way. A first look can come before everything has grown with the text.
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), css).toBeLessThanOrEqual(0)
  }
  await picture(page, `large-text-${name}`)
})

/** Where the keyboard is: the name of the field or button. */
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLInputElement
  return el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent?.replace(/\s*\*$/, '') ?? el.tagName
})
it.each([
  ['incident', () => `#/incidents/${ids.incident}`, 'Still to do', 'Add task', 'Task or service'],
  ['incident', () => `#/incidents/${ids.incident}`, 'Documents', 'Add document', 'Document'],
  ['task', () => `#/tasks/${ids.job}`, 'Documents', 'Add document', 'Document'],
  ['service', () => `#/history/${ids.service}`, 'Documents', 'Add document', 'Document'],
  ['unit', () => `#/equipment/${e.port}`, 'Documents', 'Add document', 'Document'],
  ['equipment type', () => `#/equipment/models/${e.diesel}`, 'Manuals', 'Link a document', 'Document'],
  ['recommendation', () => `#/equipment/models/${e.diesel}/recommendations/${e.templates.oil}`, 'Where this comes from', 'Link a document', 'Document'],
  ['rule', () => `#/schedules/recommendations/${e.templates.oil}`, 'Where this comes from', 'Link a document', 'Document']
] as const)('D118: opens a closed section to link something, on the page of a %s, and goes back to the button (%#)', async (_, path, title, button, field) => {
  const page = await openAt(app, path(), 'desktop')
  await loaded(page, title)
  await fold(page, title).click()
  const add = block(page, title).getByRole('button', { name: button, exact: true })
  const link = async () => {
    await add.focus()
    await page.keyboard.press('Enter')
    if (button === 'Link a document') return
    // The menu takes the focus a moment after it is seen.
    await page.locator('[role=menu]:focus-within').waitFor()
    // It is the last of the ways, after adding a task, or adding or writing a document.
    for (let n = 0; n < (button === 'Add task' ? 2 : 3); n++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
  }
  await link()
  await settles(() => focused(page)).toBe(field)
  expect(await isOpen(page, title)).toBe('true')
  // The menu, which gives the focus back when it closes, leaves it there.
  await page.waitForTimeout(150)
  expect(await focused(page)).toBe(field)

  // It is still there when the section is closed and the button is used again.
  await page.keyboard.type('Yard')
  await page.keyboard.press('Escape')
  await fold(page, title).click()
  await link()
  await settles(() => focused(page)).toBe(field)
  expect(await isOpen(page, title)).toBe('true')
  await block(page, title).getByRole('button', { name: 'Cancel' }).press('Enter')
  await settles(() => focused(page)).toBe(button)
  expect(await block(page, title).getByLabel(field, { exact: true }).count()).toBe(0)
})

it('D118: stays where it is when a key goes into the menu the moment it opens', async () => {
  const page = await openAt(app, `#/equipment/${e.port}`, 'desktop')
  await loaded(page, 'Documents')
  const add = block(page, 'Documents').getByRole('button', { name: 'Add document', exact: true })
  await add.scrollIntoViewIfNeeded()
  const top = () => page.evaluate(() => scrollY)
  const before = await top()
  expect(before).toBeGreaterThan(200)
  // An arrow key as soon as the menu has the keyboard. With reduced motion, as here, the menu was still at the top of the page then.
  await page.evaluate(() => document.addEventListener('focusin', function enter({ target }) {
    if (!(target as Element).closest('[role=menu]')) return
    document.removeEventListener('focusin', enter)
    setTimeout(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })))
  }))
  await add.focus()
  await page.keyboard.press('Enter')
  await settles(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Add a document')
  // It opens at the button, and stays there.
  await page.waitForTimeout(300)
  expect(await top()).toBe(before)
  const [menu, button] = [(await page.getByRole('menu').boundingBox())!, (await add.boundingBox())!]
  expect(Math.min(Math.abs(menu.y - button.y - button.height), Math.abs(button.y - menu.y - menu.height))).toBeLessThan(20)
  await page.keyboard.press('ArrowDown')
  await settles(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Write a document')
})

it('D118: leaves a section closed when what is added goes elsewhere', async () => {
  const page = await openAt(app, `#/incidents/${ids.incident}`, 'phone')
  await loaded(page, 'Still to do')
  for (const title of ['Still to do', 'Notes and repairs', 'Documents']) await fold(page, title).click()
  await addTo(page, 'Still to do', 'Add a task')
  await page.getByRole('heading', { name: 'Add task', level: 1 }).waitFor()
  await page.goBack()
  await loaded(page, 'Still to do')
  expect(await isOpen(page, 'Still to do')).toBe('false')

  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await addTo(page, 'Documents', 'Add a document')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await settles(() => focused(page)).toBe('Add document')
  const heading = block(page, 'Documents').getByRole('heading', { level: 2 })
  expect(await heading.textContent()).toBe('Documents1')
  await addTo(page, 'Documents', 'Add a document')
  await dialog.getByText('Kept elsewhere').click()
  await dialog.getByLabel('Title').fill('Haul-out bill')
  await chooseType(dialog, 'invoice')
  await dialog.getByLabel('Where it is').fill('Binder 5')
  await dialog.getByRole('button', { name: 'Add reference' }).click()
  await settles(() => heading.textContent()).toBe('Documents2')
  // The button was off while the link was saved, and has the keyboard again.
  await settles(() => focused(page)).toBe('Add document')
  expect(await isOpen(page, 'Documents')).toBe('false')
})

it('D118: goes on from the button in the heading once its dialog is closed', async () => {
  const page = await openAt(app, `#/incidents/${ids.incident}`, 'desktop')
  for (const [path, section, name] of [[`#/incidents/${ids.incident}`, 'Notes and repairs', 'Add note'], [`#/equipment/${e.port}`, 'Incidents', 'Log incident'], [`#/equipment/${e.port}`, 'Meters', 'Add meter']] as const) {
    await go(page, path, section)
    await block(page, section).getByRole('button', { name, exact: true }).press('Enter')
    // The dialog takes the keyboard to its first field a moment after it is seen.
    await page.locator('[role=dialog] :focus').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).press('Enter')
    await settles(() => page.getByRole('dialog').count()).toBe(0)
    await settles(() => focused(page)).toBe(name)
  }
})
it('D118: goes on from the button in the heading after a question about entries that fades out', async () => {
  const page = await openAt(app, `#/incidents/${ids.incident}`, 'desktop')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.reload()
  await loaded(page, 'Notes and repairs')
  await block(page, 'Notes and repairs').getByRole('button', { name: 'Add note' }).press('Enter')
  await page.getByRole('dialog', { name: 'Add a note' }).getByLabel('Title').fill('Never mind')
  await page.getByRole('dialog', { name: 'Add a note' }).getByRole('button', { name: 'Cancel' }).press('Enter')
  await page.getByRole('button', { name: 'Discard' }).press('Enter')
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  await settles(() => focused(page)).toBe('Add note')
})

it('D118: says what belongs in an empty section, without a button in it', async () => {
  const target = { kind: 'component', id: e.port }
  const [incident, task, model] = await Promise.all([
    app.api.create('shipkeeperIncidents', { title: 'Smell of fuel', targets: [target] }),
    app.api.create('shipkeeperTasks', { title: 'Find the smell', target }),
    app.api.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'Empty' })
  ])
  const page = await openAt(app, `#/incidents/${incident}`, 'phone', true)
  await loaded(page, 'Still to do')
  await block(page, 'Still to do').getByText('Nothing on the task list for this.').waitFor()
  await block(page, 'Notes and repairs').getByText('Nothing yet. Write down what you found').waitFor()
  await block(page, 'Documents').getByText('None yet. Add a photo of what went wrong').waitFor()
  expect((await buttons(page)).map((s) => [s.heading.map((b) => b.name), s.body])).toEqual([[['Add task'], []], [['Add note'], []], [['Add document'], []]])
  await picture(page, 'empty-incident-phone')
  await go(page, `#/tasks/${task}`, 'Documents')
  await block(page, 'Documents').getByText('None yet. Add a photo of the problem').waitFor()
  await block(page, 'Steps').getByRole('link', { name: 'Add step', exact: true }).waitFor()
  await go(page, `#/equipment/models/${model}`, 'Manuals')
  await block(page, 'Manuals').getByText('No manuals linked.').waitFor()
  expect((await buttons(page)).flatMap((s) => s.body)).toEqual([])
})

it('D87, D118: has the button in the heading of a section that has no arrow while it is empty', async () => {
  const page = await openAt(app, `#/equipment/meters/${e.starboardHours}`, 'desktop')
  await loaded(page, 'Recent readings')
  await block(page, 'Reminder to read it').getByText('Nothing reminds you to read this meter.').waitFor()
  expect((await buttons(page, 'Reminder to read it'))[0]).toMatchObject({ title: 'Reminder to read it', heading: [{ name: 'Add reminder', text: 'Add' }], body: [] })
  // On another page, so that there is something to compare it with.
  await alike(page, 'Reminder to read it')
  await go(page, `#/tasks/${ids.job}`, 'Steps')
  await alike(page)
})

it.each([['goes on from the button', true], ['leaves someone who went on where they are', false]] as const)('D118: once a document is there and only its link failed, %s', async (_, waits) => {
  const task = await app.api.create('shipkeeperTasks', { title: 'Fix the latch', target: { kind: 'component', id: e.port } })
  const page = await openAt(app, `#/tasks/${task}`, 'desktop')
  await loaded(page, 'Documents')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/links/task/*', async (route) => (await held, route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } })))
  await addTo(page, 'Documents', 'Add a document')
  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await dialog.getByText('Kept elsewhere').click()
  await dialog.getByLabel('Title').fill(`Latch ${waits}`)
  await chooseType(dialog, 'invoice')
  await dialog.getByLabel('Where it is').fill('Binder 5')
  await dialog.getByRole('button', { name: 'Add reference' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  const add = block(page, 'Documents').getByRole('button', { name: 'Add document' })
  await settles(() => add.isDisabled()).toBe(true)
  if (!waits) await page.keyboard.press('ArrowDown')
  const before = await focused(page)
  answer()
  await block(page, 'Documents').getByText('Refused for this test.').waitFor()
  await settles(() => add.isDisabled()).toBe(false)
  if (waits) return settles(() => focused(page)).toBe('Add document')
  await page.waitForTimeout(200)
  expect(await focused(page)).toBe(before)
})

it('D47, D118: has no button that adds to a section for someone who may only read', async () => {
  for (const [, path, folds] of PAGES) {
    const page = await app.open(path(), { as: 'reader' })
    await loaded(page, folds[0]!)
    expect((await buttons(page)).flatMap((s) => [...s.heading.map((b) => b.name), ...s.body])).toEqual([])
    await page.context().close()
  }
})

// This one ends the server, so it is the last.
it('D118: blocks in the menu what cannot be saved without a connection', async () => {
  const [incident, task] = [await openAt(app, `#/incidents/${ids.incident}`, 'desktop'), await openAt(app, `#/tasks/${ids.job}`, 'desktop')]
  await loaded(incident, 'Still to do')
  await loaded(task, 'Documents')
  await app.signalk.stop()
  for (const page of [incident, task]) await page.getByText('Not connected to the boat.').waitFor()
  await settles(() => block(task, 'Documents').getByRole('button', { name: 'Add document' }).isDisabled()).toBe(true)
  // A form can be filled in meanwhile. It is saved later.
  await block(incident, 'Still to do').getByRole('button', { name: 'Add task' }).click()
  expect(await incident.getByRole('menuitem', { name: 'Add a task' }).getAttribute('data-disabled')).toBeNull()
  expect(await incident.getByRole('menuitem', { name: 'Link an existing one' }).isDisabled()).toBe(true)
})
