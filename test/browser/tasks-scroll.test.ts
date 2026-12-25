// The outstanding and the canceled tasks load as they are scrolled, without pages (D94).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL } from './records.js'
import { asked, at, listed, openList, row, rows, scroller, toEnd } from './scrolling.js'

const STEPS = 70
/** Steps of one of those, after 42 others, so that the first block ends among them. */
const PARTS = 12
const SINGLE = 40
const COUNT = 1 + STEPS + PARTS + SINGLE
const CANCELED = 120
let app: App
let job: string
let section: string
const target = { kind: 'vessel' }
const two = (n: number) => String(n).padStart(3, '0')
beforeAll(async () => {
  app = await startApp()
  const { create, ok, day } = app.api
  const make = (title: string, record: object) => create('shipkeeperTasks', { title, target, ...record })
  job = await make('Haul out', { due: { date: day(5) } })
  const steps = await Promise.all(Array.from({ length: STEPS }, (_, i) => make(`Hull step ${two(i)}`, { parentTaskId: job, category: 'maintenance', priority: i < 42 ? 'urgent' : i === 42 ? 'high' : 'normal' })))
  section = steps[42]!
  await Promise.all([
    ...Array.from({ length: PARTS }, (_, i) => make(`Seacock ${two(i)}`, { parentTaskId: section, category: 'maintenance' })),
    ...Array.from({ length: SINGLE }, (_, i) => make(`Single task ${two(i)}`, { priority: 'low', ...(i ? {} : { due: { date: day(-1) } }) })),
    ...Array.from({ length: CANCELED }, async (_, i) => ok('cancelTask', { taskId: await make(`Idea ${two(i)}`, {}), expectedRevision: 1, reason: `Not needed ${two(i)}` }))
  ])
})
afterAll(() => app?.close())

const all = async (args: object = {}): Promise<any[]> => (await app.api.ok('listOutstandingTasks', { pageSize: '500', view: 'hierarchy', ...args })).items
const ids = (items: any[]): string[] => items.map((i) => i.task.id)
const canceled = async (args: object = {}) => ids((await app.api.ok('listCanceledTasks', { pageSize: '500', ...args })).items)
const act = async (operation: 'completeTask' | 'cancelTask', taskId: string) =>
  app.api.ok(operation, { taskId, expectedRevision: (await app.api.read('shipkeeperTasks', taskId)).revision, ...(operation === 'completeTask' ? { completion: { dateQuality: 'unknown' } } : {}) })
/** How far each task is indented, as the number of jobs above it. */
const depths = (page: Page) => rows(page).evaluateAll((all) => all.map((e) => parseFloat(getComputedStyle(e).paddingInlineStart) / parseFloat(getComputedStyle(document.documentElement).fontSize)))
function depthsOf(items: any[]) {
  const parents = new Map(items.map((i) => [i.task.id, i.task.parentTaskId]))
  return items.map((i) => {
    let depth = 0
    for (let up = i.task.parentTaskId; up; up = parents.get(up)) depth++
    return depth
  })
}
const open = (size: Size, path = '#/tasks?all=true') => openList(app, size, path)

it.each(ALL)('D94, D62: goes on through jobs and their steps, each of them once and in its place, on a %s', async (size) => {
  const page = await open(size)
  const parts = asked(page, 'tasks/outstanding')
  const order = await all()
  expect(order).toHaveLength(COUNT)
  // The first block ends among the steps of a step.
  expect([order[49], order[50]].map((i) => i.task.parentTaskId)).toEqual([section, section])
  await settles(() => rows(page).count()).toBe(50)
  expect(await page.getByRole('navigation', { name: 'Pages' }).count()).toBe(0)
  await page.getByText(`${COUNT} outstanding tasks`, { exact: true }).waitFor()
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  await page.getByRole('status').filter({ hasText: `100 of ${COUNT} tasks loaded` }).waitFor({ state: 'attached' })
  await shot(page, `tasks-middle-${size}`)
  await toEnd(page, COUNT)
  expect(await listed(page)).toEqual(ids(order))
  expect(await depths(page)).toEqual(depthsOf(order))
  expect(parts).toEqual(['2×50', '3×50'])
  // The job came with every block, and matched in the first.
  expect(await page.getByText('Context only').count()).toBe(0)
  await page.getByText(`All ${COUNT} tasks are loaded`).waitFor()
  if (size !== 'phone') expect((await page.getByText(`${COUNT} outstanding tasks`, { exact: true }).boundingBox())!.y).toBeGreaterThan(0)
  await expectNoSideScroll(page)
  await scroller(page, 'end')
  await shot(page, `tasks-end-${size}`)
  await page.context().close()
})

