// What every form, dialog and list of records has to get right, whatever it is about.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, question, region, startPicking, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.file = await upload(app, 'Yard invoice', 'invoice.txt', 'text')
  ids.schedule = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Wax the hull', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const record = async (title: string, more: object = {}) => (await ok('recordService', { title, target: { kind: 'vessel' }, completion: { serviceDate: '2026-02-01', dateQuality: 'actual', cost: '10', currency: 'USD', ...more } })).task.id
  ids.oil = await record('Change oil', { documentIds: [ids.file] })
  ids.belt = await record('Replace belt')
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const hash = (page: Page) => new URL(page.url()).hash
/** Holds matching requests until released. */
async function hold(page: Page, url: string | RegExp) {
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  let held = 0
  await page.route(url, async (route) => {
    held++
    await gate
    await route.continue().catch(() => {})
  })
  return { release, count: () => held }
}

it('dialogs ignore a tap outside, and ask before they discard entries', async () => {
  const page = await app.open('#/people')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add a person or organization' })
  await page.mouse.click(5, 5)
  await dialog.getByLabel('Name').fill('Pat')
  await page.mouse.click(5, 5)
  for (const leave of [() => page.keyboard.press('Escape'), () => dialog.getByRole('button', { name: 'Close' }).click(), () => dialog.getByRole('button', { name: 'Cancel' }).click()]) {
    await leave()
    await question(page).getByRole('button', { name: 'Keep editing' }).click()
    await settles(() => question(page).count()).toBe(0)
    expect(await dialog.getByLabel('Name').inputValue()).toBe('Pat')
  }
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await question(page).getByRole('button', { name: 'Discard' }).click()
  await settles(() => dialog.count()).toBe(0)
  // With nothing entered there is nothing to ask.
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  await page.context().close()
})

/** Controls that take less than 44 by 44 px, counting the label that a tap can land on. */
const small = (page: Page) =>
  page.getByRole('dialog').evaluate((dialog) =>
    [...dialog.querySelectorAll<HTMLElement>('button, a, input[type=checkbox], input[type=radio]')].flatMap((e) => {
      // Segments are radio inputs of no size. Their labels are sized by the theme.
      if (!e.offsetParent || e.closest('.mantine-SegmentedControl-control')) return []
      // Clear of any bar that stays on top of the content.
      e.scrollIntoView({ block: 'center' })
      const box = (e.matches('input') ? (e.closest('.mantine-Checkbox-root, .mantine-Radio-root') ?? e) : e).getBoundingClientRect()
      if (e.matches('input')) {
        // A tap near the bottom edge of the row has to reach the control.
        const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 3)
        if (!hit || (!hit.closest('label') && hit !== e)) return [`unreachable ${(e as HTMLInputElement).labels?.[0]?.textContent}`]
      }
      return box.height < 43.5 || box.width < 43.5 ? [`${e.getAttribute('aria-label') ?? e.textContent} ${Math.round(box.width)}x${Math.round(box.height)}`] : []
    })
  )
it.each(ALL)('gives every control in a dialog 44 px, on a %s', async (size) => {
  const page = await app.open('#/history', { size })
  await startPicking(page)
  await page.getByRole('checkbox', { name: /^Select Change oil/ }).check()
  await page.getByRole('button', { name: 'Review' }).click()
  expect(await small(page)).toEqual([])
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Export selected' }).click()
  await page.getByLabel('Include supporting documents (ZIP)').check()
  await page.getByRole('checkbox', { name: 'Yard invoice' }).waitFor()
  expect(await small(page)).toEqual([])
  // The tick is drawn over the box, not behind it. It comes later, so an equal level is enough.
  const order = await page.getByRole('dialog').locator('.mantine-Checkbox-root input:checked, .mantine-Radio-root input:checked').evaluateAll((boxes) => boxes.map((b) => [b.nextElementSibling!, b].map((e) => Number(getComputedStyle(e).zIndex) || 0)))
  expect(order.length).toBeGreaterThan(5)
  for (const [mark, box] of order) expect(mark).toBeGreaterThanOrEqual(box!)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  if (size !== 'desktop') {
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history?from=2026-01-01`)
    await page.getByRole('button', { name: /^Filters/ }).click()
    await page.getByLabel('Include undated records').waitFor()
    expect(await small(page)).toEqual([])
  }
  await page.context().close()
})

it('never shows old rows or totals under new filters, and shows why a list failed', async () => {
  const page = await app.open('#/history')
  await page.getByRole('link', { name: 'Change oil' }).waitFor()
  await page.getByText('$20.00', { exact: true }).waitFor()
  const gate = await hold(page, /\/history\?.*search=belt/)
  await page.getByRole('searchbox').fill('belt')
  await settles(gate.count).toBe(1)
  await page.getByRole('status', { name: 'Loading the history' }).waitFor()
  expect(await page.getByRole('link', { name: 'Change oil' }).count()).toBe(0)
  expect(await page.getByText('$20.00', { exact: true }).count()).toBe(0)
  gate.release()
  await page.getByRole('link', { name: 'Replace belt' }).waitFor()
  await page.route(/\/history\?.*search=oil/, (route) => route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'The list is unavailable' } }))
  await page.getByRole('searchbox').fill('oil')
  await page.getByText('The list is unavailable').waitFor()
  expect(await page.getByRole('link', { name: 'Replace belt' }).count()).toBe(0)
  await page.context().close()
})

it('shows no export count that could not be read, and blocks the download', async () => {
  const page = await app.open('#/history')
  await page.route('**/history/export/preview', (route) => route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'Could not work this out' } }))
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByLabel('Filtered results (count unavailable)').waitFor()
  await page.getByText('Could not work this out').waitFor()
  expect(await page.getByRole('button', { name: 'Download CSV' }).isDisabled()).toBe(true)
  await page.context().close()
})

it('shows an error instead of loading forever when a form cannot get what it needs', async () => {
  const page = await app.open('#/people')
  await page.getByRole('link', { name: 'Documents', exact: true }).click()
  await page.route('**/resources/shipkeeperLocations', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Locations are unavailable' } }))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history/new`)
  await page.reload()
  // The list beside the form says so too.
  await page.getByText('Locations are unavailable').first().waitFor()
  await page.unroute('**/resources/shipkeeperLocations')
  // The list beside the form asks for the same records, so one try serves both.
  await page.getByRole('button', { name: 'Try again' }).first().click()
  await page.getByRole('textbox', { name: 'Schedule' }).or(page.getByRole('combobox', { name: 'Schedule' })).first().waitFor()
  await page.context().close()
})

