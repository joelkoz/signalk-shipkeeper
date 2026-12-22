// What the equipment, schedule and meter views promise must be what happens,
// and nothing that is missing may look like an answer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, expectNoSideScroll, startApp } from './app.js'
import { ago, bind, equip, every, inherited, meter, openAt, select, serviced } from './boat.js'
import { block, choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
beforeAll(async () => {
  app = await startApp()
  e = await equip(app.api)
})
afterAll(() => app?.close())

const at = () => ({ locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
const unit = (displayName: string, more: object = {}) => app.api.create('shipkeeperComponents', { displayName, ...at(), ...more })
const own = (targetId: string, ownProcedure: object, meterId: string | null = null) =>
  app.api.create('shipkeeperDefinitions', { target: { kind: 'component', id: targetId }, ownProcedure, meterId })
const start = async (definitionId: string, more: object) => {
  const { revision } = await app.api.read('shipkeeperDefinitions', definitionId)
  await app.api.ok('setScheduleBaseline', { definitionId, expectedRevision: revision, choice: 'baseline', ...more })
}
const read = (type: string, id: string) => app.api.read(type, id)
const refuse = (page: Page, url: string) =>
  page.route(url, (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
/** Holds matching requests until the test lets them go. */
async function hold(page: Page, url: string) {
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(url, async (route) => (await held, route.continue()))
  return release
}
/** A connected meter whose unit the server gives in another unit of time. */
const timed = async (page: Page, name: string, path: string, seconds: number, symbol: string) => {
  const id = await app.api.create('shipkeeperMeters', { displayName: name, quantity: { kind: 'runtime' }, sourceMode: 'signalkWithFallback', path })
  await page.route(`**/${path.replaceAll('.', '/')}/meta`, (route) =>
    route.fulfill({ json: { units: 's', displayUnits: { formula: `value / ${seconds}`, inverseFormula: `value * ${seconds}`, symbol, displayFormat: '0.0' } } })
  )
  return id
}
const go = (page: Page, hash: string) => page.evaluate((h) => void (location.hash = h), hash)
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
/** The choice or field that has focus. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const group = document.activeElement?.closest('[role=radiogroup]')
    return group ? document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent : (document.activeElement?.getAttribute('data-path') ?? null)
  })

describe('changing the terms of a schedule', () => {
  it('reads a changed quantity in its own unit, not the meter’s (1)', async () => {
    const hours = await meter(app.api, 'Kind hours', 10)
    const id = await own(e.pump, every(100, null, 'Kind changes'), hours)
    const page = await openAt(app, `#/schedules/${id}/edit`, 'phone')
    await select(page, 'Repeats by usage', 'Distance')
    await button(page, 'Review the change').click()
    await page.getByText('Every 100 nmi', { exact: true }).waitFor()
    await button(page, 'Save changes').click()
    await page.getByText('Schedule saved.').waitFor()
    expect((await read('shipkeeperDefinitions', id)).procedure.usage).toMatchObject({ quantity: { kind: 'distance' }, interval: 100 * 1852 })
    await page.context().close()
  })

  it('keeps the unit something was typed in when the meter is changed elsewhere (2)', async () => {
    const hours = await meter(app.api, 'Typed in hours', 10)
    const id = await own(e.pump, every(100, null, 'Typed'), hours)
    const page = await openAt(app, '#/people', 'desktop')
    const minutes = await timed(page, 'Shown in minutes', 'propulsion.review.runTime', 60, 'min')
    await go(page, `#/schedules/${id}/edit`)
    const interval = page.getByRole('textbox', { name: 'Every' })
    await interval.fill('150')
    await bind(app.api, id, minutes)
    await page.getByRole('alert').getByText('Shown in minutes').waitFor()
    await page.getByRole('textbox', { name: 'Every' }).locator('xpath=..').getByText('h', { exact: true }).waitFor()
    await button(page, 'Review the change').click()
    await page.getByText('Every 150 h', { exact: true }).waitFor()
    await button(page, 'Save changes').click()
    await page.getByText('Schedule saved.').waitFor()
    expect((await read('shipkeeperDefinitions', id)).procedure.usage.interval).toBe(150 * HOUR)
    await page.context().close()
  })

  it('shows the quantity of an owner-defined meter, and only meters that fit (19)', async () => {
    const custom = (displayName: string, name: string, unitName: string) =>
      app.api.create('shipkeeperMeters', { displayName, quantity: { kind: 'custom', name, unit: unitName }, sourceMode: 'manual' })
    const drops = await custom('Anchor counter', 'Anchor drops', 'drops')
    await custom('Chain counter', 'Chain out', 'feet')
    const page = await openAt(app, '#/schedules/new', 'phone')
    await pick(page, 'For', 'RP-55', 'Raw water pump')
    await page.getByLabel('Task to be done').fill('Grease the gypsy')
    await select(page, 'Repeats by usage', 'Something else')
    await page.getByLabel('What is measured').fill('chain out')
    await page.getByRole('textbox', { name: 'Unit' }).fill('feet')
    await page.getByRole('combobox', { name: 'Meter' }).or(page.getByRole('textbox', { name: 'Meter' })).first().click()
    await page.getByRole('option', { name: /Chain counter/ }).waitFor()
    expect(await page.getByRole('option', { name: /Anchor counter/ }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByLabel('What is measured').fill('')
    await page.getByRole('textbox', { name: 'Unit' }).fill('')
    await pick(page, 'Meter', 'Anchor counter')
    await settles(() => page.getByLabel('What is measured').inputValue()).toBe('Anchor drops')
    expect(await page.getByRole('textbox', { name: 'Unit' }).inputValue()).toBe('drops')
    // A meter that measures something else does not stay behind, looking chosen.
    const chosen = page.getByRole('combobox', { name: 'Meter' }).or(page.getByRole('textbox', { name: 'Meter' })).first()
    await select(page, 'Repeats by usage', 'Cycles')
    await settles(() => chosen.inputValue()).toBe('')
    await select(page, 'Repeats by usage', 'Something else')
    await pick(page, 'Meter', 'Anchor counter')
    await page.getByRole('textbox', { name: 'Every', exact: true }).fill('300')
    await button(page, 'Add schedule').click()
    await page.getByText('Every 300 drops').waitFor()
    const id = /schedules\/([0-9a-f-]{36})/.exec(page.url())![1]!
    expect(await read('shipkeeperDefinitions', id)).toMatchObject({ meterId: drops, procedure: { usage: { interval: 300, quantity: { name: 'Anchor drops', unit: 'drops' } } } })
    await page.context().close()
  })

  it('keeps a usage notice exact while other meters are tried (20)', async () => {
    const hours = await meter(app.api, 'Notice hours', 10)
    const id = await own(e.pump, every(100, null, 'Notice'), hours)
    await app.api.edit('shipkeeperDefinitions', id, { usageLead: 10 * HOUR })
    const page = await openAt(app, '#/people', 'desktop')
    await timed(page, 'Notice in days', 'propulsion.notice.runTime', 86400, 'd')
    await go(page, `#/schedules/${id}`)
    await block(page, 'Settings').getByRole('button', { name: 'Edit' }).click()
    const notice = page.getByLabel('Usage notice')
    await settles(() => notice.inputValue()).toBe('10')
    await pick(page, 'Meter', 'Notice in days')
    await settles(() => notice.inputValue()).toBe('0.4')
    await pick(page, 'Meter', 'Notice hours')
    await settles(() => notice.inputValue()).toBe('10')
    await button(page, 'Save settings').click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect(await read('shipkeeperDefinitions', id)).toMatchObject({ usageLead: 10 * HOUR, meterId: hours })
    await page.context().close()
  })

  it('marks estimates, names each task’s choice and waits for what it refers to (16, 21, 22)', async () => {
    const hours = await meter(app.api, 'Estimate hours', 950)
    const id = await own(e.pump, every(100, null, 'Estimated'), hours)
    await start(id, { cumulativeReading: 900 * HOUR, usageQuality: 'estimated' })
    await app.api.ok('createNextOccurrence', { definitionId: id })
    const page = await openAt(app, `#/schedules/${id}/edit`, 'phone')
    await page.getByRole('textbox', { name: 'Every' }).fill('150')
    await button(page, 'Review the change').click()
    await page.getByText('1,050 h (estimated)').first().waitFor()
    await page.getByRole('radiogroup', { name: /Raw water pump/ }).waitFor()

    const blocked = await openAt(app, '#/people', 'phone')
    await refuse(blocked, '**/resources/shipkeeperMeters')
    await go(blocked, `#/equipment/${e.port}/model`)
    await blocked.getByLabel('Remove the model instead').check()
    await blocked.getByText(/Could not load names and meters/).waitFor()
    expect(await button(blocked, /Remove model/).count()).toBe(0)
    await page.context().close()
    await blocked.context().close()
  })
})

/** An engine on a model with one recommendation, with a service, and another model to move it to. */
async function misidentified(name: string, old: object, next: object, service: { date: string | null; at: number | null }) {
  const { create } = app.api
  const [a, b] = [await create('shipkeeperModels', { manufacturer: 'Remodel', modelNumber: name, variant: 'A' }), await create('shipkeeperModels', { manufacturer: 'Remodel', modelNumber: name, variant: 'B' })]
  const [from, to] = [await create('shipkeeperTemplates', { modelId: a, procedure: old }), await create('shipkeeperTemplates', { modelId: b, procedure: next })]
  const engine = await unit(`${name} engine`, { modelId: a })
  const hours = await meter(app.api, `${name} hours`, 950)
  const { id: schedule } = await inherited(app.api, engine, from)
  await bind(app.api, schedule, hours)
  await serviced(app.api, schedule, service.date, hours, service.at)
  return { a, b, from, to, engine, schedule }
}
const chooseModel = async (page: Page, engine: string, name: string) => {
  await go(page, `#/equipment/${engine}/model`)
  // The whole name, so the offer to add a new model is never taken for it.
  await pick(page, 'New model', name, `^Remodel ${name}`)
  return block(page, 'Schedules that begin')
}

describe('changing a model (3)', () => {
  it('promises nothing for an undated reading that becomes a calendar interval', async () => {
    const c = await misidentified('Q1', every(100, null, 'Service'), every(null, 12, 'Service'), { date: null, at: 920 })
    const page = await openAt(app, '#/people', 'phone')
    const begins = await chooseModel(page, c.engine, 'Q1 B')
    await begins.getByText('Every 12 months').waitFor()
    expect(await begins.getByText('Counts from').count()).toBe(0)
    await begins.getByText('Nothing can be carried over').waitFor()
    await begins.getByText('It has no starting point.').waitFor()
    await page.getByText('1 new without a starting point').waitFor()
    await button(page, 'Change model').click()
    await page.getByText('Model changed.').waitFor()
    const { id } = await inherited(app.api, c.engine, c.to)
    expect((await app.api.ok('getForecast', { definitionId: id })).reasons).toContain('missingCalendarBaseline')
    await page.context().close()
  })

  it.each([true, false])('says a fixed date follows its own dates (matched: %s)', async (matched) => {
    const name = matched ? 'F1' : 'F2'
    const first = app.api.day(60)
    const c = await misidentified(name, every(100, null, 'Service'), { title: 'Service', calendar: { kind: 'fixedAnnual', firstDate: first } }, { date: app.api.day(-20), at: 920 })
    const page = await openAt(app, '#/people', 'desktop')
    const begins = await chooseModel(page, c.engine, `${name} B`)
    if (!matched) await select(page, 'Continue', 'Do not continue')
    await begins.getByText(/^Every year on/).waitFor()
    // Neither is true of a fixed date: it carries nothing over, and its first date is its start.
    expect(await begins.getByText('Counts from').count()).toBe(0)
    expect(await page.getByText('without a starting point').count()).toBe(0)
    await begins.getByText('Follows its own dates.').waitFor()
    await begins.getByText(/^Next due:/).waitFor()
    await page.context().close()
  })

  it('does not call a schedule that comes back with its history new', async () => {
    const c = await misidentified('B1', every(100, null, 'Service'), every(150, null, 'Service'), { date: app.api.day(-20), at: 920 })
    const change = async (modelId: string, matches: object[]) => {
      const review = await app.api.ok('reviewModelChange', { componentId: c.engine, modelId })
      await app.api.ok('changeComponentModel', { componentId: c.engine, expectedRevision: review.revision, modelId, matches })
    }
    await change(c.b, [])
    const page = await openAt(app, '#/people', 'phone')
    const begins = await chooseModel(page, c.engine, 'B1 A')
    await select(page, 'Continue', 'Do not continue')
    await begins.getByText('Every 100 h').waitFor()
    expect(await page.getByText('without a starting point').count()).toBe(0)
    await begins.getByText('It resumes with its own history.').waitFor()
    await begins.getByText('Next due: at 1,020 h').waitFor()
    await button(page, 'Change model').click()
    await page.getByText('Model changed.').waitFor()
    expect((await app.api.ok('getForecast', { definitionId: c.schedule })).due.usage).toBe(1020 * HOUR)
    await page.context().close()
  })

  it('names each choice, and asks before Cancel throws the choices away (15, 22)', async () => {
    const c = await misidentified('C1', every(100, null, 'Service'), every(150, null, 'Service'), { date: app.api.day(-20), at: 920 })
    const page = await openAt(app, `#/equipment/${c.engine}`, 'desktop')
    const begins = await chooseModel(page, c.engine, 'C1 B')
    await begins.getByText(/Counts from .*920 h/).waitFor()
    await page.getByRole('combobox', { name: 'Continue “Service” as' }).or(page.getByRole('textbox', { name: 'Continue “Service” as' })).first().waitFor()
    await begins.getByText('Next due: at 1,070 h').waitFor()
    let asked = 0
    page.on('dialog', (d) => void (asked++, d.dismiss()))
    await button(page, 'Cancel').click()
    await settles(() => asked).toBe(1)
    await settles(() => page.url()).toContain('/model')
    await page.context().close()
  })
})

describe('settling a meter', () => {
  const waiting = async (name: string, ...readings: number[]) => {
    const id = await meter(app.api, name, null)
    for (const [i, h] of [2450, ...readings].entries()) {
      await app.api.ok('recordReading', { meterId: id, physicalReading: h * HOUR, observedAt: ago(readings.length + 1 - i) })
    }
    return id
  }
  const reset = async (page: Page, first: string) => {
    await button(page, 'Reset or replaced').click()
    await page.getByLabel('First number after the change').fill(first)
    await page.getByLabel('Reason').fill('New counter')
  }

  it('says when a waiting reading still needs review after a reset (4)', async () => {
    const id = await waiting('Too low', 10)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await reset(page, '50')
    const result = page.getByRole('status', { name: 'Result' })
    await result.getByText('The waiting reading of 10 h still needs your review').waitFor()
    await result.getByText('Afterwards: 50 h on the counter, 2,450 h in total').waitFor()
    await button(page, 'Confirm replacement').click()
    await page.getByText('A waiting reading still needs your review.').waitFor()
    expect(await read('shipkeeperMeters', id)).toMatchObject({ physicalReading: 50 * HOUR, cumulativeReading: 2450 * HOUR, reviewPending: true })
    await page.context().close()
  })

  it('says when a waiting reading is discarded, because it came before the change (4)', async () => {
    const id = await waiting('Too early', 10)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'desktop')
    await reset(page, '0')
    const result = page.getByRole('status', { name: 'Result' })
    await result.getByText('is accepted, as 2,460 h in total').waitFor()
    // An hour after the reading was taken, by the clock the field shows.
    const field = page.getByLabel('Changed at')
    const later = new Date(Date.parse(`${await field.inputValue()}:00Z`) + 30 * 60_000).toISOString().slice(0, 16)
    await field.fill(later)
    await result.getByText('is discarded, because it was taken before the change').waitFor()
    await button(page, 'Confirm replacement').click()
    await page.getByRole('list', { name: 'Counter changes' }).getByText('New counter').waitFor()
    expect((await app.api.ok('listReadings', { meterId: id })).find((r: any) => r.physicalReading === 10 * HOUR).status).toBe('dismissed')
    await page.context().close()
  })

  it('says which waiting readings a discard accepts (12)', async () => {
    const id = await waiting('Mixed', 49, 2460)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await page.getByText('The lower readings are wrong. 49 h is discarded. 2,460 h fits and is accepted.').waitFor()
    await page.getByText('2,450 h is discarded. 49 h and 2,460 h fit and are accepted.').waitFor()
    await expectNoSideScroll(page)
    await button(page, 'Discard lower readings').click()
    await page.getByText('49 h was discarded. 2,460 h was accepted.').waitFor()
    expect(await read('shipkeeperMeters', id)).toMatchObject({ physicalReading: 2460 * HOUR, reviewPending: false })
    await page.context().close()
  })

  it('takes the number on screen as the same reading (11)', async () => {
    const id = await meter(app.api, 'Rounded', 920.04)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await button(page, 'Enter reading').click()
    await page.getByText('Last time it was 920 h.').waitFor()
    await page.getByRole('dialog').getByLabel('Meter reading').fill('920')
    await button(page, 'Save reading').click()
    await page.getByText('Reading saved.').waitFor()
    expect(await read('shipkeeperMeters', id)).toMatchObject({ reviewPending: false, physicalReading: 920.04 * HOUR })
    await page.context().close()
  })

  it.each([600, 10, 5400])('renames a meter without touching an age limit of %i s (10)', async (maxAgeSeconds) => {
    const id = await meter(app.api, `Aged ${maxAgeSeconds}`, 5, { maxAgeSeconds })
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await button(page, 'More').click()
    await page.getByRole('menuitem', { name: 'Edit meter' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill(`Renamed ${maxAgeSeconds}`)
    await button(page, 'Save changes').click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('heading', { name: `Renamed ${maxAgeSeconds}` }).first().waitFor()
    expect(await read('shipkeeperMeters', id)).toMatchObject({ displayName: `Renamed ${maxAgeSeconds}`, maxAgeSeconds })
    await page.context().close()
  })

  it('takes a negative offset before the first reading', async () => {
    const id = await meter(app.api, 'Second-hand counter', null)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await button(page, 'More').click()
    await page.getByRole('menuitem', { name: 'Adjust offset' }).click()
    await page.getByRole('textbox', { name: 'Offset' }).fill('-300')
    await page.getByText('The first reading will have -300 h added.').waitFor()
    await page.getByLabel('Reason').fill('It came with 300 h on it')
    await button(page, 'Adjust offset').click()
    await page.getByRole('list', { name: 'Counter changes' }).getByText('It came with 300 h on it').waitFor()
    await app.api.ok('recordReading', { meterId: id, physicalReading: 320 * HOUR, observedAt: new Date().toISOString() })
    await block(page, 'Now').getByText('20 h', { exact: true }).waitFor()
    await page.context().close()
  })

  it('reports counter changes and names that could not be loaded (17)', async () => {
    const page = await openAt(app, '#/people', 'phone')
    await refuse(page, '**/offsets')
    await go(page, `#/equipment/meters/${e.portHours}`)
    await page.getByText('Could not load counter changes').waitFor()
    await page.context().close()

    // A fresh page, with no names loaded yet.
    const list = await openAt(app, '#/people', 'phone')
    await refuse(list, '**/resources/shipkeeperLocations')
    await go(list, '#/schedules?search=port+engine')
    await list.getByText('Could not load names and meters').waitFor()
    expect(await list.getByText('No schedules match').count()).toBe(0)
    await list.context().close()
  })
})

describe('one schedule', () => {
  it('does not offer a starting reading from another meter (5)', async () => {
    const [one, two] = [await meter(app.api, 'D one', 1500), await meter(app.api, 'D two', 20)]
    const id = await own(e.pump, every(100, null, 'Moved'), one)
    await start(id, { cumulativeReading: 1450 * HOUR })
    await bind(app.api, id, two)
    const page = await openAt(app, `#/schedules/${id}`, 'phone')
    await block(page, 'Starting point').getByText('1,450 h on D one, which this schedule no longer uses').waitFor()
    await button(page, 'Choose a starting point').click()
    const reading = page.getByLabel('Reading on D two then')
    await reading.waitFor()
    expect(await reading.inputValue()).toBe('')
    await button(page, 'Save starting point').click()
    await page.getByText('Enter a reading').waitFor()
    await page.context().close()
  })

  const ahead = async (name: string) => {
    const hours = await meter(app.api, `${name} hours`, 950)
    const id = await own(e.pump, every(100, null, name), hours)
    await start(id, { cumulativeReading: 900 * HOUR })
    return id
  }
  it('puts a returned task back as it was, showing who has it and its notes (8)', async () => {
    const id = await ahead('Returned')
    const robin = await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Robin Vale' })
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: id, assigneeId: robin, notes: 'Wait for the gasket' })
    await app.api.ok('returnTaskToForecast', { taskId: task.id, expectedRevision: task.revision })
    const page = await openAt(app, `#/schedules/${id}`, 'phone')
    await button(page, 'Put it on the task list').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Wait for the gasket').waitFor()
    await dialog.getByText('Robin Vale').waitFor()
    expect(await dialog.getByRole('textbox').count()).toBe(0)
    await button(page, 'Put it back').click()
    await settles(() => page.url()).toContain(`#/tasks/${task.id}`)
    expect(await read('shipkeeperTasks', task.id)).toMatchObject({ state: 'pending', assigneeId: robin, notes: 'Wait for the gasket' })
    await page.context().close()
  })

  it('keeps what was typed for a task that someone else created first (8)', async () => {
    const id = await ahead('Raced')
    const page = await openAt(app, `#/schedules/${id}`, 'desktop')
    const release = await hold(page, '**/next')
    await button(page, 'Create the task now').click()
    await page.getByLabel('Notes').fill('Buy two filters')
    const sent = page.waitForRequest('**/next')
    await button(page, 'Create task').click()
    await sent
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: id, notes: 'Already mine' })
    release()
    await page.getByText('This task already exists').waitFor()
    expect(await page.getByLabel('Notes').inputValue()).toBe('Buy two filters')
    expect(await page.getByRole('link', { name: 'the task', exact: true }).getAttribute('href')).toBe(`#/tasks/${task.id}`)
    expect((await read('shipkeeperTasks', task.id)).notes).toBe('Already mine')
    await page.context().close()
  })
})

