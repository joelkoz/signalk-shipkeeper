import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, startApp } from './app.js'
import { shot } from './helpers.js'
import { block, settles, taskIds } from './helpers.js'

let app: App
beforeAll(async () => void (app = await startApp()))
afterAll(() => app?.close())

it('D52: offers setup on a new vessel, and says automatic tasks are off', async () => {
  const page = await app.open()
  await page.getByRole('heading', { name: 'Set up your boat' }).waitFor()
  await page.getByText('Automatic tasks are off').waitFor()
  expect(await page.getByRole('link', { name: 'Set up equipment' }).getAttribute('href')).toBe('#/equipment')
  expect(await page.getByText('Overdue').count()).toBe(0)
  await page.context().close()
})

describe('D52: with work outstanding', () => {
  const ids: Record<string, string> = {}
  beforeAll(async () => {
    const { create, day, ok, read } = app.api
    const vessel = { target: { kind: 'vessel' } }
    ids.repair = await create('shipkeeperTasks', { ...vessel, title: 'Critical overdue repair', severity: 'critical', due: { date: day(-2) } })
    ids.undated = await create('shipkeeperTasks', { ...vessel, title: 'Critical undated task', severity: 'critical' })
    ids.today = await create('shipkeeperTasks', { ...vessel, title: 'Due today', due: { date: day() } })
    ids.canceled = await create('shipkeeperTasks', { ...vessel, title: 'Canceled', due: { date: day(-9) } })
    await ok('cancelTask', { taskId: ids.canceled, expectedRevision: (await read('shipkeeperTasks', ids.canceled)).revision })
  })

  it('counts each list once and opens exactly the tasks it counted', async () => {
    const page = await app.open()
    const expected = { Overdue: [ids.repair], 'Due now': [ids.today], 'Critical issues': [ids.repair, ids.undated] }
    for (const [title, tasks] of Object.entries(expected)) {
      await block(page, title).getByRole('link', { name: `${title} ${tasks.length}` }).click()
      await page.getByText(`${tasks.length} matching`).waitFor()
      await settles(() => taskIds(page)).toEqual(tasks)
      await page.goBack()
      await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
    }
    await page.context().close()
  })

  it('shows when a service was done, whenever it was entered, and an undated one last', async () => {
    const { ok } = app.api
    const past = { target: { kind: 'vessel' } }
    await ok('recordService', { ...past, title: 'Old survey', completion: { serviceDate: '2021-05-04', dateQuality: 'estimated' } })
    await ok('recordService', { ...past, title: 'Undated rewiring', completion: { dateQuality: 'unknown' } })
    await ok('recordService', { ...past, title: 'Older haul-out', completion: { serviceDate: '2020-03-02', dateQuality: 'actual' } })
    const page = await app.open()
    const recent = block(page, 'Recent activity')
    await recent.getByRole('link', { name: /Old survey.*Done May 4, 2021\s+Estimated$/ }).waitFor()
    const rows = await recent.getByRole('listitem').allInnerTexts()
    expect(rows.map((r) => r.split('\n')[0])).toEqual(['Old survey', 'Older haul-out', 'Undated rewiring'])
    expect(rows[2]).toMatch(/Date unknown$/)
    await page.context().close()
  })

  it('keeps a due forecast visible without creating work while generation is off', async () => {
    const { create, ok, day } = app.api
    ids.schedule = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Annual inspection', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    await ok('setScheduleBaseline', { definitionId: ids.schedule, expectedRevision: 1, choice: 'baseline', date: day(-400) })
    const page = await app.open()
    await block(page, 'Due, with no task yet').getByRole('link', { name: /Annual inspection/ }).waitFor()
    await page.getByText('even for what is already due').waitFor()
    expect((await ok('listOutstandingTasks')).total).toBe(3)
    await page.context().close()
  })

  // Everything there is to do comes first. The third column goes under the second, and never under a long first one.
  const FIRST = ['Critical issues', 'Overdue', 'Due now', 'Due, with no task yet']
  const SECOND = ['Incidents', 'Recent activity']
  const THIRD = ['Needs your decision', 'Upcoming maintenance', 'Schedules missing information', 'Meters']
  it.each<[string, number, string[][]]>([
    ['one column on a phone', 390, [[...FIRST, ...SECOND, ...THIRD]]],
    ['two columns on a tablet', 820, [FIRST, [...SECOND, ...THIRD]]],
    ['three columns on a desktop', 1440, [FIRST, SECOND, THIRD]]
  ])('has its lists in %s', async (_, width, columns) => {
    const { create, day } = app.api
    ids.unknown ??= await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Service the windlass', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    ids.incident ??= await create('shipkeeperIncidents', { title: 'Bilge alarm at night', startedOn: day(-1) })
    const page = await app.open('#/more')
    // What needs a decision takes much to set up, so one is added to the answer.
    await page.route(/\/dashboard(\?|$)/, async (route) => {
      const answer = await (await route.fetch()).json()
      await route.fulfill({ json: { ...answer, conflicts: [ids.schedule] } })
    })
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
    for (const title of columns.flat()) await block(page, title).waitFor()
    const placed = await page.locator('main section[aria-labelledby], main [role=region]').evaluateAll((sections) =>
      sections.map((s) => ({ title: s.querySelector('h2')!.textContent!, x: Math.round(s.getBoundingClientRect().x), y: s.getBoundingClientRect().y, bottom: s.getBoundingClientRect().bottom })))
    const lefts = [...new Set(placed.map((s) => s.x))].sort((a, b) => a - b)
    const found = lefts.map((x) => placed.filter((s) => s.x === x).sort((a, b) => a.y - b.y))
    expect(found.map((c) => c.map((s) => columns.flat().find((title) => s.title.startsWith(title)) ?? s.title))).toEqual(columns)
    // The columns start at the same height, and no list leaves a gap above it.
    expect(new Set(found.map((c) => Math.round(c[0]!.y))).size).toBe(1)
    for (const column of found) for (const [i, s] of column.entries()) if (i) expect(Math.round(s.y - column[i - 1]!.bottom)).toBe(16)
    await shot(page, `dashboard-columns-${width}`, true)
    await page.context().close()
  })

  it('D22: follows another client without a reload', async () => {
    const { ok, read } = app.api
    const page = await app.open()
    await block(page, 'Overdue').getByRole('link', { name: 'Overdue 1' }).waitFor()
    const { revision } = await read('shipkeeperTasks', ids.repair!)
    await ok('completeTask', { taskId: ids.repair, expectedRevision: revision, completion: { dateQuality: 'unknown' } }, 'second')
    // A schedule without a task is still overdue (D121).
    await block(page, 'Overdue').getByText('No task is overdue.').waitFor()
    await block(page, 'Overdue').getByRole('link', { name: '1 overdue schedule has no task yet' }).waitFor()
    await block(page, 'Critical issues').getByRole('link', { name: 'Critical issues 1' }).waitFor()
    await page.context().close()
  })

  it('D24: shows an advance task, returned to the forecast, as a single upcoming row', async () => {
    const { create, ok, day } = app.api
    const id = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Flush the watermaker', calendar: { kind: 'elapsed', interval: 30, unit: 'day' } } })
    await ok('setScheduleBaseline', { definitionId: id, expectedRevision: 1, choice: 'baseline', date: day(-5) })
    const { task } = await ok('createNextOccurrence', { definitionId: id })
    const page = await app.open()
    const row = block(page, 'Upcoming maintenance').getByRole('link', { name: /Flush the watermaker/ })
    await row.getByText('Task created').waitFor()
    await row.click()
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Return to forecast' }).click()
    await page.getByRole('button', { name: 'Put back on the task list' }).waitFor()
    expect(await app.api.read('shipkeeperTasks', task.id)).toMatchObject({ state: 'returned' })
    await page.goBack()
    await row.waitFor()
    await settles(() => row.count()).toBe(1)
    // The row shows what it had until the new forecast arrives.
    await settles(() => row.getByText('Task created').count()).toBe(0)
    await page.context().close()
  })
})

