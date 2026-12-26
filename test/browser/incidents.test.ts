// Logging what goes wrong, and working it out (D115).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, LIST, addTo, block, contrast, pick, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { png, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create } = app.api
  ids.room = await create('shipkeeperLocations', { name: 'Pump room' })
  ids.cooling = await create('shipkeeperSystems', { name: 'Cooling' })
  const place = { locationId: ids.room, systemIds: [ids.cooling] }
  ids.engine = await create('shipkeeperComponents', { displayName: 'Port engine', ...place })
  ids.pump = await create('shipkeeperComponents', { displayName: 'Raw water pump', parentComponentId: ids.engine, ...place })
})
afterAll(() => app?.close())

const SIZES: Size[] = ['phone', 'tablet', 'desktop']
const detail = (page: Page) => page.locator(DETAIL)
const list = (page: Page) => page.locator(LIST)
const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1 }).waitFor()
const idOf = (page: Page) => /incidents\/([0-9a-f-]{36})/.exec(page.url())![1]!
const add = (record: object) => app.api.create('shipkeeperIncidents', record as never)
const choose = (page: Page, group: string, name: string) => page.getByRole('radiogroup', { name: group }).getByText(name, { exact: true }).click()
const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name })

it.each(SIZES)('D115: goes from the first alarm to the repair, on a %s', async (size) => {
  const title = `Pump trips ${size}`
  const page = await app.open('#/', { size })
  // Only the title is needed, and the time is there already.
  await page.getByRole('button', { name: 'Log incident' }).click()
  const log = dialog(page, 'Log incident')
  await log.getByRole('button', { name: 'Log incident' }).click()
  await log.getByText('Say what happened, in a few words').waitFor()
  await log.getByLabel('What went wrong').fill(title)
  expect(await log.getByLabel('Date', { exact: true }).inputValue()).toBe(app.api.day())
  expect(await log.getByLabel('Time').inputValue()).toMatch(/^\d\d:\d\d$/)
  await expectNoSideScroll(page)
  await shot(page, `log-incident-${size}`)
  await log.getByRole('button', { name: 'Log incident' }).click()
  await heading(page, title)
  const id = idOf(page)
  expect(await app.api.read('shipkeeperIncidents', id)).toMatchObject({ title, status: 'open', causeCertainty: 'unknown', startedOn: app.api.day(), startedAt: expect.any(String), targets: [] })

  await detail(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('What happened').fill('The breaker opened twice within an hour.')
  await pick(page, 'Equipment and places', 'Raw water')
  await choose(page, 'How sure the cause is', 'Suspected')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Say what the cause is, or choose Unknown').waitFor()
  await page.getByRole('textbox', { name: 'Cause' }).fill('Worn bearing')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Incident saved.').waitFor()
  await block(page, 'Cause').getByText('Suspected').waitFor()

  await block(page, 'Notes and repairs').getByRole('button', { name: 'Add note' }).click()
  const note = dialog(page, 'Add a note')
  await note.getByLabel('Title').fill('Testing and diagnosis')
  await note.getByRole('textbox', { name: 'Text' }).click()
  await page.keyboard.type('Bearing at 82 °C after ten minutes')
  await note.getByRole('button', { name: 'Add note' }).click()
  await page.getByText('Note added.').waitFor()
  await page.getByRole('button', { name: /^Testing and diagnosis/ }).click()
  await page.getByText('Bearing at 82 °C after ten minutes').waitFor()
  await page.getByRole('button', { name: 'Edit Testing and diagnosis' }).click()
  const edit = dialog(page, 'Edit Testing and diagnosis')
  await edit.getByRole('textbox', { name: 'Text' }).getByText('Bearing at').click()
  await page.keyboard.press('End')
  await page.keyboard.type(', and noisy')
  await edit.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Bearing at 82 °C after ten minutes, and noisy').waitFor()

  // The task starts with the unit, and comes back to the incident.
  await addTo(page, 'Still to do', 'Add a task')
  await heading(page, 'Add task')
  await page.getByLabel('Title').fill(`Replace the bearing ${size}`)
  await page.getByRole('button', { name: 'Add task' }).click()
  await heading(page, title)
  await block(page, 'Still to do').getByRole('link', { name: new RegExp(`Replace the bearing ${size}.*Raw water pump`) }).waitFor()
  const { taskIds } = await app.api.read('shipkeeperIncidents', id)
  const { revision, target } = await app.api.read('shipkeeperTasks', taskIds[0])
  expect(target).toEqual({ kind: 'component', id: ids.pump })
  await app.api.ok('completeTask', { taskId: taskIds[0], expectedRevision: revision, completion: { serviceDate: app.api.day(), dateQuality: 'actual' } })
  await block(page, 'Notes and repairs').getByRole('link', { name: new RegExp(`Replace the bearing ${size}`) }).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `incident-${size}`, true)

  await page.goto(`${page.url().split('#')[0]}#/`)
  await block(page, 'Incidents').getByRole('link', { name: new RegExp(`${title}.*Suspected: Worn bearing`) }).waitFor()
  await shot(page, `dashboard-incidents-${size}`)
  await app.api.edit('shipkeeperIncidents', id, { status: 'closed' })
  await expect.poll(() => block(page, 'Incidents').getByRole('link', { name: title }).count()).toBe(0)
})

