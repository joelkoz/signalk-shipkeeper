// The history loads as it is scrolled, without pages (D94).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, csv, downloaded, picks, startPicking } from './records.js'
import { asked as askedOf, at, listed, openList, rows, scroller, toEnd } from './scrolling.js'

const DATED = 120
const UNDATED = 10
const COUNT = DATED + UNDATED
let app: App
let engine: string
beforeAll(async () => {
  app = await startApp()
  const { create, day } = app.api
  const system = await create('shipkeeperSystems', { name: 'Propulsion' })
  engine = await create('shipkeeperComponents', { displayName: 'Port Engine', locationId: await create('shipkeeperLocations', { name: 'Engine Room' }), systemIds: [system] })
  await Promise.all(Array.from({ length: COUNT }, (_, i) =>
    record(`${i % 3 ? 'Check' : 'Grease'} fitting ${String(i).padStart(3, '0')}`, i < DATED ? { serviceDate: day(-10 * i - 10), dateQuality: 'actual', cost: '10', currency: 'USD' } : { dateQuality: 'unknown' })))
})
afterAll(() => app?.close())

const record = async (title: string, completion: object) =>
  (await app.api.ok('recordService', { title, target: { kind: 'component', id: engine }, completion })).task.id as string
/** The IDs the server lists, in order. */
const all = async (args: object = {}): Promise<string[]> => (await app.api.ok('listServiceHistory', { pageSize: '500', ...args })).items.map((i: any) => i.task.id)
const remove = async (taskId: string) => app.api.ok('deleteServiceEntry', { taskId, expectedRevision: (await app.api.read('shipkeeperTasks', taskId)).revision })

const link = (page: Page, id: string) => page.locator(`[data-list-body] a[href*="${id}"]`)
const open = (size: Size, path = '#/history') => openList(app, size, path)
const asked = (page: Page) => askedOf(page, 'history')

it.each(ALL)('D94: goes on to the last service without a break, each of them once, on a %s', async (size) => {
  const page = await open(size)
  const parts = asked(page)
  const order = await all()
  await settles(() => rows(page).count()).toBe(50)
  expect(await page.getByRole('navigation', { name: 'Pages' }).count()).toBe(0)
  await page.getByText(`${COUNT} services`, { exact: true }).waitFor()
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  await page.getByRole('status').filter({ hasText: `100 of ${COUNT} services loaded` }).waitFor({ state: 'attached' })
  await shot(page, `scroll-middle-${size}`)
  await toEnd(page, COUNT)
  expect(await listed(page)).toEqual(order)
  expect(parts).toEqual(['2×50', '3×50'])
  await page.getByText(`All ${COUNT} services are loaded`).waitFor()
  expect(await page.getByRole('heading', { name: 'Undated' }).count()).toBe(1)
  // The total stays in view where the heading does (D91).
  if (size !== 'phone') expect((await page.getByText(`${COUNT} services`, { exact: true }).boundingBox())!.y).toBeGreaterThan(0)
  await scroller(page, 'end')
  await expectNoSideScroll(page)
  await shot(page, `scroll-end-${size}`)
  await page.context().close()
})