describe('D72, D73: the generation warning', () => {
  const failure = { failedAt: '2026-01-05T05:05:00.000Z', runId: '11111111-1111-4111-8111-111111111111', vesselWide: true, definitionIds: [], message: 'Some maintenance schedules could not be checked.' }
  const retry = { originRunId: failure.runId, attemptsUsed: 1, nextRetryAt: '2026-01-05T05:35:00.000Z', nextAttempt: 2 }
  // A real failure needs a broken database, so only this one answer is altered.
  it.each([
    ['a pending retry', retry, /Retry 2 of 3 at .*5:35/],
    ['used up retries', { ...retry, attemptsUsed: 3, nextRetryAt: null, nextAttempt: null }, /Automatic retries are used up/]
  ])('shows %s', async (_, state, text) => {
    const page = await app.open('#/more', { timezone: 'UTC' })
    await page.route('**/plugins/signalk-shipkeeper/generation', async (route) => {
      const answer = await (await route.fetch()).json()
      await route.fulfill({ json: { ...answer, settings: { ...answer.settings, serverTimeZone: 'UTC', enabled: true }, failure, retry: state } })
    })
    await page.reload()
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
    const alert = page.getByRole('alert').filter({ hasText: 'Task generation failed' })
    await alert.getByText(text).waitFor()
    await alert.getByText('Outstanding tasks may be incomplete').waitFor()
    await shot(page, 'warning')
    expect(await alert.getByRole('link', { name: 'See past runs' }).getAttribute('href')).toBe('#/settings?show=runs')
    await page.context().close()
  })
})