describe('the component page (7)', () => {
  it('opens a list that holds exactly what was counted', async () => {
    const engine = await unit('Counted engine')
    const part = await unit('Counted pump', { parentComponentId: engine })
    const [later, due, unclear] = [await own(part, every(null, 12, 'Later')), await own(part, every(null, 1, 'Due already')), await own(engine, every(null, 6, 'Unknown'))]
    await start(later, { date: app.api.day(-5) })
    await start(due, { date: app.api.day(-90) })
    const page = await openAt(app, `#/equipment/${engine}`, 'phone')
    const heading = block(page, 'Upcoming maintenance').getByRole('link', { name: /^Upcoming maintenance/ })
    await settles(() => heading.textContent()).toBe('Upcoming maintenance3')
    await heading.click()
    await page.getByRole('heading', { name: 'Upcoming', level: 1 }).waitFor()
    await page.getByRole('link', { name: /Unknown/ }).waitFor()
    const listed = await page.locator('main ul a[href*="#/schedules/"]').evaluateAll((links) => links.map((a) => /schedules\/([0-9a-f-]{36})/.exec(a.getAttribute('href')!)![1]))
    expect(listed.sort()).toEqual([later, due, unclear].sort())

    // Direct only leaves the pump's out, in the count and in the list.
    await page.goBack()
    await page.getByRole('switch', { name: 'Include subcomponents' }).click()
    await settles(() => heading.textContent()).toBe('Upcoming maintenance1')
    await heading.click()
    await page.getByRole('link', { name: /Unknown/ }).waitFor()
    expect(await page.getByRole('link', { name: /Later/ }).count()).toBe(0)
    await page.context().close()
  })

  it('still leads to a schedule whose only task is overdue', async () => {
    const engine = await unit('Busy engine')
    const id = await own(engine, every(null, 1, 'Overdue service'))
    await start(id, { date: app.api.day(-90) })
    await app.api.ok('createNextOccurrence', { definitionId: id })
    const page = await openAt(app, `#/equipment/${engine}`, 'desktop')
    const upcoming = block(page, 'Upcoming maintenance')
    await upcoming.getByText('Nothing coming up.').waitFor()
    expect(await page.getByText('No active schedules.').count()).toBe(0)
    await upcoming.getByRole('link', { name: 'All schedules of this unit itself' }).click()
    await page.getByRole('list', { name: 'Schedules', exact: true }).getByRole('link', { name: /^Overdue service/ }).waitFor()
    await page.context().close()
  })
})

