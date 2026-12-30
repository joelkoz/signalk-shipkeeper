// The sections of a unit's page, which can be closed, and its retired subcomponents (D118).
// Set SHOTS_DIR to keep pictures.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { equip, meter, openAt } from './boat.js'
import { DETAIL, block, settles, shot } from './helpers.js'
import type { Locator, Page } from './playwright.js'
import { upload } from './records.js'

const SECTIONS = ['Meters', 'Subcomponents', 'Outstanding tasks', 'Upcoming maintenance', 'Service history', 'Incidents', 'Documents', 'Costs']

let app: App
let e: Awaited<ReturnType<typeof equip>>
let genset: string
let cooler: string
const old: string[] = []
beforeAll(async () => {
  app = await startApp()
  const { create, ok, edit, read, day } = app.api
  e = await equip(app.api)
  const at = { locationId: e.locations.engineRoom, systemIds: [e.systems.dc] }
  const part = (displayName: string, parentComponentId: string | null, more: object = {}) => create('shipkeeperComponents', { displayName, parentComponentId, ...at, ...more })
  const retire = async (componentId: string) => ok('retireComponent', { componentId, expectedRevision: (await read('shipkeeperComponents', componentId)).revision })
  genset = await part('Genset', null)
  await meter(app.api, 'Genset hours', 640, { componentId: genset })
  await part('Coolant pump', genset, { serialNumber: 'CP-2' })
  await part('Exhaust elbow', genset)
  old.push(await part('Coolant pump, first', genset, { serialNumber: 'CP-1' }), await part('Exhaust elbow, first', genset))
  // Everything that this one was made of is gone.
  cooler = await part('Oil cooler', null)
  old.push(await part('Cooler core', cooler), await part('Cooler cap', cooler))
  for (const id of old) await retire(id)
  const target = { kind: 'component', id: genset }
  for (const [n, title] of ['Fix the weeping seal', 'Tighten the mounts', 'Clean the sea strainer'].entries()) await create('shipkeeperTasks', { title, target, due: { date: day(n * 5 - 4) } })
  for (let n = 1; n <= 9; n++) await ok('recordService', { title: `Change the oil (${n})`, target, completion: { dateQuality: 'actual', serviceDate: day(-90 * n), cost: '45.00', currency: 'USD' } })
  const manual = await create('shipkeeperDocuments', { title: 'Genset wiring notes', type: 'manual', sourceKind: 'external', locator: 'Binder 3' })
  const task = await create('shipkeeperTasks', { title: 'Check the wiring', target })
  await ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: manual })
  await create('shipkeeperIncidents', { title: 'Stopped under load', targets: [target] })
  await edit('shipkeeperComponents', genset, { notes: 'Runs at 1,800 rpm.' })
})
afterEach(() => app.closePages())
afterAll(() => app?.close())

