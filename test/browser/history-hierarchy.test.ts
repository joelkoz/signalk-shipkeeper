// The history as jobs with their steps, or every service by itself (D97).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, csv, downloaded, startPicking } from './records.js'
import { asked, at, listed, openList, row, rows, scroller, toEnd } from './scrolling.js'

/** Steps of one job, so that the first block ends among them. */
const STEPS = 60
const SINGLE = 50
let app: App
const ids: Record<string, string> = {}
const vessel = { kind: 'vessel' }
const two = (n: number) => String(n).padStart(2, '0')
/** Everything in the small history: found by a search for it. */
const SMALL = 'yearly'
beforeAll(async () => {
  app = await startApp()
  const { create, day } = app.api
  // The job is entered before its steps, as when an invoice is worked through.
  ids.job = await record('Yearly engine service', { serviceDate: day(-20), dateQuality: 'actual', cost: '2992.61', currency: 'USD' })
  ids.impeller = await record('Yearly impeller', { serviceDate: day(-20), dateQuality: 'actual' }, ids.job)
  ids.belts = await record('Yearly belts', { serviceDate: day(-20), dateQuality: 'actual' }, ids.job)
  ids.bolt = await record('Yearly belt bolt', { serviceDate: day(-20), dateQuality: 'actual', cost: '4.50', currency: 'USD' }, ids.belts)
  ids.before = await record('Yearly inspection before it', { serviceDate: day(-25), dateQuality: 'actual' }, ids.job)
  ids.single = await record('Yearly hull wash', { serviceDate: day(-22), dateQuality: 'actual' })
  ids.undated = await record('Yearly rigging check', { dateQuality: 'unknown' })
  ids.open = await create('shipkeeperTasks', { title: 'Repower', target: vessel })
  ids.mounts = await record('Yearly mounts check', { serviceDate: day(-21), dateQuality: 'actual' }, ids.open)
  ids.refit = await record('Winter refit', { serviceDate: day(-100), dateQuality: 'actual' })
  await Promise.all([
    ...Array.from({ length: STEPS }, (_, i) => record(`Refit step ${two(i)}`, { serviceDate: day(-100), dateQuality: 'actual', cost: '1', currency: 'USD' }, ids.refit)),
    ...Array.from({ length: SINGLE }, (_, i) => record(`Older service ${two(i)}`, { serviceDate: day(-200 - i), dateQuality: 'actual' }))
  ])
  // Comes with a later block.
  ids.survey = await record('Old survey', { serviceDate: day(-215), dateQuality: 'actual' })
  ids.hull = await record('Old hull survey', { serviceDate: day(-215), dateQuality: 'actual' }, ids.survey)
  ids.keel = await record('Old keel survey', { serviceDate: day(-215), dateQuality: 'actual' }, ids.hull)
})
afterAll(() => app?.close())

const COUNT = 8 + 1 + STEPS + SINGLE + 3
/** Rows with every job closed: the services by themselves, and four jobs. */
const CLOSED = 2 + SINGLE + 4
/** At least those are there without scrolling, and more on a tall screen. The first 50 services are only 4 rows, so the next 50 follow by themselves. */
const FIRST = 34
const record = async (title: string, completion: object, parentTaskId?: string) =>
  (await app.api.ok('recordService', { title, target: vessel, completion, ...(parentTaskId ? { parentTaskId } : {}) })).task.id as string
const history = async (view: 'hierarchy' | 'flat', args: object = {}): Promise<any[]> => (await app.api.ok('listServiceHistory', { pageSize: '500', view, ...args })).items
const all = async (view: 'hierarchy' | 'flat', args: object = {}): Promise<string[]> => (await history(view, args)).map((i) => i.task.id)
const names = (page: Page) => listed(page).then((list) => list.map((id) => Object.keys(ids).find((k) => ids[k] === id) ?? id))
/** How far each entry is indented, as the number of jobs above it. */
const depths = (page: Page) => rows(page).evaluateAll((all) => all.map((e) => parseFloat(getComputedStyle(e).paddingInlineStart) / parseFloat(getComputedStyle(document.documentElement).fontSize)))
const box = (page: Page, id: string) => row(page, id).getByRole('checkbox')
const view = (page: Page, name: 'Hierarchy' | 'Flat') => page.getByRole('radiogroup', { name: 'View' }).getByText(name, { exact: true }).click()
const fold = (page: Page, title: string) => page.getByRole('button', { name: `Steps of ${title}`, exact: true })
const isOpen = (page: Page, title: string) => fold(page, title).getAttribute('aria-expanded')
/** Opens every job in the list, those inside others too. */
async function unfold(page: Page) {
  const closed = page.locator('[data-entry] button[aria-expanded="false"]')
  while (await closed.count()) await closed.first().click()
}
const open = (size: Size, path = '#/history') => openList(app, size, path)
const small = (size: Size, more = '') => open(size, `#/history?search=${SMALL}${more}`)