describe('retiring and replacing', () => {
  const next = (page: Page) => button(page, 'Next').click()

  it('waits until the result has been shown (6)', async () => {
    const id = await unit('Held preview')
    const page = await openAt(app, `#/equipment/${id}/retire`, 'phone')
    const release = await hold(page, '**/retirement/preview')
    await next(page)
    await page.getByRole('heading', { name: 'Check the result' }).waitFor()
    expect(await button(page, 'Retire unit').isDisabled()).toBe(true)
    release()
    await page.getByRole('list', { name: 'Retired, with their history' }).getByText('Held preview').waitFor()
    await button(page, 'Retire unit').click()
    await page.getByText('Held preview was retired.').waitFor()
    await page.context().close()
  })

  it('does not go on after a preview that was refused (6)', async () => {
    const id = await unit('Refused preview')
    const page = await openAt(app, `#/equipment/${id}/retire`, 'desktop')
    await refuse(page, '**/retirement/preview')
    await next(page)
    await page.getByText('Could not load the result').waitFor()
    expect(await button(page, 'Retire unit').isDisabled()).toBe(true)
    await page.context().close()
  })

  it('follows a unit that was moved elsewhere, and shows the new unit in full (13)', async () => {
    const parent = await unit('Moved parent')
    const id = await unit('Moved pump', { parentComponentId: parent, modelId: e.diesel })
    const page = await openAt(app, `#/equipment/${id}/replace`, 'phone')
    await page.getByLabel('Serial number').fill('NEW-77')
    await app.api.edit('shipkeeperComponents', id, { locationId: e.locations.salon })
    await button(page, 'Use the current details').click()
    await settles(() => page.getByRole('combobox', { name: 'Location' }).or(page.getByRole('textbox', { name: 'Location' })).first().inputValue()).toBe('Salon')
    expect(await page.getByLabel('Serial number').inputValue()).toBe('NEW-77')
    await next(page)
    for (const text of ['Salon', 'Propulsion', 'NEW-77', 'Moved parent', 'Northwind Marine D6-300 Heat exchanger']) await page.locator('dd', { hasText: text }).first().waitFor()
    await expectNoSideScroll(page)
    await button(page, 'Replace unit').click()
    await page.getByText('is now the installed unit.').waitFor()
    const created = /equipment\/([0-9a-f-]{36})$/.exec(page.url())![1]!
    expect(await read('shipkeeperComponents', created)).toMatchObject({ locationId: e.locations.salon, parentComponentId: parent })
    await page.context().close()
  })

  it('goes to the first choice that is missing (14)', async () => {
    const id = await unit('Crowded engine')
    for (let i = 1; i <= 9; i++) await unit(`Crowded part ${i}`, { parentComponentId: id })
    const page = await openAt(app, `#/equipment/${id}/retire`, 'phone')
    await next(page)
    await choose(page, 'Crowded part 1', 'Retire with it')
    await button(page, 'Next').scrollIntoViewIfNeeded()
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await next(page)
    const missing = page.getByText('Choose what happens to Crowded part 2')
    await missing.waitFor()
    await settles(() => focused(page)).toContain('Crowded part 2')
    await settles(() => page.getByRole('radiogroup', { name: 'Crowded part 2' }).evaluate((g) => g.getBoundingClientRect().top >= -80 && g.getBoundingClientRect().top < innerHeight - 120)).toBe(true)

    page.on('dialog', (d) => void d.accept())
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${e.alternator}/replace`)
    await page.getByLabel('Name').fill('')
    await next(page)
    await settles(() => focused(page)).toBe('displayName')
    await page.context().close()
  })

  it('asks before Cancel throws the choices away (15)', async () => {
    const id = await unit('Canceled engine')
    const page = await openAt(app, `#/equipment/${id}`, 'desktop')
    await go(page, `#/equipment/${id}/replace`)
    await page.getByLabel('Serial number').fill('KEEP-1')
    let asked = 0
    page.on('dialog', (d) => void (asked++, d.dismiss()))
    await button(page, 'Cancel').click()
    await settles(() => asked).toBe(1)
    expect(await page.getByLabel('Serial number').inputValue()).toBe('KEEP-1')
    await page.context().close()
  })

  it('explains a check that failed, and offers it again (18)', async () => {
    const id = await unit('Unchecked engine')
    const page = await openAt(app, `#/equipment/${id}/retire`, 'phone')
    await button(page, 'Next').waitFor()
    await refuse(page, `**/${id}/retirement`)
    await unit('Something unrelated')
    await page.getByText('Could not check for changes').waitFor()
    expect(await button(page, 'Next').isDisabled()).toBe(true)
    await page.unroute(`**/${id}/retirement`)
    await button(page, 'Try again').click()
    await settles(() => button(page, 'Next').isDisabled()).toBe(false)
    await page.context().close()
  })

  it('names the unit of each task that is canceled or moved (24)', async () => {
    const id = await unit('Twin engine')
    const part = await unit('Twin pump', { parentComponentId: id })
    for (const target of [id, part]) await app.api.create('shipkeeperTasks', { title: 'Change oil', target: { kind: 'component', id: target } })
    const page = await openAt(app, `#/equipment/${id}/retire`, 'desktop')
    await next(page)
    await choose(page, 'Twin pump', 'Retire with it')
    await next(page)
    await next(page)
    await page.getByText('Change oil (Twin engine)').waitFor()
    await page.getByText('Change oil (Twin pump)').waitFor()
    await page.context().close()
  })

  it('replaces a unit with the keyboard alone', async () => {
    const id = await unit('Keyed engine')
    const [pump, starter] = [await unit('Keyed pump', { parentComponentId: id }), await unit('Keyed starter', { parentComponentId: id })]
    const repair = await app.api.create('shipkeeperTasks', { title: 'Repair the mount', target: { kind: 'component', id } })
    const page = await openAt(app, `#/equipment/${id}/replace`, 'desktop')
    await button(page, 'Next').waitFor()
    /** Tabs until a control has focus. Every one must be within reach. */
    const reach = async (control: ReturnType<Page['locator']>) => {
      await control.waitFor()
      for (let i = 0; i < 80; i++) {
        if (await control.evaluate((el) => el === document.activeElement)) return
        await page.keyboard.press('Tab')
      }
      throw new Error('Not reachable with Tab')
    }
    const press = async (name: string) => (await reach(button(page, name)), page.keyboard.press('Enter'))
    const decide = async (group: string, downs: number) => {
      await reach(page.getByRole('radiogroup', { name: group }).getByRole('radio').first())
      await page.keyboard.press('Space')
      for (let i = 0; i < downs; i++) await page.keyboard.press('ArrowDown')
    }
    await reach(page.getByLabel('Serial number'))
    await page.keyboard.type('KEY-9')
    await press('Next')
    await page.getByRole('heading', { name: 'Its parts' }).waitFor()
    await decide('Keyed pump', 0)
    await decide('Keyed starter', 2)
    await press('Next')
    await page.getByRole('heading', { name: 'Open tasks' }).waitFor()
    await reach(page.getByRole('radiogroup', { name: 'What happens to Repair the mount' }).getByRole('radio', { name: 'Cancel it' }))
    await page.keyboard.press('ArrowDown')
    await press('Next')
    await page.getByRole('list', { name: 'Installed' }).getByText('Keyed pump').waitFor()
    await press('Replace unit')
    await page.getByText('is now the installed unit.').waitFor()
    const created = /equipment\/([0-9a-f-]{36})$/.exec(page.url())![1]!
    expect(await read('shipkeeperComponents', created)).toMatchObject({ serialNumber: 'KEY-9', replacesId: id })
    expect((await read('shipkeeperComponents', pump)).parentComponentId).toBe(created)
    expect((await read('shipkeeperComponents', starter)).status).toBe('retired')
    expect((await read('shipkeeperTasks', repair)).target.id).toBe(created)
    await page.context().close()
  })
})

