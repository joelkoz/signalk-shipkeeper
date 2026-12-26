// Acceptance scenarios from REQUIREMENTS.md about the Work list: what it counts,
// whose preferences it uses, and working it by touch.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { block, settles, taskIds } from './helpers.js'
import type { Locator, Page } from './playwright.js'

let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
beforeAll(async () => {
  app = await startApp({ env: { TZ: 'UTC' } })
  const { create, day } = app.api
  ids.job = await create('shipkeeperTasks', { title: 'Annual engine service', target: vessel, due: { date: day(60) } })
  for (const [i, title] of ['Oil', 'Filter', 'Belts', 'Coolant', 'Zincs'].entries()) {
    ids[title] = await create('shipkeeperTasks', { title, target: vessel, parentTaskId: ids.job, due: { date: day(i === 2 ? -3 : 60) } })
  }
  ids.urgent = await create('shipkeeperTasks', { title: 'Urgent and due', target: vessel, priority: 'urgent', severity: 'critical', due: { date: day() } })
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})
const sort = (page: Page) => page.getByRole('combobox', { name: 'Sort' })
const openWork = async (page: Page) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
  await page.getByRole('heading', { name: 'Tasks' }).waitFor()
}

it('counts one overdue step of a job that is not overdue, on the dashboard and in both views (D63)', async () => {
  const page = await app.open()
  const overdue = block(page, 'Overdue')
  await overdue.getByRole('link', { name: 'Overdue 1' }).waitFor()
  await overdue.getByRole('link', { name: /^Belts/ }).waitFor()
  expect(await overdue.getByText('Annual engine service').count()).toBe(0)
  await overdue.getByRole('link', { name: 'Overdue 1' }).click()
  await page.getByText('1 matching task').waitFor()
  const rows = page.getByRole('region', { name: 'Task list' }).locator('[data-entry]')
  const context = rows.filter({ hasText: 'Context only' })
  await settles(() => context.count()).toBe(1)
  expect(await context.innerText()).toContain('Annual engine service')
  await page.getByText('Flat', { exact: true }).click()
  await settles(() => context.count()).toBe(0)
  await page.getByText('1 matching task').waitFor()
  await settles(() => rows.filter({ has: page.getByRole('link', { name: /^Belts/ }) }).count()).toBe(1)
  expect(await rows.count()).toBe(1)
  await page.context().close()
})

it('changes no task by sorting (D59)', async () => {
  const tasks = () => app.api.list('shipkeeperTasks')
  const evaluations = async () => Object.fromEntries((await app.api.ok('listOutstandingTasks', { view: 'flat' })).items.map((i: any) => [i.task.id, [i.task.priority, i.evaluation.status]]))
  const before = [await tasks(), await evaluations()]
  const page = await app.open('#/tasks?all=true&view=flat')
  await settles(async () => (await taskIds(page))[0]).toBe(ids.urgent)
  await sort(page).selectOption('due')
  await settles(async () => (await taskIds(page))[0]).toBe(ids.Belts)
  // The account keeps the order, which takes several requests more than the list does.
  await settles(async () => (await app.signalk.request('/signalk/v1/applicationData/user/signalk-shipkeeper/1.0.0', { as: 'writer' })).body.sort).toBe('due')
  await page.reload()
  await settles(async () => (await taskIds(page))[0]).toBe(ids.Belts)
  const row = (title: string) => page.getByRole('region', { name: 'Task list' }).getByRole('listitem').filter({ has: page.getByRole('link', { name: new RegExp(`^${title}`) }) })
  expect(await row('Urgent and due').innerText()).toMatch(/Urgent\b[^]*Urgent/)
  // A normal priority goes without saying.
  expect(await row('Belts').innerText()).not.toMatch(/Urgent|High|Low/)
  expect([await tasks(), await evaluations()]).toEqual(before)
  await sort(page).selectOption('priority')
  await settles(async () => (await taskIds(page))[0]).toBe(ids.urgent)
  await page.context().close()
})