it('D115: shows an incident on the unit, the whole assembly, the system, the place and its task', async () => {
  const task = await app.api.create('shipkeeperTasks', { title: 'Flush the pump', target: { kind: 'component', id: ids.pump } })
  const id = await add({ title: 'Pump ran dry', targets: [{ kind: 'component', id: ids.pump }], taskIds: [task] })
  for (const path of [`#/equipment/${ids.pump}`, `#/equipment/${ids.engine}`, `#/equipment/systems/${ids.cooling}`, `#/equipment/locations/${ids.room}`, `#/tasks/${task}`]) {
    const page = await app.open(path)
    await block(page, 'Incidents').getByRole('link', { name: /Pump ran dry/ }).waitFor()
    await page.context().close()
  }
  const page = await app.open(`#/equipment/${ids.engine}?exact=true`)
  await block(page, 'Incidents').getByText('Nothing went wrong with it').waitFor()
  await block(page, 'Incidents').getByRole('button', { name: 'Log incident' }).click()
  await dialog(page, 'Log incident').getByRole('list', { name: 'Involved' }).getByText('Port engine').waitFor()
  await app.api.ok('linkIncidentTask', { incidentId: id, taskId: task, linked: false })
})

it('D115: filters and searches the list, also by what a note says', async () => {
  const id = await add({ title: 'Windlass stops', status: 'watching', startedOn: '2026-05-01' })
  await app.api.ok('addIncidentNote', { incidentId: id, title: 'Testing', content: 'The solenoid clicks and nothing turns' })
  const page = await app.open('#/incidents')
  const list = page.getByRole('list', { name: 'Incidents' })
  await page.getByRole('searchbox', { name: 'Search incidents' }).fill('solenoid')
  await expect.poll(() => list.getByRole('link').count()).toBe(1)
  await list.getByRole('link', { name: /Windlass stops/ }).waitFor()
  await page.getByRole('searchbox', { name: 'Search incidents' }).fill('')
  await page.getByRole('button', { name: 'Filters' }).click()
  await dialog(page, 'Filters').getByLabel('Status').click()
  await page.getByRole('option', { name: 'Watching' }).click()
  await dialog(page, 'Filters').getByRole('button', { name: 'Show 1 incident' }).click()
  await list.getByRole('link', { name: /Windlass stops/ }).waitFor()
  await page.getByRole('button', { name: 'Remove filter: Watching' }).click()
  await expect.poll(() => list.getByRole('link').count()).toBeGreaterThan(1)
})