describe('models and recommendations', () => {
  const recommended = async (name: string) => {
    const model = await app.api.create('shipkeeperModels', { manufacturer: 'Oldname', modelNumber: name })
    return { model, template: await app.api.create('shipkeeperTemplates', { modelId: model, procedure: { ...every(100, null, 'Change oil'), description: 'Use the long funnel.' } }) }
  }

  it('keeps unsaved edits while a removal is reviewed (9)', async () => {
    const { model, template } = await recommended('K1')
    const page = await openAt(app, `#/equipment/models/${model}/recommendations/${template}`, 'phone')
    await page.getByLabel('Task to be done').fill('Change oil and filter')
    await button(page, 'Review removal').click()
    await button(page, 'Keep it').click()
    expect(await page.getByLabel('Task to be done').inputValue()).toBe('Change oil and filter')
    // Once it is gone there is nothing left to lose, so nothing asks.
    let asked = 0
    page.on('dialog', (d) => void (asked++, d.dismiss()))
    const release = await hold(page, '**/remove')
    await button(page, 'Review removal').click()
    await button(page, 'Remove recommendation').click()
    await settles(() => button(page, 'Keep it').isDisabled()).toBe(true)
    release()
    await page.getByRole('heading', { name: 'Oldname K1' }).waitFor()
    expect(asked).toBe(0)
    await page.context().close()
  })

  it('shows the terms as text to an account that can only read, and says so (23)', async () => {
    const { model, template } = await recommended('R1')
    const page = await app.open(`#/equipment/models/${model}/recommendations/${template}`, { as: 'reader', size: 'phone' })
    await page.getByText('Your account can view but not change these records.').waitFor()
    await page.getByText('Every 100 h').waitFor()
    await page.getByText('Use the long funnel.').waitFor()
    expect(await page.getByRole('textbox').count()).toBe(0)
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/equipment/${e.starter}/retire`)
    await page.getByRole('heading', { name: 'Retire Starter motor' }).waitFor()
    await page.getByText('Your account can view but not change these records.').waitFor()
    await page.context().close()
  })

  it('renames a model on every unit of it', async () => {
    const { model } = await recommended('N1')
    const id = await unit('Renamed unit', { modelId: model })
    const page = await openAt(app, `#/equipment/models/${model}`, 'phone')
    await button(page, 'Edit').click()
    await page.getByLabel('Manufacturer').fill('')
    await page.getByRole('button', { name: 'Save model' }).click()
    await page.getByText('Enter the manufacturer').waitFor()
    await page.getByLabel('Manufacturer').fill('Newname')
    await page.getByRole('button', { name: 'Save model' }).click()
    await page.getByRole('heading', { name: 'Newname N1' }).waitFor()
    await go(page, `#/equipment/${id}`)
    await block(page, 'Details').getByRole('link', { name: 'Newname N1' }).waitFor()
    await page.context().close()
  })

  it('links a manual to a model, where each of its units shows it, and a page to a recommendation', async () => {
    const { model, template } = await recommended('L1')
    const id = await unit('Documented unit', { modelId: model })
    await app.api.create('shipkeeperDocuments', { title: 'Workshop manual', type: 'manual', sourceKind: 'external', locator: 'Shelf' })
    const page = await openAt(app, `#/equipment/models/${model}`, 'phone')
    const link = async () => {
      await button(page, 'Link a document').click()
      await pick(page, 'Document', 'Workshop manual')
    }
    await link()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Link', exact: true }).click()
    await block(page, 'Manuals').getByRole('link', { name: 'Workshop manual' }).waitFor()
    await go(page, `#/equipment/${id}`)
    await block(page, 'Documents').getByRole('link', { name: /Workshop manual.*Manual for this model/ }).waitFor()

    await go(page, `#/equipment/models/${model}/recommendations/${template}`)
    await link()
    await page.keyboard.press('Escape')
    await page.getByLabel('Page or section').fill('Page 42')
    await page.getByRole('button', { name: 'Link', exact: true }).click()
    await block(page, 'Where this comes from').getByText('Workshop manual, Page 42').waitFor()
    await button(page, 'Unlink Workshop manual').click()
    await page.getByText('No source linked.').waitFor()
    expect((await read('shipkeeperModels', model)).manualIds).toHaveLength(1)
    await page.context().close()
  })

  it('corrects when a retired unit was removed', async () => {
    const id = await unit('Old heater', { installedOn: app.api.day(-400) })
    await app.api.ok('retireComponent', { componentId: id, expectedRevision: 1 })
    const page = await openAt(app, `#/equipment/${id}/edit`, 'phone')
    await page.getByLabel('Removed on').fill(app.api.day(-30))
    await button(page, 'Save changes').click()
    await settles(async () => (await read('shipkeeperComponents', id)).removedOn).toBe(app.api.day(-30))
    await page.context().close()
  })

  it('marks the field that would make a loop', async () => {
    const page = await openAt(app, `#/equipment/${e.port}/edit`, 'phone')
    await pick(page, 'Part of', 'IM-7', 'Impeller')
    await button(page, 'Save changes').click()
    await page.getByText('Check the marked fields.').waitFor()
    const field = page.getByRole('combobox', { name: 'Part of' }).or(page.getByRole('textbox', { name: 'Part of' })).first()
    expect(await field.getAttribute('aria-invalid')).toBe('true')
    await settles(() => field.evaluate((el) => el === document.activeElement)).toBe(true)
    await page.context().close()
  })
})