it.each(ALL)('D97: shows steps under their job, or right after it, on a %s', async (size) => {
  const page = await small(size)
  await page.getByText('8 services', { exact: true }).waitFor()
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt', 'impeller', 'before', 'open', 'mounts', 'single', 'undated'])
  expect(await depths(page)).toEqual([0, 1, 2, 1, 1, 0, 1, 0, 0])
  // Progress is on the job, and a screen reader hears what the indentation says.
  await row(page, ids.job!).getByText('3 of 3 completed').waitFor()
  await row(page, ids.bolt!).getByRole('link', { name: 'Part of Yearly belts' }).waitFor()
  expect(await page.getByRole('heading', { name: 'Undated' }).count()).toBe(1)
  // The open job is there only for context. It is in no total and has nothing to tick.
  await row(page, ids.open!).getByText('Context only').waitFor()
  await row(page, ids.open!).getByText('To do').waitFor()
  await startPicking(page)
  expect(await box(page, ids.open!).count()).toBe(0)
  await expectNoSideScroll(page)
  for (const control of [fold(page, 'Yearly engine service'), page.getByRole('radiogroup', { name: 'View' }), row(page, ids.bolt!).locator('label')]) {
    const { width, height } = (await control.boundingBox())!
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44)
  }
  await shot(page, `history-hierarchy-${size}`)

  await fold(page, 'Yearly engine service').click()
  await settles(() => names(page)).toEqual(['job', 'open', 'mounts', 'single', 'undated'])
  await page.getByText('8 services', { exact: true }).waitFor()
  await page.getByText('$2,997.11', { exact: true }).waitFor()
  await shot(page, `history-closed-${size}`)

  await view(page, 'Flat')
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt', 'impeller', 'mounts', 'single', 'before', 'undated'])
  expect(new Set(await depths(page))).toEqual(new Set([0]))
  await page.getByText('8 services', { exact: true }).waitFor()
  await page.getByText('$2,997.11', { exact: true }).waitFor()
  await row(page, ids.before!).getByText('Part of Yearly engine service').waitFor()
  await row(page, ids.mounts!).getByText('Part of Repower').waitFor()
  expect(page.url()).toContain('view=flat')
  await expectNoSideScroll(page)
  await shot(page, `history-flat-${size}`)

  // The address keeps the view, through filters, the order and a reload.
  await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
  await page.getByRole('searchbox').fill('yearly belt')
  await settles(() => names(page)).toEqual(['bolt', 'belts'])
  await page.reload()
  await settles(() => names(page)).toEqual(['bolt', 'belts'])
  await view(page, 'Hierarchy')
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt'])
  expect(page.url()).not.toContain('view=')
  await page.context().close()
})

it.each(ALL)('D97: starts every job closed at every level, also those that load later, on a %s', async (size) => {
  const page = await open(size)
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST)
  expect(await scroller(page, 'place')).toBe(0)
  expect(new Set(await depths(page))).toEqual(new Set([0]))
  for (const title of ['Yearly engine service', 'Repower', 'Winter refit', 'Old survey']) expect(await isOpen(page, title)).toBe('false')
  await page.getByText(`${COUNT} services`, { exact: true }).waitFor()
  await row(page, ids.job!).getByText('3 of 3 completed').waitFor()
  // An open job is no service, so it says that there are some inside.
  await row(page, ids.open!).getByRole('link', { name: 'Services inside' }).waitFor()
  expect(await page.getByText('Services inside').count()).toBe(1)
  await expectNoSideScroll(page)
  await shot(page, `history-start-${size}`)

  // One level opens at a time, and nothing above it moves.
  const top = await at(page, ids.job!)
  await fold(page, 'Yearly engine service').click()
  await settles(() => names(page).then((n) => n.slice(0, 5))).toEqual(['job', 'belts', 'impeller', 'before', 'open'])
  expect(await isOpen(page, 'Yearly belts')).toBe('false')
  expect(await at(page, ids.job!)).toBe(top)
  await toEnd(page, CLOSED + 3)
  await scroller(page, 0)
  await fold(page, 'Repower').click()
  await row(page, ids.mounts!).waitFor()
  expect(await page.getByText('Services inside').count()).toBe(0)

  // Whatever is searched for is in sight. Without the search, the list is as it was left.
  await page.getByRole('searchbox').fill('keel')
  await settles(() => names(page)).toEqual(['survey', 'hull', 'keel'])
  await fold(page, 'Old survey').click()
  await settles(() => names(page)).toEqual(['survey'])
  await page.getByRole('searchbox').fill('')
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST)
  expect(await page.locator('[data-entry] button[aria-expanded="true"]').count()).toBe(2)
  expect([await isOpen(page, 'Old survey'), await isOpen(page, 'Yearly engine service'), await isOpen(page, 'Repower')]).toEqual(['false', 'true', 'true'])
  // The search has its own.
  await page.getByRole('searchbox').fill('keel')
  await settles(() => names(page)).toEqual(['survey'])
  await page.context().close()
})

