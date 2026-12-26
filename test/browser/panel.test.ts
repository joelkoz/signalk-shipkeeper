// The work done in the panel beside a chart (D126).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import { type Plotter, openPlotter } from './plotter.js'
import type { Page } from './playwright.js'

type FrameLocator = ReturnType<Page['frameLocator']>

let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
const unit = (id: string) => ({ kind: 'component', id: ids[id] })
beforeAll(async () => {
  app = await startApp()
  const { create, ok, day } = app.api
  const place = { locationId: await create('shipkeeperLocations', { name: 'Engine room' }), systemIds: [await create('shipkeeperSystems', { name: 'Propulsion' })] }
  ids.engine = await create('shipkeeperComponents', { displayName: 'Engine', ...place })
  ids.dinghy = await create('shipkeeperComponents', { displayName: 'Dinghy outboard', ...place })
  ids.hours = await create('shipkeeperMeters', { componentId: ids.engine, displayName: 'Engine hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  ids.outboard = await create('shipkeeperMeters', { componentId: ids.dinghy, displayName: 'Outboard hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  await ok('recordReading', { meterId: ids.hours, physicalReading: 1214 * HOUR, observedAt: new Date().toISOString() })
  ids.impeller = await create('shipkeeperTasks', { title: 'Replace the impeller', target: unit('engine'), priority: 'urgent', severity: 'major', due: { meterId: ids.hours, usage: 1200 * HOUR } })
  ids.alarm = await create('shipkeeperTasks', { title: 'Test the bilge alarm', target: vessel, priority: 'high', severity: 'critical', due: { date: day(2) } })
  ids.job = await create('shipkeeperTasks', { title: 'Yearly rig inspection', target: vessel, severity: 'minor', due: { date: day(15) } })
  ids.step = await create('shipkeeperTasks', { title: 'Check the spreaders', target: vessel, parentTaskId: ids.job, due: { date: day(-1) } })
  ids.read = await create('shipkeeperTasks', { title: 'Read the outboard meter', target: unit('dinghy'), priority: 'low', due: { date: day() }, readingMeterId: ids.outboard })
})
afterAll(() => app?.close())

const titles = (panel: FrameLocator, list: string) => panel.getByRole('list', { name: list, exact: true }).locator('li > button:nth-child(2) > span:first-child').allTextContents()
const form = (panel: FrameLocator) => panel.locator('form')
const incidents = async ({ panel }: Plotter) => {
  await panel.getByRole('tab', { name: /^Incidents/ }).click()
  return panel.getByRole('list', { name: 'Incidents' })
}
const task = (id: string) => app.api.read('shipkeeperTasks', ids[id]!)

it('D126: lists each job once, in the order that the full app keeps too', async () => {
  const { page, panel } = await openPlotter(app)
  await panel.getByRole('tab', { name: 'Tasks (5)' }).waitFor()
  await panel.getByRole('button', { name: /^Replace the impeller.*Engine.*14 h overdue.*Major.*Urgent/ }).waitFor()
  // A step is on the page of its job, which says when one is late.
  await panel.getByRole('button', { name: /^Yearly rig inspection.*0 of 1 completed.*In 15 days.*Step overdue/ }).waitFor()
  expect(await titles(panel, 'Tasks')).toEqual(['Replace the impeller', 'Test the bilge alarm', 'Yearly rig inspection', 'Read the outboard meter'])
  await shot(page, 'panel-tasks')
  const sort = panel.getByLabel('Sort')
  await sort.selectOption('severity')
  await settles(() => titles(panel, 'Tasks')).toEqual(['Test the bilge alarm', 'Replace the impeller', 'Yearly rig inspection', 'Read the outboard meter'])
  // The full app reads this as it starts, so it has to be stored by then.
  const stored = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/applicationData/') && r.request().postData()!.includes('"sort":"due"'))
  await sort.selectOption('due')
  await settles(async () => (await titles(panel, 'Tasks'))[1]).toBe('Read the outboard meter')
  await stored
  const full = await page.context().newPage()
  await full.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks`)
  await settles(() => full.getByLabel('Sort').inputValue()).toBe('due')
  await sort.selectOption('priority')

  // The search finds a step, and shows its job.
  await panel.getByRole('button', { name: 'Search' }).click()
  await panel.getByRole('searchbox', { name: 'Search tasks' }).fill('spreaders')
  await settles(() => titles(panel, 'Tasks')).toEqual(['Yearly rig inspection'])
  await panel.getByRole('button', { name: 'Close search' }).click()
  await settles(async () => (await titles(panel, 'Tasks')).length).toBe(4)
})

it('D126: completes a task with its reading, exactly as the full app does', async () => {
  const { page, panel } = await openPlotter(app, { width: 359 })
  await panel.getByRole('button', { name: 'Complete Replace the impeller' }).click()
  await form(panel).getByRole('textbox', { name: 'Meter reading' }).fill('1215')
  expect(await form(panel).getByLabel('Update current meter reading').isChecked()).toBe(true)
  // Less than in the full app at first sight, and nothing about documents at all.
  expect(await form(panel).getByLabel('Service date', { exact: true }).inputValue()).toBe(app.api.day())
  expect(await form(panel).getByText('Exact date').isVisible()).toBe(false)
  expect(await form(panel).getByText('Documents').count()).toBe(0)
  await form(panel).getByRole('button', { name: 'More details' }).click()
  await form(panel).getByText('Exact date').waitFor()
  await form(panel).getByLabel('Notes').fill('Two vanes were cracked.')
  await shot(page, 'panel-complete')
  await form(panel).getByRole('button', { name: 'Confirm completion' }).click()
  await panel.getByText('Service recorded.').waitFor()
  await panel.getByRole('tab', { name: 'Tasks (4)' }).waitFor()
  expect(await task('impeller')).toMatchObject({ state: 'completed', completion: { serviceDate: app.api.day(), dateQuality: 'actual', notes: 'Two vanes were cracked.', reading: { physicalReading: 1215 * HOUR, quality: 'actual' } } })
  expect(await app.api.read('shipkeeperMeters', ids.hours!)).toMatchObject({ physicalReading: 1215 * HOUR })
})

it('D126, D86: asks for a reading that the task needs, and takes no completion without it', async () => {
  const { panel } = await openPlotter(app)
  await panel.getByRole('button', { name: 'Complete Read the outboard meter' }).click()
  const confirm = form(panel).getByRole('button', { name: 'Confirm completion' })
  await confirm.click()
  await settles(() => form(panel).locator('[aria-invalid=true]').count()).toBe(1)
  await form(panel).getByRole('textbox', { name: 'Meter reading' }).fill('91')
  await confirm.click()
  await panel.getByText('Service recorded.').waitFor()
  expect(await app.api.read('shipkeeperMeters', ids.outboard!)).toMatchObject({ physicalReading: 91 * HOUR })
})

it('D126, D62: leads from a job to its steps, and back to the list once it is done', async () => {
  const { page, panel } = await openPlotter(app)
  // The round button of a job with open steps cannot complete it.
  expect(await panel.getByRole('button', { name: 'Complete Yearly rig inspection' }).count()).toBe(0)
  await panel.getByRole('button', { name: 'Steps of Yearly rig inspection' }).click()
  const whole = panel.getByRole('button', { name: 'Complete task' })
  await panel.getByRole('list', { name: 'Steps' }).waitFor()
  expect(await whole.isDisabled()).toBe(true)
  await shot(page, 'panel-job')
  await panel.getByRole('button', { name: 'Complete Check the spreaders' }).click()
  await form(panel).getByRole('button', { name: 'Confirm completion' }).click()
  await panel.getByText('Steps · 1 of 1 completed').waitFor()
  await whole.click()
  await form(panel).getByRole('button', { name: 'Confirm completion' }).click()
  await panel.getByRole('region', { name: 'Task' }).waitFor({ state: 'detached' })
  await settles(() => titles(panel, 'Tasks')).toEqual(['Test the bilge alarm'])
})

it('D126: adds a task with only a title, or with all that the panel asks', async () => {
  const { page, panel } = await openPlotter(app, { width: 359 })
  const add = panel.getByRole('button', { name: 'Add new task' })
  await add.click()
  await form(panel).getByRole('button', { name: 'Add task' }).click()
  await form(panel).getByText('Enter a title').waitFor()
  await form(panel).getByLabel('What needs doing').fill('Replace the bilge hose')
  await form(panel).getByRole('button', { name: 'Add task' }).click()
  await panel.getByText('Task added.').waitFor()
  await add.click()
  await form(panel).getByLabel('What needs doing').fill('Stop the leak')
  await form(panel).getByRole('combobox', { name: 'For' }).or(form(panel).getByRole('textbox', { name: 'For' })).first().fill('Engine')
  await panel.getByRole('option', { name: /^Engine/ }).filter({ visible: true }).first().click()
  await form(panel).getByRole('button', { name: 'High' }).click()
  await form(panel).getByRole('button', { name: 'Minor' }).click()
  // Choosing it again takes it back.
  await form(panel).getByRole('button', { name: 'Minor' }).click()
  expect(await form(panel).getByRole('group', { name: 'Severity' }).locator('[aria-pressed=true]').count()).toBe(0)
  await form(panel).getByRole('button', { name: 'Major' }).click()
  await form(panel).getByRole('button', { name: 'More details' }).click()
  await form(panel).getByLabel('Due date').fill(app.api.day(3))
  await form(panel).getByLabel('Description').fill('At the aft clamp')
  await shot(page, 'panel-new-task')
  await form(panel).getByRole('button', { name: 'Add task' }).click()
  await panel.getByRole('button', { name: /^Stop the leak.*Engine.*In 3 days.*Major.*High/ }).waitFor()
  const all = Object.values<any>(await app.api.list('shipkeeperTasks', { state: 'pending' }))
  expect(all.find((t) => t.title === 'Replace the bilge hose')).toMatchObject({ target: { kind: 'vessel' }, priority: 'normal', severity: null, due: null })
  expect(all.find((t) => t.title === 'Stop the leak')).toMatchObject({ target: { kind: 'component' }, priority: 'high', severity: 'major', due: { date: app.api.day(3) }, description: 'At the aft clamp' })
})

it('D126, D115: goes from the alarm to the closed incident, with the latest activity first', async () => {
  const older = await app.api.create('shipkeeperIncidents', { title: 'Fridge stopped', startedOn: app.api.day(-9), taskIds: [ids.alarm] })
  await app.api.create('shipkeeperIncidents', { title: 'Pump cycled', startedOn: app.api.day(-2), status: 'closed' })
  const plotter = await openPlotter(app, { width: 359 })
  const { page, panel } = plotter
  await incidents(plotter)
  await panel.getByRole('button', { name: 'Add new incident' }).click()
  await form(panel).getByLabel('What went wrong').fill('Bilge pump keeps running')
  expect(await form(panel).getByText('Documents').count()).toBe(0)
  await shot(page, 'panel-new-incident')
  await form(panel).getByRole('button', { name: 'Add incident' }).click()
  await settles(() => titles(panel, 'Incidents')).toEqual(['Bilge pump keeps running', 'Fridge stopped'])

  // A note needs no more than its text, and brings its incident to the top.
  await panel.getByRole('button', { name: 'Add note to Fridge stopped' }).click()
  await form(panel).getByRole('textbox', { name: 'Note', exact: true }).fill('No voltage at the plug.\nThe fuse is good.')
  expect(await form(panel).getByLabel('Title').inputValue()).toMatch(/^Note, /)
  await form(panel).getByRole('button', { name: 'Add note' }).click()
  await panel.getByText('Note added.').waitFor()
  await settles(() => titles(panel, 'Incidents')).toEqual(['Fridge stopped', 'Bilge pump keeps running'])
  await panel.getByRole('button', { name: /^Fridge stopped.*Note today/ }).click()
  await panel.getByText('No voltage at the plug.').waitFor()
  expect((await panel.locator('[data-markdown]').innerText()).split('\n')).toEqual(['No voltage at the plug.', 'The fuse is good.'])
  await panel.getByRole('list', { name: 'Still to do' }).getByText('Test the bilge alarm').waitFor()

  await panel.getByRole('button', { name: 'Close…' }).click()
  await form(panel).getByText('One task of it is still open.').waitFor()
  await form(panel).getByRole('button', { name: 'Confirmed' }).click()
  await form(panel).getByRole('button', { name: 'Close incident' }).click()
  await form(panel).getByText('Say what the cause is').waitFor()
  await form(panel).getByRole('textbox', { name: 'Cause' }).fill('Corroded plug')
  await form(panel).getByLabel('What fixed it').fill('New plug')
  await shot(page, 'panel-close')
  await form(panel).getByRole('button', { name: 'Close incident' }).click()
  await panel.getByText('Incident closed.').waitFor()
  const closed = await app.api.read('shipkeeperIncidents', older)
  expect(closed).toMatchObject({ status: 'closed', causeCertainty: 'confirmed', cause: 'Corroded plug', lastActivity: { kind: 'status', on: app.api.day() } })
  expect(closed.notes.map((n: any) => n.title)).toEqual([expect.stringMatching(/^Note, /), 'Closed'])

  // It can be opened again at once, if that was a mistake.
  await panel.getByRole('button', { name: 'Open again' }).click()
  await panel.getByRole('button', { name: 'Close…' }).waitFor()
  await panel.getByRole('button', { name: 'Back' }).click()
  await panel.getByRole('button', { name: 'Close Fridge stopped' }).click()
  await form(panel).getByRole('button', { name: 'Fixed, still watching' }).click()
  await form(panel).getByRole('button', { name: 'Keep watching' }).click()
  await panel.getByRole('button', { name: /^Fridge stopped.*Watching/ }).waitFor()
  await panel.getByRole('button', { name: 'Show closed incidents' }).click()
  await settles(() => titles(panel, 'Incidents')).toEqual(['Fridge stopped', 'Bilge pump keeps running', 'Pump cycled'])
})

it('D126, D115: lists the notes and repairs of an incident as the full app does, with the newest note open', async () => {
  const { create, ok, day } = app.api
  const done = async (title: string, serviceDate: string) => (await ok('recordService', { title, target: vessel, completion: { serviceDate, dateQuality: 'actual' } })).task.id
  const id = await create('shipkeeperIncidents', { title: 'Heater smokes', startedOn: day(-9), taskIds: [await done('Burner cleaned', day(-5)), await done('Glow pin replaced', day(-5))] })
  for (const [title, notedOn] of [['Seen first', day(-9)], ['Before the work', day(-5)], ['After the work', day(-5)], ['No date', null]] as const) await ok('addIncidentNote', { incidentId: id, title, notedOn, content: `Text of ${title}` })
  const plotter = await openPlotter(app)
  const { panel } = plotter
  await incidents(plotter)
  await panel.getByRole('button', { name: /^Heater smokes/ }).click()
  await panel.getByText('Text of After the work').waitFor()
  expect(await panel.getByRole('list', { name: 'Notes and repairs' }).locator('li > button > span:first-child').allTextContents()).toEqual(['Glow pin replaced', 'Burner cleaned', 'After the work', 'Before the work', 'Seen first', 'No date'])
  expect(await panel.getByText(/^Text of/).count()).toBe(1)
  await shot(plotter.page, 'panel-newest-first')
})

it('D126: files a note under the day it was begun, also if it is saved after midnight', async () => {
  const id = await app.api.create('shipkeeperIncidents', { title: 'Lights flicker', startedOn: app.api.day() })
  const plotter = await openPlotter(app)
  const { page, panel } = plotter
  await incidents(plotter)
  await panel.getByRole('button', { name: 'Add note to Lights flicker' }).click()
  await form(panel).getByRole('textbox', { name: 'Note', exact: true }).fill('Only while the pump runs')
  let asked = 0
  await page.route('**/plugins/signalk-shipkeeper/generation', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.settings.vesselDate = app.api.day(1)
    asked++
    await route.fulfill({ response, json: body })
  })
  await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Robin' })
  await settles(() => asked).toBeGreaterThan(0)
  await form(panel).getByRole('button', { name: 'Add note' }).click()
  await panel.getByText('Note added.').waitFor()
  expect((await app.api.read('shipkeeperIncidents', id)).notes).toMatchObject([{ notedOn: app.api.day() }])
})

it('D126, D25: keeps a form that was begun when its schedule has to be reviewed meanwhile, and starts none after that', async () => {
  const { create, ok, day } = app.api
  const definitionId = await create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title: 'Inspect the extinguishers', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  await ok('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'baseline', date: day(-60) })
  await ok('createNextOccurrence', { definitionId })
  const { panel } = await openPlotter(app)
  await panel.getByRole('button', { name: 'Complete Inspect the extinguishers' }).click()
  await form(panel).getByRole('button', { name: 'More details' }).click()
  await form(panel).getByLabel('Notes').fill('All pressures are good.')
  await ok('recordService', { definitionId, completion: { serviceDate: day(-10), dateQuality: 'actual' } })
  await settles(async () => (await app.api.read('shipkeeperDefinitions', definitionId)).schedule.conflict).not.toBeNull()
  await form(panel).getByRole('button', { name: 'Confirm completion' }).click()
  await form(panel).getByText('Not saved').waitFor()
  expect(await form(panel).getByLabel('Notes').inputValue()).toBe('All pressures are good.')
  await form(panel).getByRole('button', { name: 'Cancel' }).click()
  await panel.getByRole('button', { name: 'Discard' }).click()
  await panel.getByRole('button', { name: 'Complete Inspect the extinguishers' }).click()
  await panel.getByText('A past service needs review').waitFor()
  await panel.getByRole('button', { name: 'Review' }).waitFor()
  expect(await form(panel).count()).toBe(0)
})

it('D126, D01: adds a closing note once, although the answer to the rest was lost or someone else was first', async () => {
  const id = await app.api.create('shipkeeperIncidents', { title: 'Windlass trips', startedOn: app.api.day() })
  const plotter = await openPlotter(app)
  const { panel } = plotter
  await incidents(plotter)
  await panel.getByRole('button', { name: 'Close Windlass trips' }).click()
  await form(panel).getByLabel('What fixed it').fill('Cleaned the contacts')
  // Someone aboard finds the cause meanwhile. This form has not heard of it, and is told by the server or by the change.
  await app.api.edit('shipkeeperIncidents', id, { causeCertainty: 'suspected', cause: 'Worn motor' })
  await form(panel).getByRole('alert').getByText('Worn motor').waitFor()
  expect(await form(panel).getByRole('button', { name: 'Close incident' }).isDisabled()).toBe(true)
  await form(panel).getByRole('button', { name: 'Continue' }).click()
  await form(panel).getByRole('button', { name: 'Suspected' }).click()
  await form(panel).getByRole('textbox', { name: 'Cause' }).fill('Worn motor')
  let lost = 0
  await plotter.page.route(`**/shipkeeperIncidents/${id}`, async (route) => {
    if (route.request().method() !== 'PUT' || lost++) return route.continue()
    // It is stored, and only the answer never comes.
    await route.fetch()
    await route.abort()
  })
  await form(panel).getByRole('button', { name: 'Close incident' }).click()
  await panel.getByText('Incident closed.').waitFor()
  const stored = await app.api.read('shipkeeperIncidents', id)
  expect(stored).toMatchObject({ status: 'closed', cause: 'Worn motor' })
  expect(stored.notes).toHaveLength(1)
  expect(lost).toBe(1)
})