it('gives notices titles that can be read in either scheme', async () => {
  const id = await unit('Contrast engine')
  for (const dark of [false, true]) {
    const page = await openAt(app, `#/equipment/${id}/retire`, 'phone', dark)
    await button(page, 'Next').waitFor()
    const title = page.getByText('Something changed while this was open')
    let n = 0
    await settles(async () => {
      // The page hears of changes once its stream is open, which can be a moment after it is drawn.
      await app.api.edit('shipkeeperComponents', id, { serialNumber: `C-${dark}-${n++}` })
      return title.waitFor({ timeout: 1000 }).then(() => true, () => false)
    }).toBe(true)
    const ratio = await title.evaluate((el) => {
      const rgb = (css: string) => {
        const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
        context.fillStyle = css
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data]
      }
      const light = (c: number[]) => {
        const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const [a, b] = [light(rgb(getComputedStyle(el).color)), light(rgb(getComputedStyle(el.closest('[role=alert]')!).backgroundColor))]
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    })
    expect(ratio, dark ? 'dark' : 'light').toBeGreaterThan(4.5)
    await page.context().close()
  }
})

it('had no script errors and made no outside requests', () => {
  expect(app.problems).toEqual([])
})

describe('D34: wording alone', () => {
  it('D34: saves new wording at once, and asks for a review only when the intervals change', async () => {
    const { create, ok } = app.api
    const modelId = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'W-1' })
    const template = await create('shipkeeperTemplates', { modelId, procedure: every(null, 12, 'Grease the winch') })
    const winch = await create('shipkeeperComponents', { displayName: 'Anchor winch', modelId, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
    const schedule = await inherited(app.api, winch, template)
    await ok('setScheduleBaseline', { definitionId: schedule.id, expectedRevision: schedule.revision, choice: 'dueNow' })
    const { task } = await ok('createNextOccurrence', { definitionId: schedule.id })
    const { due } = await read('shipkeeperTasks', task.id)
    const page = await openAt(app, `#/equipment/models/${modelId}/recommendations/${template}`, 'desktop')
    const instructions = page.getByRole('textbox', { name: 'Instructions' })
    await instructions.fill('Use marine grease.')
    await settles(() => button(page, 'Review the change').count()).toBe(0)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Recommendation saved.').waitFor()
    expect(await read('shipkeeperTasks', task.id)).toMatchObject({ title: 'Grease the winch', description: 'Use marine grease.', due })
    // A new interval is a change to when it is due, so it is reviewed first.
    await go(page, `#/equipment/models/${modelId}/recommendations/${template}`)
    await page.getByRole('textbox', { name: 'Every' }).fill('6')
    await button(page, 'Review the change').waitFor()
    expect(await page.getByRole('button', { name: 'Save', exact: true }).count()).toBe(0)
    await page.context().close()
  })
})