it('D97: shows where a service is when it is opened from its job, and goes back and forth', async () => {
  const page = await open('desktop')
  // The list is elsewhere, and comes to the closed job.
  await toEnd(page, CLOSED)
  await settles(() => scroller(page, 'place')).toBeGreaterThan(500)
  await page.goto(`${page.url().split('#')[0]}#/history/${ids.keel}`)
  await page.getByRole('heading', { level: 1, name: 'Old keel survey' }).waitFor()
  await row(page, ids.survey!).getByText('Open service inside').waitFor()
  const inView = async () => {
    const [a, b] = [(await row(page, ids.survey!).boundingBox())!, (await page.locator('[data-list-body]').boundingBox())!]
    return a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1
  }
  await settles(inView).toBe(true)
  // The mark is in front of the row, also while the pointer is on it.
  await row(page, ids.survey!).getByRole('link').hover()
  expect(await row(page, ids.survey!).evaluate((e) => { const s = getComputedStyle(e, '::before'); return [s.width, s.zIndex, s.position] })).toEqual(['3px', '1', 'absolute'])
  // The mark goes down with the job that is still closed, and ends at the service itself.
  await fold(page, 'Old survey').click()
  await row(page, ids.hull!).getByText('Open service inside').waitFor()
  expect(await row(page, ids.survey!).getByText('Open service inside').count()).toBe(0)
  await fold(page, 'Old hull survey').click()
  await row(page, ids.keel!).and(page.locator('[data-selected]')).waitFor()
  expect(await page.getByText('Open service inside').count()).toBe(0)
  await row(page, ids.hull!).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: 'Old hull survey' }).waitFor()
  await fold(page, 'Old survey').click()
  await row(page, ids.survey!).getByText('Open service inside').waitFor()
  await page.context().close()
})

it('D97, D63: shows a job that does not match for context, with its date but not its cost', async () => {
  const page = await open('desktop', '#/history?search=bolt')
  await page.getByText('1 service', { exact: true }).waitFor()
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt'])
  expect(await page.getByText('Context only').count()).toBe(2)
  await page.getByText('$4.50', { exact: true }).first().waitFor()
  // Its row does not say so, as the total does not have it. The line about jobs that are not included does (D121).
  expect(await row(page, ids.job!).getByText('$2,992.61').count()).toBe(0)
  await page.getByText('Not included: $2,992.61 for 1 job that 1 of these services is part of').waitFor()
  // What opens beside the list is the match, not the job above it.
  await page.getByRole('heading', { level: 1, name: 'Yearly belt bolt' }).waitFor()
  await startPicking(page)
  await page.getByRole('checkbox', { name: 'Select all (1)' }).check()
  await page.getByText('1 selected', { exact: true }).waitFor()
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D97: opens an open job as a task, and its step as a service, on a %s', async (size) => {
  const page = await small(size)
  await row(page, ids.open!).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: 'Repower' }).waitFor()
  expect(page.url()).toContain(`#/tasks/${ids.open}`)
  await page.goBack()
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt', 'impeller', 'before', 'open', 'mounts', 'single', 'undated'])
  await row(page, ids.mounts!).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: 'Yearly mounts check' }).waitFor()
  expect(page.url()).toContain(`#/history/${ids.mounts}`)
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D97, D78: selects each service by itself, and a closed job says what is selected inside, on a %s', async (size) => {
  const page = await small(size)
  await startPicking(page)
  await box(page, ids.job!).check()
  await page.getByText('1 selected', { exact: true }).waitFor()
  expect(await box(page, ids.belts!).isChecked()).toBe(false)
  await box(page, ids.bolt!).check()
  await box(page, ids.impeller!).check()
  expect(await page.getByText(/selected inside/).count()).toBe(0)
  await fold(page, 'Yearly belts').click()
  await row(page, ids.belts!).getByText('1 selected inside').waitFor()
  await fold(page, 'Yearly engine service').click()
  await row(page, ids.job!).getByRole('link', { name: '2 selected inside' }).waitFor()
  await page.getByText('3 selected', { exact: true }).waitFor()
  await shot(page, `history-selected-inside-${size}`)

  // The closed steps are selected with the rest, each once, and the open job is not.
  await page.getByRole('checkbox', { name: 'Select all (8)' }).click()
  await page.getByText('8 selected', { exact: true }).waitFor()
  await row(page, ids.job!).getByText('4 selected inside').waitFor()
  await page.getByRole('button', { name: 'Export selected' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export service history' })
  await dialog.getByLabel('Selected records (8)').waitFor()
  await dialog.getByLabel('Filtered results (8)').waitFor()
  await dialog.getByRole('status').filter({ hasText: '8 services' }).waitFor()
  const { content } = await downloaded(page, () => dialog.getByRole('button', { name: /^Download/ }).click())
  // In the order of Flat, whatever the list shows.
  expect(csv(content).map((r) => r['Service ID'])).toEqual(await all('flat', { search: SMALL }))
  // The selection stays in the other view.
  await view(page, 'Flat')
  await page.getByText('8 selected', { exact: true }).waitFor()
  expect(await page.getByRole('checkbox', { name: 'Select all (8)' }).isChecked()).toBe(true)
  await page.context().close()
})

