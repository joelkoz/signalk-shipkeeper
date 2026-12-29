// The heading and controls of every tab stay in view (D91).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, startApp } from './app.js'
import { settles } from './helpers.js'
import type { Page } from './playwright.js'
import { startPicking } from './records.js'

let app: App
beforeAll(async () => {
  app = await startApp()
  const { create, day, ok } = app.api
  const locationId = await create('shipkeeperLocations', { name: 'Engine room' })
  const system = await create('shipkeeperSystems', { name: 'Plumbing' })
  const n = Array.from({ length: 40 }, (_, i) => String(i).padStart(2, '0'))
  const each = (make: (i: string) => Promise<unknown>) => Promise.all(n.map(make))
  await each((i) => create('shipkeeperParties', { displayName: `Mechanic ${i}`, kind: 'person' }))
  await each((i) => create('shipkeeperModels', { manufacturer: 'Maker', modelNumber: `M-${i}` }))
  await each((i) => create('shipkeeperDocuments', { title: `Manual ${i}`, type: 'manual', sourceKind: 'external', locator: 'Chart table' }))
  await each((i) => create('shipkeeperTasks', { title: `Chore ${i}`, target: { kind: 'vessel' } }))
  await each(async (i) => {
    const id = await create('shipkeeperComponents', { displayName: `Pump ${i}`, locationId, systemIds: [system] })
    await create('shipkeeperDefinitions', {
      target: { kind: 'component', id }, ownProcedure: { title: `Check pump ${i}`, calendar: { kind: 'elapsed', interval: 6, unit: 'month' }, usage: null }
    })
    const taskId = await create('shipkeeperTasks', { title: `Dropped ${i}`, target: { kind: 'component', id } })
    await ok('cancelTask', { taskId, expectedRevision: 1, reason: 'Not needed' })
    await ok('completeTask', { taskId: await create('shipkeeperTasks', { title: `Done ${i}`, target: { kind: 'component', id } }), expectedRevision: 1, completion: { serviceDate: day(-1), dateQuality: 'actual' } })
  })
})
afterAll(() => app?.close())

const body = (page: Page) => page.locator('[data-list-pane] [data-list-body]')
const top = (page: Page, selector: string) => page.locator(selector).first().evaluate((e) => Math.round(e.getBoundingClientRect().top))
const shot = (page: Page, name: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })

