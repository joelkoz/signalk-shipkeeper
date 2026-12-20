// Acceptance scenarios from REQUIREMENTS.md about what a person sees: due
// points, units, the generation warning, and the same record from several places.
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, SIZES, startApp } from './app.js'
import { ago, equip, every, openAt, serviced } from './boat.js'
import { block, choose, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { csv, downloaded, unzip, upload } from './records.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
beforeAll(async () => {
  app = await startApp({ env: { TZ: 'UTC' } })
  e = await equip(app.api)
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const vessel = { kind: 'vessel' }
const words = async (from: { innerText(): Promise<string> }) => (await from.innerText()).replace(/\s+/g, ' ')
const correct = async (id: string, change: object) =>
  app.api.ok('correctService', { taskId: id, expectedRevision: (await app.api.read('shipkeeperTasks', id)).revision, ...change })
const meterAt = async (displayName: string, physicalReading: number | null, more: object = {}) => {
  const id = await app.api.create('shipkeeperMeters', { displayName, quantity: { kind: 'runtime' }, sourceMode: 'manual', ...more })
  if (physicalReading !== null) await app.api.ok('recordReading', { meterId: id, physicalReading, observedAt: ago(1) })
  return id
}
const read = (meterId: string, physicalReading: number) => app.api.ok('recordReading', { meterId, physicalReading, observedAt: new Date().toISOString() })
/** Creates the next task of a schedule and returns its ID. */
const next = async (definitionId: string) => (await app.api.ok('createNextOccurrence', { definitionId })).task.id as string

describe('due points', () => {
  it('marks a threshold from an estimate until the reading is known, and only that one (D15, D16)', async () => {
    const { api } = app
    const meterId = await meterAt('Port hours', 1019 * HOUR)
    const schedule = await api.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: every(100, 12, 'Change port oil') })
    const { task } = await serviced(api, schedule, api.day(-60), null, null)
    const page = await app.open(`#/schedules/${schedule}`)
    const due = block(page, 'Next due')
    await due.getByText('No meter reading for the last service').or(due.getByText(/reading/)).first().waitFor()
    expect(await words(due)).not.toMatch(/Due at|Estimated/)

    const reading = (hours: number, quality: string) => ({ reading: { meterId, quality, physicalReading: hours * HOUR } })
    await correct(task.id, reading(920, 'estimated'))
    await settles(() => words(due)).toMatch(/Due at 1,020 h · 1 h remaining Estimated/)
    // The date is known, so it carries no mark.
    expect((await words(due)).match(/Estimated/g)).toHaveLength(1)
    const open = await next(schedule)
    await read(meterId, 1020 * HOUR)
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/work/${open}`)
    await settles(() => words(page.getByRole('main'))).toMatch(/Due at 1,020 h · Due now Estimated/)

    // The same service, now with the reading from the invoice.
    await correct(task.id, reading(925, 'actual'))
    const { revision, schedule: state } = await api.read('shipkeeperDefinitions', schedule)
    await api.ok('resolveScheduleConflict', { definitionId: schedule, expectedRevision: revision, taskRevision: (await api.read('shipkeeperTasks', open)).revision, resolution: 'reschedule' })
    expect(state.conflict.serviceTaskId).toBe(task.id)
    await settles(() => words(page.getByRole('main'))).toMatch(/Due at 1,025 h · 5 h remaining/)
    expect(await words(page.getByRole('main'))).not.toContain('Estimated')
    await page.context().close()
  })

  it('says how many fixed dates were missed, on the task, in the list and in history (D38)', async () => {
    const { api } = app
    // Ten days ago and three months before that, on a day every month has.
    const [year, month, day] = api.day(-10).split('-').map(Number) as [number, number, number]
    const on = (months: number) => new Date(Date.UTC(year, month - 1 + months, Math.min(day, 28))).toISOString().slice(0, 10)
    const schedule = await api.create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title: 'Test the alarms', calendar: { kind: 'fixedMonthly', firstDate: on(-3) } } })
    const task = await next(schedule)
    expect((await api.read('shipkeeperTasks', task)).due.date).toBe(on(-3))
    const page = await app.open(`#/work/${task}`, { size: 'phone' })
    await page.getByText('3 more dates missed since').waitFor()
    const list = await app.open('#/work?all=true')
    const row = list.getByRole('row').filter({ hasText: 'Test the alarms' })
    await row.getByText('3 more dates missed since').waitFor()
    expect(await row.count()).toBe(1)
    await list.context().close()

    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('button', { name: 'Confirm completion' }).click()
    await page.getByText('Service recorded.').waitFor()
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/history/${task}`)
    await page.getByText('3 scheduled dates passed first').waitFor()
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/schedules/${schedule}`)
    await settles(() => words(block(page, 'Next due'))).toMatch(/in \d+ days|tomorrow/)
    expect(await words(block(page, 'Next due'))).not.toContain('missed')
    expect((await api.ok('getForecast', { definitionId: schedule })).due.date).toBe(on(1))
    expect((await api.ok('listServiceHistory', { search: 'Test the alarms' })).total).toBe(1)
    await page.context().close()
  })

  it('moves the counter reading and what remains when an offset changes, on a page left open (D67, D20)', async () => {
    const { api } = app
    const meterId = await meterAt('Wing hours', 150 * HOUR)
    const offset = async (hours: number) =>
      api.ok('adjustMeterOffset', { meterId, expectedRevision: (await api.read('shipkeeperMeters', meterId)).revision, offset: hours * HOUR, reason: 'Checked against the log' })
    await offset(2450)
    const schedule = await api.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: every(100, null, 'Change wing oil') })
    await api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 2600 * HOUR })
    const page = await app.open(`#/schedules/${schedule}`)
    await block(page, 'Next due').getByText('Due at 250 h (2,700 h cumulative) · 100 h remaining').waitFor()
    const { observedAt } = await api.read('shipkeeperMeters', meterId)
    await offset(2440)
    await block(page, 'Next due').getByText('Due at 260 h (2,700 h cumulative) · 110 h remaining').waitFor()
    expect(await api.read('shipkeeperMeters', meterId)).toMatchObject({ physicalReading: 150 * HOUR, observedAt })
    await page.context().close()
  })

  it('shows distance in the unit the boat prefers without changing the threshold or what is due (D18)', async () => {
    const { api } = app
    const path = 'navigation.log'
    const meterId = await meterAt('Log', 990 * 1852, { quantity: { kind: 'distance' }, sourceMode: 'signalkWithFallback', path })
    const schedule = await api.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: { title: 'Inspect the rig', usage: { quantity: { kind: 'distance' }, interval: 500 * 1852 } } })
    await api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 500 * 1852 })
    const page = await app.open('#/more')
    let [factor, symbol] = [1852, 'nmi']
    await page.route('**/navigation/log/meta', (route) =>
      route.fulfill({ json: { units: 'm', displayUnits: { formula: `value / ${factor}`, inverseFormula: `value * ${factor}`, symbol, displayFormat: '0' } } })
    )
    /** Opens the schedule afresh, so that the unit is asked for again. */
    const show = async () => {
      await page.goto('about:blank')
      await page.goto(`${app.server.origin}/signalk-shipkeeper/#/schedules/${schedule}`)
      return block(page, 'Next due')
    }
    const known = async () => {
      const { due, status, remainingUsage } = await api.ok('getForecast', { definitionId: schedule })
      return [due, status, remainingUsage, (await api.read('shipkeeperDefinitions', schedule)).procedure]
    }
    const before = await known()
    await (await show()).getByText('Due at 1,000 nmi · 10 nmi remaining').waitFor()
    ;[factor, symbol] = [1000, 'km']
    await (await show()).getByText('Due at 1,852 km · 19 km remaining').waitFor()
    expect(await known()).toEqual(before)
    expect(before[0].usage).toBe(1_852_000)

    // Typed in kilometres, the reading reaches the same threshold.
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/meters/${meterId}`)
    await page.getByRole('button', { name: 'Enter reading' }).click()
    await page.getByLabel('Meter reading').fill('1852')
    await page.getByRole('button', { name: 'Save reading' }).click()
    await settles(async () => (await known())[1]).toBe('due')
    await (await show()).getByText('Due at 1,852 km · Due now').waitFor()
    ;[factor, symbol] = [1852, 'nmi']
    await (await show()).getByText('Due at 1,000 nmi · Due now').waitFor()
    await page.context().close()
  })
})

it('warns on the dashboard about a run that really failed, until a run succeeds (D72, D70)', async () => {
  const { api } = app
  const schedule = await api.create('shipkeeperDefinitions', { target: vessel, ownProcedure: every(null, 1, 'Grease the steering') })
  await api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', date: api.day(-60) })
  const unrelated = await meterAt('Bow thruster', 10 * HOUR)
  const setEnabled = async (enabled: boolean) => api.ok('updateGenerationSettings', { expectedRevision: (await api.ok('getGenerationStatus')).settings.revision, enabled })
  const notice = async () => (await app.server.request('/signalk/v1/api/vessels/self/notifications/shipkeeper/taskGeneration', { as: 'reader' })).body?.value?.state
  const change = (sql: string) => {
    const db = new DatabaseSync(join(app.server.configDir, 'plugin-config-data/signalk-shipkeeper/shipkeeper.sqlite'))
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec(sql)
    db.close()
  }
  // From here the server cannot store a new task, as with a damaged disk.
  change("CREATE TRIGGER broken BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT, 'disk trouble'); END")
  try {
    const { run } = await setEnabled(true)
    expect(run.failedCount).toBeGreaterThan(0)
    const page = await app.open()
    const alert = page.getByRole('alert').filter({ hasText: 'Task generation failed' })
    await alert.getByText('Outstanding work may be incomplete').waitFor()
    expect(await alert.count()).toBe(1)
    await settles(notice).toBe('warn')

    change('DROP TRIGGER broken')
    expect((await api.ok('previewGeneration')).failedCount).toBe(0)
    await read(unrelated, 11 * HOUR)
    await page.reload()
    await alert.waitFor()
    expect([await notice(), (await api.ok('getGenerationStatus')).failure.runId]).toEqual(['warn', run.id])

    await alert.getByRole('button', { name: 'Run now' }).click()
    await settles(() => alert.count()).toBe(0)
    await settles(notice).toBe('normal')
    await block(page, 'Overdue').getByRole('link', { name: /Grease the steering/ }).waitFor()
    const { items } = await api.ok('listGenerationRuns', { pageSize: 200 })
    expect(items.find((r: any) => r.id === run.id)).toMatchObject({ failedCount: run.failedCount, trigger: 'enable' })
    await page.context().close()
  } finally {
    change('DROP TRIGGER IF EXISTS broken')
    await setEnabled(false)
  }
})

it('shows the service completed on a phone, and its forecast, alike on a tablet and a desktop (D53)', async () => {
  const { api } = app
  const meterId = await meterAt('Generator hours', 920 * HOUR)
  const schedule = await api.create('shipkeeperDefinitions', { target: vessel, meterId, ownProcedure: every(100, null, 'Change generator oil') })
  await serviced(api, schedule, api.day(-90), meterId, 800)
  const task = await next(schedule)
  const phone = await app.open(`#/work/${task}`, { size: 'phone' })
  let sent = 0
  phone.on('request', (request) => void (sent += Number(request.url().endsWith(`/tasks/${task}/complete`))))
  await phone.getByRole('button', { name: 'Complete' }).click()
  await phone.getByRole('textbox', { name: 'Meter reading' }).fill('931')
  await phone.getByRole('button', { name: 'More details' }).click()
  await phone.getByLabel('Notes').fill('Drained warm')
  for (const size of [{ width: 844, height: 390 }, SIZES.desktop, SIZES.phone]) await phone.setViewportSize(size)
  await phone.getByRole('button', { name: 'Confirm completion' }).click()
  await phone.getByText('Service recorded.').waitFor()
  expect(sent).toBe(1)
  await phone.context().close()

  const seen: string[][] = []
  for (const size of ['tablet', 'desktop'] as const) {
    const page = await app.open(`#/history/${task}`, { size, as: 'second' })
    const service = page.getByRole('region', { name: /^Service$/ })
    await service.getByText('Drained warm').waitFor()
    await settles(() => words(service)).toContain('931 h')
    const done = await words(service)
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/schedules/${schedule}`)
    await block(page, 'Next due').getByText('Due at 1,031 h · 100 h remaining').waitFor()
    seen.push([done, await words(block(page, 'Next due'))])
    await page.context().close()
  }
  expect(seen[0]).toEqual(seen[1])
})

it('opens one unit from its system, its location and its assembly (D56)', async () => {
  const page = await openAt(app, '#/equipment', 'desktop')
  const opened = async () => {
    const unit = page.getByRole('list', { name: 'Equipment' }).getByRole('link', { name: 'Alternator', exact: true })
    await settles(() => unit.count()).toBe(1)
    await unit.click()
    await page.getByRole('heading', { name: 'Alternator', level: 1 }).waitFor()
    await page.getByText('AL-9', { exact: true }).first().waitFor()
    return /#\/equipment\/([0-9a-f-]{36})/.exec(page.url())?.[1]
  }
  const browse = async (by: string) => {
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/equipment`)
    await page.getByRole('searchbox', { name: 'Search equipment' }).waitFor()
    await choose(page, 'Browse by', by)
  }
  await browse('System')
  await page.getByRole('button', { name: 'Within Electrical' }).click()
  await page.getByRole('link', { name: 'DC', exact: true }).click()
  await page.getByRole('button', { name: 'Remove filter: System: Electrical › DC' }).waitFor()
  const bySystem = await opened()
  await browse('Location')
  await page.getByRole('link', { name: 'Engine Room', exact: true }).first().click()
  await page.getByRole('button', { name: 'Remove filter: Location: Engine Room' }).waitFor()
  const byLocation = await opened()
  await browse('Assembly')
  await page.getByRole('link', { name: 'Port engine', exact: true }).first().click()
  await page.getByRole('button', { name: /Remove filter: .*Port engine/ }).waitFor()
  const byAssembly = await opened()
  expect([bySystem, byLocation, byAssembly]).toEqual([e.alternator, e.alternator, e.alternator])
  await page.context().close()
})