it('D94, D63: shows a job for context once, and counts only what matches', async () => {
  const page = await open('desktop', '#/tasks?category=maintenance')
  const matching = STEPS + PARTS
  await page.getByText(`${matching} matching tasks`, { exact: true }).waitFor()
  // The first 50 matches, and the job.
  await settles(() => rows(page).count()).toBe(51)
  await toEnd(page, matching + 1)
  expect(await listed(page)).toEqual(ids(await all({ category: 'maintenance' })))
  expect(await page.getByText('Context only').count()).toBe(1)
  await page.getByText(`All ${matching} tasks are loaded`).waitFor()
  await page.getByText(`${matching} matching tasks`, { exact: true }).waitFor()
  await page.context().close()
})

it('D94, D62: loads on past the steps of a closed job, and keeps them closed', async () => {
  const page = await open('desktop')
  const parts = asked(page, 'tasks/outstanding')
  await page.getByRole('button', { name: 'Steps of Haul out' }).click()
  // The job, and what fits after it.
  await toEnd(page, 1 + SINGLE)
  expect(parts).toEqual(['2×50', '3×50'])
  await page.getByText(`${COUNT} outstanding tasks`, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Steps of Haul out' }).click()
  await settles(() => rows(page).count()).toBe(COUNT)
  await page.context().close()
})

it('D94: starts at the top in Flat and with another order, and goes on to the end of each', async () => {
  const page = await open('desktop')
  await toEnd(page, COUNT)
  await page.getByText('Flat', { exact: true }).click()
  const flat = ids(await all({ view: 'flat' }))
  await settles(async () => (await listed(page)).join()).toBe(flat.slice(0, 50).join())
  expect(await scroller(page, 'place')).toBe(0)
  await toEnd(page, COUNT)
  expect(await listed(page)).toEqual(flat)
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Due status first' })
  const due = ids(await all({ view: 'flat', sort: 'due' }))
  expect(due[0]).not.toBe(flat[0])
  await settles(async () => (await listed(page)).join()).toBe(due.slice(0, 50).join())
  expect(await scroller(page, 'place')).toBe(0)
  await toEnd(page, COUNT)
  expect(await listed(page)).toEqual(due)
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Priority first' })
  await settles(async () => (await listed(page))[0]).toBe(flat[0])
  await page.context().close()
})

it.each(ALL)('D94: returns to the same place among the tasks, with Back and after a reload, on a %s', async (size) => {
  // An address from before still works.
  const page = await open(size, '#/tasks?all=true&page=2&size=10')
  const id = ids(await all())[105]!
  await toEnd(page, COUNT)
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const [place, top] = [await scroller(page, 'place'), await at(page, id)]
  await row(page, id).getByRole('link').first().click()
  const { title } = await app.api.read('shipkeeperTasks', id)
  await page.getByRole('heading', { level: 1, name: title }).waitFor()
  if (size === 'desktop') await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'History' }).click()
  else await page.reload()
  await page.getByRole('heading', { level: 1, name: size === 'desktop' ? 'History' : title }).waitFor()
  const parts = asked(page, 'tasks/outstanding')
  await page.goBack()
  await settles(() => rows(page).count()).toBeGreaterThan(100)
  await settles(() => scroller(page, 'place')).toBe(place)
  await settles(() => at(page, id)).toBe(top)
  parts.length = 0
  await page.reload()
  await settles(() => rows(page).count()).toBeGreaterThan(100)
  await settles(() => scroller(page, 'place')).toBe(place)
  expect(parts).toEqual(['1×150'])
  await page.context().close()
})

it('D94: starts at the top with another order on a tablet, also after coming back', async () => {
  const page = await open('tablet')
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  const order = ids(await all())
  await row(page, order[60]!).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const place = await scroller(page, 'place')
  await row(page, order[60]!).getByRole('link').first().click()
  await page.locator('[data-detail-pane]').waitFor()
  await page.goBack()
  await settles(() => scroller(page, 'place')).toBe(place)
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Due status first' })
  const due = ids(await all({ sort: 'due' }))
  await settles(async () => (await listed(page))[0]).toBe(due[0])
  expect(await scroller(page, 'place')).toBe(0)
  expect(await rows(page).count()).toBe(50)
  // What was said about the other order is gone.
  expect(await page.getByText(/tasks loaded$/).count()).toBe(0)
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Priority first' })
  await settles(async () => (await listed(page))[0]).toBe(order[0])
  await page.context().close()
})

