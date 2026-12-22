// Walks the equipment, schedule, upcoming and meter screens at every size in
// both color schemes. Set SHOTS_DIR to keep pictures of them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { ago, equip, every, meter, openAt, serviced } from './boat.js'
import { choose, pick, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
const more: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { api } = app
  const { create, ok, day } = api
  e = await equip(api)
  const robin = await create('shipkeeperParties', { kind: 'person', displayName: 'Robin Vale' })
  await serviced(api, e.portOil, day(-200), e.portHours, 900, { cost: '300.00', currency: 'USD', performerId: robin })
  await serviced(api, e.starboardOil, day(-100), e.starboardHours, 960)
  await serviced(api, e.portImpeller, day(-250), e.portHours, 820)
  await ok('recordService', { title: 'Rebuild pump', target: { kind: 'component', id: e.pump }, completion: { dateQuality: 'actual', serviceDate: day(-30), cost: '40.00', currency: 'USD' } })
  await create('shipkeeperTasks', { title: 'Fix weeping seal', target: { kind: 'component', id: e.pump }, severity: 'critical', priority: 'high', notes: 'Drips at idle.' })
  await create('shipkeeperTasks', { title: 'Rewire starter', target: { kind: 'component', id: e.starter }, due: { date: day(-4) } })
  await ok('createNextOccurrence', { definitionId: e.starboardOil, assigneeId: robin, notes: 'Oil is in the lazarette.' })
  more.registration = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Renew registration', calendar: { kind: 'fixedAnnual', firstDate: day(40) }, usage: null }, category: 'administrative' })
  more.clean = await create('shipkeeperDefinitions', { target: { kind: 'location', id: e.locations.engineRoom }, ownProcedure: every(null, 3, 'Clean the engine room') })
  const keel = await create('shipkeeperModels', { manufacturer: 'Northwind Marine', modelNumber: 'D6-300', variant: 'Keel cooled' })
  await create('shipkeeperTemplates', { modelId: keel, procedure: every(150, 12, 'Change engine oil') })
  await create('shipkeeperTemplates', { modelId: keel, procedure: every(500, null, 'Check coolant') })
  more.generator = await meter(api, 'Generator hours', 2450, { maxAgeSeconds: 7 * 86400 })
  await ok('recordReading', { meterId: more.generator, physicalReading: 12 * HOUR, observedAt: ago(0.5) })
  const manual = await create('shipkeeperDocuments', { title: 'D6 owner’s manual', type: 'manual', locator: 'Binder 2, chart table', sourceKind: 'external' })
  await ok('linkDocument', { ownerKind: 'model', ownerId: e.diesel, documentId: manual })
})
afterAll(() => app?.close())

