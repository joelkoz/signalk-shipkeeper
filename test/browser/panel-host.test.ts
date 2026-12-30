// The panel as a guest of any chart plotter: its theme, its sandbox, and what a lesser one lacks (D126).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, startApp } from './app.js'
import { changeAccount, contrast, settles, shot } from './helpers.js'
import { LEAST, openPlotter } from './plotter.js'
import type { Page } from './playwright.js'
import { pdf, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
const critical = (title: string) => app.api.create('shipkeeperTasks', { title, target: { kind: 'vessel' }, severity: 'critical' })
beforeAll(async () => {
  app = await startApp()
  ids.alarm = await critical('Test the bilge alarm')
  ids.leak = await critical('Stop the leak')
  ids.polish = await app.api.create('shipkeeperTasks', { title: 'Polish the rail', target: { kind: 'vessel' }, priority: 'low' })
  ids.pump = await app.api.create('shipkeeperIncidents', { title: 'Pump trips', startedOn: app.api.day() })
})
afterAll(() => app?.close())

const plotter = <T>(page: Page, read: (p: any) => T) => page.evaluate(`(${read})(window.plotter)`) as Promise<T>
const scheme = (page: Page) => page.frame({ url: /panel\.html/ })!.evaluate(() => document.documentElement.dataset.mantineColorScheme)
const remembered = (page: Page) => page.evaluate(() => localStorage.getItem('mantine-color-scheme-value'))

it('D126: counts the critical tasks on the button, and hears of a change in the panel at once', async () => {
  const { page, panel } = await openPlotter(app)
  await settles(() => plotter(page, (p) => p.badge)).toBe(2)
  await panel.getByRole('button', { name: 'Complete Stop the leak' }).click()
  await panel.getByRole('button', { name: 'Confirm completion' }).click()
  await settles(() => plotter(page, (p) => p.badge)).toBe(1)
})

it('D126, D92: follows the theme and the night of the plotter, and leaves that of the full app alone', async () => {
  const { page, panel } = await openPlotter(app, { scheme: 'light' })
  await settles(() => scheme(page)).toBe('light')
  await panel.getByRole('list', { name: 'Tasks' }).waitFor()
  await shot(page, 'panel-light')
  const texts = [panel.getByText('Polish the rail'), panel.getByText('Critical').first(), panel.getByText('Vessel').first(), panel.getByRole('tab', { name: /^Incidents/ })]
  for (const text of texts) await settles(() => contrast(text)).toBeGreaterThan(4.5)
  await plotter(page, (p) => p.dim(true))
  await settles(() => scheme(page)).toBe('dark')
  for (const text of texts) await settles(() => contrast(text)).toBeGreaterThan(4.5)
  await plotter(page, (p) => p.dim(false))
  await settles(() => scheme(page)).toBe('light')
  await plotter(page, (p) => p.look('dark'))
  await settles(() => scheme(page)).toBe('dark')
  expect(await remembered(page)).toBeNull()
})

it('D126: rests while it is hidden, keeps what was typed, and shows what changed meanwhile', async () => {
  const { page, panel, streams } = await openPlotter(app)
  await panel.getByRole('button', { name: 'Add new task' }).click()
  await panel.getByLabel('What needs doing').fill('Grease the winch')
  await settles(streams).toBe(1)
  await plotter(page, (p) => p.show(false))
  await settles(streams).toBe(0)
  await critical('Added meanwhile')
  await plotter(page, (p) => p.show(true))
  await settles(streams).toBe(1)
  expect(await panel.getByLabel('What needs doing').inputValue()).toBe('Grease the winch')
  // Leaving the form asks first, in the panel itself.
  await panel.getByRole('button', { name: 'Back' }).click()
  await panel.getByRole('button', { name: 'Discard' }).click()
  await panel.getByText('Added meanwhile').waitFor()
})

it('D126: works without anything that a plotter may leave out', async () => {
  const { page, panel } = await openPlotter(app, { can: LEAST })
  await panel.getByText('Polish the rail').click()
  await panel.getByRole('region', { name: 'Task' }).getByText('Low priority').waitFor()
  expect(await panel.getByRole('button', { name: /^Open (in )?ShipKeeper/, includeHidden: true }).count()).toBe(0)
  // The device decides on the theme then. This one prefers light.
  await settles(() => scheme(page)).toBe('light')
  await panel.getByRole('button', { name: 'Complete task' }).click()
  await panel.getByRole('button', { name: 'Confirm completion' }).click()
  await panel.getByText('Service recorded.').waitFor()
  expect(await plotter(page, (p) => p.badge)).toBeNull()
})

it('D126: opens the full app in one window of the plotter, and says what its sandbox does not let it do', async () => {
  const { page, panel, full } = await openPlotter(app, { width: 359 })
  const [add, open] = [panel.getByRole('button', { name: 'Add new task' }), panel.getByRole('button', { name: 'Open ShipKeeper' })]
  await open.waitFor()
  const [left, right] = [(await add.boundingBox())!, (await open.boundingBox())!]
  expect([right.width, right.height, right.y]).toEqual([left.width, left.height, left.y])
  expect(right.x).toBeGreaterThan(left.x)
  await open.click()
  await full.getByRole('heading', { name: 'Dashboard' }).waitFor()
  expect(await plotter(page, (p) => p.shown)).toBe(true)
  await panel.getByText('Test the bilge alarm').click()
  await panel.getByRole('button', { name: 'Open in ShipKeeper' }).click()
  await full.getByRole('heading', { name: 'Test the bilge alarm' }).waitFor()
  await panel.getByRole('button', { name: 'Back' }).click()
  await panel.getByRole('tab', { name: /^Incidents/ }).click()
  await panel.getByText('Pump trips').click()
  await panel.getByRole('button', { name: 'Open in ShipKeeper' }).click()
  await full.getByRole('heading', { name: 'Pump trips' }).waitFor()
  // Asked for by itself, the window that is open comes to the front as it was left.
  await panel.getByRole('button', { name: 'Back' }).click()
  await open.click()
  await settles(() => plotter(page, (p) => p.opened.length)).toBe(4)
  await full.getByRole('heading', { name: 'Pump trips' }).waitFor()
  expect(await page.locator('iframe[title=window]').count()).toBe(1)
  expect(await plotter(page, (p) => p.opened.every((o: any) => o.panel === 'app' && o.single))).toBe(true)

  // The browser would ask about entries by itself, but may not in here.
  await full.getByRole('button', { name: 'Edit', exact: true }).click()
  await full.getByLabel('What went wrong').fill('Pump trips twice')
  await full.getByRole('link', { name: 'History' }).click()
  await full.getByRole('button', { name: 'Stay here' }).click()
  expect(await full.getByLabel('What went wrong').inputValue()).toBe('Pump trips twice')
  await full.getByRole('link', { name: 'History' }).click()
  await full.getByRole('button', { name: 'Leave' }).click()
  await full.getByRole('heading', { name: 'History', exact: true }).waitFor()

  // Chrome shows no PDF in a sandbox, so there is no viewer for it either.
  const manual = await upload(app, 'Pump manual', 'pump.pdf', await pdf(1), 'manual', 'application/pdf')
  await page.frame({ url: /index\.html/ })!.evaluate((id) => void (location.hash = `#/documents/${id}`), manual)
  await full.getByRole('link', { name: /^Open file/ }).first().click()
  await full.getByText('The chart plotter lets no window open a browser tab.').waitFor()
  expect(await full.getByRole('button', { name: /^View (Document|Image|Note)/ }).count()).toBe(0)
})

it('D126: puts the window away with what was typed in it, and lets go of an app without entries', async () => {
  const { page, panel, full } = await openPlotter(app)
  const inside = page.frameLocator('iframe[title=window]').locator('iframe')
  const open = panel.getByRole('button', { name: 'Open ShipKeeper' })
  await open.click()
  await full.getByRole('link', { name: 'Tasks', exact: true }).click()
  await full.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()
  await plotter(page, (p) => p.window(false))
  await inside.waitFor({ state: 'detached' })
  await open.click()
  await full.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()

  await full.getByRole('link', { name: 'Add task' }).click()
  await full.getByLabel('Title').fill('Grease the hatch')
  await plotter(page, (p) => p.window(false))
  await open.click()
  expect(await full.getByLabel('Title').inputValue()).toBe('Grease the hatch')

  // Sent to another page while there are entries, it asks first.
  await panel.getByRole('tab', { name: /^Incidents/ }).click()
  await panel.getByText('Pump trips').click()
  const link = panel.getByRole('button', { name: 'Open in ShipKeeper' })
  await link.click()
  await full.getByRole('button', { name: 'Stay here' }).click()
  expect(await full.getByLabel('Title').inputValue()).toBe('Grease the hatch')
  await link.click()
  await full.getByRole('button', { name: 'Leave' }).click()
  await full.getByRole('heading', { name: 'Pump trips' }).waitFor()
})

it('D126: rests although it was closed before it had loaded', async () => {
  const { page, panel, streams } = await openPlotter(app, { closed: true })
  // By then it has loaded, and hears that nobody sees it.
  await settles(() => plotter(page, (p) => p.asked)).toBe(true)
  await settles(streams).toBe(0)
  await plotter(page, (p) => p.show(true))
  await settles(streams).toBe(1)
  await panel.getByRole('list', { name: 'Tasks' }).waitFor()
})

it('D126: makes room for the full app on a phone, where the panel would cover it', async () => {
  const { page, panel, full } = await openPlotter(app, { size: 'phone', width: 359 })
  await panel.getByText('Test the bilge alarm').click()
  await panel.getByRole('button', { name: 'Open in ShipKeeper' }).click()
  await full.getByRole('heading', { name: 'Test the bilge alarm' }).waitFor()
  await settles(() => plotter(page, (p) => p.shown)).toBe(false)
  // It is where it was once the plotter shows it again.
  await plotter(page, (p) => p.show(true))
  await panel.getByRole('region', { name: 'Task' }).waitFor()
})

it('D126: lets a guest only look, and asks someone without an account to sign in to the plotter', async () => {
  const { page, panel } = await openPlotter(app, { as: 'reader' })
  await panel.getByText('You can look, but not change anything.').waitFor()
  await panel.getByRole('list', { name: 'Tasks' }).waitFor()
  expect(await panel.getByRole('button', { name: /^(Add |Complete )/ }).count()).toBe(0)
  await panel.getByRole('tab', { name: /^Incidents/ }).click()
  await panel.getByText('Pump trips').click()
  await panel.getByRole('region', { name: 'Incident' }).waitFor()
  expect(await panel.getByRole('button', { name: /^(Add |Close|Open again)/ }).count()).toBe(0)
  await app.signIn(page.context(), null)
  await panel.getByText('Sign in to see your tasks').waitFor()
  await changeAccount(app, page, 'writer')
  await panel.getByRole('button', { name: 'Add note', exact: true }).waitFor()
})

it('D126: has targets for a thumb, and nothing wider than a phone allows', async () => {
  const { page, panel } = await openPlotter(app, { width: 359, size: 'phone' })
  await panel.getByRole('list', { name: 'Tasks' }).waitFor()
  const frame = page.frame({ url: /panel\.html/ })!
  const check = async (where: string) => {
    const small = await frame.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')]
        .filter((e) => e.getClientRects().length && !e.closest('[inert]') && !e.matches('[aria-hidden=true], [type=checkbox], [aria-label^="Explain"], label button, [id] > button[aria-haspopup]'))
        .map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, ...e.getBoundingClientRect().toJSON() }))
        .filter((r) => r.height < 43.5 || r.width < 43.5)
        .map((r) => `${r.name} ${Math.round(r.width)}×${Math.round(r.height)}`)
    )
    expect(small, where).toEqual([])
    expect(await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), where).toBeLessThanOrEqual(0)
  }
  await check('tasks')
  await panel.getByRole('button', { name: 'Add new task' }).click()
  await panel.getByRole('button', { name: 'More details' }).click()
  await check('new task')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await panel.getByRole('tab', { name: /^Incidents/ }).click()
  await panel.getByRole('button', { name: 'Close Pump trips' }).click()
  await panel.getByLabel('What fixed it').waitFor()
  await check('close')
})