it.each([
  ['Tasks', '#/tasks', 'select'],
  ['Canceled tasks', '#/tasks?state=canceled', 'input[type=search]'],
  ['Equipment', '#/equipment?search=pump', 'input[type=search]'],
  ['Equipment types', '#/equipment/models', 'input[type=search]'],
  ['Schedules', '#/schedules?search=pump', 'input[type=search]'],
  ['History', '#/history', 'input[type=search]'],
  ['Documents', '#/documents', 'input[type=search]'],
  ['People', '#/people', 'input[type=search]']
])('D91: only the entries of %s scroll, under its heading and controls', async (name, path, control) => {
  const page = await app.open(path)
  await settles(() => body(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(300)
  const pane = page.locator('[data-list-pane]')
  const parts = ['[data-list-pane] header', `[data-list-pane] ${control}`]
  const before = await Promise.all(parts.map((p) => top(page, p)))
  await body(page).hover()
  // On a slow computer the list can still grow after it was scrolled to its end.
  await settles(async () => {
    await page.mouse.wheel(0, 50_000)
    return body(page).evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop))
  }).toBeLessThan(2)
  expect(await Promise.all(parts.map((p) => top(page, p))), name).toEqual(before)
  expect(await pane.evaluate((e) => [e.scrollTop, e.scrollHeight - e.clientHeight])).toEqual([0, 0])
  // Its last entry can be read to the end.
  const last = (await body(page).locator('a').last().boundingBox())!
  expect(last.y + last.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  await shot(page, name.replaceAll(' ', '-'))
  await page.context().close()
})

it.each([
  ['its entries scroll', 500, false],
  ['all of it scrolls, in a low window', 340, true]
])('D91: the end of the list does not scroll the page beside it, where %s', async (_, height, whole) => {
  const page = await app.open('#/equipment?search=pump')
  await page.setViewportSize({ width: 1280, height })
  const pane = page.locator('[data-list-pane]')
  await settles(() => pane.evaluate((e) => e.hasAttribute('data-whole'))).toBe(whole)
  await settles(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(100)
  // All of the pane is in the window, so nothing in it needs the page to scroll.
  const box = (await pane.boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(height)
  const scroller = whole ? pane : body(page)
  await settles(() => scroller.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(300)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40)
  await page.mouse.wheel(0, 50_000)
  await settles(() => scroller.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop))).toBeLessThan(2)
  // A new gesture, which starts at the end.
  await page.waitForTimeout(500)
  await page.mouse.wheel(0, 300)
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  // Over the details, the page scrolls.
  await page.mouse.move(box.x + box.width + 200, height / 2)
  await page.mouse.wheel(0, 300)
  await settles(() => page.evaluate(() => scrollY)).toBeGreaterThan(90)
  await page.context().close()
})

it('D91: the page still scrolls from what cannot scroll in the list, and from all of it when zoomed in', async () => {
  const page = await app.open('#/equipment?search=pump')
  await page.setViewportSize({ width: 1280, height: 500 })
  const pane = page.locator('[data-list-pane]')
  await settles(() => body(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(300)
  await settles(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(100)
  const box = (await pane.boundingBox())!
  const scrolls = async (y: number) => {
    await page.evaluate(() => scrollTo(0, 0))
    await page.mouse.move(box.x + 60, y)
    await page.waitForTimeout(500)
    await page.mouse.wheel(0, 300)
    await settles(() => page.evaluate(() => scrollY)).toBeGreaterThan(90)
  }
  await scrolls(box.y + 15)
  // Pinched, what is out of sight is reached by scrolling on from the end of the list.
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1.5 })
  await settles(() => pane.getAttribute('data-ends')).toBeNull()
  await page.evaluate(() => scrollTo(0, 0))
  const list = (await body(page).boundingBox())!
  // Within the part that is still in sight.
  expect(list.y + 30).toBeLessThan(500 / 1.5)
  await page.mouse.move(list.x + 60, list.y + 30)
  await page.mouse.wheel(0, 50_000)
  await settles(() => body(page).evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop))).toBeLessThan(2)
  await page.waitForTimeout(500)
  await page.mouse.wheel(0, 300)
  await settles(() => page.evaluate(() => visualViewport!.pageTop)).toBeGreaterThan(90)
  await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await settles(() => pane.getAttribute('data-ends')).toBe('')
  // One entry.
  await pane.getByRole('searchbox').fill('Pump 07')
  await settles(() => body(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0)
  await settles(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(100)
  const short = (await body(page).boundingBox())!
  await scrolls(short.y + short.height / 2)
  await page.context().close()
})

it.each([
  ['Dashboard', '#/', 'button, a[href*="tasks/new"]'],
  ['Upcoming', '#/upcoming?show=unclear', '[role=radiogroup]'],
  ['Settings', '#/settings', 'h1']
])('D91: the heading of %s stays while its page scrolls', async (name, path, control) => {
  const page = await app.open(path)
  await page.setViewportSize({ width: 1280, height: 500 })
  await page.getByRole('heading', { name, level: 1 }).waitFor()
  await settles(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(100)
  const parts = ['main h1', `main ${control}`]
  // Once the page has loaded what its heading says.
  await page.waitForLoadState('networkidle')
  const before = await Promise.all(parts.map((p) => top(page, p)))
  await page.mouse.move(700, 400)
  await page.mouse.wheel(0, 400)
  await settles(() => page.evaluate(() => scrollY)).toBeGreaterThan(90)
  expect(await Promise.all(parts.map((p) => top(page, p)))).toEqual(before)
  await shot(page, name)
  await page.context().close()
})

it('D91: starts at the top again when something else is listed, and keeps the open task in sight', async () => {
  const page = await app.open('#/tasks')
  await settles(() => body(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(300)
  await body(page).evaluate((e) => void (e.scrollTop = 900))
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Due status first' })
  await settles(() => body(page).evaluate((e) => e.scrollTop)).toBe(0)

  const last = (await body(page).locator('a[href*="#/tasks/"]').last().getAttribute('href'))!
  await page.goto('about:blank')
  const again = await app.open(last)
  const row = body(again).locator('[aria-current="true"]')
  await settles(async () => {
    const [r, b] = [await row.boundingBox(), await body(again).boundingBox()]
    return r !== null && b !== null && r.y >= b.y - 1 && r.y + r.height <= b.y + b.height + 1
  }).toBe(true)
  await page.context().close()
  await again.context().close()
})

const inSight = (page: Page) => body(page).evaluate((e) => {
  const [r, b] = [e.querySelector('[aria-current="true"]')!.getBoundingClientRect(), e.getBoundingClientRect()]
  return r.top >= b.top - 1 && r.bottom <= b.bottom + 1
})
/** Holds one answer back until the returned function is called. */
async function holdBack(page: Page, url: string) {
  let arrive = () => {}
  const arrived = new Promise<void>((done) => (arrive = done))
  await page.route(url, async (route) => (await arrived, route.continue()))
  return arrive
}
const height = (page: Page) => body(page).evaluate((e) => e.scrollHeight)

const LATE = [
  ['Schedules', '#/schedules?search=pump', '**/plugins/signalk-shipkeeper/upcoming'],
  ['Canceled tasks', '#/tasks?state=canceled', '**/plugins/signalk-shipkeeper/generation']
] as const
const USED: Record<string, ((page: Page) => Promise<unknown>) | null> = {
  'nobody uses the list': null,
  // In sight still, but not all of it.
  'someone scrolls a little': async (page) => {
    await body(page).hover()
    const before = await body(page).evaluate((e) => e.scrollTop)
    await page.mouse.wheel(0, -30)
    await settles(() => body(page).evaluate((e) => e.scrollTop)).toBeLessThan(before)
  },
  'it is scrolled away without the mouse or keyboard': (page) => body(page).evaluate((e) => void (e.scrollTop = 0)),
  'someone is reading the record': async (page) => {
    await page.locator('[data-detail-pane]').hover()
    await page.mouse.wheel(0, 30)
    await page.keyboard.press('Shift')
  }
}
it.each(LATE.flatMap(([name, path, late]) => Object.keys(USED).map((used) => [name, used, path, late] as const)))('D91: keeps the entry a link opens in sight as the rows of %s fill in, where %s', async (_, used, path, late) => {
  const list = await app.open(path)
  await body(list).locator('[aria-current="true"]').waitFor()
  const last = (await body(list).locator('a').last().getAttribute('href'))!
  await list.context().close()

  const page = await app.open('#/upcoming')
  await page.goto('about:blank')
  const arrive = await holdBack(page, late)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${last}`)
  await body(page).locator('[aria-current="true"]').waitFor()
  await settles(() => inSight(page)).toBe(true)
  const before = await height(page)
  await USED[used]?.(page)
  await page.waitForTimeout(200)
  arrive()
  // Every row got taller.
  await settles(() => height(page)).toBeGreaterThan(before + 300)
  await page.waitForTimeout(300)
  expect(await inSight(page)).toBe(used === 'nobody uses the list' || used === 'someone is reading the record')
  await page.context().close()
})

it('D91: keeps the entry a link opens in sight in a low window too, where all of the list scrolls', async () => {
  const [name, path, late] = LATE[0]
  const list = await app.open(path)
  await body(list).locator('[aria-current="true"]').waitFor()
  const last = (await body(list).locator('a').last().getAttribute('href'))!
  await list.context().close()
  const page = await app.open('#/upcoming')
  await page.setViewportSize({ width: 1280, height: 340 })
  await page.goto('about:blank')
  const arrive = await holdBack(page, late)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${last}`)
  const pane = page.locator('[data-list-pane][data-whole]')
  const row = pane.locator('[data-list-body] [aria-current="true"]')
  const seen = async () => {
    const [r, p] = [(await row.boundingBox())!, (await pane.boundingBox())!]
    return r.y >= p.y - 1 && r.y + r.height <= p.y + p.height + 1
  }
  await row.waitFor()
  await settles(seen).toBe(true)
  const before = await height(page)
  arrive()
  await settles(() => height(page)).toBeGreaterThan(before + 300)
  await page.waitForTimeout(300)
  expect(await seen(), name).toBe(true)
  await page.context().close()
})

it('D91, D94: returns to the same place after a reload when the rows fill in late', async () => {
  const page = await app.open('#/tasks?state=canceled')
  await body(page).locator('[aria-current="true"]').waitFor()
  await page.goto(`${page.url().split('#')[0]}${await body(page).locator('a').last().getAttribute('href')}`)
  await settles(() => inSight(page)).toBe(true)
  await page.waitForLoadState('networkidle')
  const [place, tall] = [await body(page).evaluate((e) => e.scrollTop), await height(page)]
  expect(place).toBeGreaterThan(300)
  const arrive = await holdBack(page, '**/plugins/signalk-shipkeeper/generation')
  await page.reload()
  await settles(() => body(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(300)
  expect(await height(page)).toBeLessThan(tall - 300)
  arrive()
  await settles(() => height(page)).toBe(tall)
  await settles(() => body(page).evaluate((e) => e.scrollTop)).toBe(place)
  expect(await inSight(page)).toBe(true)
  await page.context().close()
})

it.each(['chosen in the list', 'opened by a link'])('D91, D94: shows a new first entry without following the open one, %s', async (how) => {
  const page = await app.open('#/tasks')
  await body(page).locator('[aria-current="true"]').waitFor()
  await page.waitForLoadState('networkidle')
  // The last one that is all in sight, which a new one pushes out.
  const n = await body(page).evaluate((e) => {
    const end = e.getBoundingClientRect().bottom
    return [...e.querySelectorAll('[data-entry]')].findLastIndex((r) => r.getBoundingClientRect().bottom <= end)
  })
  const entry = body(page).locator('[data-entry]').nth(n).locator('a').first()
  const href = (await entry.getAttribute('href'))!
  if (how === 'chosen in the list') await entry.click()
  else {
    await page.goto('about:blank')
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${href}`)
  }
  await settles(() => body(page).locator('[aria-current="true"]').getAttribute('href')).toBe(href)
  await settles(() => inSight(page)).toBe(true)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(300)
  expect(await body(page).evaluate((e) => e.scrollTop)).toBe(0)
  const title = `Pumping out, ${how}`
  await app.api.create('shipkeeperTasks', { title, target: { kind: 'vessel' }, priority: 'urgent' })
  await body(page).getByText(title).waitFor()
  await page.waitForTimeout(300)
  expect(await body(page).evaluate((e) => e.scrollTop)).toBe(0)
  await page.context().close()
})

it('D91: gives the entries the whole height in a low window, and takes it back', async () => {
  const page = await app.open('#/tasks')
  const pane = page.locator('[data-list-pane]')
  await body(page).locator('a').first().waitFor()
  await page.setViewportSize({ width: 1000, height: 380 })
  await settles(() => pane.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(1000)
  await body(page).locator('a').last().scrollIntoViewIfNeeded()
  await settles(() => pane.evaluate((e) => e.scrollTop)).toBeGreaterThan(1000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await settles(() => pane.evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0)
  await page.context().close()
})

it('draws scroll bars in the theme chosen in ShipKeeper, whatever the computer uses', async () => {
  const page = await app.open('#/tasks')
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  expect(await scheme()).toBe('dark')
  await page.evaluate(() => localStorage.setItem('mantine-color-scheme-value', 'light'))
  await page.reload()
  await page.getByRole('heading', { name: 'Tasks' }).waitFor()
  await settles(scheme).toBe('light')
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await scheme()).toBe('light')
  await shot(page, 'light')
  await page.context().close()
})

it('D91: keeps the heading of a list alone on a tablet, and Back returns to the place in it', async () => {
  const page = await app.open('#/tasks', { size: 'tablet' })
  await body(page).locator('a').first().waitFor()
  await page.getByRole('button', { name: 'Expand' }).click()
  await page.goto(`${page.url().split('#')[0]}#/people`)
  const alone = page.locator('[data-list-alone]')
  await alone.getByText('Mechanic 00').waitFor()
  const list = alone.locator('[data-list-body]')
  const parts = ['[data-list-alone] header', '[data-list-alone] input[type=search]']
  const before = await Promise.all(parts.map((p) => top(page, p)))
  await list.hover()
  await page.mouse.wheel(0, 700)
  await settles(() => list.evaluate((e) => e.scrollTop)).toBeGreaterThan(500)
  expect(await Promise.all(parts.map((p) => top(page, p)))).toEqual(before)
  await shot(page, 'alone')
  const row = list.locator('a').nth(25)
  const name = (await row.innerText()).split('\n')[0]!
  await row.scrollIntoViewIfNeeded()
  const place = await list.evaluate((e) => e.scrollTop)
  await row.click()
  await page.getByRole('heading', { name, level: 1 }).waitFor()
  await page.goBack()
  await alone.waitFor()
  await settles(() => list.evaluate((e) => e.scrollTop)).toBe(place)
  await page.context().close()
})

it('D91: keeps the same entries in sight when the heading gives way, and when it comes back', async () => {
  const page = await app.open('#/history')
  const row = body(page).locator('li').nth(15)
  await row.waitFor()
  // Just enough room, until the bar for picking services takes some of it.
  const pane = page.locator('[data-list-pane]')
  const spare = await pane.evaluate((e) => e.querySelector<HTMLElement>('[data-list-body]')!.offsetHeight)
  await page.setViewportSize({ width: 1440, height: 900 - spare + 200 })
  await settles(() => pane.getAttribute('data-whole')).toBeNull()
  await row.scrollIntoViewIfNeeded()
  // The entry that was used last, in what shows the entries: all of the pane, or the part below the heading.
  const inSight = () => row.getByRole('link').evaluate((e) => {
    const pane = e.closest('[data-list-pane]')!
    const [r, p] = [e.getBoundingClientRect(), (pane.hasAttribute('data-whole') ? pane : e.closest('[data-list-body]')!).getBoundingClientRect()]
    return r.top >= p.top - 1 && r.bottom <= p.bottom + 1
  })
  const at = () => row.evaluate((e) => Math.round(e.getBoundingClientRect().top))
  await row.getByRole('link').click()
  await startPicking(page)
  await settles(() => pane.getAttribute('data-whole')).toBe('')
  await settles(inSight).toBe(true)
  await shot(page, 'low')
  const tick = () => row.getByRole('checkbox').click()
  const stop = () => page.getByRole('button', { name: 'Cancel' }).click()
  const move = (to: 'foot' | 'top') => row.evaluate((e, to) => {
    const pane = e.closest('[data-list-pane]')!
    const [r, p, bar] = [e.getBoundingClientRect(), pane.getBoundingClientRect(), pane.querySelector('[role=group][aria-label="Selected services"]')!.getBoundingClientRect()]
    pane.scrollTop += to === 'foot' ? r.bottom - p.bottom + 4 : r.top - Math.max(bar.bottom, p.top) - 4
  }, to)
  await tick()
  await move('foot')
  const place = await at()
  await stop()
  await settles(() => pane.getAttribute('data-whole')).toBeNull()
  await settles(inSight).toBe(true)
  // The bar is gone, so the entries may move up by its height.
  expect(Math.abs((await at()) - place)).toBeLessThan(80)

  await startPicking(page)
  await settles(() => pane.getAttribute('data-whole')).toBe('')
  await settles(inSight).toBe(true)
  await move('top')
  // Under where the heading comes back.
  const high = await at()
  // Safari does not focus what is clicked.
  await page.evaluate(() => document.addEventListener('mousedown', (event) => event.preventDefault(), true))
  await tick()
  await stop()
  await settles(() => pane.getAttribute('data-whole')).toBeNull()
  expect(high).toBeLessThan((await body(page).boundingBox())!.y - 20)
  await settles(inSight).toBe(true)

  // What was used before is left alone once it is scrolled away.
  // The browser tells of a new size before it tells of the scroll, if both come at once.
  await body(page).evaluate((e) => new Promise<void>((seen) => (e.addEventListener('scroll', () => setTimeout(seen), { once: true }), (e.scrollTop = 0))))
  await settles(inSight).toBe(false)
  await page.setViewportSize({ width: 1440, height: 380 })
  await settles(() => pane.getAttribute('data-whole')).toBe('')
  expect(await pane.evaluate((e) => e.scrollTop)).toBe(0)
  await page.context().close()
})

/** Nothing that is scrolled to ends up beneath the heading, whether it takes the focus or not. */
async function expectBelowHeading(page: Page) {
  const rows = page.locator('main a[href*="#/schedules/"]')
  for (const how of ['focus', 'scroll'] as const) {
    await page.evaluate(() => window.scrollTo(0, 1500))
    await settles(() => page.evaluate(() => scrollY)).toBeGreaterThan(900)
    const row = rows.nth(6)
    await row.evaluate((e, how) => (how === 'focus' ? (e as HTMLElement).focus() : e.parentElement!.scrollIntoView({ block: 'nearest' })), how)
    await settles(() => row.evaluate((e) => {
      const r = e.getBoundingClientRect()
      return e.contains(document.elementFromPoint(r.left + 20, r.top + 4))
    })).toBe(true)
  }
}
it('D91: what is scrolled to on Upcoming stops below its heading', async () => {
  const page = await app.open('#/upcoming?show=unclear')
  await page.locator('main a[href*="#/schedules/"]').nth(30).waitFor()
  await page.setViewportSize({ width: 1280, height: 600 })
  await expectBelowHeading(page)
  // Its own controls are in view already, so reaching them moves nothing.
  const place = await page.evaluate(() => scrollY)
  await page.getByRole('radio', { name: /^Unclear/ }).focus()
  expect(await page.evaluate(() => scrollY)).toBe(place)
  await page.context().close()
})

// Last, since it stops the server.
it('D91: stays below the notice that the boat cannot be reached', async () => {
  const page = await app.open('#/equipment?search=pump')
  await body(page).locator('a').first().waitFor()
  const upcoming = await app.open('#/upcoming?show=unclear')
  await upcoming.locator('main a[href*="#/schedules/"]').nth(30).waitFor()
  await upcoming.setViewportSize({ width: 1280, height: 600 })
  await app.signalk.stop()
  const notice = page.getByText('Not connected to the boat.')
  await notice.waitFor()
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.evaluate(() => window.scrollTo(0, 5000))
  await settles(() => page.evaluate(() => scrollY)).toBeGreaterThan(100)
  // The list takes its new height a moment after the window has.
  await settles(async () => {
    const [n, h] = [(await page.getByRole('status').filter({ has: notice }).boundingBox())!, (await page.locator('[data-list-pane] header').boundingBox())!]
    return h.y - (n.y + n.height)
  }).toBeGreaterThanOrEqual(0)

  await upcoming.getByText('Not connected to the boat.').waitFor()
  await expectBelowHeading(upcoming)
  // Nothing shows in the gap between the two.
  const gap = await upcoming.evaluate(() => {
    const notice = document.querySelector('main [role=status]')!.getBoundingClientRect()
    return [40, 200, 400].every((x) => document.elementFromPoint(notice.left + x, notice.bottom + 8)?.closest('a, li') == null)
  })
  expect(gap).toBe(true)
  await shot(upcoming, 'notice')
  await upcoming.context().close()
  await page.context().close()
})