it('D124, D72: asks before a run from the warning while automatic tasks are off, and promises no retry', async () => {
  const { create, day, ok } = app.api
  const id = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Rinse the watermaker', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  await ok('recordService', { definitionId: id, completion: { serviceDate: day(-60), dateQuality: 'actual' } })
  const { settings } = await ok('getGenerationStatus')
  expect(settings.enabled).toBe(false)
  const { createdCount } = await ok('previewGeneration')
  let failure: object | null = { failedAt: new Date().toISOString(), runId: randomUUID(), vesselWide: true, definitionIds: [], message: 'Some maintenance schedules could not be checked.' }
  const page = await app.open('#/more')
  await page.route('**/plugins/signalk-shipkeeper/generation', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), ...(failure && { failure }) } }))
  await page.reload()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
  const alert = page.getByRole('alert').filter({ hasText: 'Task generation failed' })
  await alert.getByText(/nothing is checked again until someone chooses Run now or turns them on/).waitFor()
  expect(await alert.getByText(/Retry|retries/).count()).toBe(0)
  await shot(page, 'warning-while-off')
  const button = alert.getByRole('button', { name: 'Run now' })
  await button.click()
  const ask = page.getByRole('dialog', { name: 'Run now while automatic tasks are off?' })
  await ask.getByText(`${createdCount} ${createdCount === 1 ? 'task is' : 'tasks are'} created now`).waitFor()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await settles(() => button.evaluate((e) => e === document.activeElement)).toBe(true)
  expect((await ok('listGenerationRuns')).items.filter((r: any) => r.trigger === 'manual')).toEqual([])
  await button.click()
  failure = null
  await ask.getByRole('button', { name: 'Run now' }).click()
  await page.getByText('Every schedule was checked.').waitFor()
  await alert.waitFor({ state: 'hidden' })
  await page.getByText(/no tasks are created by themselves/).waitFor()
  expect([(await ok('getGenerationStatus')).settings.enabled, (await ok('previewGeneration')).createdCount]).toEqual([false, 0])
  await page.context().close()
})

it('D70, D72: Run now in the warning says that it reads the meters, and what became of it', async () => {
  const { settings } = await app.api.ok('getGenerationStatus')
  await app.api.ok('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })
  const failure = { failedAt: new Date().toISOString(), runId: randomUUID(), vesselWide: true, definitionIds: [], message: 'Some maintenance schedules could not be checked.' }
  const page = await app.open('#/more')
  await page.route('**/plugins/signalk-shipkeeper/generation', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), failure } }))
  // The first answer is lost, which is no reason for alarm: a run can be repeated.
  let [tries, outcome] = [0, 'partial']
  let answer = () => {}
  await page.route('**/plugins/signalk-shipkeeper/generation/run', async (route) => {
    if (++tries === 1) return route.abort()
    await new Promise<void>((done) => (answer = done))
    await route.fulfill({ json: { ...(await (await route.fetch()).json()), outcome, metersPending: true } })
  })
  await page.reload()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
  const alert = page.getByRole('alert').filter({ hasText: 'Task generation failed' })
  const button = alert.getByRole('button', { name: 'Run now' })
  await button.click()
  await alert.getByRole('status').getByText(/^Reading the meters connected to Signal K/).waitFor()
  await settles(() => tries).toBe(2)
  await shot(page, 'warning-run-now')
  answer()
  await settles(() => alert.getByText(/^Reading the meters/).count()).toBe(0)
  expect(await page.getByText('Every schedule was checked.').count()).toBe(0)
  outcome = 'succeeded'
  await button.click()
  await settles(() => tries).toBe(3)
  answer()
  await page.getByText(/^Every schedule was checked\. Some meters have not been read yet/).waitFor()
  await page.context().close()
  await app.api.ok('updateGenerationSettings', { expectedRevision: settings.revision + 1, enabled: settings.enabled })
})

it('D01, D52: a lost connection never reads as a clean bill of health', async () => {
  const page = await app.open()
  await block(page, 'Critical issues').getByRole('link', { name: 'Critical issues 1' }).waitFor()
  await app.signalk.stop()
  await page.getByText('Not connected to the boat.').waitFor()
  // Pages already loaded keep their data. One that never loaded says so.
  await block(page, 'Critical issues').getByRole('link', { name: 'Critical issues 1' }).waitFor()
  await page.getByRole('link', { name: 'Tasks', exact: true }).click()
  await page.getByText('Could not load tasks').waitFor()
  await shot(page, 'offline')
  expect(await page.getByText(/0 outstanding|No outstanding/).count()).toBe(0)
  await app.signalk.start()
  await page.getByText('outstanding tasks').waitFor({ timeout: 40_000 })
  await settles(() => page.getByText('Not connected to the boat.').count()).toBe(0)
  await page.context().close()
}, 120_000)
