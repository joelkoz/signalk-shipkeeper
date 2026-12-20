// The equipment explorer, component pages and what they edit.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { equip, every, inherited, openAt, select, serviced } from './boat.js'
import { block, choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
beforeAll(async () => {
  app = await startApp()
  e = await equip(app.api)
})
afterAll(() => app?.close())

const units = (page: Page) => page.getByRole('list', { name: 'Equipment' })
/** Component IDs in the results, in order. */
const found = (page: Page) =>
  units(page).locator('a[href*="#/equipment/"]').evaluateAll((links) => links.map((a) => /#\/equipment\/([0-9a-f-]{36})/.exec(a.getAttribute('href')!)![1]!))
const finds = (page: Page, ids: string[]) => settles(async () => (await found(page)).sort()).toEqual([...ids].sort())
const filter = (page: Page, text: string) => page.getByRole('button', { name: `Remove filter: ${text}` })

describe('D56: finding equipment', () => {
  it('counts a unit in two systems once, over three pages', async () => {
    // The alternator is also in DC here, so leave the engine room parts out by location.
    const page = await openAt(app, `#/equipment?system=${e.systems.ac}`, 'desktop')
    await finds(page, e.inverters)
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/equipment?system=${e.systems.electrical}&size=3`)
    const seen: string[] = []
    for (let n = 1; n <= 3; n++) {
      await page.getByText(`Page ${n} of 3`).waitFor()
      await settles(async () => (await found(page)).length).toBe(n === 3 ? 1 : 3)
      seen.push(...(await found(page)))
      if (n < 3) await page.getByRole('link', { name: 'Next' }).click()
    }
    expect([...new Set(seen)]).toHaveLength(7)
    expect(seen.sort()).toEqual([...e.inverters, ...e.converters, ...e.batteries, e.alternator].sort())
    await page.context().close()
  })

  it.each(['phone', 'tablet', 'desktop'] as Size[])('combines filters and restores them with Back (%s)', async (size) => {
    const page = await openAt(app, '#/equipment', size)
    if (size !== 'phone') await page.getByRole('button', { name: 'Within Electrical' }).click()
    else await page.getByRole('link', { name: 'Electrical' }).click()
    await page.getByRole('link', { name: 'DC', exact: true }).click()
    await filter(page, 'System: Electrical › DC').waitFor()
    await choose(page, 'Browse by', 'Location')
    await page.getByRole('link', { name: 'Engine Room', exact: true }).click()
    if (size === 'phone') await page.getByRole('link', { name: 'All locations' }).waitFor()
    await page.getByRole('link', { name: 'Forward', exact: true }).click()
    await finds(page, e.converters)
    await page.getByRole('searchbox', { name: 'Search equipment' }).fill('con-2')
    await finds(page, [e.converters[1]!])

    await units(page).getByRole('link', { name: 'DC converter' }).click()
    await page.getByRole('heading', { name: 'DC converter' }).waitFor()
    await page.goBack()
    await filter(page, 'Location: Engine Room › Forward').waitFor()
    await filter(page, 'System: Electrical › DC').waitFor()
    await finds(page, [e.converters[1]!])
    expect(await page.getByRole('searchbox', { name: 'Search equipment' }).inputValue()).toBe('con-2')
    expect(await page.getByRole('radio', { name: 'Location' }).isChecked()).toBe(true)

    await filter(page, 'Search: con-2').click()
    await finds(page, e.converters)
    await filter(page, 'Location: Engine Room › Forward').click()
    await finds(page, [...e.inverters, ...e.converters, ...e.batteries, e.alternator])
    if (size !== 'phone') {
      await choose(page, 'Browse by', 'System')
      expect(await page.getByRole('button', { name: 'Within Electrical' }).getAttribute('aria-expanded')).toBe('true')
    }
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.getByText('12 units').waitFor()
    await expectNoSideScroll(page)
    await page.context().close()
  })

  it('browses an assembly and opens the same record from everywhere', async () => {
    const page = await openAt(app, '#/equipment?view=assembly', 'desktop')
    await page.getByRole('link', { name: 'Port engine', exact: true }).first().click()
    await finds(page, [e.port, e.pump, e.pumpImpeller, e.alternator, e.starter])
    await page.getByRole('searchbox', { name: 'Search equipment' }).fill('IM-7')
    await finds(page, [e.pumpImpeller])
    await page.getByRole('link', { name: 'Open Raw water pump' }).or(page.getByRole('button', { name: 'Within Port engine' })).first().waitFor()
    await page.getByRole('link', { name: 'Open Port engine' }).click()
    await settles(() => page.url()).toContain(`#/equipment/${e.port}`)
    await page.context().close()
  })

  it('links each indicator to the work or schedules behind it', async () => {
    const { create, day } = app.api
    const unit = await create('shipkeeperComponents', { displayName: 'Windlass', locationId: e.locations.forward, systemIds: [e.systems.dc] })
    const task = await create('shipkeeperTasks', { title: 'Tighten the clutch', target: { kind: 'component', id: unit }, severity: 'critical', due: { date: day(-2) } })
    const greasing = await create('shipkeeperDefinitions', { target: { kind: 'component', id: unit }, ownProcedure: every(null, 6, 'Grease the windlass') })
    const page = await openAt(app, '#/equipment?search=windlass', 'phone')
    await page.getByRole('link', { name: '1 uncertain' }).click()
    await page.getByRole('heading', { name: 'Upcoming' }).waitFor()
    await block(page, 'Not clear when due').getByRole('link', { name: /Grease the windlass/ }).waitFor()
    await page.goBack()
    expect(await page.getByRole('link', { name: '1 overdue' }).getAttribute('href')).toContain('#/work?status=overdue&target=component')
    expect(await page.getByRole('link', { name: '1 critical' }).getAttribute('href')).toContain('severity=critical')

    // Due, but with no task: the work list would be empty, so the link goes to the schedule's side.
    const { revision } = await app.api.read('shipkeeperDefinitions', greasing)
    await app.api.ok('setScheduleBaseline', { definitionId: greasing, expectedRevision: revision, choice: 'dueNow' })
    await app.api.ok('cancelTask', { taskId: task, expectedRevision: 1 })
    await page.getByRole('link', { name: '1 due now' }).click()
    await block(page, 'Due, with no task yet').getByRole('link', { name: /Grease the windlass/ }).waitFor()
    await page.context().close()
  })

  it('shows retired units only when asked', async () => {
    const id = await app.api.create('shipkeeperComponents', { displayName: 'Old radio', locationId: e.locations.salon, systemIds: [e.systems.dc] })
    await app.api.ok('retireComponent', { componentId: id, expectedRevision: 1 })
    const page = await openAt(app, '#/equipment?search=old+radio', 'phone')
    await page.getByText('No equipment matches').waitFor()
    await page.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'Retired' })
    await finds(page, [id])
    await filter(page, 'Retired only').waitFor()
    await page.context().close()
  })
})

describe('when something cannot be loaded', () => {
  it('says so instead of showing no equipment, no attention marks or an endless loader', async () => {
    const page = await openAt(app, '#/people', 'phone')
    await page.route('**/equipment/summaries*', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
    await page.route('**/resources/shipkeeperSystems', (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
    await page.evaluate(() => void (location.hash = '#/equipment'))
    await page.getByText('Could not load what needs attention').waitFor()
    await page.getByText('Could not load systems').waitFor()
    await units(page).getByRole('link', { name: 'Port engine' }).waitFor()
    await page.context().close()
  })

  it('never lists old results under a new filter', async () => {
    const page = await openAt(app, '#/equipment', 'desktop')
    await units(page).getByRole('link', { name: 'Port engine' }).waitFor()
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/signalk-shipkeeper/equipment?*search=salon-only*', async (route) => (await held, route.continue()))
    await page.getByRole('searchbox', { name: 'Search equipment' }).fill('salon-only')
    await filter(page, 'Search: salon-only').waitFor()
    await page.getByRole('status', { name: 'Loading equipment' }).waitFor()
    expect(await units(page).count()).toBe(0)
    release()
    await page.getByText('No equipment matches').waitFor()
    await page.context().close()
  })
})

describe('D57 and D58: one component', () => {
  it.each(['phone', 'tablet', 'desktop'] as Size[])('uses one switch for work, forecasts, history and costs (%s)', async (size) => {
    const { api } = app
    const { create, ok, day } = api
    const at = { locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] }
    const engine = await create('shipkeeperComponents', { displayName: 'Wing engine', ...at })
    const pump = await create('shipkeeperComponents', { displayName: 'Wing pump', parentComponentId: engine, ...at })
    const impeller = await create('shipkeeperComponents', { displayName: 'Wing impeller', parentComponentId: pump, ...at })
    const invoice = await create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder' })
    const past = (id: string, title: string, cost: string) =>
      ok('recordService', { title, target: { kind: 'component', id }, completion: { dateQuality: 'actual', serviceDate: day(-20), cost, currency: 'USD', documentIds: [invoice] } })
    await past(engine, 'Adjust valves', '300.00')
    await past(impeller, 'Fit impeller', '40.00')
    await create('shipkeeperTasks', { title: 'Repair the wing pump', target: { kind: 'component', id: pump } })
    const schedule = await create('shipkeeperDefinitions', { target: { kind: 'component', id: impeller }, ownProcedure: every(null, 12, 'Replace the wing impeller') })
    await ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', date: day(-10) })

    const page = await openAt(app, `#/equipment/${engine}`, size)
    const toggle = page.getByRole('switch', { name: 'Include subcomponents' })
    const everything = async () => {
      await block(page, 'Service history').getByRole('link', { name: /Fit impeller.*Wing impeller/ }).waitFor()
      await block(page, 'Service history').getByRole('link', { name: /Adjust valves.*Wing engine/ }).waitFor()
      await block(page, 'Costs').getByText('$340.00').waitFor()
      await block(page, 'Outstanding work').getByRole('link', { name: /Repair the wing pump/ }).waitFor()
      await block(page, 'Upcoming maintenance').getByRole('link', { name: /Replace the wing impeller/ }).waitFor()
    }
    expect(await toggle.isChecked()).toBe(true)
    await everything()
    await toggle.click()
    await block(page, 'Costs').getByText('$300.00').waitFor()
    await page.getByText('Nothing outstanding.').waitFor()
    await page.getByText('Nothing coming up.').waitFor()
    expect(await page.getByRole('link', { name: /Fit impeller/ }).count()).toBe(0)

    // The choice survives opening a record and coming back, and a change of size.
    await block(page, 'Service history').getByRole('link', { name: /Adjust valves/ }).click()
    await settles(() => page.url()).toContain('#/history/')
    await page.goBack()
    await block(page, 'Costs').getByText('$300.00').waitFor()
    expect(await toggle.isChecked()).toBe(false)
    await page.setViewportSize(size === 'phone' ? { width: 1440, height: 900 } : { width: 390, height: 844 })
    await block(page, 'Costs').getByText('$300.00').waitFor()
    await toggle.click()
    await everything()
    await expectNoSideScroll(page)
    await page.context().close()
  })

  it('moves a part’s whole history with it', async () => {
    const { api } = app
    const alternator = await api.create('shipkeeperComponents', { displayName: 'Spare alternator', parentComponentId: e.starboard, locationId: e.locations.engineRoom, systemIds: [e.systems.dc] })
    await api.ok('recordService', { title: 'Fit new brushes', target: { kind: 'component', id: alternator }, completion: { dateQuality: 'actual', serviceDate: api.day(-60), cost: '120.00', currency: 'USD' } })
    const page = await openAt(app, `#/equipment/${e.starboard}`, 'desktop')
    await block(page, 'Costs').getByText('$120.00').waitFor()
    await api.edit('shipkeeperComponents', alternator, { parentComponentId: null })
    await block(page, 'Costs').getByText('No costs recorded.').waitFor()
    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/equipment/${alternator}`)
    await block(page, 'Costs').getByText('$120.00').waitFor()
    await page.context().close()
  })
})

describe('D05 and D08: adding and editing equipment', () => {
  it('registers a unit on an empty boat, adding its place and system as it goes', async () => {
    const page = await openAt(app, '#/equipment/new', 'phone')
    await page.getByRole('button', { name: 'Add equipment' }).click()
    for (const message of ['Enter a name', 'Choose a location', 'Choose at least one system']) await page.getByText(message).waitFor()
    await page.getByLabel('Name').fill('Freshwater pump')
    await pick(page, 'Location', 'Lazarette', 'Add “Lazarette”')
    await page.getByText('Lazarette added to your locations.').waitFor()
    await pick(page, 'Systems', 'Plumbing', 'Add “Plumbing”')
    await page.getByText('Plumbing added to your systems.').waitFor()
    await page.getByLabel('Serial number').click()
    await page.getByRole('button', { name: 'Add equipment' }).click()
    await page.getByRole('heading', { name: 'Freshwater pump' }).waitFor()
    await page.getByRole('link', { name: 'Lazarette' }).waitFor()

    const id = /equipment\/([0-9a-f-]{36})/.exec(page.url())![1]!
    await page.getByRole('link', { name: 'Edit' }).click()
    await page.getByLabel('Serial number').fill('FW-1')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('FW-1').waitFor()
    expect(await app.api.read('shipkeeperComponents', id)).toMatchObject({ serialNumber: 'FW-1', modelId: null })

    await page.getByRole('button', { name: 'More', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    await page.getByRole('button', { name: 'Delete unit' }).click()
    await page.getByRole('heading', { name: 'Equipment', level: 1 }).waitFor()
    expect(await app.api.list('shipkeeperComponents')).not.toHaveProperty(id)
    await page.context().close()
  })

  it('refuses a loop in an assembly, and says why beside the field', async () => {
    const page = await openAt(app, `#/equipment/${e.port}/edit`, 'desktop')
    await pick(page, 'Part of', 'IM-7', 'Impeller')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Check the marked fields.').waitFor()
    expect(await page.getByRole('combobox', { name: 'Part of' }).or(page.getByRole('textbox', { name: 'Part of' })).first().getAttribute('aria-invalid')).toBe('true')
    expect((await app.api.read('shipkeeperComponents', e.port)).parentComponentId).toBeNull()
    page.once('dialog', (d) => void d.accept())
    await page.context().close()
  })

  it('keeps a draft when the record changes elsewhere and when the window is resized', async () => {
    const page = await openAt(app, `#/equipment/${e.batteries[0]}/edit`, 'desktop')
    await page.getByLabel('Name').fill('House battery, port')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.setViewportSize({ width: 820, height: 1180 })
    expect(await page.getByLabel('Name').inputValue()).toBe('House battery, port')
    await app.api.edit('shipkeeperComponents', e.batteries[0]!, { serialNumber: 'BAT-1B' })
    await page.getByText('This was changed elsewhere').waitFor()
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await settles(async () => app.api.read('shipkeeperComponents', e.batteries[0]!)).toMatchObject({ displayName: 'House battery, port', serialNumber: 'BAT-1B' })
    await page.context().close()
  })

  it('explains why a system or location cannot be removed, and removes one that is free', async () => {
    const spare = await app.api.create('shipkeeperSystems', { name: 'Spare system' })
    const page = await openAt(app, '#/equipment/places', 'phone')
    await page.getByRole('button', { name: 'Edit DC' }).click()
    await page.getByRole('button', { name: 'Remove this system' }).click()
    await page.getByRole('button', { name: 'Remove system', exact: true }).click()
    await page.getByRole('alert').getByText(/cannot be removed while it has \d+ components/).waitFor()
    await page.getByRole('dialog', { name: 'Edit system' }).getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Edit Spare system' }).click()
    await page.getByRole('button', { name: 'Remove this system' }).click()
    await page.getByRole('button', { name: 'Remove system', exact: true }).click()
    await page.getByText('Spare system was removed.').waitFor()
    expect(await app.api.list('shipkeeperSystems')).not.toHaveProperty(spare)
    await page.getByRole('button', { name: 'Add location' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Flybridge')
    await page.getByRole('dialog').getByRole('button', { name: 'Add location' }).click()
    await page.getByRole('link', { name: 'Flybridge' }).waitFor()
    await page.context().close()
  })

  it('offers no changes to an account that can only read', async () => {
    const page = await app.open(`#/equipment/${e.port}`, { as: 'reader', size: 'phone' })
    await page.getByRole('heading', { name: 'Port engine' }).waitFor()
    await block(page, 'Parts').getByRole('link', { name: /Alternator/ }).waitFor()
    for (const name of ['Edit', 'Add part', 'Add task']) expect(await page.getByRole('link', { name }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'More' }).count()).toBe(0)
    await page.context().close()
  })
})

/** Two engines on a 100 h recommendation, serviced at 900 and 960 h, at 1,010 h now. */
async function pair(name: string) {
  const { api } = app
  const { create, ok, day } = api
  const model = await create('shipkeeperModels', { manufacturer: 'Testwell', modelNumber: name })
  const template = await create('shipkeeperTemplates', { modelId: model, procedure: every(100, null, 'Change oil') })
  const hours = await create('shipkeeperMeters', { displayName: `${name} hours`, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const unit = async (side: string, at: number) => {
    const id = await create('shipkeeperComponents', { displayName: `${name} ${side}`, modelId: model, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
    const { id: schedule } = await inherited(api, id, template)
    await api.edit('shipkeeperDefinitions', schedule, { meterId: hours })
    await serviced(api, schedule, day(-90), hours, at)
    return { id, schedule: schedule as string }
  }
  const port = await unit('port', 900)
  const starboard = await unit('starboard', 960)
  await ok('recordReading', { meterId: hours, physicalReading: 1010 * HOUR, observedAt: new Date().toISOString() })
  return { model, template, hours, port, starboard }
}
const dueAt = async (schedule: string) => (await app.api.ok('getForecast', { definitionId: schedule })).due.usage / HOUR

describe('D32 to D35: models and recommendations', () => {
  it('gives each unit a schedule when a recommendation is added, and nothing to a variant', async () => {
    const { model, port, starboard } = await pair('R1')
    const page = await openAt(app, `#/equipment/models/${model}`, 'phone')
    await page.getByRole('link', { name: 'Add recommendation' }).click()
    await page.getByText('Each of the 2 installed units').waitFor()
    await page.getByLabel('Work to be done').fill('Replace coolant')
    await select(page, 'Repeats by date', 'A set time after each service')
    await page.getByRole('button', { name: 'Add recommendation' }).click()
    await page.getByText('Enter a whole number').waitFor()
    await page.getByRole('textbox', { name: 'Every' }).fill('24')
    await page.getByRole('button', { name: 'Add recommendation' }).click()
    await page.getByRole('link', { name: /Replace coolant/ }).waitFor()
    for (const { id } of [port, starboard]) expect(Object.keys(await app.api.list('shipkeeperDefinitions', { componentId: id }))).toHaveLength(2)

    await page.getByRole('link', { name: 'Add variant' }).click()
    await page.getByLabel('Variant').fill('Keel cooled')
    await page.getByRole('button', { name: 'Add model' }).click()
    await page.getByRole('heading', { name: 'Testwell R1 Keel cooled' }).waitFor()
    await page.getByText('None yet.').waitFor()
    await page.getByText('Other variants:').waitFor()
    await page.context().close()
  })

  it.each([
    ['keeping the old terms', 'Keep the old terms this time', 1000],
    ['using the new terms', 'Use the new terms', 1050]
  ])('reviews a changed interval with each open task, %s', async (_, choice, expected) => {
    const { template, port, starboard, model } = await pair(`V${expected}`)
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: port.schedule, notes: 'Filters are ordered' })
    const page = await openAt(app, `#/equipment/models/${model}/recommendations/${template}`, 'desktop')
    const review = async () => {
      await page.getByRole('textbox', { name: 'Every' }).fill('150')
      await page.getByRole('button', { name: 'Review the change' }).click()
      await page.getByText('This changes 2 schedules').waitFor()
    }
    await review()
    await page.getByText('Filters are ordered').waitFor()
    await page.getByText('1,110 h').waitFor()
    expect(await page.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true)
    // Abandoning the review changes nothing.
    page.once('dialog', (d) => void d.accept())
    await page.getByRole('link', { name: `Testwell V${expected}` }).click()
    expect(await dueAt(starboard.schedule)).toBe(1060)

    await page.goto(`${app.server.origin}/signalk-shipkeeper/#/equipment/models/${model}/recommendations/${template}`)
    await review()
    await page.getByRole('radio', { name: choice }).check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Recommendation saved.').waitFor()
    expect(await dueAt(starboard.schedule)).toBe(1110)
    expect(await app.api.read('shipkeeperTasks', task.id)).toMatchObject({ state: 'pending', notes: 'Filters are ordered', due: { usage: expected * HOUR } })
    await page.context().close()
  })

  it('asks again when the open task changes during the review', async () => {
    const { template, port, model } = await pair('S1')
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: port.schedule })
    const page = await openAt(app, `#/equipment/models/${model}/recommendations/${template}`, 'phone')
    await page.getByRole('textbox', { name: 'Every' }).fill('150')
    await page.getByRole('button', { name: 'Review the change' }).click()
    await page.getByRole('radio', { name: 'Use the new terms' }).check()
    await app.api.edit('shipkeeperTasks', task.id, { notes: 'Changed on the other tablet' })
    // It says what changed, and shows the old details until they are accepted.
    await page.getByRole('alert').getByText('The task “Change oil” was changed.').waitFor()
    expect(await page.getByText('Changed on the other tablet').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Use the current details' }).click()
    await page.getByText('Changed on the other tablet').waitFor()
    // The earlier choice was about the task as it was.
    expect(await page.getByRole('radio', { name: 'Use the new terms' }).isChecked()).toBe(false)
    await page.getByRole('radio', { name: 'Use the new terms' }).check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Recommendation saved.').waitFor()
    await page.context().close()
  })

  it('removes a recommendation after showing what ends', async () => {
    const { template, port, model } = await pair('D1')
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: port.schedule })
    const page = await openAt(app, `#/equipment/models/${model}/recommendations/${template}`, 'phone')
    await page.getByRole('button', { name: 'Review removal' }).click()
    await page.getByText('This open task will be canceled:').waitFor()
    await page.getByRole('button', { name: 'Remove and cancel the task' }).click()
    await page.getByRole('heading', { name: 'Testwell D1' }).waitFor()
    expect((await app.api.read('shipkeeperTasks', task.id)).state).toBe('canceled')
    expect((await app.api.read('shipkeeperDefinitions', port.schedule)).status).toBe('retired')
    await page.context().close()
  })
})

describe('D80: changing a model', () => {
  it.each([true, false])('carries the last service over only when schedules are matched (%s)', async (match) => {
    const { port } = await pair(match ? 'M1' : 'M2')
    const variant = await app.api.create('shipkeeperModels', { manufacturer: 'Testwell', modelNumber: match ? 'M1' : 'M2', variant: 'B' })
    const template = await app.api.create('shipkeeperTemplates', { modelId: variant, procedure: every(150, null, 'Change oil') })
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: port.schedule })
    const page = await openAt(app, `#/equipment/${port.id}/model`, 'phone')
    await pick(page, 'New model', match ? 'M1 B' : 'M2 B', `^Testwell ${match ? 'M1 B' : 'M2 B'}`)
    await page.getByText(/Counts from .*900 h/).waitFor()
    await page.getByText('This open task will be canceled.').waitFor()
    if (!match) {
      await select(page, 'Continue “Change oil” as', 'Do not continue')
      await page.getByText('It has no starting point.').waitFor()
    }
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Change model and cancel the task' }).click()
    await page.getByText('Model changed.').waitFor()
    const schedule = await inherited(app.api, port.id, template)
    const { due } = await app.api.ok('getForecast', { definitionId: schedule.id })
    expect(due.usage).toBe(match ? 1050 * HOUR : null)
    expect((await app.api.read('shipkeeperDefinitions', port.schedule)).status).toBe('retired')
    expect((await app.api.read('shipkeeperTasks', task.id)).state).toBe('canceled')
    expect((await app.api.ok('listServiceHistory', { componentId: port.id })).total).toBe(1)
    await page.context().close()
  })
})

/** Port → alternator, starter, and pump → impeller, with an inspection done and three things open. */
async function assembly(name: string) {
  const { api } = app
  const { create, ok, day } = api
  const at = { locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] }
  const part = (displayName: string, parentComponentId: string | null) => create('shipkeeperComponents', { displayName: `${name} ${displayName}`, parentComponentId, ...at })
  const engine = await part('engine', null)
  const alternator = await part('alternator', engine)
  const starter = await part('starter', engine)
  const pump = await part('pump', engine)
  const impeller = await part('impeller', pump)
  const target = { kind: 'component', id: engine }
  const schedule = await create('shipkeeperDefinitions', { target, ownProcedure: every(null, 1, 'Change oil') })
  await ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', date: day(-60) })
  const { task: oil } = await ok('createNextOccurrence', { definitionId: schedule })
  const repair = await create('shipkeeperTasks', { title: 'Repair the mount', target })
  await ok('recordService', { title: 'Inspect hoses', target, completion: { dateQuality: 'actual', serviceDate: day(-5) } })
  return { engine, alternator, starter, pump, impeller, schedule, oil: oil.id as string, repair }
}

