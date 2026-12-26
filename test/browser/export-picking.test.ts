// The check boxes of the history show only while services are picked for an export (D99).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, csv, downloaded, picks, startPicking } from './records.js'
import { at, listed, openList, row, rows, toEnd } from './scrolling.js'

const SINGLE = 120
let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { day } = app.api
  ids.job = await record('Yearly service', { serviceDate: day(-1), dateQuality: 'actual', cost: '120', currency: 'USD' })
  ids.step = await record('Yearly impeller', { serviceDate: day(-1), dateQuality: 'actual' }, ids.job)
  // Titles of every length, so that some take another line beside a box.
  await Promise.all(Array.from({ length: SINGLE }, (_, i) =>
    record(`Older ${String(i).padStart(3, '0')} ${'checked and greased '.repeat(6).slice(0, 5 + ((i * 7) % 90)).trim()}`, { serviceDate: day(-10 - i), dateQuality: 'actual' })))
})
afterAll(() => app?.close())

const COUNT = SINGLE + 2
const record = async (title: string, completion: object, parentTaskId?: string) =>
  (await app.api.ok('recordService', { title, target: { kind: 'vessel' }, completion, ...(parentTaskId ? { parentTaskId } : {}) })).task.id as string
/** The list with its one job open, so that its step is there to tick. */
async function open(size: Size, path = '#/history') {
  const page = await openList(app, size, path)
  if (!path.includes('view=flat')) await page.getByRole('button', { name: 'Steps of Yearly service' }).click()
  return page
}
const boxes = (page: Page) => page.locator('[data-list-body]').getByRole('checkbox')
const press = (page: Page, name: string) => picks(page).getByRole('button', { name, exact: true }).click()
const selected = (page: Page, count: number) => picks(page).getByText(`${count} selected`, { exact: true }).waitFor()
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export service history' })
const question = (page: Page) => page.getByRole('dialog', { name: 'Stop selecting?' })
const focus = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent)
const tick = async (page: Page, count: number) => {
  for (let i = 0; i < count; i++) await rows(page).nth(i).getByRole('checkbox').check()
  await selected(page, count)
}
/** Where the title of an entry starts, from the edge of the list. */
const inset = (page: Page, id: string) => row(page, id).evaluate((e) => {
  const title = document.createRange()
  title.selectNodeContents(e.querySelector('a > span')!)
  return Math.round(title.getBoundingClientRect().left - e.getBoundingClientRect().left)
})

it.each(ALL.flatMap((size) => (['Hierarchy', 'Flat'] as const).map((view) => [size, view] as const)))('D99: shows boxes only while picking, on a %s in %s', async (size, view) => {
  const page = await open(size, view === 'Flat' ? '#/history?view=flat' : '#/history')
  expect(await boxes(page).count()).toBe(0)
  expect(await page.getByText(/^Select all/).count()).toBe(0)
  expect(await picks(page).count()).toBe(0)
  // The rows start where the rest of the list does.
  expect(await inset(page, ids.job!)).toBe(16)
  await shot(page, `picking-before-${size}-${view}`)

  await startPicking(page)
  expect(await dialog(page).count()).toBe(0)
  expect(await boxes(page).count()).toBe(51)
  await selected(page, 0)
  await picks(page).getByText('Tick what to export.').waitFor()
  expect(await inset(page, ids.job!)).toBe(48)
  await settles(() => focus(page)).toBe('Selected services')
  await page.getByRole('status').filter({ hasText: 'Each service has a check box now.' }).waitFor({ state: 'attached' })
  // The list is there to tick, with no scrolling first.
  await settles(async () => (await rows(page).nth(1).boundingBox())!.y + 60).toBeLessThan(page.viewportSize()!.height * (size === 'phone' ? 0.6 : 1))
  if (size === 'phone') expect((await picks(page).boundingBox())!.y).toBeGreaterThanOrEqual(0)
  for (const name of ['Export selected', 'Review', 'Clear']) {
    const button = picks(page).getByRole('button', { name })
    expect(await button.getAttribute('aria-disabled')).toBe('true')
    expect(await button.evaluate((e) => document.getElementById(e.getAttribute('aria-describedby')!)?.textContent)).toBe('Tick what to export.')
  }
  for (const control of [...(await picks(page).getByRole('button').all()), page.locator('label', { hasText: 'Select all' }), row(page, ids.step!).locator('label')]) {
    const { width, height } = (await control.boundingBox())!
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.5)
  }
  await expectNoSideScroll(page)
  await shot(page, `picking-none-${size}-${view}`)

  // Ticking moves nothing.
  const top = await at(page, ids.step!)
  await tick(page, 2)
  expect(await at(page, ids.step!)).toBe(top)
  expect(await picks(page).getByRole('button', { name: 'Export selected' }).getAttribute('aria-disabled')).toBeNull()
  await shot(page, `picking-two-${size}-${view}`)

  await press(page, 'Cancel')
  await settles(() => picks(page).count()).toBe(0)
  expect(await boxes(page).count()).toBe(0)
  expect(await inset(page, ids.job!)).toBe(16)
  await settles(() => focus(page)).toBe('Export')
  await page.getByRole('status').filter({ hasText: 'The check boxes are hidden.' }).waitFor({ state: 'attached' })
  // Nothing is left behind.
  await startPicking(page)
  await selected(page, 0)
  expect(await page.getByRole('checkbox', { checked: true }).count()).toBe(0)
  await page.context().close()
})