it('keeps each login\'s filter and sort to itself, and a guest\'s in the browser (D61)', async () => {
  // Let people read without signing in, as many boats do.
  const file = join(app.signalk.configDir, 'security.json')
  await app.signalk.stop()
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), allow_readonly: true }))
  await app.signalk.start()

  const saveFilter = async (page: Page, name: string) => {
    await page.getByRole('button', { name: 'Saved filters' }).click()
    await page.getByRole('menuitem', { name: 'Save these filters…' }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill(name)
    await page.getByRole('checkbox', { name: 'Use when opening Tasks' }).check()
    await page.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name, exact: true }).waitFor()
  }
  /** What opening Work shows: the sort, the filter in use and how many tasks match. */
  const onOpening = async (page: Page) => {
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/`)
    await openWork(page)
    const count = page.getByText(/^\d+ (matching|outstanding) tasks?$/)
    await count.waitFor()
    const filters = page.getByRole('button', { name: /^(Saved filters|Critical|Overdue only|Guest filter)$/ })
    return [await sort(page).inputValue(), await filters.innerText(), await count.innerText()]
  }
  const everyone = async (page: Page) => {
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?all=true`)
    await page.getByText('7 outstanding tasks').waitFor()
  }

  const phone = await app.open('#/tasks?severity=critical', { as: 'writer', size: 'phone' })
  await saveFilter(phone, 'Critical')
  await sort(phone).selectOption('severity')
  const own = ['severity', 'Critical', '1 matching task']
  await settles(() => onOpening(phone)).toEqual(own)

  const tablet = await app.open('#/', { as: 'writer', size: 'tablet' })
  await settles(() => onOpening(tablet)).toEqual(own)
  await everyone(tablet)
  // The same tablet, now signed in as the helm.
  await app.signIn(tablet.context(), 'second')
  await tablet.reload()
  const untouched = ['priority', 'Saved filters', '7 outstanding tasks']
  await settles(() => onOpening(tablet)).toEqual(untouched)
  await tablet.getByRole('button', { name: 'Saved filters' }).click()
  await tablet.getByRole('menuitem', { name: 'Save these filters…' }).waitFor()
  expect(await tablet.getByRole('menuitem', { name: 'Critical' }).count()).toBe(0)
  await tablet.keyboard.press('Escape')
  await tablet.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?status=overdue`)
  await saveFilter(tablet, 'Overdue only')
  await settles(() => onOpening(tablet)).toEqual(['priority', 'Overdue only', '1 matching task'])
  await everyone(tablet)

  // Signed out, a guest starts with neither, and keeps a choice in this browser alone.
  await app.signIn(tablet.context(), null)
  await tablet.reload()
  await settles(() => onOpening(tablet)).toEqual(untouched)
  await everyone(tablet)
  await tablet.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?severity=none`)
  await saveFilter(tablet, 'Guest filter')
  await sort(tablet).selectOption('due')
  await tablet.reload()
  await settles(() => onOpening(tablet)).toEqual(['due', 'Guest filter', '6 matching tasks'])
  const stranger = await app.open('#/', { as: null })
  await settles(() => onOpening(stranger)).toEqual(untouched)
  await stranger.context().close()

  // Nobody's settings were touched by the others.
  await app.signIn(tablet.context(), 'writer')
  await tablet.reload()
  await settles(() => onOpening(tablet)).toEqual(own)
  await settles(() => onOpening(phone)).toEqual(own)
  await tablet.context().close()
  await phone.context().close()
})

it('opens a filtered link in a clean browser, and adds, edits and completes a task by touch alone (D54)', async () => {
  const page = await app.open('#/more', { size: 'phone' })
  await page.addInitScript(() => {
    const kinds: string[] = []
    Object.assign(window, { pointers: kinds })
    addEventListener('pointerdown', (event) => kinds.push(event.pointerType), true)
  })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?severity=critical&priority=urgent`)
  await page.reload()
  await page.getByText('1 matching task').waitFor()
  expect(await taskIds(page)).toEqual([ids.urgent])

  /** Taps a field, as a finger does, and types on the keyboard that comes up. */
  const type = async (field: Locator, text: string) => {
    await field.tap()
    await settles(() => field.evaluate((e) => e === document.activeElement)).toBe(true)
    await page.keyboard.type(text)
  }
  const field = (name: string) => page.getByRole('combobox', { name }).or(page.getByRole('textbox', { name })).first()
  await page.getByRole('link', { name: 'Add task' }).tap()
  await type(page.getByLabel('Title'), 'Replace the bilge switch')
  await type(field('For'), 'vessel')
  await page.getByRole('option', { name: /^Vessel/ }).first().tap()
  await field('Severity').tap()
  await page.getByRole('option', { name: 'Major' }).tap()
  await expectNoSideScroll(page)
  await page.getByRole('button', { name: 'Add task' }).tap()
  await page.getByRole('heading', { name: 'Replace the bilge switch' }).waitFor()
  const id = /tasks\/([0-9a-f-]{36})/.exec(page.url())![1]!

  await page.getByRole('link', { name: 'Edit' }).tap()
  await type(page.getByLabel('Notes'), 'Float type')
  await page.getByRole('button', { name: 'Save', exact: true }).tap()
  await page.getByText('Task saved.').waitFor()
  expect(await app.api.read('shipkeeperTasks', id)).toMatchObject({ state: 'pending', severity: 'major', notes: 'Float type', target: vessel })

  await page.getByRole('button', { name: 'Complete' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'More details' }).tap()
  await type(page.getByLabel('Cost'), '45')
  await type(field('Currency'), 'USD')
  await page.getByRole('option', { name: /USD/ }).first().tap()
  await page.getByRole('button', { name: 'Confirm completion' }).tap()
  await page.getByText('Service recorded.').waitFor()
  expect(await app.api.read('shipkeeperTasks', id)).toMatchObject({ state: 'completed', completion: { serviceDate: app.api.day(), cost: '45', currency: 'USD' } })
  const pointers = await page.evaluate(() => (window as unknown as { pointers: string[] }).pointers)
  expect(pointers.length).toBeGreaterThan(12)
  expect(new Set(pointers)).toEqual(new Set(['touch']))
  await page.context().close()
})
