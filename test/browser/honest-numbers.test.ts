// What the counts and totals say when they cannot tell everything (D121).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import type { Page } from './playwright.js'
import { block, contrast, settles, shot, taskIds } from './helpers.js'

let app: App
const ids: Record<string, string> = {}
const visit = { serviceDate: '2026-05-01', dateQuality: 'actual' }
beforeAll(async () => {
  app = await startApp()
  const { create } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.place = await create('shipkeeperLocations', { name: 'Engine Room' })
  for (const [key, displayName] of [['port', 'Port Engine'], ['starboard', 'Starboard Engine']] as const) {
    ids[key] = await create('shipkeeperComponents', { displayName, locationId: ids.place, systemIds: [ids.system] })
  }
})
afterAll(() => app?.close())

const on = (key: string) => ({ kind: 'component', id: ids[key] })
const schedule = async (title: string, days: number, severity: string | null = null) => {
  const id = await app.api.create('shipkeeperDefinitions', { target: on('port'), severity, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 30, unit: 'day' } } })
  await app.api.ok('setScheduleBaseline', { definitionId: id, expectedRevision: 1, choice: 'baseline', date: app.api.day(-days) })
}
const record = async (title: string, target: object, cost?: string, parentTaskId: string | null = null) =>
  (await app.api.ok('recordService', { title, target, parentTaskId, completion: { ...visit, ...(cost ? { cost, currency: 'USD' } : {}) } })).task.id
/** A picture of all of a page. On a phone the bar at the bottom would otherwise cover the middle of it. */
async function whole(page: Page, name: string) {
  const size = page.viewportSize()!
  if (process.env.SHOTS_DIR) await page.setViewportSize({ width: size.width, height: Math.max(size.height, 1750) })
  await shot(page, name)
  await page.setViewportSize(size)
}
/** The kinds of screen a new text has to fit and be easy to read on. */
const LOOKS = [['phone', false], ['phone', true], ['desktop', false], ['desktop', true]] as const

it('says plainly that nothing is overdue or critical when everything is assessed, without another line', async () => {
  ids.hose = await app.api.create('shipkeeperTasks', { title: 'Replace a worn hose', target: on('port'), severity: 'major' })
  const page = await app.open('#/', { size: 'phone', dark: false })
  await block(page, 'Overdue').getByText('Nothing is overdue.').waitFor()
  await block(page, 'Due now').getByText('Nothing is due now.').waitFor()
  await block(page, 'Critical issues').getByText('No critical issues.').waitFor()
  for (const title of ['Overdue', 'Due now', 'Critical issues']) expect(await block(page, title).getByRole('link').count()).toBe(1)
  await whole(page, 'dashboard-all-assessed-phone-light')
  await page.context().close()
})