it.each(ALL)('D99, D94: keeps the place in a long list when the boxes come and go, on a %s', async (size) => {
  const page = await open(size)
  await toEnd(page, COUNT)
  const id = (await listed(page))[90]!
  const middle = () => row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const near = () => settles(async () => Math.abs((await at(page, id)) - top)).toBeLessThan(size === 'phone' ? 60 : 40)
  let top = 0
  if (size === 'phone') {
    // Export is at the top of the page there.
    await startPicking(page)
    await middle()
    top = await at(page, id)
  } else {
    await middle()
    top = await at(page, id)
    const height = (await rows(page).evaluateAll((all) => all.reduce((sum, e) => sum + e.getBoundingClientRect().height, 0)))
    await startPicking(page)
    // Titles did wrap.
    expect(await rows(page).evaluateAll((all) => all.reduce((sum, e) => sum + e.getBoundingClientRect().height, 0))).toBeGreaterThan(height)
    await near()
  }
  await row(page, id).getByRole('checkbox').check()
  await near()
  await press(page, 'Cancel')
  await settles(() => boxes(page).count()).toBe(0)
  await near()

  // A reload ends picking, and still returns to the place.
  await startPicking(page)
  await middle()
  top = await at(page, id)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await page.reload()
  await settles(() => rows(page).count()).toBeGreaterThan(90)
  expect(await boxes(page).count()).toBe(0)
  await near()
  await page.waitForTimeout(300)
  await near()
  await page.context().close()
})

it('D99: keeps the bar to two lines in the narrowest list, beside a record on a tablet', async () => {
  const page = await app.open('#/history', { size: 'tablet' })
  await startPicking(page)
  expect((await page.locator('[data-list-pane]').boundingBox())!.width).toBeLessThan(330)
  await page.locator('label', { hasText: 'Select all' }).click()
  await selected(page, COUNT)
  expect((await picks(page).boundingBox())!.height).toBeLessThan(125)
  await shot(page, 'picking-narrow')
  await page.context().close()
})

it('D99: asks before it clears more than a few ticks, and not once they are exported', async () => {
  const page = await open('desktop')
  await startPicking(page)
  await tick(page, 4)
  await press(page, 'Cancel')
  await question(page).getByText('This clears the 4 services you selected.').waitFor()
  await shot(page, 'picking-question')
  await question(page).getByRole('button', { name: 'Keep selecting' }).click()
  await selected(page, 4)

  // A canceled and a failed export keep everything.
  await press(page, 'Export selected')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await selected(page, 4)
  await press(page, 'Export selected')
  await dialog(page).getByRole('status').filter({ hasText: '4 services' }).waitFor()
  await page.route('**/history/export', (route) => route.abort('connectionreset'))
  await dialog(page).getByRole('button', { name: 'Download CSV' }).click()
  await dialog(page).getByText('Not downloaded').waitFor()
  await page.unroute('**/history/export')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await selected(page, 4)
  await picks(page).getByRole('button', { name: 'Cancel' }).waitFor()

  // So does one that worked, for another format. Then there is nothing to lose.
  await press(page, 'Export selected')
  const { content } = await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  expect(csv(content)).toHaveLength(4)
  await selected(page, 4)
  await picks(page).getByRole('button', { name: 'Done' }).waitFor()
  await shot(page, 'picking-exported')
  await rows(page).nth(4).getByRole('checkbox').check()
  await press(page, 'Cancel')
  await question(page).getByRole('button', { name: 'Stop selecting' }).click()
  await settles(() => picks(page).count()).toBe(0)
  await settles(() => focus(page)).toBe('Export')

  await startPicking(page)
  await tick(page, 4)
  await press(page, 'Export selected')
  await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  await press(page, 'Done')
  await settles(() => picks(page).count()).toBe(0)
  expect(await question(page).count()).toBe(0)
  await page.context().close()
})