it('shows a repair under the engine its part is on now, and under neither alone (D58)', async () => {
  const { api } = app
  const at = { locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] }
  const unit = (displayName: string, more: object = {}) => api.create('shipkeeperComponents', { displayName, ...at, ...more })
  const [port, starboard] = [await unit('Old port'), await unit('Old starboard')]
  const part = await unit('Spare alternator', { parentComponentId: port })
  await api.ok('recordService', { title: 'Fit new brushes', target: { kind: 'component', id: part }, completion: { dateQuality: 'actual', serviceDate: api.day(-60), cost: '120.00', currency: 'USD' } })
  const open = (id: string) => openAt(app, `#/equipment/${id}`, 'desktop')
  const [a, b] = [await open(port), await open(starboard)]
  const shows = async (page: Page, repair: boolean) => {
    await block(page, 'Costs').getByText(repair ? '$120.00' : 'No costs recorded.').waitFor()
    await settles(() => block(page, 'Service history').getByRole('link', { name: /Fit new brushes/ }).count()).toBe(Number(repair))
  }
  await shows(a, true)
  await shows(b, false)
  await api.edit('shipkeeperComponents', part, { parentComponentId: starboard })
  await shows(a, false)
  await shows(b, true)
  for (const page of [a, b]) {
    await page.getByRole('switch', { name: 'Include subcomponents' }).click()
    await shows(page, false)
    await page.context().close()
  }
  const own = await open(part)
  await shows(own, true)
  await own.context().close()
})