const fold = (page: Page, title: string) => page.getByRole('button', { name: `${title} section`, exact: true })
const isOpen = (page: Page, title: string) => fold(page, title).getAttribute('aria-expanded')
const heading = (page: Page, title: string) => block(page, title).getByRole('heading', { level: 2 })
const showRetired = (page: Page) => page.getByRole('checkbox', { name: 'Show removed/retired', exact: true })
const parts = (page: Page) => block(page, 'Subcomponents').getByRole('listitem').locator('a > span:first-child').allTextContents()
const openUnit = async (id: string, size: Size | 'narrow' = 'desktop', dark?: boolean) => {
  const page = await openAt(app, `#/equipment/${id}`, size, dark)
  await loaded(page)
  return page
}
/** The whole page from its top, with the focus nowhere. */
const picture = async (page: Page, name: string) => {
  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    scrollTo(0, 0)
  })
  await page.mouse.move(0, 0)
  await shot(page, name, true)
}
/** The room between two things in the heading, and at its end with the border. Both grow with the text. */
const spaces = (page: Page) => block(page, 'Subcomponents').evaluate((section) => {
  const style = getComputedStyle(section.firstElementChild!)
  return { gap: parseFloat(style.columnGap), edge: parseFloat(style.paddingRight) + 1 }
})
/** Its name is the same however much of it is shown. */
const addButton = (page: Page) => block(page, 'Subcomponents').getByRole('link', { name: 'Add component', exact: true })
/** The checkbox follows the count, or goes beneath it where there is no room. Nothing overlaps or is cut off. */
const headed = async (page: Page, room: boolean) => {
  const panel = (await block(page, 'Subcomponents').boundingBox())!
  const [arrow, name, choice, label, add] = await Promise.all([
    fold(page, 'Subcomponents'), heading(page, 'Subcomponents'), showRetired(page), block(page, 'Subcomponents').getByText('Show removed/retired', { exact: true }), addButton(page)
  ].map(async (part) => (await part.boundingBox())!)) as [Box, Box, Box, Box, Box]
  const all = [arrow, name, choice, label, add]
  for (const [i, a] of all.entries()) {
    expect(a.x).toBeGreaterThanOrEqual(panel.x)
    expect(a.x + a.width).toBeLessThanOrEqual(panel.x + panel.width)
    for (const b of all.slice(i + 1)) expect(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1).toBe(true)
  }
  expect(label.height).toBeGreaterThanOrEqual(44)
  const middle = (b: Box) => b.y + b.height / 2
  if (room) {
    expect(choice.x).toBeGreaterThan(name.x + name.width)
    expect(add.x).toBeGreaterThan(label.x + label.width)
    for (const part of [choice, add]) expect(Math.abs(middle(part) - middle(name))).toBeLessThan(4)
  } else {
    expect(choice.y).toBeGreaterThanOrEqual(add.y + add.height - 1)
    // The action is beside the name if there is room, and beneath it if not, as in every section.
    const { gap, edge } = await spaces(page)
    if (name.x - panel.x + name.width + gap + add.width + edge <= panel.width) {
      expect(Math.abs(middle(add) - middle(name))).toBeLessThan(4)
      expect(add.x + add.width).toBeGreaterThan(panel.x + panel.width - edge - 8)
    }
  }
  expect(await addButton(page).innerText()).toBe(room ? 'Add component' : 'Add')
  // The list follows at once.
  expect((await block(page, 'Subcomponents').getByRole('list').boundingBox())!.y - Math.max(label.y + label.height, add.y + add.height)).toBeLessThan(8)
}
type Box = { x: number; y: number; width: number; height: number }
/** Nothing on the page is still loading. */
const loaded = async (page: Page) => {
  await page.locator(DETAIL).getByRole('switch', { name: 'Include subcomponents' }).waitFor()
  await settles(() => page.locator(`${DETAIL} [role=status][aria-label^="Loading"]`).count()).toBe(0)
}