it.each(['desktop', 'phone'] as const)('D99, D78: goes on picking through filters, a failure, another view, a service and another screen, on a %s', async (size) => {
  const page = await open(size)
  await startPicking(page)
  await tick(page, 2)
  await page.getByRole('searchbox').fill('nothing is called this')
  await page.getByText('No services match these filters').waitFor()
  await selected(page, 2)
  await shot(page, `picking-empty-${size}`)
  await page.route('**/signalk-shipkeeper/history?*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Not now.' } }))
  await page.getByRole('searchbox').fill('older')
  await page.getByText('Not now.').waitFor()
  await selected(page, 2)
  await page.unroute('**/signalk-shipkeeper/history?*')
  await page.getByRole('searchbox').fill('yearly')
  await settles(() => listed(page)).toEqual([ids.job, ids.step])
  await page.getByRole('radiogroup', { name: 'View' }).getByText('Flat', { exact: true }).click()
  await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
  await settles(() => listed(page)).toEqual([ids.step, ids.job])
  await row(page, ids.step!).getByRole('link').click()
  await page.getByRole('heading', { level: 1, name: 'Yearly impeller' }).waitFor()
  if (size === 'phone') await page.goBack()
  await selected(page, 2)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks' }).click()
  await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()
  await page.goBack()
  await selected(page, 2)
  expect(await row(page, ids.job!).getByRole('checkbox').isChecked()).toBe(true)
  // Coming back is not starting, so the focus is left alone.
  expect(await focus(page)).not.toBe('Selected services')
  await page.reload()
  await rows(page).first().waitFor()
  expect(await picks(page).count()).toBe(0)
  expect(await boxes(page).count()).toBe(0)
  await page.context().close()
})

it('D99, D77: keeps what was left out before picking, for that export only', async () => {
  const page = await open('desktop')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).getByRole('status').filter({ hasText: /services/ }).waitFor()
  await shot(page, 'picking-dialog')
  await dialog(page).getByLabel('Costs', { exact: true }).uncheck()
  await dialog(page).getByRole('button', { name: /^Select services in the list/ }).click()
  await tick(page, 1)
  // Closing the dialog without changing anything loses nothing, so it does not ask.
  await press(page, 'Export selected')
  expect(await dialog(page).getByLabel('Costs', { exact: true }).isChecked()).toBe(false)
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await settles(() => dialog(page).count()).toBe(0)
  await press(page, 'Export selected')
  const { content } = await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  expect(csv(content).map((r) => r['Service ID'])).toEqual([ids.job])
  expect(content.toString()).not.toContain('120.00')
  await press(page, 'Export selected')
  expect(await dialog(page).getByLabel('Costs', { exact: true }).isChecked()).toBe(true)
  await page.context().close()
})