it.each(LOOKS)('says what the counts of tasks leave out, and leads there, on a %s (dark: %s)', async (size, dark) => {
  if (!ids.filter) {
    await schedule('Test the bilge pump', 900, 'critical')
    await schedule('Inspect the shaft seal', 400)
    await schedule('Check the zincs', 30, 'minor')
    ids.filter = await app.api.create('shipkeeperTasks', { title: 'Order a fuel filter', target: on('port') })
    ids.wax = await app.api.create('shipkeeperTasks', { title: 'Wax the hull', target: { kind: 'vessel' } })
  }
  const page = await app.open('#/', { size, dark })
  await block(page, 'Overdue').getByText('No task is overdue.').waitFor()
  const late = block(page, 'Overdue').getByRole('link', { name: '2 overdue schedules have no task yet' })
  await block(page, 'Due now').getByText('No task is due now.').waitFor()
  await block(page, 'Due now').getByRole('link', { name: '1 schedule due now has no task yet' }).waitFor()
  const critical = block(page, 'Critical issues')
  await critical.getByText('No task is marked critical.').waitFor()
  await critical.getByRole('link', { name: '1 critical schedule is due and has no task yet' }).waitFor()
  await critical.getByRole('link', { name: '1 due schedule has no severity yet' }).waitFor()
  await block(page, 'Due, with no task yet').getByText('2 overdue · 1 due now').waitFor()
  await expectNoSideScroll(page)
  expect(await contrast(late)).toBeGreaterThanOrEqual(4.5)
  expect((await late.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await whole(page, `dashboard-${size}-${dark ? 'dark' : 'light'}`)

  await critical.getByRole('link', { name: '2 of 3 open tasks have no severity yet' }).click()
  await settles(async () => (await taskIds(page)).sort()).toEqual([ids.filter, ids.wax].sort())
  await page.goBack()
  await late.click()
  // The critical one can be told from the others there.
  await block(page, 'Due, with no task yet').getByRole('link', { name: /Test the bilge pump.*Critical/ }).waitFor()
  await page.getByRole('link', { name: /Inspect the shaft seal.*Unassessed/ }).waitFor()
  expect(await page.getByRole('link', { name: /Check the zincs/ }).textContent()).not.toMatch(/Critical|Unassessed|Minor/)
  await page.context().close()
})

it('counts a critical schedule without a task on its unit, and leads to where it is', async () => {
  const page = await app.open(`#/equipment/locations/${ids.place}`, { size: 'phone' })
  const mark = page.getByRole('link', { name: '1 critical' })
  await settles(() => mark.getAttribute('href')).toContain('#/upcoming?')
  await mark.click()
  await block(page, 'Due, with no task yet').getByRole('link', { name: /Test the bilge pump/ }).waitFor()
  // With a critical task too, neither list has both, so it leads to the unit.
  await app.api.edit('shipkeeperTasks', ids.hose!, { ...(({ title, target }) => ({ title, target }))(await app.api.read('shipkeeperTasks', ids.hose!)), severity: 'critical' })
  await page.goBack()
  await settles(() => page.getByRole('link', { name: '2 critical' }).getAttribute('href')).toContain(`#/equipment/${ids.port}`)
  await page.context().close()
})

it('shows the costs of a unit without a shared job as before', async () => {
  await record('Replace the thermostat', on('port'), '100')
  await record('Tighten a clamp', on('port'))
  const page = await app.open(`#/equipment/${ids.port}`, { size: 'phone', dark: false })
  await block(page, 'Costs').getByText('2 services, 1 with no cost recorded').waitFor()
  expect(await block(page, 'Costs').getByText('Not included').count()).toBe(0)
  await block(page, 'Costs').scrollIntoViewIfNeeded()
  await shot(page, 'costs-no-shared-job-phone-light')
  await page.context().close()
})

it.each(LOOKS)('gives the cost of a shared job apart from the total of a unit, on a %s (dark: %s)', async (size, dark) => {
  if (!ids.visit) {
    ids.visit = await record('Annual yard visit', { kind: 'system', id: ids.system }, '900')
    for (const title of ['Change the oil', 'Replace the impeller']) await record(title, on('port'), undefined, ids.visit)
    await record('Change the oil', on('starboard'), undefined, ids.visit)
  }
  const look = `${size}-${dark ? 'dark' : 'light'}`
  const page = await app.open(`#/equipment/${ids.port}`, { size, dark })
  const costs = block(page, 'Costs')
  await costs.getByText('$100.00', { exact: true }).waitFor()
  await costs.getByText('4 services, 3 with no cost recorded').waitFor()
  const text = costs.getByText('Not included: $900.00 for 1 job that 2 of these services are part of. It can also cover other work.')
  await text.scrollIntoViewIfNeeded()
  await expectNoSideScroll(page)
  for (const part of [costs.getByText('Propulsion'), costs.getByRole('link', { name: 'Annual yard visit' })]) expect(await contrast(part)).toBeGreaterThanOrEqual(4.5)
  await shot(page, `costs-${look}`)
  await costs.getByRole('link', { name: 'Annual yard visit' }).click()
  await page.getByRole('heading', { name: 'Annual yard visit', level: 1 }).waitFor()

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${ids.starboard}`)
  await costs.getByText('No costs recorded for these services themselves.').waitFor()

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history?component=${ids.port}`)
  const summary = page.getByRole('status').filter({ hasText: '4 services' })
  await summary.getByText('Not included: $900.00 for 1 job that 2 of these services are part of').waitFor()
  await expectNoSideScroll(page)
  await shot(page, `history-${look}`)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Export service history' })
  await dialog.getByText('The spreadsheet marks these services, without the amount and without naming the job.').waitFor()
  await dialog.getByRole('radiogroup', { name: 'Format' }).getByText('Printable log (PDF)').click()
  await dialog.getByText('The PDF says so without naming the job.').waitFor()
  await dialog.getByRole('checkbox', { name: 'Costs' }).uncheck()
  await settles(() => dialog.getByText('Not included').count()).toBe(0)
  await dialog.getByRole('radio', { name: /^Entire history/ }).check()
  await dialog.getByRole('checkbox', { name: 'Costs' }).check()
  await dialog.getByText(/6 services.*\$1,000\.00/).waitFor()
  expect(await dialog.getByText('Not included').count()).toBe(0)
  await page.context().close()
})