it.each(ALL)('D94: returns to the same place far down, with Back and after a reload, on a %s', async (size) => {
  const page = await open(size)
  const id = (await all())[110]!
  await toEnd(page, COUNT)
  await link(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const [place, top] = [await scroller(page, 'place'), await at(page, id)]
  await link(page, id).click()
  await page.getByRole('heading', { level: 1, name: /fitting/ }).waitFor()
  if (size === 'desktop') {
    // On to another screen, and back.
    await page.locator('[data-detail-pane] a[href*="#/equipment/"]').first().click()
    await page.getByRole('heading', { level: 1, name: 'Port Engine' }).waitFor()
  } else {
    // Long enough away for the list to have been forgotten.
    await page.reload()
    await page.getByRole('heading', { level: 1, name: /fitting/ }).waitFor()
  }
  const parts = asked(page)
  await page.goBack()
  await settles(() => rows(page).count()).toBeGreaterThan(100)
  await settles(() => scroller(page, 'place')).toBe(place)
  await settles(() => at(page, id)).toBe(top)

  // Beside a record too, the place is where it was left, not where the open record is.
  const higher = place - 1500
  await scroller(page, higher)
  await settles(() => scroller(page, 'place')).toBe(higher)
  // The page hears of scrolling with the next frame.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  parts.length = 0
  await page.reload()
  await settles(() => rows(page).count()).toBeGreaterThan(100)
  await settles(() => scroller(page, 'place')).toBe(higher)
  // In one answer, and not one for each part. A slow server may be asked for it again, once the connection is up.
  expect([...new Set(parts)]).toEqual(['1×150'])
  expect(parts.length).toBeLessThanOrEqual(2)
  await page.context().close()
})

it('D94: returns to the same place when less of the list was read since', async () => {
  const page = await open('desktop')
  await toEnd(page, COUNT)
  const place = (await scroller(page, 'place')) - 700
  await scroller(page, place)
  const menu = (name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
  await menu('People')
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  // The list opens again at its start.
  await menu('History')
  await settles(() => rows(page).count()).toBe(50)
  await menu('People')
  await page.getByRole('heading', { level: 1, name: 'People' }).waitFor()
  await page.evaluate(() => history.go(-3))
  await settles(() => rows(page).count()).toBe(COUNT)
  await settles(() => scroller(page, 'place')).toBe(place)
  await page.context().close()
})

it('D94: opens a service that is further down than the list was read, and does not jump to it later', async () => {
  const id = (await all())[90]!
  // An address from before still works. Its page meant another part of the list each time a service was added.
  const page = await app.open(`#/history/${id}?page=3&size=10`)
  const { title } = await app.api.read('shipkeeperTasks', id)
  await page.getByRole('heading', { level: 1, name: title }).waitFor()
  await settles(() => rows(page).count()).toBe(50)
  expect(await scroller(page, 'place')).toBe(0)
  const place = await page.evaluate(() => {
    const body = document.querySelector('[data-list-body]')!
    return (body.scrollTop = body.scrollHeight - body.clientHeight - 300)
  })
  await settles(() => rows(page).count()).toBe(100)
  await link(page, id).and(page.locator('[aria-current="true"]')).waitFor()
  expect(Math.abs((await scroller(page, 'place')) - place)).toBeLessThan(2)
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D94: keeps what is being read in place while services are added, corrected and removed, on a %s', async (size) => {
  const page = await open(size)
  const order = await all()
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  const watched = order[60]!
  await link(page, watched).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, watched)
  const same = async () => {
    const now = await all()
    await settles(() => listed(page)).toEqual(now.slice(0, 100))
    expect(Math.abs((await at(page, watched)) - top)).toBeLessThan(2)
    return now
  }
  await page.waitForLoadState('networkidle')
  const parts = asked(page)
  const added = await record('Added meanwhile', { serviceDate: app.api.day(), dateQuality: 'actual' })
  expect((await same())[0]).toBe(added)
  // One answer for each change notice, for no more than was loaded.
  expect(new Set(parts)).toEqual(new Set(['1×100']))
  expect(parts.length).toBeLessThanOrEqual(3)
  await page.getByText(`${COUNT + 1} services`, { exact: true }).waitFor()

  // An entry in sight, above the one being read, moves to another place in the list.
  const moved = order[58]!
  expect(await at(page, moved)).toBeGreaterThan(0)
  const { serviceDate } = (await app.api.read('shipkeeperTasks', moved)).completion
  const correct = async (date: string) => app.api.ok('correctService', { taskId: moved, expectedRevision: (await app.api.read('shipkeeperTasks', moved)).revision, serviceDate: date, dateQuality: 'actual' })
  await correct(app.api.day())
  expect((await same()).indexOf(moved)).toBeLessThan(2)
  await correct(serviceDate)
  await same()
  await remove(added)
  expect(await same()).toEqual(order)

  // At the top, a new one is seen.
  await scroller(page, 0)
  const newest = await record('Seen at once', { serviceDate: app.api.day(), dateQuality: 'actual' })
  await settles(async () => (await listed(page))[0]).toBe(newest)
  expect(await scroller(page, 'place')).toBe(0)
  await remove(newest)
  await settles(async () => (await listed(page))[0]).toBe(order[0])
  await page.context().close()
})

it('D94: starts at the top again when the filter or the order changes', async () => {
  const page = await open('desktop')
  await toEnd(page, COUNT)
  await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
  const recorded = await all({ sort: 'recorded' })
  await settles(async () => (await listed(page))[0]).toBe(recorded[0])
  await settles(() => scroller(page, 'place')).toBe(0)
  expect(await rows(page).count()).toBe(50)
  await toEnd(page, COUNT)
  await page.getByRole('searchbox').fill('check')
  const checks = await all({ sort: 'recorded', search: 'check' })
  await page.getByText(`${checks.length} services`, { exact: true }).waitFor()
  await settles(() => scroller(page, 'place')).toBe(0)
  await toEnd(page, checks.length)
  expect(await listed(page)).toEqual(checks)
  await page.context().close()
})

it('D78, D94: selects every match, loaded or not, and exports exactly those', async () => {
  const page = await open('desktop', '#/history?search=check')
  const checks = await all({ search: 'check' })
  expect(checks.length).toBeGreaterThan(50)
  expect(await rows(page).count()).toBe(50)
  await startPicking(page)
  const every = page.getByRole('checkbox', { name: `Select all (${checks.length})` })
  await every.click()
  await page.getByText(`${checks.length} selected`, { exact: true }).waitFor()
  expect(await every.isChecked()).toBe(true)
  expect(await scroller(page, 'place')).toBe(0)
  await shot(page, 'selected-all')

  // One that is added later is not selected, and it shows.
  const later = await record('Check it once more', { serviceDate: app.api.day(), dateQuality: 'actual' })
  const now = page.getByRole('checkbox', { name: `Select all (${checks.length + 1})` })
  await now.waitFor()
  expect(await now.isChecked()).toBe(false)
  expect(await now.evaluate((e) => (e as HTMLInputElement).indeterminate)).toBe(true)
  await page.getByRole('button', { name: 'Export selected' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export service history' })
  await dialog.getByLabel(`Selected records (${checks.length})`).waitFor()
  await dialog.getByLabel(`Filtered results (${checks.length + 1})`).waitFor()
  await dialog.getByRole('status').filter({ hasText: `${checks.length} services` }).waitFor()
  const { content } = await downloaded(page, () => dialog.getByRole('button', { name: /^Download/ }).click())
  expect(csv(content).map((r) => r['Service ID']).sort()).toEqual([...checks].sort())
  await remove(later)
  await every.waitFor()
  await every.uncheck()
  await picks(page).getByText('0 selected').waitFor()
  await page.context().close()
})

it('D78, D94: selects nothing when the rest cannot be loaded, and says so', async () => {
  const page = await open('desktop')
  await startPicking(page)
  await page.locator('[data-list-body] li').nth(2).getByRole('checkbox').check()
  await page.route('**/signalk-shipkeeper/history?*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } }))
  const every = page.getByRole('checkbox', { name: `Select all (${COUNT})` })
  await every.click()
  await page.getByRole('alert').filter({ hasText: 'the selection did not change' }).waitFor()
  await page.getByText('1 selected', { exact: true }).waitFor()
  await page.unroute('**/signalk-shipkeeper/history?*')
  await every.click()
  await page.getByText(`${COUNT} selected`, { exact: true }).waitFor()
  expect(await page.getByRole('alert').count()).toBe(0)
  await page.context().close()
})

it('D78, D94: forgets that selecting failed once it can work', async () => {
  const page = await open('desktop')
  await startPicking(page)
  await page.route('**/signalk-shipkeeper/history?*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } }))
  const every = page.getByRole('checkbox', { name: `Select all (${COUNT})` })
  await every.click()
  const failed = page.getByRole('alert').filter({ hasText: 'the selection did not change' })
  await failed.waitFor()
  await page.unroute('**/signalk-shipkeeper/history?*')
  // The rest loads another way.
  await page.getByRole('button', { name: 'Try again' }).click()
  await settles(() => rows(page).count()).toBe(COUNT)
  await settles(() => failed.count()).toBe(0)
  await every.click()
  await page.getByText(`${COUNT} selected`, { exact: true }).waitFor()
  expect(await failed.count()).toBe(0)
  await page.context().close()
})

it.each(ALL)('D94: keeps what is loaded when more cannot be, and tries again when asked, on a %s', async (size) => {
  const page = await open(size)
  let refused = 0
  await page.route('**/signalk-shipkeeper/history?*', (route) => (refused++, route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } })))
  await scroller(page, 'end')
  await page.getByRole('alert').filter({ hasText: 'Could not load more services' }).waitFor()
  expect(await rows(page).count()).toBe(50)
  await scroller(page, 'end')
  await shot(page, `failed-${size}`)
  // It does not go on trying by itself.
  await page.waitForTimeout(500)
  expect(refused).toBe(1)
  await page.unroute('**/signalk-shipkeeper/history?*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(100)
  expect(await page.getByRole('alert').count()).toBe(0)
  await toEnd(page, COUNT)
  await page.context().close()
})

it.each([['reading', 1], ['picking', 2]] as const)('D94: loads more from the keyboard while %s, and never loses the focus', async (doing, each) => {
  const page = await open('desktop')
  if (doing === 'picking') await startPicking(page)
  const order = await all()
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/signalk-shipkeeper/history?*', async (route) => (await held, route.continue()))
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry') ?? document.activeElement?.textContent)
  await link(page, order[49]!).focus()
  await page.keyboard.press('Tab')
  // The end of what is there says that more is on its way, and leads on to it.
  await settles(focused).toBe('Loading more…')
  answer()
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(100)
  await settles(focused).toBe(order[50])
  await page.unroute('**/signalk-shipkeeper/history?*')
  // A stop for the link of each entry, one for its box while picking, and perhaps one while more is on its way.
  const stops = new Set<unknown>()
  for (let i = 0; i < each * (COUNT - 50) + 5 && (await focused()) !== order.at(-1); i++) {
    // Nobody tabs past the button faster than the rest can load.
    if (await page.evaluate(() => document.activeElement?.matches('[data-more]'))) await settles(() => page.evaluate(() => document.activeElement?.matches('[data-more]'))).toBe(false)
    else await page.keyboard.press('Tab')
    stops.add(await focused())
  }
  expect(await focused()).toBe(order.at(-1))
  for (const id of order.slice(51)) expect(stops).toContain(id)

  // The entry with the focus is removed. The next one takes over.
  const extra = await record('Removed while focused', { serviceDate: app.api.day(), dateQuality: 'actual' })
  await link(page, extra).focus()
  await remove(extra)
  await settles(() => link(page, extra).count()).toBe(0)
  expect(await focused()).toBe(order[0])
  await page.context().close()
})

it('D94: goes from the list to the open record without passing every entry', async () => {
  const page = await open('desktop')
  const order = await all()
  const inRecord = () => page.evaluate(() => document.activeElement?.matches('[data-detail-pane]'))
  await link(page, order[5]!).focus()
  // The first time opens it and stays in the list. The second time goes on to it.
  await page.keyboard.press('Enter')
  await link(page, order[5]!).and(page.locator('[aria-current="true"]')).waitFor()
  expect(await inRecord()).toBe(false)
  await page.keyboard.press('Enter')
  await settles(inRecord).toBe(true)
  // And from above the list, past all of it, which stays where it is.
  await scroller(page, 400)
  const skip = page.getByRole('button', { name: 'Skip to the open record' })
  await page.getByRole('radio', { name: 'Hierarchy' }).focus()
  await page.keyboard.press('Tab')
  expect(await skip.evaluate((e) => e === document.activeElement)).toBe(true)
  // In sight, with nothing over it.
  await settles(() => skip.evaluate((e) => {
    const { x, y, width, height } = e.getBoundingClientRect()
    return [[x + 2, y + 2], [x + width - 2, y + height - 2]].every(([left, top]) => document.elementFromPoint(left!, top!) === e)
  })).toBe(true)
  expect(await scroller(page, 'place')).toBe(400)
  await shot(page, 'skip')
  await page.keyboard.press('Enter')
  expect(await inRecord()).toBe(true)
  expect(await rows(page).count()).toBe(50)
  await page.context().close()
})

it('D94: goes on to the next entry from the end, even if another was added at the top meanwhile', async () => {
  const page = await open('desktop')
  const order = await all()
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/signalk-shipkeeper/history?*', async (route) => (await held, route.continue()))
  await link(page, order[49]!).focus()
  await page.keyboard.press('Tab')
  const added = await record('Added while loading', { serviceDate: app.api.day(), dateQuality: 'actual' })
  answer()
  await settles(async () => (await listed(page))[0]).toBe(added)
  // The one that was the last is not new, so the next one is.
  await settles(() => page.evaluate(() => document.activeElement?.closest('[data-entry]')?.getAttribute('data-entry'))).toBe(order[50])
  await remove(added)
  await page.context().close()
})

// Last, since it stops the server.
it('D94: goes on by itself when the connection returns', async () => {
  const page = await open('phone')
  await app.signalk.stop()
  await page.getByText('Not connected to the boat.', { exact: true }).waitFor()
  await scroller(page, 'end')
  await page.getByRole('alert').filter({ hasText: 'The rest loads when the connection returns.' }).waitFor()
  expect(await rows(page).count()).toBe(50)
  await app.signalk.start()
  await expect.poll(() => rows(page).count(), { timeout: 40_000 }).toBeGreaterThanOrEqual(100)
  expect(await page.getByRole('alert').count()).toBe(0)
  await page.context().close()
})