it('D99: picks and exports with the keyboard alone', async () => {
  const page = await open('desktop')
  await page.getByRole('button', { name: 'Export', exact: true }).focus()
  await page.keyboard.press('Enter')
  // The dialog takes the focus shortly after it opens, and would take it back from the choices.
  await settles(() => dialog(page).evaluate((e) => e.contains(document.activeElement))).toBe(true)
  await dialog(page).getByRole('radio', { name: /^Entire history/ }).focus()
  // The arrow keys go through the choices without leaving the dialog.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await dialog(page).waitFor()
  await page.keyboard.press('Tab')
  expect(await focus(page)).toMatch(/^Select services in the list/)
  await page.keyboard.press('Enter')
  await settles(() => focus(page)).toBe('Selected services')
  const stops: unknown[] = []
  for (let i = 0; i < 8 && !String(stops.at(-1)).startsWith('Select Yearly service'); i++) {
    await page.keyboard.press('Tab')
    stops.push(await focus(page))
  }
  expect(stops.slice(0, 4)).toEqual(['Cancel', 'Export selected', 'Review', 'Clear'])
  expect(stops.at(-1)).toMatch(/^Select Yearly service/)
  await page.keyboard.press('Space')
  await selected(page, 1)
  // Clear leaves the focus on itself, though it has nothing more to do.
  await picks(page).getByRole('button', { name: 'Clear' }).focus()
  await page.keyboard.press('Enter')
  await selected(page, 0)
  expect(await focus(page)).toBe('Clear')
  await page.keyboard.press('Enter')
  await selected(page, 0)
  await page.context().close()
})

it('D99: goes to the list when the window has narrowed to a service meanwhile', async () => {
  const page = await app.open(`#/history/${ids.job}`)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await settles(() => page.locator('[data-list-pane]').count()).toBe(0)
  await dialog(page).getByRole('button', { name: /^Select services in the list/ }).click()
  await selected(page, 0)
  await settles(() => focus(page)).toBe('Selected services')
  await settles(async () => (await rows(page).first().boundingBox())!.y).toBeLessThan(500)
  await page.goBack()
  await page.getByRole('heading', { level: 1, name: 'Yearly service' }).waitFor()
  await page.context().close()
})

it('D99: gives the focus back when the dialogs fade, too', async () => {
  const page = await open('desktop')
  // The other tests ask for reduced motion, which hides what happens while a dialog fades.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  /** Once everything has faded. */
  const settled = async () => (await page.waitForTimeout(700), focus(page))
  await startPicking(page)
  expect(await settled()).toBe('Selected services')
  await tick(page, 4)
  await press(page, 'Export selected')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect(await settled()).toBe('Export selected')
  await press(page, 'Review')
  await page.getByRole('dialog', { name: 'Selected services' }).getByRole('button', { name: 'Done' }).click()
  expect(await settled()).toBe('Review')
  await press(page, 'Cancel')
  await question(page).getByRole('button', { name: 'Stop selecting' }).click()
  expect(await settled()).toBe('Export')
  await page.context().close()
})

it('D99: says that everything is included again after a file that left something out', async () => {
  const page = await open('desktop')
  await startPicking(page)
  await tick(page, 5)
  await press(page, 'Export selected')
  const again = dialog(page).getByText(/^Everything is included again/)
  await dialog(page).getByLabel('Costs', { exact: true }).uncheck()
  expect(await again.count()).toBe(0)
  await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  await press(page, 'Export selected')
  await again.waitFor()
  await shot(page, 'picking-again')
  expect(await dialog(page).getByLabel('Costs', { exact: true }).isChecked()).toBe(true)
  await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  await press(page, 'Export selected')
  await dialog(page).getByRole('status').filter({ hasText: '5 services' }).waitFor()
  expect(await again.count()).toBe(0)
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()

  // What is left of an exported selection is exported too.
  await rows(page).nth(4).getByRole('checkbox').uncheck()
  await selected(page, 4)
  await press(page, 'Done')
  await settles(() => picks(page).count()).toBe(0)
  // So is everything, once the entire history was exported.
  await startPicking(page)
  await tick(page, 4)
  await press(page, 'Export selected')
  await dialog(page).getByLabel(/^Entire history/).check()
  await dialog(page).getByRole('status').filter({ hasText: `${COUNT} services` }).waitFor()
  await downloaded(page, () => dialog(page).getByRole('button', { name: 'Download CSV' }).click())
  await picks(page).getByRole('button', { name: 'Done' }).waitFor()
  await page.context().close()
})