it('finds an invoice kept elsewhere by searching, and says where it is (D29)', async () => {
  const id = await app.api.create('shipkeeperDocuments', { title: 'Rigging invoice', type: 'invoice', sourceKind: 'external', locator: 'Binder 4, red tab' })
  const manual = await upload(app, 'Rigging manual', 'rig.pdf', '%PDF-1.4 stand-in', 'manual', 'application/pdf')
  const page = await app.open('#/documents')
  const search = page.getByRole('searchbox')
  const found = () => page.locator('main a[href*="#/documents/"]').evaluateAll((links) => links.map((a) => /#\/documents\/([0-9a-f-]{36})/.exec(a.getAttribute('href')!)?.[1]).sort())
  await search.fill('rigging')
  await settles(found).toEqual([id, manual].sort())
  // Where it is kept is searched too.
  await search.fill('red tab')
  await settles(found).toEqual([id])
  await page.getByRole('link', { name: /Rigging invoice/ }).click()
  await page.getByRole('heading', { name: 'Rigging invoice', level: 1 }).waitFor()
  await page.getByText('Binder 4, red tab').first().waitFor()
  await page.context().close()
})

it('offers every document again in the next export, with the external reference among them (D76)', async () => {
  const { api } = app
  const card = await api.create('shipkeeperDocuments', { title: 'Warranty card', type: 'certificate', sourceKind: 'external', locator: 'Drawer 1' })
  const photo = await upload(app, 'Worn seal', 'photo.jpg', 'pixels', 'photo', 'image/jpeg')
  await api.ok('recordService', { title: 'Reseal the hatch', target: vessel, completion: { serviceDate: api.day(-3), dateQuality: 'actual', documentIds: [card, photo] } })
  const page = await app.open('#/history?search=reseal')
  const dialog = page.getByRole('dialog', { name: 'Export service history' })
  const reference = dialog.getByRole('checkbox', { name: 'Warranty card' })
  const start = async () => {
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    await dialog.getByLabel('Filtered results (1)').check()
    await dialog.getByLabel('Include supporting documents (ZIP)').check()
    await reference.waitFor()
    expect([await reference.isChecked(), await dialog.getByRole('checkbox', { name: 'Worn seal' }).isChecked()]).toEqual([true, true])
  }
  const listed = async () => {
    const { content } = await downloaded(page, () => dialog.getByRole('button', { name: /^Download/ }).click())
    return csv((await unzip(content)).get('index.csv')!).map((r) => r.Document).sort()
  }
  await start()
  await reference.uncheck()
  await settles(() => dialog.getByRole('status').last().textContent()).toMatch(/1 file/)
  expect(await listed()).toEqual(['Worn seal'])
  await start()
  await settles(() => dialog.getByRole('status').last().textContent()).toMatch(/1 listed as a reference only/)
  expect(await listed()).toEqual(['Warranty card', 'Worn seal'])
  await page.context().close()
})