it.each(ALL)('D97, D94: goes on through a long job in both views, each service once and in its place, on a %s', async (size) => {
  const page = await open(size)
  const parts = asked(page, 'history')
  const order = await all('hierarchy')
  expect(order).toHaveLength(COUNT + 1)
  // The first block ends among the steps of the refit.
  expect((await history('hierarchy'))[51].task.parentTaskId).toBe(ids.refit)
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST)
  await unfold(page)
  await toEnd(page, COUNT + 1)
  expect(await listed(page)).toEqual(order)
  // Each block was read once. Some may have come before this was watched.
  expect('2×50,3×50'.endsWith(parts.join())).toBe(true)
  // The refit came with every block, and matched in the first.
  expect(await page.getByText('Context only').count()).toBe(1)
  await page.getByText(`All ${COUNT} services are loaded`).waitFor()

  // Back and a reload return to the place.
  const id = order[90]!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const [place, top] = [await scroller(page, 'place'), await at(page, id)]
  await row(page, id).getByRole('link').click()
  const { title } = await app.api.read('shipkeeperTasks', id)
  await page.getByRole('heading', { level: 1, name: title }).waitFor()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: title }).waitFor()
  if (size !== 'desktop') await page.goBack()
  await settles(() => rows(page).count()).toBeGreaterThan(100)
  await settles(() => scroller(page, 'place')).toBe(place)
  await settles(() => at(page, id)).toBe(top)

  await view(page, 'Flat')
  const flat = await all('flat')
  expect(flat).toHaveLength(COUNT)
  await settles(async () => (await listed(page)).join()).toBe(flat.slice(0, 50).join())
  expect(await scroller(page, 'place')).toBe(0)
  await toEnd(page, COUNT)
  expect(await listed(page)).toEqual(flat)
  await expectNoSideScroll(page)
  await page.context().close()
})

it('D97, D94: loads on past the steps of a closed job, and selects them too', async () => {
  const page = await open('desktop')
  await toEnd(page, CLOSED)
  await startPicking(page)
  await page.getByRole('checkbox', { name: `Select all (${COUNT})` }).click()
  await page.getByText(`${COUNT} selected`, { exact: true }).waitFor()
  await row(page, ids.refit!).getByText(`${STEPS} selected inside`).waitFor()
  // An opened job stays open while looking elsewhere, and the rest stay closed.
  await fold(page, 'Winter refit').click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'People' }).click()
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  await page.goBack()
  await settles(() => rows(page).count()).toBe(CLOSED + STEPS)
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D97, D94: keeps a job open over a reload, and returns to the same place below it, on a %s', async (size) => {
  const page = await open(size)
  await fold(page, 'Winter refit').click()
  await toEnd(page, CLOSED + STEPS)
  const id = (await all('hierarchy')).at(-12)!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, id)
  await row(page, id).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: /Older service/ }).waitFor()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: /Older service/ }).waitFor()
  if (size === 'phone') await page.goBack()
  await settles(() => rows(page).count()).toBe(CLOSED + STEPS)
  await settles(() => at(page, id)).toBe(top)
  expect([await isOpen(page, 'Winter refit'), await isOpen(page, 'Yearly engine service')]).toEqual(['true', 'false'])
  await page.context().close()
})