it.each((['narrow', 'phone', 'tablet', 'desktop'] as const).flatMap((size) => [[size, 'Light'], [size, 'Dark']] as const))('D118: starts with every section open, and closes any of them, on a %s in %s', async (size, theme) => {
  const page = await openUnit(genset, size, theme === 'Dark')
  const name = (what: string) => `sections-${what}-${size}-${theme.toLowerCase()}`
  for (const title of SECTIONS) expect(await isOpen(page, title), title).toBe('true')
  expect(await fold(page, 'Details').count()).toBe(0)
  await expectNoSideScroll(page)
  await headed(page, size === 'desktop')
  await picture(page, name('open'))

  for (const title of SECTIONS) {
    const before = await heading(page, title).textContent()
    const box = (await fold(page, title).boundingBox())!
    expect(Math.min(box.width, box.height), title).toBeGreaterThanOrEqual(44)
    await fold(page, title).click()
    expect(await isOpen(page, title), title).toBe('false')
    // What is left is its heading, with the count, and its action.
    expect(await heading(page, title).textContent()).toBe(before)
    expect(await block(page, title).getByRole('list').count(), title).toBe(0)
    expect((await block(page, title).boundingBox())!.height, title).toBeLessThan(100)
  }
  for (const action of ['Add component', 'Add task', 'Add schedule', 'Record past service']) expect(await page.getByRole('link', { name: action, exact: true }).isVisible(), action).toBe(true)
  for (const action of ['Add meter', 'Log incident']) expect(await page.getByRole('button', { name: action, exact: true }).isVisible(), action).toBe(true)
  expect(await page.getByRole('switch', { name: 'Include subcomponents' }).isVisible()).toBe(true)
  expect(await showRetired(page).count()).toBe(0)
  expect(await block(page, 'Details').getByText('Runs at 1,800 rpm.').isVisible()).toBe(true)
  await expectNoSideScroll(page)
  await picture(page, name('closed'))

  for (const title of ['Meters', 'Subcomponents', 'Outstanding tasks', 'Documents', 'Costs']) await fold(page, title).click()
  await block(page, 'Costs').getByText('$405.00').waitFor()
  await picture(page, name('some'))

  // In large text too.
  const fontSize = () => heading(page, 'Costs').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const normal = await fontSize()
  await page.evaluate(() => void (document.documentElement.style.fontSize = '200%'))
  await settles(fontSize).toBe(normal * 2)
  // On a desktop the list beside it takes the room of two in text this large, on every screen with a list.
  // The layout follows the size of the text a frame later, so this waits for it.
  if (size !== 'desktop') await settles(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  for (const title of SECTIONS) {
    const box = (await fold(page, title).boundingBox())!
    expect(Math.min(box.width, box.height), title).toBeGreaterThanOrEqual(44)
    // The button and the heading are beside each other, both within the section.
    const [name, panel] = [(await heading(page, title).boundingBox())!, (await block(page, title).boundingBox())!]
    expect(name.x, title).toBeGreaterThanOrEqual(box.x + box.width)
    expect(name.x + name.width, title).toBeLessThanOrEqual(panel.x + panel.width)
  }
  await headed(page, false)
  await picture(page, name('large'))
})

it('D118: remembers a closed section for every unit, and the heading still leads to its list', async () => {
  const page = await openUnit(genset)
  await fold(page, 'Service history').click()
  await fold(page, 'Costs').click()
  await page.reload()
  await loaded(page)
  for (const title of SECTIONS) expect(await isOpen(page, title), title).toBe(String(!['Service history', 'Costs'].includes(title)))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${e.port}`)
  await page.getByRole('heading', { name: 'Port engine', level: 1 }).waitFor()
  await loaded(page)
  expect(await isOpen(page, 'Costs')).toBe('false')
  await page.goBack()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  expect(await isOpen(page, 'Service history')).toBe('false')
  await block(page, 'Service history').getByRole('link', { name: /Service history/ }).click()
  await settles(() => page.url()).toContain(`#/history?component=${genset}`)

  // The same section on the page of a place is another one.
  await page.evaluate(() => localStorage.setItem('shipkeeper:closed-sections', '["unit/documents"]'))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/systems/${e.systems.dc}`)
  await page.getByRole('heading', { name: 'DC', level: 1 }).waitFor()
  await page.reload()
  await block(page, 'Documents').getByText('None yet.', { exact: false }).waitFor()
  expect(await isOpen(page, 'Documents')).toBe('true')
})

it('D118: closes and opens with the keyboard, and stays where it is', async () => {
  const page = await openUnit(genset)
  const button = fold(page, 'Service history')
  await button.focus()
  // The heading is in the middle of the screen, with more than a screen of page beneath it.
  await button.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const top = async () => Math.round((await button.boundingBox())!.y)
  const [start, scrolled] = [await top(), await page.evaluate(() => scrollY)]
  expect(scrolled).toBeGreaterThan(0)
  const press = async (key: string, expanded: string) => {
    await page.keyboard.press(key)
    await settles(() => isOpen(page, 'Service history')).toBe(expanded)
    expect(await button.evaluate((el) => el === document.activeElement)).toBe(true)
  }
  await press('Enter', 'false')
  // Near the end the page can become too short to stay. The button is then lower, and still in view.
  const closedAt = await top()
  expect(closedAt).toBeGreaterThanOrEqual(start)
  expect(closedAt).toBeLessThan(900 - 44)
  await press('Space', 'true')
  expect(await top()).toBe(closedAt)

  // One with a full screen beneath it does not move at all.
  const meters = fold(page, 'Meters')
  await meters.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const before = (await meters.boundingBox())!.y
  for (const _ of [1, 2]) {
    await meters.click()
    expect((await meters.boundingBox())!.y).toBeCloseTo(before, 0)
  }
})

const goTo = async (page: Page, id: string, name: string) => {
  await page.evaluate((to) => void (location.hash = to), `#/equipment/${id}`)
  await page.getByRole('heading', { name, level: 1 }).waitFor()
  await loaded(page)
}
it('D118: does not jump after Back to a page that has become shorter', async () => {
  const page = await openUnit(genset)
  // The place is noted once the browser has told of it, in the next frame.
  await page.evaluate(() => new Promise<void>((done) => {
    addEventListener('scroll', () => requestAnimationFrame(() => done()), { capture: true, once: true })
    scrollTo(0, document.documentElement.scrollHeight)
  }))
  const left = await page.evaluate(() => scrollY)
  await goTo(page, e.port, 'Port engine')
  await fold(page, 'Service history').click()
  await fold(page, 'Outstanding tasks').click()
  await page.goBack()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  // The place it was left at is not there any more.
  await settles(() => page.evaluate(() => Math.round(scrollY + innerHeight - document.documentElement.scrollHeight))).toBe(0)
  expect(await page.evaluate(() => scrollY)).toBeLessThan(left - 100)
  // With the mouse alone, as the wheel or a key ends the search for that place.
  const button = (await fold(page, 'Service history').boundingBox())!
  await page.mouse.click(button.x + 22, button.y + 22)
  await settles(() => isOpen(page, 'Service history')).toBe('true')
  await page.waitForTimeout(200)
  expect((await fold(page, 'Service history').boundingBox())!.y).toBeCloseTo(button.y, 0)
})

it('D93, D118: Back opens the section of the text that was being read', async () => {
  const text = await upload(app, 'Pump notes', 'pump.md', `See [the genset](#/equipment/${genset}).`, 'manual', 'text/markdown')
  const task = await app.api.create('shipkeeperTasks', { title: 'Look at the pump', target: { kind: 'component', id: e.starboard } })
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: text })
  const page = await openUnit(e.starboard)
  await page.getByRole('button', { name: 'View Note: Pump notes' }).click()
  await page.getByRole('dialog', { name: 'Pump notes' }).getByRole('link', { name: 'the genset' }).click()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  await fold(page, 'Documents').click()
  await page.goBack()
  await page.getByRole('dialog', { name: 'Pump notes' }).getByRole('link', { name: 'the genset' }).waitFor()
  await page.keyboard.press('Escape')
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  expect(await isOpen(page, 'Documents')).toBe('true')
  await settles(() => page.getByRole('button', { name: 'View Note: Pump notes' }).evaluate((el) => el === document.activeElement)).toBe(true)
})