describe('D06 and D07: replacing and retiring', () => {
  it.each(['narrow', 'phone', 'tablet', 'desktop'] as (Size | 'narrow')[])('replaces an engine, deciding on every part and task (%s)', async (size) => {
    const n = { narrow: 'N', phone: 'P', tablet: 'T', desktop: 'W' }[size]
    const a = await assembly(n)
    const page = await openAt(app, `#/equipment/${a.engine}`, size)
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Replace with a new unit' }).click()
    await page.getByLabel('Serial number').fill(`NEW-${n}`)
    await page.getByRole('button', { name: 'Next' }).click()

    await page.getByRole('heading', { name: 'Its parts' }).waitFor()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByText(`Choose what happens to ${n} alternator`).waitFor()
    await choose(page, `${n} alternator`, 'Move to the new unit')
    await choose(page, `${n} starter`, 'Retire with it')
    await choose(page, `${n} pump`, 'Keep aboard, separate')
    await page.getByText(`Keeps its own part, ${n} impeller.`).waitFor()
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Next' }).click()

    await page.getByRole('heading', { name: 'Open tasks' }).waitFor()
    expect(await page.getByRole('radiogroup', { name: 'What happens to Change oil' }).getByRole('radio', { name: 'Cancel it' }).isChecked()).toBe(true)
    await choose(page, 'What happens to Repair the mount', 'Move to the new unit')
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Next' }).click()

    await page.getByRole('list', { name: 'Installed' }).getByText(`${n} alternator`).waitFor()
    await page.getByRole('list', { name: 'Kept aboard on their own' }).getByText(`${n} impeller`).waitFor()
    await page.getByRole('list', { name: 'Retired, with their history' }).getByText(`${n} starter`).waitFor()
    await expectNoSideScroll(page)
    // The preview saved nothing.
    expect(await app.api.read('shipkeeperComponents', a.engine)).toMatchObject({ status: 'installed', revision: 1 })
    await page.getByRole('button', { name: 'Replace unit' }).click()
    await page.getByText('is now the installed unit.').waitFor()
    await block(page, 'Details').getByText(`NEW-${n}`).waitFor()

    const id = /equipment\/([0-9a-f-]{36})$/.exec(page.url())![1]!
    expect(id).not.toBe(a.engine)
    const { read } = app.api
    expect(await read('shipkeeperComponents', a.alternator)).toMatchObject({ parentComponentId: id, status: 'installed' })
    expect(await read('shipkeeperComponents', a.pump)).toMatchObject({ parentComponentId: null, status: 'installed' })
    expect(await read('shipkeeperComponents', a.impeller)).toMatchObject({ parentComponentId: a.pump, status: 'installed' })
    expect(await read('shipkeeperComponents', a.starter)).toMatchObject({ status: 'retired' })
    expect(await read('shipkeeperTasks', a.repair)).toMatchObject({ state: 'pending', target: { kind: 'component', id } })
    expect(await read('shipkeeperTasks', a.oil)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Component retired' } })
    expect((await read('shipkeeperDefinitions', a.schedule)).status).toBe('retired')
    // The old unit keeps its history, and the new one starts without any.
    await page.getByText('No service has been recorded.').waitFor()
    await block(page, 'Details').getByRole('link', { name: `${n} engine` }).click()
    await block(page, 'Service history').getByRole('link', { name: /Inspect hoses/ }).waitFor()
    await page.context().close()
  })

  it('can be done with the keyboard alone, and canceling changes nothing', async () => {
    const a = await assembly('K')
    const page = await openAt(app, `#/equipment/${a.engine}/retire`, 'desktop')
    /** Tabs to a control. Each must be reachable, so this gives up after a full round. */
    const reach = async (name: string | RegExp, role: 'button' | 'radio' = 'button') => {
      const wanted = page.getByRole(role, { name }).first()
      await wanted.waitFor()
      for (let i = 0; i < 60; i++) {
        if (await wanted.evaluate((el) => el === document.activeElement)) return
        await page.keyboard.press('Tab')
      }
      throw new Error(`Could not reach ${name} with Tab`)
    }
    const decide = async (part: string, downs: number) => {
      const first = page.getByRole('radiogroup', { name: part }).getByRole('radio').first()
      for (let i = 0; i < 60 && !(await first.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
      await page.keyboard.press('Space')
      for (let i = 0; i < downs; i++) await page.keyboard.press('ArrowDown')
    }
    await reach('Next')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Its parts' }).waitFor()
    // Keep aboard comes first, and retiring with it second.
    await decide('K alternator', 0)
    await decide('K pump', 1)
    await page.getByRole('radiogroup', { name: 'K impeller' }).waitFor()
    await decide('K impeller', 1)
    await decide('K starter', 0)
    await reach('Next')
    await page.keyboard.press('Enter')
    await page.getByText('so they will be canceled').waitFor()
    await reach('Next')
    await page.keyboard.press('Enter')
    await page.getByRole('list', { name: 'Retired, with their history' }).getByText('K impeller').waitFor()
    await reach('Back')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Open tasks' }).waitFor()
    expect((await app.api.read('shipkeeperComponents', a.engine)).status).toBe('installed')
    await reach('Next')
    await page.keyboard.press('Enter')
    await reach('Retire 3 units')
    await page.keyboard.press('Enter')
    await page.getByText('K engine was retired.').waitFor()
    for (const id of [a.engine, a.pump, a.impeller]) expect((await app.api.read('shipkeeperComponents', id)).status).toBe('retired')
    for (const id of [a.alternator, a.starter]) expect(await app.api.read('shipkeeperComponents', id)).toMatchObject({ status: 'installed', parentComponentId: null })
    expect((await app.api.read('shipkeeperTasks', a.repair)).state).toBe('canceled')
    await page.context().close()
  })

  it('asks about a part that is added meanwhile', async () => {
    const a = await assembly('L')
    const page = await openAt(app, `#/equipment/${a.engine}/retire`, 'phone')
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Retire with it' }).click()
    await choose(page, 'L impeller', 'Retire with it')
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Retire 5 units' }).waitFor()
    await app.api.create('shipkeeperComponents', { displayName: 'L heater', parentComponentId: a.engine, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] }, randomUUID())
    await page.getByRole('alert').getByText('L heater was added.').waitFor()
    expect(await page.getByRole('button', { name: 'Retire 5 units' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Use the current details' }).click()
    await page.getByText('Go back and choose what happens to L heater.').waitFor()
    expect(await page.getByRole('button', { name: 'Retire 5 units' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByRole('button', { name: 'Back' }).click()
    await choose(page, 'L heater', 'Keep aboard, separate')
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('button', { name: 'Retire 5 units' }).click()
    await page.getByText('L engine was retired.').waitFor()
    await page.context().close()
  })
})

it('had no script errors and made no outside requests', () => {
  expect(app.problems).toEqual([])
})