const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name }).waitFor()
const next = (page: Page) => page.getByRole('button', { name: 'Next' }).click()
const toTasks = async (page: Page) => {
  await next(page)
  await choose(page, 'Raw water pump', 'Retire with it')
  await choose(page, 'Impeller', 'Retire with it')
  await choose(page, 'Alternator', 'Move to the new unit')
  await choose(page, 'Starter motor', 'Keep aboard, separate')
  await next(page)
  await heading(page, 'Open tasks')
}
const SCREENS: [name: string, path: () => string, ready: (page: Page) => Promise<unknown>][] = [
  ['equipment', () => '#/equipment?view=system', (p) => p.getByRole('list', { name: 'Equipment', exact: true }).getByRole('link', { name: 'Propulsion' }).waitFor()],
  ['system', () => `#/equipment/systems/${e.systems.electrical}`, (p) => p.getByRole('link', { name: /^Inverter/ }).first().waitFor()],
  ['search', () => '#/equipment?view=location&search=pump', (p) => p.getByText('1 unit', { exact: true }).waitFor()],
  ['component', () => `#/equipment/${e.port}`, (p) => p.getByText('$340.00').waitFor()],
  ['component-new', () => `#/equipment/new?parent=${e.port}`, (p) => heading(p, 'Add a part of Port engine')],
  ['component-edit', () => `#/equipment/${e.port}/edit`, (p) => p.getByRole('button', { name: 'Save changes' }).waitFor()],
  ['location', () => `#/equipment/locations/${e.locations.forward}`, (p) => p.getByRole('heading', { name: 'Forward', level: 1 }).waitFor()],
  ['models', () => '#/equipment/models', (p) => p.getByText('2 units aboard').waitFor()],
  ['model', () => `#/equipment/models/${e.diesel}`, (p) => p.getByRole('link', { name: 'D6 owner’s manual' }).waitFor()],
  ['recommendation', () => `#/equipment/models/${e.diesel}/recommendations/${e.templates.oil}`, (p) => p.getByRole('button', { name: 'Review removal' }).waitFor()],
  ['recommendation-review', () => `#/equipment/models/${e.diesel}/recommendations/${e.templates.oil}`, async (p) => {
    await p.getByLabel('Or every').fill('150')
    await p.getByRole('button', { name: 'Review the change' }).click()
    await p.getByText('This changes 2 schedules').waitFor()
    await p.getByText('Oil is in the lazarette.').waitFor()
  }],
  ['change-model', () => `#/equipment/${e.port}/model`, async (p) => {
    await pick(p, 'New model', 'Keel cooled', '^Northwind Marine D6-300 Keel cooled')
    await p.getByText('Counts from').waitFor()
  }],
  ['retire', () => `#/equipment/${e.port}/retire`, (p) => heading(p, 'The unit being retired')],
  ['replace', () => `#/equipment/${e.port}/replace`, (p) => heading(p, 'The new unit')],
  ['replace-parts', () => `#/equipment/${e.port}/replace`, async (p) => {
    await next(p)
    await choose(p, 'Raw water pump', 'Retire with it')
    await p.getByRole('radiogroup', { name: 'Impeller' }).waitFor()
    const chosen = await p.getByRole('radiogroup', { name: 'Raw water pump' }).getByRole('radio', { name: 'Retire with it' }).elementHandle()
    await p.waitForFunction((r) => (r as HTMLInputElement).checked && getComputedStyle(r!).backgroundColor === getComputedStyle(r!).borderColor, chosen)
  }],
  ['replace-tasks', () => `#/equipment/${e.port}/replace`, toTasks],
  ['replace-preview', () => `#/equipment/${e.port}/replace`, async (p) => {
    await toTasks(p)
    await choose(p, 'What happens to Fix weeping seal', 'Move to the new unit')
    await next(p)
    await p.getByText('Retired, with their history').waitFor()
  }],
  ['schedules', () => '#/schedules', (p) => p.getByRole('list', { name: 'Schedules', exact: true }).getByText('Overdue').first().waitFor()],
  ['schedule-model', () => `#/schedules/models/${e.diesel}`, (p) => p.getByRole('list', { name: 'Recommended maintenance' }).waitFor()],
  ['schedule-recommendation', () => `#/schedules/recommendations/${e.templates.oil}`, (p) => p.getByRole('list', { name: 'Units' }).waitFor()],
  ['schedule-target', () => `#/schedules/for/component:${e.port}`, (p) => p.getByRole('list', { name: 'Its schedules' }).waitFor()],
  ['schedule', () => `#/schedules/${e.portOil}`, (p) => p.getByText('No task has been created').waitFor()],
  ['schedule-unclear', () => `#/schedules/${more.clean}`, (p) => p.getByRole('button', { name: 'Choose a starting point' }).waitFor()],
  ['schedule-start', () => `#/schedules/${e.portOil}`, async (p) => {
    await p.getByRole('button', { name: 'Choose', exact: true }).click()
    await p.getByRole('radio', { name: 'Count from a date or reading' }).check()
    await p.getByLabel('Reading on Port engine hours then').waitFor()
  }],
  ['schedule-new', () => '#/schedules/new', async (p) => {
    await p.getByRole('textbox', { name: 'Repeats by date' }).or(p.getByRole('combobox', { name: 'Repeats by date' })).first().click()
    await p.getByRole('option', { name: 'A set time after each service' }).click()
    await p.getByLabel('Days of notice').waitFor()
  }],
  ['schedule-edit', () => `#/schedules/${more.registration}/edit`, (p) => p.getByLabel('First date').waitFor()],
  ['upcoming', () => '#/upcoming', (p) => heading(p, /^By date/)],
  ['upcoming-ready', () => '#/upcoming?show=ready', (p) => p.getByText('Automatic tasks are off').waitFor()],
  ['upcoming-unclear', () => '#/upcoming?show=unclear', (p) => p.getByText('No date for the last service').first().waitFor()],
  ['meter', () => `#/equipment/meters/${e.portHours}`, (p) => p.getByRole('list', { name: 'Recent readings' }).waitFor()],
  ['meter-review', () => `#/equipment/meters/${more.generator}`, (p) => p.getByRole('button', { name: 'Discard 2,450 h' }).waitFor()],
  ['meter-reset', () => `#/equipment/meters/${more.generator}`, async (p) => {
    await p.getByRole('button', { name: 'Reset or replaced' }).click()
    await p.getByLabel('First number after the change').fill('0')
    await p.getByText('is accepted, as 2,462 h in total').waitFor()
  }],
  ['meter-offset', () => `#/equipment/meters/${e.portHours}`, async (p) => {
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.getByRole('menuitem', { name: 'Adjust offset' }).click()
    await p.getByRole('textbox', { name: 'Offset' }).fill('100')
    await p.getByText('1,010 h → 1,110 h').waitFor()
  }],
  ['meter-reading', () => `#/equipment/meters/${e.portHours}`, async (p) => {
    await p.getByRole('button', { name: 'Enter reading' }).click()
    await p.getByLabel('Meter reading').fill('1020')
    await p.getByText('1,020 h').waitFor()
  }],
  ['meter-new', () => `#/equipment/${e.port}`, async (p) => {
    await p.getByRole('button', { name: 'Add meter' }).click()
    await p.getByRole('radio', { name: 'Signal K only' }).check()
    await p.getByRole('combobox', { name: 'Signal K path' }).waitFor()
  }]
]
const only = process.env.SCREENS?.split(',')

describe.concurrent.each(['phone', 'tablet', 'desktop'] as Size[])('on a %s', (size) => {
  it.concurrent.each([false, true])('shows every equipment, schedule and meter screen (dark: %s)', async (dark) => {
    const failed: string[] = []
    for (const [name, path, ready] of SCREENS.filter(([n]) => !only || only.includes(n))) {
      const page = await openAt(app, path(), size, dark)
      await ready(page).then(() => expectNoSideScroll(page)).catch((error) => failed.push(`${name}: ${String(error).split('\n').slice(0, 3).join(' ')}`))
      await shot(page, `${name}-${size}-${dark ? 'dark' : 'light'}`, (await page.getByRole('dialog').count()) === 0)
      await page.context().close()
    }
    expect(failed).toEqual([])
    expect(app.problems).toEqual([])
  }, 180_000)
})
