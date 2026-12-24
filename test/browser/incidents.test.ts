// Logging what goes wrong, and working it out (D115).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, block, pick, shot } from './helpers.js'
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
  await block(page, 'Still to do').getByRole('link', { name: 'Add task' }).click()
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
  for (const name of ['Log incident', 'Edit', 'Add note', 'More', 'Edit Seen', 'Link an existing one']) expect(await page.getByRole('button', { name, exact: true }).count(), name).toBe(0)
})