/** A panel whose server went away and is there again. Its clock stands still, so it cannot have tried by itself yet. */
async function cutOff() {
  const plotter = await openPlotter(app, { clock: true })
  const { page, panel } = plotter
  await panel.getByRole('list', { name: 'Tasks' }).waitFor()
  await app.signalk.stop()
  const notice = panel.getByText('No connection. This may be old.')
  await notice.waitFor()
  // The clock can only be stopped at a time to come. What is tried until then still finds no server.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  return { ...plotter, notice, add: panel.getByRole('button', { name: 'Add new task' }) }
}

it('D126, D01: says when the boat is out of reach, and is back at once when someone tries now', async () => {
  const { page, panel, notice, add } = await cutOff()
  expect(await add.isDisabled()).toBe(true)
  await panel.getByText('Test the bilge alarm').waitFor()
  await shot(page, 'panel-offline')
  await app.signalk.start()
  expect(await notice.isVisible()).toBe(true)
  await panel.getByRole('button', { name: 'Try now' }).click()
  await notice.waitFor({ state: 'detached' })
  expect(await add.isEnabled()).toBe(true)
})

it('D126, D01: comes back by itself once the boat can be reached again', async () => {
  const { page, notice, add } = await cutOff()
  await app.signalk.start()
  expect(await notice.isVisible()).toBe(true)
  // Longer than it ever waits before the next try.
  await page.clock.fastForward(40_000)
  await notice.waitFor({ state: 'detached' })
  expect(await add.isEnabled()).toBe(true)
})