it.each<Size>(['phone', 'desktop'])('D115: lists the notes and repairs with the newest first, and keeps what is open, on a %s', async (size) => {
  const day = app.api.day
  const service = async (title: string, serviceDate: string) => (await app.api.ok('recordService', { title, target: { kind: 'component', id: ids.pump }, completion: { serviceDate, dateQuality: 'actual' } })).task.id
  const id = await add({ title: `Pump overheats ${size}`, startedOn: day(-9), taskIds: [await service('Impeller replaced', day(-5)), await service('Hose cleared', day(-5)), await service('Strainer cleaned', day(-2))] })
  for (const [title, notedOn] of [['First look', day(-9)], ['Measured before', day(-5)], ['Measured after', day(-5)], ['Heard from the last owner', null]] as const)
    await app.api.ok('addIncidentNote', { incidentId: id, title, notedOn, content: `Text of ${title}` })
  const page = await app.open(`#/incidents/${id}`, { size })
  const listed = () => page.getByRole('list', { name: 'Notes and repairs' }).evaluate((list) => [...list.children].map((e) => /Impeller replaced|Hose cleared|Strainer cleaned|First look|Measured before|Measured after|Heard from the last owner|Ran an hour/.exec(e.textContent!)?.[0]))
  const before = ['Strainer cleaned', 'Hose cleared', 'Impeller replaced', 'Measured after', 'Measured before', 'First look', 'Heard from the last owner']
  await expect.poll(listed).toEqual(before)

  await page.getByRole('button', { name: /^Measured after/ }).click()
  const text = page.getByText('Text of Measured after')
  await text.waitFor()
  await page.getByRole('button', { name: 'Add note' }).press('Enter')
  const note = dialog(page, 'Add a note')
  await note.getByLabel('Title').fill('Ran an hour')
  await note.getByRole('textbox', { name: 'Text' }).click()
  await page.keyboard.type('It stays at 60 °C.')
  await note.getByRole('button', { name: 'Add note' }).press('Enter')
  await expect.poll(listed).toEqual(['Ran an hour', ...before])
  await note.waitFor({ state: 'detached' })
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toMatch(/^Add/)
  expect(await page.getByRole('button', { name: /^Ran an hour/ }).evaluate((e) => (({ top, bottom }) => top >= 0 && bottom <= innerHeight)(e.getBoundingClientRect()))).toBe(true)
  expect(await text.isVisible()).toBe(true)
  await expectNoSideScroll(page)
  await shot(page, `incident-newest-first-${size}`, true)

  // Another date moves a note, which stays open.
  await page.getByRole('button', { name: 'Title and date of Measured after' }).click()
  await dialog(page, /Measured after/).getByLabel('Date').fill(day(-1))
  await dialog(page, /Measured after/).getByRole('button', { name: 'Save' }).click()
  await expect.poll(listed).toEqual(['Ran an hour', 'Measured after', ...before.filter((t) => t !== 'Measured after')])
  expect(await text.isVisible()).toBe(true)
  await page.getByRole('button', { name: /^Ran an hour/ }).click()
  await page.getByRole('button', { name: 'Title and date of Ran an hour' }).click()
  await page.getByRole('button', { name: 'Delete this note…' }).click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await expect.poll(async () => (await listed())[0]).toBe('Measured after')
  expect(await text.isVisible()).toBe(true)
  // An agent reads the course of it from the start.
  expect((await app.api.read('shipkeeperIncidents', id)).notes.map((n: any) => n.title)).toEqual(['First look', 'Measured before', 'Measured after', 'Heard from the last owner'])
})

it('D115: moves a note, deletes one, and deletes an incident with its notes', async () => {
  const [a, b] = [await add({ title: 'First of two' }), await add({ title: 'Second of two' })]
  for (const title of ['To move', 'To delete']) await app.api.ok('addIncidentNote', { incidentId: a, title, content: title })
  const page = await app.open(`#/incidents/${a}`)
  await page.getByRole('button', { name: /^To move/ }).click()
  await page.getByRole('button', { name: 'Title and date of To move' }).click()
  await dialog(page, /To move/).getByRole('combobox', { name: 'Incident' }).or(dialog(page, /To move/).getByRole('textbox', { name: 'Incident' })).first().fill('Second')
  await page.getByRole('option', { name: 'Second of two' }).click()
  await dialog(page, /To move/).getByRole('button', { name: 'Save' }).click()
  await page.getByText('Note moved to Second of two.').waitFor()
  await page.getByRole('button', { name: /^To delete/ }).click()
  await page.getByRole('button', { name: 'Title and date of To delete' }).click()
  await page.getByRole('button', { name: 'Delete this note…' }).click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await page.getByText('To delete deleted.').waitFor()
  expect((await app.api.read('shipkeeperIncidents', a)).notes).toEqual([])
  expect((await app.api.read('shipkeeperIncidents', b)).notes).toMatchObject([{ title: 'To move' }])
  await page.goto(`${page.url().split('#')[0]}#/incidents/${b}`)
  await heading(page, 'Second of two')
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Delete incident…' }).click()
  await page.getByText(/is deleted with its note and all their versions/).waitFor()
  await page.getByRole('button', { name: 'Delete incident' }).click()
  await page.getByText('Second of two deleted.').waitFor()
  expect(Object.keys(await app.api.list('shipkeeperIncidents'))).not.toContain(b)
})