it('sends only what the form shows', async () => {
  const page = await app.open('#/history/new')
  await choose(page, 'Kind of service', 'Other task')
  await pick(page, 'Assigned to', 'Harbor')
  await page.getByLabel('Task done').fill('Something else')
  await choose(page, 'Kind of service', 'Scheduled task')
  await pick(page, 'Schedule', 'Wax the hull')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const [item] = (await app.api.ok('listServiceHistory', { search: 'Wax the hull' })).items
  expect(item.task).toMatchObject({ title: 'Wax the hull', assigneeId: null })
  expect((await app.api.ok('listServiceHistory', { search: 'Something else' })).total).toBe(0)
  await page.context().close()
})

it('does not pull anyone back to a page they left while it was saving', async () => {
  const { task } = await app.api.ok('recordService', { title: 'Entered twice', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown' } })
  const page = await app.open(`#/history/${task.id}`)
  const gate = await hold(page, '**/delete-entry')
  await region(page, 'Change this record').getByRole('button', { name: 'Delete entry' }).click()
  await question(page).getByRole('button', { name: 'Delete entry' }).click()
  await settles(gate.count).toBe(1)
  // Closing the dialog leaves the save to finish by itself.
  await question(page).getByRole('button', { name: 'Close' }).click()
  await settles(() => question(page).count()).toBe(0)
  await page.getByRole('link', { name: 'People', exact: true }).click()
  gate.release()
  await page.getByText('Entry deleted.').waitFor()
  await page.getByRole('heading', { name: 'People' }).waitFor()
  expect(hash(page)).toMatch(/^#\/people(\/|$)/)
  await page.context().close()
})

it('refuses to act on a service that changed after the question was asked', async () => {
  const { api } = app
  const { task } = await api.ok('recordService', { title: 'Check the anchor', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown' } })
  const page = await app.open(`#/history/${task.id}`)
  await region(page, 'Change this record').getByRole('button', { name: 'Delete entry' }).click()
  await api.ok('correctService', { taskId: task.id, expectedRevision: (await api.read('shipkeeperTasks', task.id)).revision, notes: 'It was real.' }, 'second')
  // It says what changed, and waits for the person to look.
  await question(page).getByText('This changed while you were here').waitFor()
  await question(page).getByText(/Service notes: It was real\./).waitFor()
  expect(await question(page).getByRole('button', { name: 'Delete entry' }).isDisabled()).toBe(true)
  expect((await api.read('shipkeeperTasks', task.id)).state).toBe('completed')
  await question(page).getByRole('button', { name: 'Continue' }).click()
  await question(page).getByRole('button', { name: 'Delete entry' }).click()
  // Another entry opens in its place.
  await settles(() => hash(page)).toMatch(new RegExp(`^#/history(/(?!${task.id})|$)`))
  await page.context().close()
})

it('offers no reading until the meter’s unit is known, then keeps that unit', async () => {
  const meterId = await app.api.create('shipkeeperMeters', { displayName: 'Engine hours', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: 'propulsion.port.runTime' })
  const schedule = await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, meterId, ownProcedure: { title: 'Change the filter', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  const page = await app.open('#/history/new')
  let minutes = true
  let asked = 0
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  await page.route('**/propulsion/port/runTime/meta', async (route) => {
    asked++
    await gate
    const [factor, symbol] = minutes ? [60, 'min'] : [3600, 'hr']
    await route.fulfill({ json: { units: 's', displayUnits: { formula: `value / ${factor}`, inverseFormula: `value * ${factor}`, symbol, displayFormat: '0.0' } } }).catch(() => {})
  })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history/new?schedule=${schedule}`)
  await page.reload()
  await settles(() => asked).toBeGreaterThan(0)
  await page.getByRole('status', { name: 'Loading the meter' }).waitFor()
  expect(await page.getByRole('radiogroup', { name: 'How well the reading is known' }).count()).toBe(0)
  expect(await page.getByRole('button', { name: 'Record service' }).isDisabled()).toBe(true)
  release()
  await choose(page, 'How well the reading is known', 'Actual')
  await page.getByRole('textbox', { name: 'Meter reading' }).fill('600')
  await page.getByText('600 min', { exact: true }).waitFor()
  // The preferred unit changes elsewhere. What was typed still means minutes.
  minutes = false
  const before = asked
  await app.signIn(page.context(), 'second')
  await settles(() => asked).toBeGreaterThan(before)
  expect(await page.getByText('600 min', { exact: true }).count()).toBe(1)
  await app.signIn(page.context(), 'writer')
  await settles(() => page.getByText('The account changed').count()).toBe(0)
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').waitFor()
  const [item] = (await app.api.ok('listServiceHistory', { search: 'Change the filter' })).items
  expect(item.task.completion.reading.physicalReading).toBe(10 * HOUR)
  await page.context().close()
})