it('D99: calls off a Select all that is still loading when the ticks are cleared', async () => {
  const page = await open('desktop')
  await startPicking(page)
  await tick(page, 1)
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route('**/signalk-shipkeeper/history?*', async (route) => (await held, route.continue()))
  await page.locator('label', { hasText: 'Select all' }).click()
  await page.getByText('Loading the rest to select them…').waitFor()
  await press(page, 'Clear')
  await selected(page, 0)
  answer()
  await settles(() => rows(page).count()).toBe(COUNT)
  await page.waitForTimeout(300)
  await selected(page, 0)
  await page.context().close()
})

/** The buttons of the bar in ems of a wide font. Those of phones and Macs are narrower. */
const WIDE = 13.5
it.each([
  ['phone', 390, 100, false], ['small phone', 320, 100, false], ['phone with large text', 390, 200, false],
  ['small phone with wide letters', 320, 100, true], ['phone with large and wide letters', 390, 200, true]
] as const)('D99: keeps what has the focus out from under the bar, and the bar small, on a %s', async (name, width, text, wide) => {
  const page = await open('phone')
  await page.setViewportSize({ width, height: 700 })
  await page.evaluate((text) => void (document.documentElement.style.fontSize = `${text}%`), text)
  // The system font of each kind of device has its own width. These are about the widest.
  if (wide) await page.addStyleTag({ content: '* { font-family: Verdana, "DejaVu Sans", sans-serif !important }' })
  await startPicking(page)
  await rows(page).nth(16).getByRole('link').focus()
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Shift+Tab')
    const seen = await page.evaluate(() => {
      const focused = document.activeElement!
      const r = focused.getBoundingClientRect()
      // An entry in large text can be higher than the screen, so part of it is enough there.
      return Array.from({ length: 9 }, (_, i) => document.elementFromPoint(r.left + r.width / 2, r.top + 2 + ((r.height - 4) * i) / 8))
        .some((e) => e && (focused.contains(e) || e.closest('label')?.contains(focused)))
    })
    expect(seen, `${await focus(page)}`).toBe(true)
  }
  const { y, height } = (await picks(page).boundingBox())!
  // Two lines where the text has its usual size, or three on the smallest screen with a wide font.
  // Measured, because the font of the computer that runs this can be a wide one.
  const ems = await picks(page).evaluate((bar) => {
    const context = document.createElement('canvas').getContext('2d')!
    context.font = `100px ${getComputedStyle(bar).fontFamily}`
    return context.measureText('Export selected Review Clear').width / 100
  })
  if (wide) expect(ems).toBeGreaterThan(WIDE)
  // Otherwise it scrolls away and leaves the room to the list.
  if (text === 100) expect(height).toBeLessThan(width === 320 && ems > WIDE ? 700 / 3 : 125)
  else expect(y + height).toBeLessThan(0)
  await expectNoSideScroll(page)
  // Nor is anything cut off instead, or lower than the buttons beside the search.
  const view = page.getByRole('radiogroup', { name: 'View' })
  const [box, flat] = [(await view.boundingBox())!, (await view.locator('label', { hasText: 'Flat' }).boundingBox())!]
  expect(flat.x + flat.width).toBeLessThanOrEqual(box.x + box.width + 1)
  expect(flat.y + flat.height).toBeLessThanOrEqual(box.y + box.height + 1)
  const high = async (name: RegExp) => (await page.getByRole('button', { name }).first().boundingBox())!.height
  expect(await high(/^Export$/)).toBeGreaterThanOrEqual(await high(/^Filters/))
  await shot(page, `picking-focus-${name}`)
  await view.locator('label', { hasText: 'Flat' }).click()
  await settles(() => view.getByRole('radio', { name: 'Flat' }).isChecked()).toBe(true)
  await page.context().close()
})

it('D99: does not start picking when entries keep the page', async () => {
  const page = await app.open('#/history')
  await page.getByRole('link', { name: 'Record past service' }).click()
  await page.getByLabel('Service notes').fill('Half entered')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await dialog(page).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await settles(() => page.locator('[data-list-pane]').count()).toBe(0)
  page.once('dialog', (d) => void d.dismiss())
  await dialog(page).getByRole('button', { name: /^Select services in the list/ }).click()
  await settles(() => dialog(page).count()).toBe(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await rows(page).first().waitFor()
  expect(await picks(page).count()).toBe(0)
  await page.context().close()
})