it('D115, D93: shows a photo and follows links from a note, and says when a closed one has work left', async () => {
  const photo = await upload(app, 'Burnt lug', 'lug.png', png(40, 30), 'photo', 'image/png')
  const task = await app.api.create('shipkeeperTasks', { title: 'Fit a new lug', target: { kind: 'vessel' } })
  const id = await add({ title: 'Lug burnt', startedAt: '2026-05-01T10:00:30Z', taskIds: [task], documentIds: [photo] })
  await app.api.ok('addIncidentNote', { incidentId: id, title: 'What we found', content: `![Lug](#/documents/${photo})\n\nSee [the task](#/tasks/${task}).\n` })
  const page = await app.open(`#/incidents/${id}`)
  await block(page, 'Documents').getByText('Burnt lug').waitFor()
  await page.getByRole('button', { name: /^What we found/ }).click()
  await page.getByRole('img', { name: 'Lug' }).waitFor()
  await page.getByRole('link', { name: 'the task' }).click()
  await heading(page, 'Fit a new lug')
  await page.goBack()
  await heading(page, 'Lug burnt')
  await detail(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await choose(page, 'Status', 'Closed')
  await page.getByText('One task of it is still open.').waitFor()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Incident saved.').waitFor()
  // The seconds, which the form does not show, are still there.
  expect(await app.api.read('shipkeeperIncidents', id)).toMatchObject({ status: 'closed', startedAt: '2026-05-01T10:00:30.000Z' })
})

it('D47, D115: shows everything to someone who may only read, and nothing that changes it', async () => {
  const id = await add({ title: 'Read only' })
  await app.api.ok('addIncidentNote', { incidentId: id, title: 'Seen', content: 'Text' })
  const page = await app.open(`#/incidents/${id}`, { as: 'reader' })
  await page.getByRole('button', { name: /^Seen/ }).click()
  await page.getByText('Text', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Versions of Seen' }).waitFor()
  for (const name of ['Log incident', 'Edit', 'Add note', 'More', 'Edit Seen', 'Add task', 'Add document']) expect(await page.getByRole('button', { name, exact: true }).count(), name).toBe(0)
})

it('D115: keeps what is being written when someone else moves the note or deletes the incident', async () => {
  const [a, b] = [await add({ title: 'Merged away' }), await add({ title: 'Merged into' })]
  const { noteId, memoId } = await app.api.ok('addIncidentNote', { incidentId: a, title: 'Measured', content: 'Volts' })
  const page = await app.open(`#/incidents/${a}`)
  await page.getByRole('button', { name: /^Measured/ }).click()
  await page.getByRole('button', { name: 'Edit Measured' }).click()
  const edit = dialog(page, 'Edit Measured')
  await edit.getByRole('textbox', { name: 'Text' }).getByText('Volts').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' at the pump')
  await app.api.ok('changeIncidentNote', { noteId, incidentId: b })
  await block(page, 'Notes and repairs').getByText('Nothing yet.', { exact: false }).waitFor()
  await edit.getByRole('button', { name: 'Save', exact: true }).click()
  await edit.waitFor({ state: 'detached' })
  expect((await app.api.ok('readMemo', { memoId })).content.trim()).toBe('Volts at the pump')

  await page.getByRole('button', { name: 'Add note' }).click()
  await dialog(page, 'Add a note').getByLabel('Title').fill('Half done')
  await app.api.ok('removeRecord', { type: 'incidents', id: a, expectedRevision: (await app.api.read('shipkeeperIncidents', a)).revision })
  await expect.poll(() => list(page).getByRole('link', { name: 'Merged away' }).count()).toBe(0)
  expect(await dialog(page, 'Add a note').getByLabel('Title').inputValue()).toBe('Half done')
  await dialog(page, 'Add a note').getByRole('textbox', { name: 'Text' }).click()
  await page.keyboard.type('Text')
  await dialog(page, 'Add a note').getByRole('button', { name: 'Add note' }).click()
  await dialog(page, 'Add a note').getByText('Not saved').waitFor()

  // The same for the form of the incident itself.
  const c = await add({ title: 'Deleted meanwhile' })
  const other = await app.open(`#/incidents/${c}`)
  await detail(other).getByRole('button', { name: 'Edit', exact: true }).click()
  await other.getByLabel('What happened').fill('Typed')
  await app.api.ok('removeRecord', { type: 'incidents', id: c, expectedRevision: 1 })
  await expect.poll(() => list(other).getByRole('link', { name: 'Deleted meanwhile' }).count()).toBe(0)
  expect(await other.getByLabel('What happened').inputValue()).toBe('Typed')
})

it('D115: does not delete an incident with a note that nobody has seen', async () => {
  const id = await add({ title: 'Being worked on' })
  const page = await app.open(`#/incidents/${id}`)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Delete incident…' }).click()
  await page.getByText('Being worked on is deleted.').waitFor()
  await app.api.ok('addIncidentNote', { incidentId: id, title: 'Just measured', content: '12.1 V' })
  await page.getByRole('button', { name: 'Delete incident' }).click()
  await page.getByText('Not saved').waitFor()
  expect((await app.api.read('shipkeeperIncidents', id)).notes).toHaveLength(1)
})

it('D115: takes off a service that was linked by mistake, and says when the text of a cause goes', async () => {
  const { task } = await app.api.ok('recordService', { title: 'Oil change', target: { kind: 'vessel' }, completion: { serviceDate: '2026-04-01', dateQuality: 'actual' } })
  const id = await add({ title: 'Wrong service', taskIds: [task.id], causeCertainty: 'suspected', cause: 'Loose lug' })
  const page = await app.open(`#/incidents/${id}`)
  await block(page, 'Notes and repairs').getByRole('button', { name: 'Remove link to Oil change' }).click()
  await page.getByRole('button', { name: 'Remove link', exact: true }).click()
  await page.getByText('Link removed.').waitFor()
  expect((await app.api.read('shipkeeperIncidents', id)).taskIds).toEqual([])
  await detail(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await choose(page, 'How sure the cause is', 'Unknown')
  await page.getByText('Saving this takes away the cause: “Loose lug”.', { exact: false }).waitFor()
  // Two people add something to the same list.
  await choose(page, 'How sure the cause is', 'Suspected')
  await pick(page, 'Equipment and places', 'Raw water')
  await app.api.edit('shipkeeperIncidents', id, { targets: [{ kind: 'component', id: ids.engine }] })
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Incident saved.').waitFor()
  expect((await app.api.read('shipkeeperIncidents', id)).targets.map((t: any) => t.id).sort()).toEqual([ids.engine, ids.pump].sort())
})

it('D115: says that a task was added when only its link fails, and links it again', async () => {
  const id = await add({ title: 'Link fails', targets: [{ kind: 'component', id: ids.pump }] })
  const page = await app.open(`#/incidents/${id}`)
  await addTo(page, 'Still to do', 'Add a task')
  await page.getByLabel('Title').fill('Tighten it')
  await page.route('**/incidents/*/tasks/*', (route) => route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'No' } }))
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByText('The task was added. It may not be linked to the incident yet.').waitFor()
  expect(await page.getByRole('button', { name: 'Add task' }).count()).toBe(0)
  await page.unroute('**/incidents/*/tasks/*')
  await page.getByRole('button', { name: 'Link it again' }).click()
  await heading(page, 'Link fails')
  await block(page, 'Still to do').getByRole('link', { name: /Tighten it/ }).waitFor()
  // One step back leaves the incident, instead of showing it again.
  expect((await app.api.read('shipkeeperIncidents', id)).taskIds).toHaveLength(1)
  expect(Object.values<any>(await app.api.list('shipkeeperTasks')).filter((t) => t.title === 'Tighten it')).toHaveLength(1)
})