it.each(['blocked', 'nonsense'])('D118: works when the storage is %s', async (how) => {
  const page = await openUnit(genset)
  await page.context().addInitScript((blocked) => {
    if (!blocked) return localStorage.setItem('shipkeeper:closed-sections', '{"unit/costs":[')
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('Blocked', 'SecurityError') } })
  }, how === 'blocked')
  await page.reload()
  await loaded(page)
  for (const title of SECTIONS) expect(await isOpen(page, title), title).toBe('true')
  await fold(page, 'Costs').click()
  expect(await isOpen(page, 'Costs')).toBe('false')
  await fold(page, 'Costs').click()
  await block(page, 'Costs').getByText('$405.00').waitFor()
})

it('D118: shows in a closed section that it could not be loaded, and loads it again', async () => {
  const page = await openUnit(genset)
  for (const title of SECTIONS) await fold(page, title).click()
  const REFUSED = ['**/history?*', '**/tasks/outstanding*', '**/upcoming*', '**/documents/related*', '**/resources/shipkeeperIncidents*', '**/resources/shipkeeperMeters*']
  let failing = true
  let refused = new Set<string>()
  for (const path of REFUSED) await page.route(path, (route) => (failing ? (refused.add(path), route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } })) : route.continue()))
  await page.reload()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  for (const [title, what] of [
    ['Meters', 'its meters'], ['Outstanding tasks', 'tasks'], ['Upcoming maintenance', 'upcoming maintenance'],
    ['Service history', 'service history'], ['Incidents', 'the incidents'], ['Documents', 'documents'], ['Costs', 'costs']
  ] as const) {
    await block(page, title).getByRole('alert').getByText(`Could not load ${what}`, { exact: true }).waitFor()
    expect(await isOpen(page, title), title).toBe('false')
  }
  expect([...refused].sort()).toEqual([...REFUSED].sort())
  await picture(page, 'sections-failed-desktop')
  failing = false
  await block(page, 'Costs').getByRole('button', { name: 'Try again' }).click()
  await settles(() => heading(page, 'Service history').textContent()).toBe('Service history9')
  expect(await block(page, 'Costs').getByRole('alert').count()).toBe(0)
  expect(await isOpen(page, 'Costs')).toBe('false')
})

