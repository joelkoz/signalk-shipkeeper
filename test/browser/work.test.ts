import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { block, changeAccount, pick, settles, taskIds } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
beforeAll(async () => {
  app = await startApp()
  const { create, day } = app.api
  const make = async (name: string, record: object) => void (ids[name] = await create('shipkeeperTasks', { target: vessel, ...record }))
  await make('urgentDue', { title: 'Urgent and due', priority: 'urgent', category: 'inspection', due: { date: day() } })
  await make('urgentLater', { title: 'Urgent for later', priority: 'urgent', due: { date: day(30) } })
  await make('overdue', { title: 'Normal and overdue', category: 'inspection', due: { date: day(-4) } })
})
afterAll(() => app?.close())

const sortBy = async (page: Page, label: string) => page.getByRole('combobox', { name: 'Sort' }).selectOption({ label })
const openWork = async (page: Page) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
  await page.getByRole('heading', { name: 'Tasks' }).waitFor()
}

describe('D59 to D61: sorting and saved filters', () => {
  it('sorts every match, and keeps the choice through a dashboard link', async () => {
    const page = await app.open('#/tasks?all=true')
    await settles(() => taskIds(page)).toEqual([ids.urgentDue, ids.urgentLater, ids.overdue])
    await sortBy(page, 'Due status first')
    await settles(() => taskIds(page)).toEqual([ids.overdue, ids.urgentDue, ids.urgentLater])

    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
    await block(page, 'Overdue').getByRole('link', { name: /^Overdue/ }).click()
    await page.getByText('1 matching task').waitFor()
    await openWork(page)
    await settles(() => taskIds(page)).toEqual([ids.overdue, ids.urgentDue, ids.urgentLater])
    await page.context().close()
  })

  it('opens Work with the saved default, lets links override it, and forgets it when deleted', async () => {
    const { create, day } = app.api
    const critical = { category: 'repair', severity: 'critical', target: vessel }
    ids.critical = await create('shipkeeperTasks', { ...critical, title: 'Critical repair', due: { date: day(1) } })
    const page = await app.open('#/tasks?category=repair&severity=critical', { as: 'second' })
    await page.getByRole('button', { name: 'Saved filters' }).click()
    await page.getByRole('menuitem', { name: 'Save these filters…' }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Critical repairs')
    await page.getByRole('checkbox', { name: 'Use when opening Tasks' }).check()
    await page.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name: 'Critical repairs' }).waitFor()
    await sortBy(page, 'Due status first')

    // The same login in another browser gets both settings, and new matches appear.
    const tablet = await app.open('#/', { as: 'second', size: 'tablet' })
    ids.critical2 = await create('shipkeeperTasks', { ...critical, title: 'Another critical repair' })
    await openWork(tablet)
    await settles(() => taskIds(tablet)).toEqual([ids.critical, ids.critical2])
    await settles(() => tablet.getByRole('combobox', { name: 'Sort' }).inputValue()).toBe('due')
    await tablet.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
    await block(tablet, 'Overdue').getByRole('link', { name: /^Overdue/ }).click()
    await settles(() => taskIds(tablet)).toEqual([ids.overdue])
    await tablet.goBack()
    await openWork(tablet)
    await tablet.getByText('2 matching tasks').waitFor()
    await tablet.getByRole('button', { name: 'Clear filters' }).click()
    await tablet.getByText('5 outstanding tasks').waitFor()

    // Changing filters leaves the saved one alone until it is updated.
    await openWork(page)
    await page.getByRole('button', { name: 'Remove filter: Critical' }).click()
    await page.getByRole('button', { name: 'Critical repairs (changed)' }).waitFor()
    await openWork(page)
    await page.getByRole('button', { name: 'Critical repairs', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Manage saved filters…' }).click()
    await page.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog', { name: 'Delete “Critical repairs”?' }).getByRole('button', { name: 'Delete filter' }).click()
    await page.getByText('No saved filters.').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await openWork(page)
    await page.getByText('5 outstanding tasks').waitFor()
    await settles(() => page.getByRole('combobox', { name: 'Sort' }).inputValue()).toBe('due')
    await tablet.context().close()
    await page.context().close()
  })

  it('keeps each account apart, even when the earlier account answers late', async () => {
    const page = await app.open('#/tasks?all=true', { as: 'admin' })
    await page.getByText('outstanding tasks').waitFor()
    await sortBy(page, 'Severity first')
    await settles(async () => (await app.signalk.request('/signalk/v1/applicationData/user/signalk-shipkeeper/1.0.0', { as: 'admin' })).body.sort).toBe('severity')
    // Hold back the next read for admin until the reader is signed in.
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    let first = true
    await page.route('**/applicationData/user/signalk-shipkeeper/**', async (route) => {
      if (!first) return route.continue()
      first = false
      const response = await route.fetch()
      await held
      await route.fulfill({ response })
    })
    await Promise.all([page.waitForEvent('websocket'), page.reload()])
    await changeAccount(app, page, 'reader')
    release()
    await page.getByText('outstanding tasks').waitFor()
    await settles(() => page.getByRole('combobox', { name: 'Sort' }).inputValue()).toBe('priority')
    // A read-only account cannot store settings, and is told so.
    await sortBy(page, 'Due status first')
    await page.getByText('This choice was not saved').waitFor()
    // Naming a filter keeps the name when it cannot be stored.
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?priority=urgent`)
    await page.getByRole('button', { name: 'Saved filters' }).click()
    await page.getByRole('menuitem', { name: 'Save these filters…' }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Urgent')
    await page.getByRole('button', { name: 'Save filter' }).click()
    await page.getByText('This could not be saved. Try again.').waitFor()
    expect(await page.getByRole('textbox', { name: 'Name' }).inputValue()).toBe('Urgent')
    await page.context().close()
  })
})

describe('D10, D62, D63: jobs with steps', () => {
  const steps = ['Impeller', 'Belts', 'Zincs', 'Coolant', 'Alignment']
  beforeAll(async () => {
    const { create, day } = app.api
    ids.job = await create('shipkeeperTasks', { title: 'Annual engine service', target: vessel, assigneeId: null, due: { date: day(60) } })
    for (const [i, title] of steps.entries()) {
      ids[title] = await create('shipkeeperTasks', { title, target: vessel, parentTaskId: ids.job, due: { date: day(i === 0 ? -1 : 50) } })
    }
  })
  const close = async (title: string, operation: 'completeTask' | 'cancelTask') => {
    const { revision } = await app.api.read('shipkeeperTasks', ids[title]!)
    await app.api.ok(operation, { taskId: ids[title], expectedRevision: revision, ...(operation === 'completeTask' ? { completion: { dateQuality: 'unknown' } } : {}) })
  }

  it.each(['desktop', 'phone'] as const)('folds steps without changing the count, on a %s', async (size) => {
    const page = await app.open('#/tasks?all=true', { size })
    await page.getByText('11 outstanding tasks').waitFor()
    await settles(async () => (await taskIds(page)).length).toBe(11)
    await page.getByRole('button', { name: 'Steps of Annual engine service' }).click()
    await settles(async () => (await taskIds(page)).length).toBe(6)
    await page.getByText('11 outstanding tasks').waitFor()
    await page.getByText('Flat', { exact: true }).click()
    await settles(async () => (await taskIds(page)).length).toBe(11)
    await settles(() => page.getByRole('link', { name: 'Part of Annual engine service' }).count()).toBe(5)
    await page.context().close()
  })

  it('shows a job for context only, without counting it', async () => {
    const page = await app.open('#/tasks?status=overdue')
    await page.getByText('2 matching tasks').waitFor()
    const row = page.locator('[data-entry]').filter({ hasText: 'Context only' })
    await settles(() => row.count()).toBe(1)
    expect(await row.innerText()).toContain('Annual engine service')
    await page.getByText('Flat', { exact: true }).click()
    await settles(() => taskIds(page)).toHaveLength(3) // Two matches, and the link to the job.
    await settles(() => page.getByText('Context only').count()).toBe(0)
    await page.context().close()
  })

  it('reports progress, and closes the job only when asked', async () => {
    for (const title of steps.slice(0, 3)) await close(title, 'completeTask')
    await close('Coolant', 'cancelTask')
    const page = await app.open(`#/tasks/${ids.job}`, { size: 'phone' })
    await page.getByText('3 of 5 completed · 1 canceled').waitFor()
    await page.getByText('One step is still open').waitFor()
    expect(await page.getByRole('button', { name: 'Complete' }).isDisabled()).toBe(true)
    await close('Alignment', 'completeTask')
    await settles(() => page.getByRole('button', { name: 'Complete' }).isEnabled()).toBe(true)
    expect((await app.api.read('shipkeeperTasks', ids.job!)).state).toBe('pending')
    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('button', { name: 'Confirm completion' }).click()
    await page.getByText('Service recorded.').waitFor()
    expect((await app.api.read('shipkeeperTasks', ids.job!)).state).toBe('completed')
    await page.context().close()
  })
})

describe('D39, D40, D41: entering and editing work', () => {
  it('saves a task from a title alone, and finds it as unassessed', async () => {
    // A boat's server usually has no HTTPS, so some browser features are missing.
    const page = await app.open('#/tasks/new', { size: 'phone', plainHttp: true })
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByText('Enter a title').waitFor()
    await settles(() => page.evaluate(() => document.activeElement?.getAttribute('aria-invalid'))).toBe('true')
    await page.getByLabel('Title').fill('Oil the teak')
    await pick(page, 'For', 'vessel', 'Vessel')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByRole('heading', { name: 'Oil the teak' }).waitFor()
    ids.teak = /tasks\/([0-9a-f-]+)/.exec(page.url())![1]!
    expect(await app.api.read('shipkeeperTasks', ids.teak)).toMatchObject({ category: null, severity: null, priority: 'normal' })
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?severity=none&category=none`)
    await settles(() => taskIds(page)).toContain(ids.teak)
    await page.context().close()
  })

  it('changes priority alone, and assigns a new name on the spot', async () => {
    const id = await app.api.create('shipkeeperTasks', { title: 'Transmission leak', target: vessel, category: 'repair', severity: 'major', due: { date: app.api.day(9) } })
    const page = await app.open(`#/tasks/${id}`)
    await page.getByRole('link', { name: 'Edit' }).click()
    await page.getByRole('combobox', { name: 'Priority' }).or(page.getByRole('textbox', { name: 'Priority' })).first().click()
    await page.getByRole('option', { name: 'Urgent' }).click()
    await pick(page, 'Assigned to', 'Coastal Boat Care', 'Add “Coastal Boat Care” As an organization')
    await page.getByText('Coastal Boat Care added to People.').waitFor()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Task saved.').waitFor()
    const task = await app.api.read('shipkeeperTasks', id)
    expect(task).toMatchObject({ priority: 'urgent', severity: 'major', category: 'repair', due: { date: app.api.day(9) } })
    expect(await app.api.read('shipkeeperParties', task.assigneeId)).toMatchObject({ displayName: 'Coastal Boat Care', kind: 'organization' })
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?severity=major&category=repair&priority=urgent`)
    await settles(() => taskIds(page)).toEqual([id])
    await page.context().close()
  })

  it('D27: follows up on completed work', async () => {
    const { ok } = app.api
    const { task } = await ok('recordService', { title: 'Fix the head pump', target: vessel, completion: { dateQuality: 'unknown' } })
    const page = await app.open(`#/tasks/${task.id}`)
    await page.getByRole('link', { name: 'Create follow-up' }).click()
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByText('Follow-up to').waitFor()
    const followUp = /tasks\/([0-9a-f-]+)/.exec(page.url())![1]!
    expect(await app.api.read('shipkeeperTasks', followUp)).toMatchObject({ followUpOfTaskId: task.id, state: 'pending', title: 'Fix the head pump' })
    await page.context().close()
  })
})

describe('D11: canceling scheduled work', () => {
  const dueSchedule = async (title: string) => {
    const { create, ok, day } = app.api
    const id = await create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 10, unit: 'day' } } })
    await ok('setScheduleBaseline', { definitionId: id, expectedRevision: 1, choice: 'baseline', date: day(-12) })
    return { id, task: (await ok('createNextOccurrence', { definitionId: id })).task.id as string }
  }
  it.each([['Skip this one', 'active'], ['Suspend the schedule', 'suspended']])('needs a reason and a choice: %s', async (choice, status) => {
    const { id, task } = await dueSchedule(choice)
    const page = await app.open(`#/tasks/${task}`, { size: 'tablet' })
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
    await page.getByRole('button', { name: 'Cancel this task' }).click()
    await page.getByText('Choose one').waitFor()
    await page.getByText('Say why').waitFor()
    await settles(() => page.evaluate(() => document.activeElement?.getAttribute('type'))).toBe('radio')
    await page.getByRole('radio', { name: choice }).check()
    await page.getByLabel('Reason').fill('Hauled out')
    await page.getByRole('button', { name: 'Cancel this task' }).click()
    await page.getByRole('heading', { name: 'Canceled' }).waitFor()
    expect((await app.api.read('shipkeeperDefinitions', id)).status).toBe(status)
    await page.context().close()
  })
  it('asks again when the task changes before it is canceled', async () => {
    const { task } = await dueSchedule('Changed meanwhile')
    const page = await app.open(`#/tasks/${task}`)
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
    await page.getByRole('radio', { name: 'Skip this one' }).check()
    await page.getByLabel('Reason').fill('Hauled out')
    await app.api.edit('shipkeeperTasks', task, { notes: 'Do not skip' })
    const dialog = page.getByRole('dialog', { name: 'Cancel task' })
    await dialog.getByText('Do not skip').waitFor()
    expect(await dialog.getByRole('button', { name: 'Cancel this task' }).isDisabled()).toBe(true)
    expect((await app.api.read('shipkeeperTasks', task)).state).toBe('pending')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    expect(await page.getByLabel('Reason').inputValue()).toBe('Hauled out')
    await dialog.getByRole('button', { name: 'Cancel this task' }).click()
    await page.getByRole('heading', { name: 'Canceled' }).waitFor()
    await page.context().close()
  })
  it('takes over a newer revision silently when nothing shown has changed', async () => {
    const { task } = await dueSchedule('Gets a document')
    const document = await app.api.create('shipkeeperDocuments', { title: 'Photo', type: 'photo', sourceKind: 'external', locator: 'Album' })
    const page = await app.open(`#/tasks/${task}`)
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
    await page.getByRole('radio', { name: 'Skip this one' }).check()
    await page.getByLabel('Reason').fill('Hauled out')
    const { revision } = await app.api.read('shipkeeperTasks', task)
    const refreshed = page.waitForResponse(async (r) => r.url().endsWith(`/tasks/${task}/evaluation`) && (await r.json()).task.revision > revision)
    await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: document })
    await refreshed
    await page.getByRole('button', { name: 'Cancel this task' }).click()
    await page.getByRole('heading', { name: 'Canceled' }).waitFor()
    expect(await page.getByText('This changed while you were here').count()).toBe(0)
    await page.context().close()
  })
  it('waits for the schedule before offering to cancel', async () => {
    const { task } = await dueSchedule('Slow schedule')
    const page = await app.open('#/more')
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/resources/shipkeeperDefinitions/*', async (route) => (await held, route.continue()))
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${task}`)
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Cancel task' })
    await dialog.getByRole('status', { name: 'Loading the schedule' }).waitFor()
    expect(await dialog.getByRole('button', { name: 'Cancel this task' }).count()).toBe(0)
    release()
    await dialog.getByRole('radio', { name: 'Skip this one' }).waitFor()
    await page.context().close()
  })
  it('closes the dialog with Escape and returns focus, changing nothing', async () => {
    const { task } = await dueSchedule('Left alone')
    const page = await app.open(`#/tasks/${task}`)
    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await settles(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Complete')
    expect((await app.api.read('shipkeeperTasks', task)).state).toBe('pending')
    await page.context().close()
  })
})

it.each(['desktop', 'phone'] as const)('D118: lists what was done for its schedule on the page of a task, the newest first, on a %s', async (size) => {
  const { create, day, ok } = app.api
  const every = (title: string) => create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  const [sails, rig] = [await every(`Check the sails (${size})`), await every(`Check the rig (${size})`)]
  const done = async (serviceDate: string, notes: string) => (await ok('recordService', { definitionId: sails, completion: { serviceDate, dateQuality: 'actual', notes } })).task.id
  const newest = await done(day(-40), 'Restitched the leech.')
  const oldest = await done(day(-90), 'All fine.')
  const { task } = await ok('createNextOccurrence', { definitionId: sails })
  const page = await app.open(`#/tasks/${task.id}`, { size })
  const past = block(page, 'Past services')
  const services = () => past.getByRole('link').evaluateAll((all) => all.map((a) => a.getAttribute('href')))
  await settles(services).toEqual([newest, oldest].map((id) => expect.stringContaining(`#/history/${id}`)))
  expect(await past.getByRole('heading', { level: 2 }).textContent()).toBe('Past services2')
  // The same as on the page of the schedule, but for the button.
  const text = await past.getByRole('list').innerText()
  await page.getByRole('link', { name: `Check the sails (${size})`, exact: true }).and(page.locator('[href^="#/schedules/"]')).click()
  await past.getByRole('link', { name: 'Record past service' }).waitFor()
  await settles(() => past.getByRole('list').innerText()).toBe(text)
  await page.goBack()
  // Its notes are one step away, and so is the way back.
  await past.locator(`[href*="${newest}"]`).click()
  await page.getByText('Restitched the leech.').waitFor()
  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Back', exact: true }).click()
  await settles(services).toHaveLength(2)

  // A canceled one still has them. The first task of a schedule has none, and one-off work no such section.
  await ok('cancelTask', { taskId: task.id, expectedRevision: task.revision, action: 'skip', reason: 'Sails are ashore' })
  await settles(() => page.getByRole('region', { name: 'Canceled' }).count()).toBe(1)
  await settles(services).toHaveLength(2)
  await ok('setScheduleBaseline', { definitionId: rig, expectedRevision: 1, choice: 'dueNow' })
  const first = (await ok('createNextOccurrence', { definitionId: rig })).task.id
  const go = (id: string) => page.evaluate((to) => void (location.hash = to), `#/tasks/${id}`)
  await go(first)
  await past.getByText('None recorded.').waitFor()
  await go(ids.overdue!)
  await page.getByRole('heading', { name: 'Normal and overdue', level: 1 }).waitFor()
  await block(page, 'Steps').waitFor()
  expect(await past.count()).toBe(0)
  await page.context().close()
})

it('D53: Back restores the filters and the place in a long list', async () => {
  await Promise.all(Array.from({ length: 40 }, (_, i) => app.api.create('shipkeeperTasks', { title: `Chore ${i}`, target: vessel, priority: 'low' })))
  const page = await app.open('#/tasks?priority=low', { size: 'phone' })
  await page.getByText('40 matching tasks').waitFor()
  // By position, since equal tasks are ordered by ID.
  const row = page.getByRole('link', { name: /^Chore/ }).nth(25)
  const title = /Chore \d+/.exec(await row.innerText())![0]
  await row.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => window.scrollY)
  expect(before).toBeGreaterThan(500)
  await row.click()
  await page.getByRole('heading', { name: title }).waitFor()
  await page.getByRole('link', { name: 'Tasks' }).first().click()
  await page.getByText('40 matching tasks').waitFor()
  await settles(() => page.evaluate(() => window.scrollY)).toBe(before)
  expect(page.url()).toContain('priority=low')
  await page.context().close()
})

it('keeps its place in the list beside an open task', async () => {
  const page = await app.open('#/tasks?priority=low')
  await page.getByRole('link', { name: /^Chore/ }).first().click()
  const pane = page.getByRole('region', { name: 'Task list' })
  await pane.getByText('40 matching tasks').waitFor()
  const row = pane.getByRole('link', { name: /^Chore/ }).nth(20)
  await row.scrollIntoViewIfNeeded()
  const place = () => pane.locator('[data-list-body]').evaluate((e) => e.scrollTop)
  const before = await place()
  expect(before).toBeGreaterThan(300)
  const title = /Chore \d+/.exec(await row.innerText())![0]
  await row.click()
  await page.getByRole('heading', { name: title, level: 1 }).waitFor()
  expect(await place()).toBe(before)
  await page.context().close()
})

it('never counts or presents old rows as matches for new filters', async () => {
  const page = await app.open('#/tasks?priority=low')
  await page.getByText('40 matching tasks').waitFor()
  let release = () => {}
  let caught = 0
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/tasks/outstanding?*severity=critical*', async (route) => (caught++, await held, route.continue()))
  await page.evaluate(() => void (window.location.hash = '#/tasks?severity=critical'))
  const list = page.locator('[aria-busy="true"]')
  await list.waitFor()
  await settles(() => caught).toBe(1)
  expect(await page.getByText(/matching task/).count()).toBe(0)
  release()
  await page.getByText('2 matching tasks').waitFor()
  expect(await list.count()).toBe(0)
  await page.context().close()
})

describe('D07, D11: canceled work', () => {
  it.each(['phone', 'tablet', 'desktop'] as const)('is listed and searched apart from outstanding work, on a %s', async (size) => {
    const { create, ok, read } = app.api
    const crew = await create('shipkeeperParties', { kind: 'person', displayName: `Alex ${size}` })
    const cancel = async (title: string, reason: string | null) => {
      const id = await create('shipkeeperTasks', { title: `${title} ${size}`, target: vessel, assigneeId: crew })
      await ok('cancelTask', { taskId: id, expectedRevision: (await read('shipkeeperTasks', id)).revision, reason })
      return id
    }
    const first = await cancel('Rebed the stanchions', 'Yard replaced the deck')
    const second = await cancel('Varnish the tiller', null)
    const page = await app.open(`#/tasks?all=true&assignee=${crew}`, { size })
    await page.getByText('0 matching tasks').waitFor()
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/people`)
    await page.getByRole('link', { name: new RegExp(`^Alex ${size}`) }).click()
    await page.getByRole('link', { name: '2 canceled tasks' }).click()
    await page.getByRole('heading', { name: 'Canceled tasks' }).waitFor()
    await page.getByText('2 canceled tasks', { exact: true }).waitFor()
    expect(await taskIds(page)).toEqual([second, first])
    await expectNoSideScroll(page)
    await page.getByRole('searchbox').fill('replaced the deck')
    await page.getByText('1 canceled task', { exact: true }).waitFor()
    await page.getByRole('link', { name: /Rebed the stanchions.*Yard replaced the deck.*Canceled/ }).click()
    await page.getByRole('heading', { name: `Rebed the stanchions ${size}`, level: 1 }).waitFor()
    // The search stays as it was, and Work itself lists only what is still to do.
    if (size === 'phone') await page.locator('main header').getByRole('link', { name: 'Tasks' }).click()
    await settles(() => new URL(page.url()).hash).toContain('search=replaced+the+deck')
    await page.getByText('1 canceled task', { exact: true }).waitFor()
    await page.locator('main header [data-up]', { hasText: 'Tasks' }).click()
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?all=true`)
    await page.getByRole('link', { name: 'Canceled tasks' }).waitFor()
    await settles(async () => (await taskIds(page)).some((id) => id === first || id === second)).toBe(false)
    await page.context().close()
  })
})

it('clears a chosen value with the X in the field', async () => {
  await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Dana Clearwater' })
  const page = await app.open('#/tasks/new', { size: 'desktop' })
  await pick(page, 'Assigned to', 'Clearwater')
  const field = page.getByRole('textbox', { name: 'Assigned to' }).or(page.getByRole('combobox', { name: 'Assigned to' })).first()
  await settles(() => field.inputValue()).toBe('Dana Clearwater')
  // A mouse click on the X itself. It is hidden from screen readers, as Mantine makes it.
  await page.locator('button[aria-label="Clear selection"]').click()
  await settles(() => field.inputValue()).toBe('')
  await page.context().close()
})