it.each(['Light', 'Dark'])('D92, D115: can be read in %s on every part of it', async (name) => {
  const dark = name === 'Dark'
  const task = await app.api.create('shipkeeperTasks', { title: `Fit a seal, ${name}`, target: { kind: 'component', id: ids.pump } })
  const { task: done } = await app.api.ok('recordService', { title: `Hose replaced, ${name}`, target: { kind: 'component', id: ids.pump }, completion: { serviceDate: '2026-05-03', dateQuality: 'actual' } })
  const targets = [{ kind: 'component', id: ids.pump }, { kind: 'location', id: ids.room }]
  const id = await add({ title: `Open, ${name}`, summary: 'Water in the bilge.', startedAt: '2026-05-01T10:00:00Z', causeCertainty: 'suspected', cause: 'Worn seal', targets, taskIds: [task, done.id] })
  for (const status of ['watching', 'closed']) await add({ title: `${status}, ${name}`, status, targets })
  await app.api.ok('addIncidentNote', { incidentId: id, title: 'What we found', notedOn: '2026-05-02', content: 'Salt on the hose, see [the task](#/tasks/x).' })
  /** Every piece of text in sight that can be used, and how well it stands out. */
  const readable = async (scope: ReturnType<Page['locator']>, where: string) => {
    const texts = scope.locator('p, span, div, a, h1, h2, label, li, button').filter({ hasText: /\S/, visible: true, hasNot: scope.page().locator('*:not(svg, svg *, br)') })
    expect(await texts.count(), where).toBeGreaterThan(3)
    const faint: string[] = []
    for (const text of await texts.all()) {
      if (await text.evaluate((e) => e.closest(':disabled, [data-disabled], [aria-hidden=true]') !== null)) continue
      const ratio = await contrast(text)
      if (ratio < 4.5) faint.push(`${await text.textContent()} ${ratio.toFixed(2)}`)
    }
    expect(faint, where).toEqual([])
  }
  const page = await app.open(`#/incidents/${id}`, { dark })
  await heading(page, `Open, ${name}`)
  await page.getByRole('button', { name: /^What we found/ }).click()
  await page.getByText('Salt on the hose', { exact: false }).waitFor()
  await list(page).getByRole('link', { name: `closed, ${name}` }).waitFor()
  await readable(page.locator('main'), 'the list and an incident')
  await shot(page, `incident-colors-${name}`, true)

  await page.getByRole('button', { name: 'Title and date of What we found' }).click()
  await dialog(page, /What we found/).getByRole('button', { name: 'Delete this note…' }).waitFor()
  await readable(dialog(page, /What we found/), 'the details of a note')
  await dialog(page, /What we found/).getByRole('button', { name: 'Cancel' }).click()

  await detail(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await choose(page, 'Status', 'Closed')
  await choose(page, 'How sure the cause is', 'Unknown')
  await page.getByText('One task of it is still open.', { exact: false }).waitFor()
  await page.getByText('Saving this takes away the cause', { exact: false }).waitFor()
  await readable(detail(page), 'the form with its notices')
  await shot(page, `incident-form-colors-${name}`, true)

  const start = await app.open('#/', { dark })
  await block(start, 'Incidents').getByRole('link', { name: `Open, ${name}` }).waitFor()
  await readable(block(start, 'Incidents'), 'the dashboard')
  await start.getByRole('button', { name: 'Log incident' }).click()
  await dialog(start, 'Log incident').getByRole('button', { name: 'Log incident' }).click()
  await dialog(start, 'Log incident').getByText('Say what happened, in a few words').waitFor()
  await readable(dialog(start, 'Log incident'), 'the short form with an error')
  await shot(start, `incident-log-colors-${name}`)
})