it('D118: an action works in a closed section, and one that failed can still be seen', async () => {
  const page = await openUnit(genset)
  await page.route('**/records/meters/*/remove', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
  await page.getByRole('button', { name: 'Actions for Genset hours' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  await page.getByRole('button', { name: 'Delete meter' }).click()
  const failure = block(page, 'Meters').getByRole('alert').getByText('Refused for this test.')
  await failure.waitFor()
  await fold(page, 'Meters').click()
  expect(await failure.isVisible()).toBe(true)
  expect(await page.getByRole('button', { name: 'Actions for Genset hours' }).count()).toBe(0)
  // Near the foot of the screen, where showing the failure anew would scroll to it.
  await page.setViewportSize({ width: 1440, height: 360 })
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(200)
  const top = async () => Math.round((await fold(page, 'Meters').boundingBox())!.y)
  const before = await top()
  await page.evaluate(() => {
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (how) {
      document.body.dataset.scrolled = 'yes'
      scroll.call(this, how)
    }
  })
  for (const expanded of ['true', 'false']) {
    // Not click(), which scrolls by itself.
    const button = (await fold(page, 'Meters').boundingBox())!
    await page.mouse.click(button.x + 22, button.y + 22)
    expect(await isOpen(page, 'Meters')).toBe(expanded)
    await page.waitForTimeout(100)
    expect(await top()).toBe(before)
    expect(await failure.count()).toBe(1)
    expect(await page.evaluate(() => document.body.dataset.scrolled)).toBeUndefined()
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.getByRole('button', { name: 'Add meter' }).click()
  await page.getByRole('dialog', { name: 'Add a meter to Genset' }).getByRole('button', { name: 'Cancel' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  await fold(page, 'Incidents').click()
  await page.getByRole('button', { name: 'Log incident' }).click()
  await page.getByRole('dialog', { name: 'Log incident' }).getByRole('button', { name: 'Cancel' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  for (const title of ['Meters', 'Incidents']) expect(await isOpen(page, title), title).toBe('false')
})

it.each(['phone', 'tablet', 'desktop'] as Size[])('D118: lists retired subcomponents only when asked, and counts what it lists, on a %s', async (size) => {
  const page = await openUnit(genset, size)
  expect(await showRetired(page).isChecked()).toBe(false)
  expect(await parts(page)).toEqual(['Coolant pump', 'Exhaust elbow'])
  expect(await heading(page, 'Subcomponents').textContent()).toBe('Subcomponents2')
  await showRetired(page).scrollIntoViewIfNeeded()
  await shot(page, `parts-off-${size}`)
  const before = (await showRetired(page).boundingBox())!.y
  await showRetired(page).check()
  await settles(() => parts(page)).toEqual(['Coolant pump', 'Coolant pump, first', 'Exhaust elbow', 'Exhaust elbow, first'])
  expect(await heading(page, 'Subcomponents').textContent()).toBe('Subcomponents4')
  expect(await block(page, 'Subcomponents').getByText('Retired', { exact: true }).count()).toBe(2)
  expect((await showRetired(page).boundingBox())!.y).toBeCloseTo(before, 0)
  await expectNoSideScroll(page)
  // The tick fades in.
  await settles(() => showRetired(page).evaluate((el) => getComputedStyle(el.parentElement!.querySelector('svg')!).opacity)).toBe('1')
  await shot(page, `parts-on-${size}`)

  // Back from one of them, for a look at the next.
  await block(page, 'Subcomponents').getByRole('link', { name: /^Coolant pump, first/ }).click()
  await page.getByRole('heading', { name: 'Coolant pump, first', level: 1 }).waitFor()
  await page.goBack()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  expect(await showRetired(page).isChecked()).toBe(true)
  // With either of the two choices, the other stays.
  await page.getByRole('switch', { name: 'Include subcomponents' }).click()
  await settles(() => page.url()).toContain('exact=true')
  expect(await showRetired(page).isChecked()).toBe(true)

  // Another unit starts without them, and so does this one when it is opened again.
  await block(page, 'Subcomponents').getByRole('link', { name: /^Exhaust elbow, first/ }).click()
  await page.getByRole('heading', { name: 'Exhaust elbow, first', level: 1 }).waitFor()
  await block(page, 'Details').getByRole('link', { name: 'Genset', exact: true }).click()
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  expect(await showRetired(page).isChecked()).toBe(false)
  expect(await parts(page)).toHaveLength(2)
})

/** Every device has a font of its own, and some are a fifth wider than others. */
const FONTS = [
  ['the font of the system', ''],
  ['a wide font', '* { font-family: Verdana, "DejaVu Sans", sans-serif !important }'],
  ['a very wide font', '* { font-family: Verdana, "DejaVu Sans", sans-serif !important; letter-spacing: 0.5px !important }'],
  ['larger text', 'html { font-size: 125% }']
] as const
/** What the heading needs for one line, by its own text. The page is wide enough for that. */
const needed = async (page: Page) => {
  let need = 0
  // A font that was just chosen can be a frame or two late.
  await settles(async () => {
    const before = need
    await page.waitForTimeout(100)
    need = await measured(page)
    return need === before
  }).toBe(true)
  return need
}
const measured = (page: Page) => block(page, 'Subcomponents').evaluate((section) => {
  const [head, whole, box] = [section.firstElementChild!, section.querySelector('a[aria-label="Add component"]')!, section.querySelector('input[type=checkbox]')]
  const style = getComputedStyle(head)
  const last = box ? box.closest('[class*=option]')! : section.querySelector('h2')!
  if ((whole as HTMLElement).innerText === 'Add' || Math.abs(whole.getBoundingClientRect().top - last.getBoundingClientRect().top) > 20) throw new Error('This is not one line')
  return last.getBoundingClientRect().right - section.getBoundingClientRect().left + parseFloat(style.columnGap) + whole.getBoundingClientRect().width + parseFloat(style.paddingRight) + 1
})
/** Goes through some widths of the window, and then those of the section around what one line needs, down to a part of a pixel. */
async function throughWidths(page: Page, need: number, check: (oneLine: boolean) => Promise<unknown>) {
  const section = block(page, 'Subcomponents')
  // Repeated until it holds, as the layout follows a new width in a few steps.
  const holds = async () => {
    await settles(() => section.boundingBox().then((box) => check(box!.width >= need)).then(() => 'yes', (error: Error) => error.message)).toBe('yes')
  }
  for (const width of [1920, 1440, 1340, 1300, 1280, 1270, 1200, 1024, 820, 680, 600, 440, 430, 420, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await holds()
  }
  await page.setViewportSize({ width: 1920, height: 900 })
  for (const by of [12, 2, 0.25, -0.25, -2, -12, 0.25]) {
    await section.evaluate((el, width) => void (el.style.width = `${width}px`), need + by)
    await holds()
  }
  await section.evaluate((el) => void (el.style.width = ''))
}

it.each(FONTS)('D118: has the heading of the subcomponents on one line where all of it fits, in %s', async (_, css) => {
  const page = await openUnit(genset)
  await page.setViewportSize({ width: 1920, height: 900 })
  if (css) await page.addStyleTag({ content: css })
  const need = await needed(page)
  await throughWidths(page, need, async (oneLine) => {
    await headed(page, oneLine)
    await expectNoSideScroll(page)
  })
  // The text stays when the section is closed, though there is room for more of it then.
  await page.setViewportSize({ width: 440, height: 900 })
  await settles(() => addButton(page).innerText()).toBe('Add')
  await fold(page, 'Subcomponents').click()
  expect(await showRetired(page).count()).toBe(0)
  expect(await addButton(page).innerText()).toBe('Add')
})

it.each(FONTS)('D118: shortens the button of the subcomponents only where the whole text does not fit, in %s', async (_, css) => {
  // No checkbox takes room here.
  const page = await openUnit(e.port)
  expect(await showRetired(page).count()).toBe(0)
  await page.setViewportSize({ width: 1920, height: 900 })
  if (css) await page.addStyleTag({ content: css })
  const need = await needed(page)
  await throughWidths(page, need, async (oneLine) => {
    const [panel, name, add] = (await Promise.all([block(page, 'Subcomponents'), heading(page, 'Subcomponents'), addButton(page)].map((part) => part.boundingBox()))) as [Box, Box, Box]
    expect(await addButton(page).innerText()).toBe(oneLine ? 'Add component' : 'Add')
    expect(add.x + add.width).toBeLessThanOrEqual(panel.x + panel.width)
    // Beside the name, unless even the short text has no room there.
    const beside = Math.abs(name.y + name.height / 2 - add.y - add.height / 2) < 4 && add.x >= name.x + name.width
    const { gap, edge } = await spaces(page)
    const fits = name.x - panel.x + name.width + gap + add.width + edge <= panel.width
    expect(beside || (!fits && add.y >= name.y + name.height)).toBe(true)
    await expectNoSideScroll(page)
  })
})

it('D118: follows a change of the size of the text, and never moves the page by measuring', async () => {
  const page = await openUnit(genset)
  await page.setViewportSize({ width: 1920, height: 900 })
  const section = block(page, 'Subcomponents')
  const need = await needed(page)
  await section.evaluate((el, width) => void (el.style.width = `${width}px`), need + 6)
  await settles(() => addButton(page).innerText()).toBe('Add component')
  await page.evaluate(() => void (document.documentElement.style.fontSize = '110%'))
  await settles(() => addButton(page).innerText()).toBe('Add')

  // At the end of the page, where a heading that is lower for a moment would pull it down.
  for (const [window, widths] of [[1920, [need + 5, need + 4, need + 3]], [390, [357, 356, 355]]] as const) {
    await page.setViewportSize({ width: window, height: 700 })
    await section.evaluate((el, width) => void (el.style.width = `${width}px`), widths[0] + 1)
    const end = () => page.evaluate(() => (scrollTo(0, document.documentElement.scrollHeight), scrollY))
    // Until the page has followed the width of the window.
    let place = -1
    await settles(async () => {
      const before = place
      await page.waitForTimeout(150)
      return (place = await end()) === before
    }).toBe(true)
    expect(place).toBeGreaterThan(100)
    for (const width of widths) {
      await section.evaluate((el, width) => void (el.style.width = `${width}px`), width)
      await page.waitForTimeout(100)
      expect(await page.evaluate(() => scrollY)).toBe(place)
    }
  }
  await page.setViewportSize({ width: 1920, height: 900 })
  await section.evaluate((el, width) => void (el.style.width = `${width}px`), need + 6)
  await page.evaluate(() => void (document.documentElement.style.fontSize = ''))
  await settles(() => addButton(page).innerText()).toBe('Add component')
})

it('D118: starts without them for a unit chosen in the tree', async () => {
  const page = await openUnit(genset)
  await showRetired(page).check()
  await settles(() => heading(page, 'Subcomponents').textContent()).toBe('Subcomponents4')
  await page.getByRole('list', { name: 'Equipment', exact: true }).getByRole('link', { name: /^Oil cooler/ }).click()
  await page.getByRole('heading', { name: 'Oil cooler', level: 1 }).waitFor()
  expect(page.url()).not.toContain('retiredParts')
  expect(await showRetired(page).isChecked()).toBe(false)
})

it('D118: says that subcomponents are hidden when all of them are retired, also for a retired unit', async () => {
  const page = await openUnit(cooler, 'phone')
  await block(page, 'Subcomponents').getByText('2 retired subcomponents are hidden.').waitFor()
  expect(await heading(page, 'Subcomponents').textContent()).toBe('Subcomponents0')
  await shot(page, 'parts-all-retired-phone')
  await showRetired(page).check()
  await settles(() => parts(page)).toEqual(['Cooler cap', 'Cooler core'])
  expect(await page.getByText('are hidden').count()).toBe(0)

  // One that is retired together with its only part.
  const { create, ok } = app.api
  const at = { locationId: e.locations.salon, systemIds: [e.systems.ac] }
  const fan = await create('shipkeeperComponents', { displayName: 'Cabin fan', ...at })
  const motor = await create('shipkeeperComponents', { displayName: 'Fan motor', parentComponentId: fan, ...at })
  for (const componentId of [motor, fan]) await ok('retireComponent', { componentId, expectedRevision: 1 })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${fan}`)
  await block(page, 'Subcomponents').getByText('1 retired subcomponent is hidden.').waitFor()
  await showRetired(page).check()
  await settles(() => parts(page)).toEqual(['Fan motor'])

  // No choice where there is nothing to choose.
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${motor}`)
  await block(page, 'Subcomponents').getByText('No subcomponents recorded.').waitFor()
  expect(await showRetired(page).count()).toBe(0)
})

it('D118: works for an account that can only read', async () => {
  const page = await app.open(`#/equipment/${genset}`, { as: 'reader', size: 'phone' })
  await page.getByRole('heading', { name: 'Genset', level: 1 }).waitFor()
  await loaded(page)
  await showRetired(page).check()
  await settles(() => heading(page, 'Subcomponents').textContent()).toBe('Subcomponents4')
  // Without an action beside it, the checkbox follows the count wherever it fits.
  await page.setViewportSize({ width: 540, height: 844 })
  const middle = async (part: Locator) => {
    const { y, height } = (await part.boundingBox())!
    return y + height / 2
  }
  expect(Math.abs((await middle(showRetired(page))) - (await middle(heading(page, 'Subcomponents'))))).toBeLessThan(4)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const title of SECTIONS) await fold(page, title).click()
  for (const title of SECTIONS) expect(await isOpen(page, title), title).toBe('false')
  for (const action of ['Add component', 'Add task', 'Add schedule', 'Record past service']) expect(await page.getByRole('link', { name: action }).count(), action).toBe(0)
  await expectNoSideScroll(page)
  await picture(page, 'sections-reader-phone')
})