it('D97, D78: says that a job shown for context is still selected', async () => {
  const page = await small('desktop')
  await startPicking(page)
  await box(page, ids.job!).check()
  await page.getByRole('searchbox').fill('bolt')
  await settles(() => names(page)).toEqual(['job', 'belts', 'bolt'])
  await row(page, ids.job!).getByRole('link', { name: 'Selected' }).waitFor()
  expect(await row(page, ids.belts!).getByText('Selected').count()).toBe(0)
  await page.getByText('1 selected', { exact: true }).waitFor()
  await shot(page, 'history-context-selected')
  await page.context().close()
})

it('D97, D94: loads every service for Select all, past those shown for context', async () => {
  const page = await open('desktop')
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST)
  await unfold(page)
  await startPicking(page)
  await page.getByRole('checkbox', { name: `Select all (${COUNT})` }).click()
  await page.getByText(`${COUNT} selected`, { exact: true }).waitFor()
  await settles(() => rows(page).count()).toBe(COUNT + 1)
  await page.context().close()
})

it('D97: marks the closed job with the open service, and keeps the list in place as steps come and go', async () => {
  const order = await all('hierarchy')
  const id = order[68]!
  const page = await app.open(`#/history/${id}`)
  await page.getByRole('heading', { level: 1, name: /Refit step/ }).waitFor()
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST)
  expect(await scroller(page, 'place')).toBe(0)
  await row(page, ids.refit!).getByRole('link', { name: 'Open service inside' }).waitFor()
  expect(await page.locator('[data-list-body] [aria-current]').count()).toBe(0)
  await shot(page, 'history-open-inside')
  // Opening the job shows its steps, and does not take the list to the open one.
  await fold(page, 'Winter refit').click()
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(FIRST + STEPS)
  expect(await scroller(page, 'place')).toBe(0)
  expect(await page.getByText('Open service inside').count()).toBe(0)
  await fold(page, 'Yearly engine service').click()
  await row(page, id).and(page.locator('[data-selected]')).waitFor()
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, id)
  const added = await record('Yearly late step', { serviceDate: app.api.day(-20), dateQuality: 'actual' }, ids.job)
  await settles(async () => (await listed(page)).indexOf(added)).toBe(1)
  expect(Math.abs((await at(page, id)) - top)).toBeLessThan(2)
  expect(new Set(await listed(page)).size).toBe(await rows(page).count())
  await row(page, ids.job!).getByText('4 of 4 completed').waitFor()
  await app.api.ok('deleteServiceEntry', { taskId: added, expectedRevision: 1 })
  await settles(() => row(page, added).count()).toBe(0)
  expect(Math.abs((await at(page, id)) - top)).toBeLessThan(2)
  await page.context().close()
})

it('D97: folds a job and goes on from the keyboard', async () => {
  const page = await small('desktop')
  const focused = () => page.evaluate(() => [document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry'), document.activeElement?.getAttribute('aria-expanded')])
  await row(page, ids.job!).getByRole('link').focus()
  await page.keyboard.press('Tab')
  expect(await focused()).toEqual([ids.job, 'true'])
  await page.keyboard.press('Enter')
  await settles(focused).toEqual([ids.job, 'false'])
  await page.keyboard.press('Tab')
  // The open job has no box, so its link is next.
  expect(await focused()).toEqual([ids.open, null])
  await page.getByRole('radio', { name: 'Hierarchy' }).focus()
  await page.keyboard.press('ArrowRight')
  await settles(() => page.url()).toContain('view=flat')
  await page.context().close()
})

it('D97: goes from recent activity to the same services at the top of History', async () => {
  const page = await app.open('#/')
  const recent = page.getByRole('region', { name: /^Recent activity/ })
  // The old surveys were entered last, and the job before its steps.
  const latest = ['job', 'belts', 'bolt', 'impeller', 'mounts'].map((name) => ids[name]!)
  const shown = () => recent.getByRole('listitem').getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
  await settles(shown).toEqual(latest.map((id) => `#/history/${id}`))
  await recent.getByRole('link', { name: /^Recent activity/ }).click()
  await settles(async () => (await listed(page)).slice(0, 5)).toEqual(latest)
  expect(await page.getByRole('combobox', { name: 'Order' }).inputValue()).toBe('service')
  await page.context().close()
})