it('D94: returns to its place beside a task that was opened by a link in another one', async () => {
  const page = await open('desktop')
  await toEnd(page, COUNT)
  const steps = (await all()).filter((i) => i.task.parentTaskId === section)
  await row(page, steps[2].task.id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await row(page, steps[2].task.id).getByRole('link').first().click()
  await page.getByRole('heading', { level: 1, name: steps[2].task.title }).waitFor()
  // The job is in sight as well, so the list does not move.
  const place = await scroller(page, 'place')
  await page.locator(`[data-detail-pane] a[href*="${section}"]`).first().click()
  await page.getByRole('heading', { level: 1, name: 'Hull step 042' }).waitFor()
  expect(await scroller(page, 'place')).toBe(place)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'People' }).click()
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  await page.goBack()
  await settles(() => rows(page).count()).toBe(COUNT)
  await settles(() => scroller(page, 'place')).toBe(place)
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D94: skips and repeats nothing when tasks are completed, canceled and added, on a %s', async (size) => {
  const page = await open(size)
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  const order = ids(await all())
  const watched = order[70]!
  await row(page, watched).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, watched)
  const same = async (total: number) => {
    const now = await all()
    expect(now).toHaveLength(total)
    await settles(async () => (await listed(page)).join()).toBe(ids(now).slice(0, 100).join())
    expect(Math.abs((await at(page, watched)) - top)).toBeLessThan(2)
    await page.getByText(`${total} outstanding tasks`, { exact: true }).waitFor()
  }
  const before = (await all()).length
  // One that was read long ago, and one in sight above the one being read.
  await act('completeTask', order[3]!)
  await same(before - 1)
  await act('cancelTask', order[69]!)
  await same(before - 2)
  await row(page, job).getByText(/^\d+ of \d+ completed · \d+ canceled$/).waitFor()
  for (const title of ['One more step', 'And another']) {
    await app.api.create('shipkeeperTasks', { title, target, parentTaskId: job, priority: 'urgent' })
  }
  await same(before)
  await toEnd(page, before)
  expect(await listed(page)).toEqual(ids(await all()))
  await page.context().close()
})

it.each(ALL)('D94: keeps the tasks that are loaded when more cannot be, and tries again when asked, on a %s', async (size) => {
  const page = await open(size)
  await page.route('**/tasks/outstanding?*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } }))
  await scroller(page, 'end')
  await page.getByRole('alert').filter({ hasText: 'Could not load more tasks' }).waitFor()
  expect(await rows(page).count()).toBe(50)
  await page.unroute('**/tasks/outstanding?*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await toEnd(page, COUNT)
  expect(await page.locator('[data-list-body]').getByRole('alert').count()).toBe(0)
  await page.context().close()
})

it('D94: goes on from the keyboard to the first of the new tasks, past a job repeated for them', async () => {
  const page = await open('desktop')
  const order = ids(await all())
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/tasks/outstanding?*', async (route) => (await held, route.continue()))
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry') ?? document.activeElement?.textContent)
  await row(page, order[49]!).getByRole('link').first().focus()
  await page.keyboard.press('Tab')
  await settles(focused).toBe('Loading more…')
  answer()
  await settles(focused).toBe(order[50])
  await page.context().close()
})

it.each(ALL)('D94: goes on to the last canceled task, and returns to its place, on a %s', async (size) => {
  const page = await open(size, '#/tasks?state=canceled&page=2')
  const order = await canceled()
  await settles(() => rows(page).count()).toBe(50)
  await page.getByText(`${order.length} canceled tasks`, { exact: true }).waitFor()
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  await shot(page, `canceled-middle-${size}`)
  await toEnd(page, order.length)
  expect(await listed(page)).toEqual(order)
  await page.getByText(`All ${order.length} canceled tasks are loaded`).waitFor()
  await expectNoSideScroll(page)
  await scroller(page, 'end')
  await shot(page, `canceled-end-${size}`)

  const id = order[80]!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const place = await scroller(page, 'place')
  await row(page, id).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: /Idea/ }).waitFor()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: /Idea/ }).waitFor()
  if (size !== 'desktop') await page.goBack()
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(100)
  await settles(() => scroller(page, 'place')).toBe(place)

  // One canceled meanwhile goes first, and nothing in sight moves.
  const top = await at(page, id)
  const late = await app.api.create('shipkeeperTasks', { title: 'Late idea', target })
  await act('cancelTask', late)
  await settles(async () => (await listed(page))[0]).toBe(late)
  expect(Math.abs((await at(page, id)) - top)).toBeLessThan(2)
  expect(new Set(await listed(page)).size).toBe(await rows(page).count())
  await page.context().close()
})
