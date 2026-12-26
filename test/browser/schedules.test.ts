// Schedules, upcoming maintenance and meters.
import { WebSocket } from 'ws'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, startApp } from './app.js'
import { ago, equip, every, meter, openAt, select, serviced } from './boat.js'
import { DETAIL, block, choose, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let e: Awaited<ReturnType<typeof equip>>
beforeAll(async () => {
  app = await startApp()
  e = await equip(app.api)
})
afterAll(() => app?.close())

const SIZES: Size[] = ['phone', 'tablet', 'desktop']
const forecast = (definitionId: string) => app.api.ok('getForecast', { definitionId })
const idIn = (page: Page, kind: string) => new RegExp(`${kind}/([0-9a-f-]{36})`).exec(page.url())?.[1]
/** A unit with no meter yet, in the engine room. */
const unitFor = (displayName: string) =>
  app.api.create('shipkeeperComponents', { displayName, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
/** A schedule on a meter of its own. */
async function metered(name: string, hours: number | null, procedure: object, more: object = {}) {
  const meterId = await meter(app.api, `${name} hours`, hours, more)
  const schedule = await app.api.create('shipkeeperDefinitions', { target: { kind: 'component', id: e.batteries[0] }, ownProcedure: procedure, meterId })
  return { meterId, schedule }
}

describe('D09 and D12: adding a schedule', () => {
  it.each([
    ['Equipment', 'PE-1001', 'Port engine', 'component'],
    ['Systems', 'Electrical', '^Electrical', 'system'],
    ['Locations', 'Salon', '^Salon', 'location'],
    ['Vessel', 'boat as a whole', 'Vessel', 'vessel']
  ])('accepts work for one target: %s', async (_, search, option, kind) => {
    const page = await openAt(app, '#/schedules/new', 'phone')
    await page.getByRole('button', { name: 'Add schedule' }).click()
    await page.getByText('Choose what this is for').waitFor()
    await page.getByText('Choose a date interval, a usage interval or both').waitFor()
    await pick(page, 'For', search, option)
    await page.getByLabel('Task to be done').fill(`Inspect the ${kind}`)
    await select(page, 'Repeats by date', 'The same date every year')
    await page.getByLabel('First date').fill(app.api.day(20))
    await page.getByRole('button', { name: 'Add schedule' }).click()
    await page.getByRole('heading', { name: `Inspect the ${kind}` }).waitFor()
    await block(page, 'Next due').getByText('in 20 days').waitFor()
    expect(await app.api.read('shipkeeperDefinitions', idIn(page, 'schedules')!)).toMatchObject({ target: { kind }, meterId: null })
    await page.context().close()
  })

  it('takes both intervals in the meter’s unit, with early notice', async () => {
    const hours = await meter(app.api, 'Washdown hours', 40)
    const page = await openAt(app, `#/schedules/new?target=component:${e.pump}`, 'desktop')
    await page.getByLabel('Task to be done').fill('Service the pump')
    await select(page, 'Repeats by date', 'A set time after each service')
    await page.getByRole('textbox', { name: 'Every' }).fill('12')
    await select(page, 'Repeats by usage', 'Running hours')
    await page.getByRole('textbox', { name: 'Or every' }).fill('100')
    await pick(page, 'Meter', 'Washdown')
    await page.getByLabel('Days of notice').fill('14')
    await page.getByLabel('Usage notice').fill('20')
    await page.getByRole('button', { name: 'Add schedule' }).click()
    await block(page, 'What and how often').getByText('Every 100 h or every 12 months, whichever comes first').waitFor()
    expect(await app.api.read('shipkeeperDefinitions', idIn(page, 'schedules')!)).toMatchObject({
      meterId: hours, calendarLeadDays: 14, usageLead: 20 * HOUR, procedure: { usage: { interval: 100 * HOUR }, calendar: { interval: 12, unit: 'month' } }
    })
    await page.context().close()
  })
})

describe('D14: where a schedule starts', () => {
  it.each(SIZES)('takes due now, a baseline or undecided, and records no service (%s)', async (size) => {
    const { schedule } = await metered(`Start ${size}`, 1500, every(100, null, `Service ${size}`))
    const page = await openAt(app, `#/schedules/${schedule}`, size)
    const start = async () => {
      await block(page, 'Starting point').getByRole('button').click()
      await page.getByRole('dialog').waitFor()
    }
    await page.getByRole('list', { name: 'What is missing' }).getByText('No meter reading for the last service').waitFor()
    await page.getByRole('button', { name: 'Choose a starting point' }).click()
    await page.getByRole('radio', { name: 'Count from a reading' }).check()
    await page.getByRole('button', { name: 'Save starting point' }).click()
    await page.getByText('Enter a reading').waitFor()
    await page.getByLabel(`Reading on Start ${size} hours then`).fill('1,500')
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Save starting point' }).click()
    await block(page, 'Next due').getByText('Due at 1,600 h · 100 h remaining').waitFor()

    await start()
    await page.getByRole('radio', { name: 'It is due now' }).check()
    await page.getByRole('button', { name: 'Save starting point' }).click()
    await block(page, 'Next due').getByText('No task has been created yet. Automatic tasks are off, so none is created by itself.').waitFor()

    await start()
    await page.getByRole('radio', { name: 'Not decided yet' }).check()
    await page.getByRole('button', { name: 'Save starting point' }).click()
    await block(page, 'Next due').getByText('Not known yet').waitFor()
    expect(await app.api.list('shipkeeperTasks', { definitionId: schedule })).toEqual({})
    await page.context().close()
  })

  it('asks for total usage once the counter has been changed', async () => {
    const { meterId, schedule } = await metered('Changed', 2450, every(100, null, 'Grease'))
    const { revision } = await app.api.read('shipkeeperMeters', meterId)
    await app.api.ok('confirmMeterReset', { meterId, expectedRevision: revision, kind: 'replacement', effectiveAt: ago(0.5), reason: 'Failed', finalCumulative: 2450 * HOUR, initialPhysical: 0 })
    const page = await openAt(app, `#/schedules/${schedule}`, 'phone')
    await page.getByRole('button', { name: 'Choose a starting point' }).click()
    await page.getByRole('radio', { name: 'Count from a reading' }).check()
    await page.getByLabel('Cumulative usage on Changed hours then').fill('2400')
    await page.getByRole('button', { name: 'Save starting point' }).click()
    // D67: the number on the counter comes first.
    await block(page, 'Next due').getByText('Due at 50 h (2,500 h cumulative) · 50 h remaining').waitFor()
    await page.context().close()
  })
})

describe('D11, D23 and D34: running a schedule', () => {
  it('creates the next task early, once, and keeps its due point', async () => {
    const { schedule } = await metered('Early', 950, every(100, null, 'Change filters'))
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
    const page = await openAt(app, `#/schedules/${schedule}`, 'phone')
    await page.getByRole('button', { name: 'Create the task now' }).click()
    await page.getByLabel('Notes').fill('Order filters first')
    await page.getByRole('button', { name: 'Create task' }).click()
    await settles(() => page.url()).toContain('#/tasks/')
    await page.goBack()
    await page.getByRole('link', { name: 'Open the task' }).waitFor()
    await page.getByText('To suspend this schedule, cancel its open task').waitFor()
    const tasks = Object.values<any>(await app.api.list('shipkeeperTasks', { definitionId: schedule }))
    expect(tasks).toMatchObject([{ state: 'pending', notes: 'Order filters first', due: { usage: 1000 * HOUR } }])
    await page.context().close()
  })

  it('suspends and resumes', async () => {
    const { schedule } = await metered('Pause', 10, every(100, null, 'Clean strainer'))
    const page = await openAt(app, `#/schedules/${schedule}`, 'desktop')
    await page.getByRole('button', { name: 'Suspend' }).click()
    await page.getByText('This schedule is suspended, so it creates no tasks.').waitFor()
    expect((await app.api.read('shipkeeperDefinitions', schedule)).status).toBe('suspended')
    await page.getByRole('button', { name: 'Resume' }).click()
    await page.getByRole('button', { name: 'Suspend' }).waitFor()
    expect((await app.api.read('shipkeeperDefinitions', schedule)).status).toBe('active')
    await page.context().close()
  })

  it.each(SIZES)('reviews changed terms against the open task (%s)', async (size) => {
    const { schedule } = await metered(`Terms ${size}`, 950, every(100, null, 'Check belts'))
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
    const page = await openAt(app, `#/schedules/${schedule}`, size)
    await page.getByRole('link', { name: 'Change', exact: true }).click()
    await page.getByRole('textbox', { name: 'Every' }).fill('40')
    await page.getByRole('button', { name: 'Review the change' }).click()
    // Another size's schedule, listed beside this one, may already say the same.
    const detail = page.locator(DETAIL)
    await detail.getByText('Every 40 h', { exact: true }).waitFor()
    await detail.getByText('Due now', { exact: true }).waitFor()
    await page.getByRole('radio', { name: 'Keep the old terms this time' }).check()
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Schedule saved.').waitFor()
    expect((await app.api.read('shipkeeperTasks', task.id)).due.usage).toBe(1000 * HOUR)
    expect((await app.api.read('shipkeeperDefinitions', schedule)).procedure.usage.interval).toBe(40 * HOUR)
    await page.context().close()
  })

  it('sends inherited terms to the model, and edits only the schedule’s own settings here', async () => {
    const page = await openAt(app, `#/schedules/${e.starboardImpeller}`, 'desktop')
    // It found the starboard engine's meter itself (D84).
    await block(page, 'Settings').getByRole('link', { name: 'Starboard engine hours' }).waitFor()
    expect(await block(page, 'What and how often').getByRole('link', { name: 'Change' }).getAttribute('href')).toContain(`/recommendations/${e.templates.impeller}`)
    await block(page, 'Settings').getByRole('button', { name: 'Edit' }).click()
    await page.getByLabel('Usage notice').fill('25')
    await page.getByRole('button', { name: 'Save settings' }).click()
    await block(page, 'Settings').getByRole('link', { name: 'Starboard engine hours' }).waitFor()
    expect(await app.api.read('shipkeeperDefinitions', e.starboardImpeller)).toMatchObject({ meterId: e.starboardHours, usageLead: 25 * HOUR, procedure: { usage: { interval: 300 * HOUR } } })
    await page.context().close()
  })

  it('links a schedule with conflicting evidence to its review', async () => {
    const { meterId, schedule } = await metered('Conflict', 990, every(100, null, 'Flush cooler'))
    await serviced(app.api, schedule, app.api.day(-100), meterId, 900)
    await app.api.ok('createNextOccurrence', { definitionId: schedule })
    await serviced(app.api, schedule, app.api.day(-5), meterId, 980)
    const page = await openAt(app, `#/schedules/${schedule}`, 'phone')
    expect(await page.getByRole('link', { name: 'Review it' }).getAttribute('href')).toBe(`#/schedules/${schedule}/review`)
    await page.context().close()
  })

  it('finds schedules by text, unit and state', async () => {
    const page = await openAt(app, `#/schedules?component=${e.starboard}`, 'desktop')
    const list = page.getByRole('list', { name: 'Schedules', exact: true })
    await page.getByText('2 schedules').waitFor()
    await page.getByRole('searchbox', { name: 'Search schedules' }).fill('impeller')
    await page.getByText('1 schedule', { exact: true }).waitFor()
    await list.getByRole('link', { name: /Replace impeller, Starboard engine/ }).click()
    await page.getByRole('heading', { name: 'Replace impeller' }).waitFor()
    await page.getByRole('button', { name: 'Remove filter: For: Starboard engine' }).click()
    await page.getByText('2 schedules').waitFor()
    await page.context().close()
  })
})

describe('Upcoming', () => {
  it.each(SIZES)('never puts dates and readings in one order, and explains due work without a task (%s)', async (size) => {
    const { create, ok, day } = app.api
    const unit = await create('shipkeeperComponents', { displayName: `Unit ${size}`, locationId: e.locations.salon, systemIds: [e.systems.dc] })
    const target = { kind: 'component', id: unit }
    const [a, b] = [await meter(app.api, `A ${size}`, 100), await meter(app.api, `B ${size}`, 500)]
    const add = async (procedure: object, start: object, meterId: string | null = null) => {
      const id = await create('shipkeeperDefinitions', { target, ownProcedure: procedure, meterId })
      await ok('setScheduleBaseline', { definitionId: id, expectedRevision: 1, ...start })
      return id
    }
    const baseline = (hours: number) => ({ choice: 'baseline', cumulativeReading: hours * HOUR })
    await add(every(null, 2, 'Later date'), { choice: 'baseline', date: day(-5) })
    await add(every(null, 1, 'Sooner date'), { choice: 'baseline', date: day(-5) })
    await add(every(100, 3, 'Both'), { ...baseline(90), date: day(-5) }, a)
    await add(every(100, null, 'On A, later'), baseline(80), a)
    await add(every(50, null, 'On A, sooner'), baseline(80), a)
    await add(every(100, null, 'On B'), baseline(450), b)
    const ready = await add(every(100, null, 'Already due'), { choice: 'dueNow' }, b)
    await create('shipkeeperDefinitions', { target, ownProcedure: every(null, 6, 'Never started') })

    const page = await openAt(app, `#/upcoming?component=${unit}`, size)
    const titles = (list: string) => page.getByRole('list', { name: list }).getByRole('link').evaluateAll((links) => links.map((l) => l.firstElementChild!.textContent))
    await page.getByRole('list', { name: 'By date' }).waitFor()
    await settles(() => titles(`By A ${size}`)).toEqual(['On A, sooner', 'On A, later'])
    expect(await titles('By date')).toEqual(['Sooner date', 'Later date', 'Both'])
    expect(await titles(`By B ${size}`)).toEqual(['On B'])
    await page.getByRole('list', { name: 'By date' }).getByText('Due at 190 h · 90 h remaining').waitFor()
    await expectNoSideScroll(page)

    await page.getByText('Unclear (1)').click()
    await page.getByRole('list', { name: 'Not clear when due' }).getByText('No date for the last service').waitFor()
    await page.getByText('Due (1)').click()
    await page.getByText('Automatic tasks are off, so nothing is created').waitFor()
    await page.getByRole('button', { name: `Create task: Already due, Unit ${size}` }).click()
    await page.getByText('Everything due has a task').waitFor()
    expect((await forecast(ready)).taskId).not.toBeNull()
    await page.context().close()
  })
})

describe('D18 to D21 and D66: meters', () => {
  it.each(SIZES)('enters a reading on the counter and shows the total beside it (%s)', async (size) => {
    const id = await meter(app.api, `Reading ${size}`, 2450)
    const page = await openAt(app, `#/equipment/meters/${id}`, size)
    // A new counter at zero.
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Counter reset or replaced' }).click()
    await page.getByLabel('First number after the change').fill('0')
    await page.getByText('New offset: 2,450 h').waitFor()
    await page.getByRole('button', { name: 'Confirm replacement' }).click()
    await page.getByText('Enter a reason').waitFor()
    await page.getByLabel('Reason').fill('New instrument panel')
    await page.getByRole('button', { name: 'Confirm replacement' }).click()
    await page.getByRole('list', { name: 'Counter changes' }).getByText('New instrument panel').waitFor()

    await page.getByRole('button', { name: 'Enter reading' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Meter reading').fill('150')
    await dialog.getByText('2,600 h').waitFor()
    await expectNoSideScroll(page)
    await dialog.getByRole('button', { name: 'Save reading' }).click()
    await block(page, 'Now').getByText('150 h', { exact: true }).waitFor()
    await block(page, 'Now').getByText('2,600 h', { exact: true }).waitFor()
    expect(await app.api.read('shipkeeperMeters', id)).toMatchObject({ physicalReading: 150 * HOUR, cumulativeReading: 2600 * HOUR })
    await page.context().close()
  })

  it.each(SIZES)('holds a lower reading until its owner says what happened (%s)', async (size) => {
    const { meterId, schedule } = await metered(`Held ${size}`, 2450, every(100, null, 'Service genset'))
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 2400 * HOUR })
    const page = await openAt(app, `#/equipment/meters/${meterId}`, size)
    await page.getByRole('button', { name: 'Enter reading' }).click()
    await page.getByRole('dialog').getByLabel('Meter reading').fill('49')
    await page.getByRole('button', { name: 'Save reading' }).click()
    const compare = page.getByRole('list', { name: 'Readings to compare' })
    await compare.getByText('Last accepted').waitFor()
    await compare.getByText('2,450 h').waitFor()
    await compare.getByText('49 h').waitFor()
    // A decrease alone changes nothing.
    expect(await app.api.read('shipkeeperMeters', meterId)).toMatchObject({ currentOffset: 0, physicalReading: 2450 * HOUR, reviewPending: true })
    await page.getByRole('button', { name: 'Reset or replaced' }).click()
    await page.getByLabel('First number after the change').fill('0')
    await page.getByText('The waiting reading of 49 h is accepted, as 2,499 h in total.').waitFor()
    await page.getByLabel('Reason').fill('New hour meter')
    await expectNoSideScroll(page)
    await page.getByRole('button', { name: 'Confirm replacement' }).click()
    await block(page, 'Now').getByText('2,499 h').waitFor()
    expect((await forecast(schedule)).due.usage).toBe(2500 * HOUR)
    await page.context().close()
  })

  it('discards a lower reading that was wrong', async () => {
    const id = await meter(app.api, 'Wrong', 800)
    await app.api.ok('recordReading', { meterId: id, physicalReading: 80 * HOUR, observedAt: ago(0.1) })
    const page = await openAt(app, `#/equipment/meters/${id}`, 'phone')
    await page.getByRole('button', { name: 'Discard lower reading' }).click()
    await page.getByText('80 h was discarded.').waitFor()
    await page.getByRole('list', { name: 'Recent readings' }).getByText('Discarded').waitFor()
    expect(await app.api.read('shipkeeperMeters', id)).toMatchObject({ reviewPending: false, physicalReading: 800 * HOUR })
    await page.context().close()
  })

  it('keeps a Signal K meter read only, and adjusts its offset with a preview', async () => {
    const path = 'propulsion.port.runTime'
    // Another program on the boat reports the engine's hours.
    const socket = new WebSocket(`${app.signalk.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${app.signalk.token('admin')}`)
    await new Promise((done, fail) => socket.on('open', done).on('error', fail))
    const report = (hours: number) =>
      socket.send(JSON.stringify({ context: 'vessels.self', updates: [{ timestamp: new Date().toISOString(), values: [{ path, value: hours * HOUR }] }] }))
    report(920)
    const page = await openAt(app, `#/equipment/${await unitFor('Feed engine')}`, 'desktop')
    await page.getByRole('button', { name: 'Add meter' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill('Port engine feed')
    await dialog.getByRole('radio', { name: 'Signal K only' }).check()
    await dialog.getByRole('button', { name: 'Add meter' }).click()
    await dialog.getByText('Choose a Signal K path').waitFor()
    await dialog.getByRole('combobox', { name: 'Signal K path' }).fill('runTime')
    await page.getByRole('option', { name: path }).click()
    await dialog.getByRole('button', { name: 'Add meter' }).click()
    await dialog.waitFor({ state: 'detached' })
    // Added on the equipment, it opens from there.
    await page.getByRole('list', { name: 'Meters' }).getByRole('link', { name: /Port engine feed/ }).click()
    await page.getByRole('heading', { name: 'Port engine feed' }).waitFor()
    const id = idIn(page, 'meters')!
    report(920)
    await block(page, 'Now').getByText('920 h').first().waitFor()
    await page.getByText('This meter is read only from Signal K.').waitFor()
    expect(await page.getByRole('button', { name: 'Enter reading' }).count()).toBe(0)
    const { observedAt } = await app.api.read('shipkeeperMeters', id)

    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Adjust offset' }).click()
    await page.getByRole('textbox', { name: 'Offset' }).fill('100')
    await page.getByText('Cumulative usage: 920 h → 1,020 h').waitFor()
    await page.getByLabel('Reason').fill('Hours before the new gauge')
    await page.getByRole('button', { name: 'Adjust offset' }).click()
    await block(page, 'Now').getByText('1,020 h').waitFor()
    expect(await app.api.read('shipkeeperMeters', id)).toMatchObject({ physicalReading: 920 * HOUR, cumulativeReading: 1020 * HOUR, observedAt })
    socket.close()
    await page.context().close()
  })

  it('refuses to delete a meter in use, and says why', async () => {
    // A schedule alone doesn't keep a meter (D84). A service counted on it does.
    await serviced(app.api, e.portOil, app.api.day(-30), e.portHours, 1000)
    const page = await openAt(app, `#/equipment/meters/${e.portHours}`, 'phone')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    await page.getByRole('button', { name: 'Delete meter' }).click()
    await page.getByText(/This meter is used by \d+ services/).waitFor()
    await page.context().close()
  })

  it('marks an old reading and edits its age limit', async () => {
    const { meterId, schedule } = await metered('Old', null, every(100, null, 'Old service'))
    await app.api.ok('recordReading', { meterId, physicalReading: 995 * HOUR, observedAt: ago(21 * 24) })
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
    const page = await openAt(app, `#/equipment/meters/${meterId}`, 'phone')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Edit meter' }).click()
    await page.getByRole('dialog').getByLabel('Reading counts as old after').fill('7')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('It is older than 7 days').waitFor()
    await page.getByRole('link', { name: /Old service/ }).click()
    await block(page, 'Next due').getByText('5 h remaining').waitFor()
    await block(page, 'Next due').getByText('The meter reading is old').waitFor()
    await block(page, 'Next due').getByText('Uncertain').waitFor()
    await page.context().close()
  })

  it('chooses between steps of a reading by radio buttons that say what each does', async () => {
    const page = await openAt(app, `#/equipment/${await unitFor('Radio engine')}`, 'phone')
    await page.getByRole('button', { name: 'Add meter' }).click()
    await page.getByRole('radio', { name: 'Signal K, or by hand' }).check()
    await page.getByText('you can also type one in when it is down').waitFor()
    await choose(page, 'Where readings come from', 'Entered by hand')
    await settles(() => page.getByRole('combobox', { name: 'Signal K path' }).count()).toBe(0)
    await page.context().close()
  })
})

describe('forms that stay open', () => {
  const go = (page: Page, hash: string) => page.evaluate((h) => void (location.hash = h), hash)
  /** Holds a request until the test lets it go. */
  async function hold(page: Page, url: string, answer?: object) {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route(url, async (route) => {
      await held
      await (answer ? route.fulfill({ json: answer }) : route.continue())
    })
    return release
  }

  it.each(['phone', 'desktop'] as Size[])('do not close by accident, and ask when there are entries (%s)', async (size) => {
    const id = await meter(app.api, `Careful ${size}`, 100)
    const page = await openAt(app, `#/equipment/meters/${id}`, size)
    const dialog = page.getByRole('dialog', { name: 'Enter reading' })
    const open = () => page.getByRole('button', { name: 'Enter reading' }).click()
    await open()
    await dialog.waitFor()
    // Measured once the dialog has finished opening.
    await settles(() => dialog.locator('button:visible').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().height < 43.9).map((b) => b.textContent || b.getAttribute('aria-label')))).toEqual([])
    // Nothing entered yet, so nothing to ask about.
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await open()
    await dialog.getByLabel('Meter reading').fill('101')
    if (size === 'desktop') {
      await page.mouse.click(5, 5)
      expect(await dialog.isVisible()).toBe(true)
    }
    for (const close of [() => page.keyboard.press('Escape'), () => dialog.getByRole('button', { name: 'Close' }).click(), () => dialog.getByRole('button', { name: 'Cancel' }).click()]) {
      await close()
      await page.getByText('Discard your entries?').waitFor()
      await page.getByRole('button', { name: 'Keep editing' }).click()
      await page.getByText('Discard your entries?').waitFor({ state: 'detached' })
      expect(await dialog.getByLabel('Meter reading').inputValue()).toBe('101')
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Discard' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await app.api.read('shipkeeperMeters', id)).physicalReading).toBe(100 * HOUR)
    await page.context().close()
  })

  it('keep the reading they opened with, and ask when the meter was changed elsewhere', async () => {
    const id = await meter(app.api, 'Shared tablet', 500)
    const page = await openAt(app, `#/equipment/meters/${id}`, 'desktop')
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Adjust offset' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: 'Offset' }).fill('100')
    await dialog.getByLabel('Reason').fill('Old gauge')
    // A newer reading does not move the numbers under the person's hands.
    await app.api.ok('recordReading', { meterId: id, physicalReading: 510 * HOUR, observedAt: ago(0.1) })
    await page.locator('dd', { hasText: '510 h' }).first().waitFor()
    await dialog.getByText('Cumulative usage: 500 h → 600 h').waitFor()
    const { revision } = await app.api.read('shipkeeperMeters', id)
    await app.api.ok('adjustMeterOffset', { meterId: id, expectedRevision: revision, offset: 40 * HOUR, reason: 'Other tablet' })
    await dialog.getByRole('alert').getByText('Its offset is now 40 h.').waitFor()
    const save = dialog.getByRole('button', { name: 'Adjust offset' })
    expect(await save.isDisabled()).toBe(true)
    await dialog.getByRole('button', { name: 'Use the current details' }).click()
    await dialog.getByText('Cumulative usage: 550 h → 610 h').waitFor()
    expect(await dialog.getByRole('textbox', { name: 'Offset' }).inputValue()).toBe('100')
    await save.click()
    await dialog.waitFor({ state: 'detached' })
    expect(await app.api.read('shipkeeperMeters', id)).toMatchObject({ currentOffset: 100 * HOUR, physicalReading: 510 * HOUR })
    await page.context().close()
  })

  it('offer no amount until the meter’s unit is known, then use that unit', async () => {
    const path = 'propulsion.wing.runTime'
    const meterId = await app.api.create('shipkeeperMeters', { displayName: 'Wing feed', quantity: { kind: 'runtime' }, sourceMode: 'signalkWithFallback', path })
    const schedule = await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: every(1, null, 'Purge'), meterId })
    // A page that shows no meters, so the unit is first asked for below.
    const page = await openAt(app, '#/people', 'phone')
    const release = await hold(page, '**/propulsion/wing/runTime/meta', { units: 's', displayUnits: { formula: 'value / 60', inverseFormula: 'value * 60', symbol: 'min', displayFormat: '0' } })
    await go(page, `#/schedules/${schedule}/edit`)
    await page.getByRole('status', { name: 'Loading meters' }).waitFor()
    expect(await page.getByRole('textbox', { name: 'Every' }).count()).toBe(0)
    release()
    const interval = page.getByRole('textbox', { name: 'Every' })
    await interval.waitFor()
    expect(await interval.inputValue()).toBe('60')
    await interval.fill('90')
    await page.getByRole('button', { name: 'Review the change' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByText('Schedule saved.').waitFor()
    expect((await app.api.read('shipkeeperDefinitions', schedule)).procedure.usage.interval).toBe(90 * 60)
    await page.context().close()
  })

  it('leave a person where they went when a save answers late', async () => {
    const { schedule } = await metered('Late', 950, every(100, null, 'Late service'))
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
    const page = await openAt(app, `#/schedules/${schedule}`, 'phone')
    const release = await hold(page, '**/next')
    await page.getByRole('button', { name: 'Create the task now' }).click()
    const sent = page.waitForRequest('**/next')
    await page.getByRole('button', { name: 'Create task' }).click()
    await sent
    await go(page, '#/documents')
    await page.getByRole('heading', { name: 'Documents' }).waitFor()
    release()
    await page.getByText('Your earlier change was saved.').waitFor()
    expect(page.url()).toContain('#/documents')
    expect(Object.keys(await app.api.list('shipkeeperTasks', { definitionId: schedule }))).toHaveLength(1)
    await page.context().close()
  })
})

it('had no script errors and made no outside requests', () => {
  expect(app.problems).toEqual([])
})

describe('D85: schedules by rule', () => {
  it("D85: lists a model's recommendation once, with each unit's schedule beneath it", async () => {
    await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: every(null, 12, 'Renew the registration') })
    const page = await openAt(app, `#/schedules?search=${encodeURIComponent('Change engine oil')}`, 'desktop')
    const list = page.getByRole('list', { name: 'Schedules', exact: true })
    // A search opens what it found.
    const oil = list.getByRole('region', { name: 'Change engine oil' })
    await oil.getByRole('link', { name: /Port engine/ }).waitFor()
    expect(await oil.count()).toBe(1)
    await oil.getByRole('link', { name: /Starboard engine/ }).waitFor()
    // Each unit is set in from the recommendation it is under.
    const left = async (text: string) => (await oil.getByText(text).first().boundingBox())!.x
    expect(await left('Port engine')).toBeGreaterThan((await left('Change engine oil')) + 8)
    // The engine's own schedule is the one it opens.
    await oil.getByRole('link', { name: /Port engine/ }).click()
    await page.getByRole('heading', { name: 'Change engine oil' }).waitFor()
    expect(await app.api.read('shipkeeperDefinitions', idIn(page, 'schedules')!)).toMatchObject({ templateId: e.templates.oil, target: { id: e.port } })
    // Without a search, a group opens and closes, and the one holding the open schedule stays open.
    await page.goto(page.url().replace(/\?.*$/, ''))
    const model = list.getByRole('button', { name: /^Within Northwind Marine D6-300/ })
    await settles(() => model.getAttribute('aria-expanded')).toBe('true')
    await model.click()
    await settles(() => oil.count()).toBe(0)
    await model.click()
    await oil.waitFor()
    const vessel = list.getByRole('button', { name: 'Within Vessel' })
    if ((await vessel.getAttribute('aria-expanded')) === 'false') await vessel.click()
    await list.locator('li', { has: page.getByRole('button', { name: 'Within Vessel' }) }).getByRole('link', { name: /Renew the registration/ }).waitFor()
    await page.context().close()
  })

  it('D85: opens the details of a model, a recommendation and what a schedule is for from their headings', async () => {
    await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: every(null, 24, 'Survey the hull') })
    const page = await openAt(app, `#/schedules/recommendations/${e.templates.oil}`, 'desktop')
    const list = page.getByRole('list', { name: 'Schedules', exact: true })
    const title = (name: string | RegExp) => page.getByRole('heading', { level: 1, name }).waitFor()
    const current = list.locator('[aria-current="true"]')
    // Arriving at a recommendation opens the model it is under, and selects it.
    await title('Change engine oil')
    await settles(() => current.innerText()).toContain('Change engine oil')
    const units = page.getByRole('list', { name: 'Units' })
    await units.getByRole('link', { name: /Port engine/ }).waitFor()
    await units.getByRole('link', { name: /Starboard engine/ }).waitFor()
    // An arrow folds, and leaves the details as they are.
    const address = page.url()
    const arrow = list.getByRole('button', { name: 'Within Change engine oil' })
    const before = await arrow.getAttribute('aria-expanded')
    await arrow.click()
    await settles(() => arrow.getAttribute('aria-expanded')).toBe(before === 'true' ? 'false' : 'true')
    expect(page.url()).toBe(address)

    await list.getByRole('link', { name: /^Northwind Marine D6-300/ }).click()
    await title(/^Northwind Marine D6-300/)
    await settles(() => current.innerText()).toContain('Northwind Marine D6-300')
    await page.getByRole('list', { name: 'Recommended maintenance' }).getByRole('link', { name: /Change engine oil/ }).waitFor()
    expect(await page.getByRole('link', { name: 'Open the model' }).getAttribute('href')).toBe(`#/equipment/models/${e.diesel}`)

    await list.getByRole('link', { name: /^Vessel/ }).click()
    await title('Vessel')
    await page.getByRole('list', { name: 'Its schedules' }).getByRole('link', { name: /Survey the hull/ }).click()
    await title('Survey the hull')
    await page.context().close()
  })

  it.each(['phone', 'desktop'] as Size[])('D85: edits and removes a recommendation without leaving Schedules (%s)', async (size) => {
    const modelId = await app.api.create('shipkeeperModels', { manufacturer: 'Tidewell', modelNumber: `T-${size}` })
    await app.api.create('shipkeeperComponents', { displayName: `Tidewell ${size}`, modelId, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
    const rule = await app.api.create('shipkeeperTemplates', { modelId, procedure: every(null, 6, 'Clean the screen') })
    const page = await openAt(app, `#/schedules/recommendations/${rule}`, size)
    await page.getByRole('list', { name: 'Units' }).getByRole('link', { name: `Tidewell ${size}` }).waitFor()
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Task to be done').fill('Rinse the screen')
    await page.getByRole('button', { name: /^Save/ }).click()
    await page.getByRole('heading', { level: 1, name: 'Rinse the screen' }).waitFor()
    expect(new URL(page.url()).hash).toBe(`#/schedules/recommendations/${rule}`)
    await expectNoSideScroll(page)

    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await page.getByRole('button', { name: 'Review removal' }).click()
    await page.getByRole('button', { name: 'Remove recommendation' }).click()
    const list = page.getByRole('list', { name: 'Schedules', exact: true })
    await list.waitFor()
    await settles(() => new URL(page.url()).hash).not.toContain(rule)
    await settles(() => list.getByText('Rinse the screen').count()).toBe(0)
    expect(Object.values<any>(await app.api.list('shipkeeperTemplates', { modelId }))).toEqual([])
    // Going back to it says that it is gone, under a heading.
    await page.goto(`${page.url().split('#')[0]}#/schedules/recommendations/${rule}`)
    await page.getByText('Not found').waitFor()
    await page.getByRole('heading', { level: 1, name: 'Recommended maintenance' }).waitFor()
    // Its schedule is retired, and is listed under the unit.
    await page.goto(`${page.url().split('#')[0]}#/schedules?status=retired&search=tidewell+${size}`)
    await list.getByRole('link', { name: /Its recommendation was removed/ }).waitFor()
    await page.context().close()
  })

  it('D85: shows the schedules in use whatever the list’s status filter, and retired ones apart', async () => {
    const modelId = await app.api.create('shipkeeperModels', { manufacturer: 'Tidewell', modelNumber: 'R-9' })
    const unit = (displayName: string) => app.api.create('shipkeeperComponents', { displayName, modelId, locationId: e.locations.engineRoom, systemIds: [e.systems.propulsion] })
    await unit('Kept pump')
    const old = await unit('Old pump')
    const rule = await app.api.create('shipkeeperTemplates', { modelId, procedure: every(null, 6, 'Grease the shaft') })
    await app.api.ok('retireComponent', { componentId: old, expectedRevision: 1 })
    const page = await openAt(app, `#/schedules/recommendations/${rule}`, 'desktop')
    const [units, retired] = [page.getByRole('list', { name: 'Units' }), page.getByRole('list', { name: 'Retired', exact: true })]
    await units.getByRole('link', { name: /Kept pump/ }).waitFor()
    await retired.getByRole('link', { name: /Old pump/ }).waitFor()
    await page.getByRole('combobox', { name: 'Status' }).selectOption('retired')
    await settles(() => page.url()).toContain('status=retired')
    const list = page.getByRole('list', { name: 'Schedules', exact: true })
    await list.getByRole('button', { name: 'Within Grease the shaft' }).click()
    await list.getByRole('link', { name: /Grease the shaft, Old pump/ }).waitFor()
    await units.getByRole('link', { name: /Kept pump/ }).waitFor()
    await page.goto(`${page.url().split('#')[0]}#/schedules/models/${modelId}?status=retired`)
    await page.getByRole('list', { name: 'Recommended maintenance' }).getByText('1 unit · 1 retired').waitFor()
    // A target that is not there is not one without schedules.
    await page.goto(`${page.url().split('#')[0]}#/schedules/for/component:${rule}`)
    await page.getByText('Not found').waitFor()
    await page.context().close()
  })

  it('D85: keeps its heading, and says so, when the meters cannot be loaded', async () => {
    const id = await unitFor('Bilge blower')
    await app.api.create('shipkeeperDefinitions', { target: { kind: 'component', id }, ownProcedure: every(null, 12, 'Clean the blower') })
    const page = await openAt(app, '#/people', 'phone')
    await page.route(/shipkeeperMeters|records\/meters/, (route) => route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } }))
    await page.goto(`${page.url().split('#')[0]}#/schedules/for/component:${id}`)
    await page.reload()
    await page.getByText('Could not load names and meters').waitFor()
    await page.getByRole('heading', { level: 1, name: 'Bilge blower' }).waitFor()
    await page.locator('main header').getByRole('link').first().waitFor()
    await page.context().close()
  })

  it('D85: scrolls the list to the schedule a link opens', async () => {
    for (let i = 0; i < 30; i++) {
      const target = { kind: 'component', id: await unitFor(`Spare part ${String(i).padStart(2, '0')}`) }
      await app.api.create('shipkeeperDefinitions', { target, ownProcedure: every(null, 12, `Inspect spare ${i}`) })
    }
    const last = await app.api.create('shipkeeperDefinitions', { target: { kind: 'component', id: await unitFor('Zinc anode') }, ownProcedure: every(null, 12, 'Replace the zinc anode') })
    const page = await openAt(app, `#/schedules/${last}`, 'desktop')
    const row = page.getByRole('list', { name: 'Schedules', exact: true }).getByRole('link', { name: /Replace the zinc anode/ })
    await settles(() => row.evaluate((a) => {
      const [r, p] = [a.getBoundingClientRect(), a.closest('[data-list-pane]')!.getBoundingClientRect()]
      return r.top >= p.top && r.bottom <= p.bottom
    })).toBe(true)
    await page.context().close()
  })

  it.each(['a link opens', 'opens by itself'])('D85, D91: does not take someone who scrolls the list to a schedule that %s and whose row comes later', async (how) => {
    await Promise.all(Array.from({ length: 30 }, async (_, i) =>
      app.api.create('shipkeeperDefinitions', { target: { kind: 'component', id: await unitFor(`Spare hose ${i}`) }, ownProcedure: every(null, 12, `Inspect hose ${i}`) })))
    const { id } = Object.values<any>(await app.api.list('shipkeeperDefinitions')).find((d) => d.templateId && d.status === 'active')
    const page = await openAt(app, '#/upcoming', 'desktop')
    await page.goto('about:blank')
    let arrive = () => {}
    const arrived = new Promise<void>((done) => (arrive = done))
    await page.route('**/resources/shipkeeperTemplates', async (route) => (await arrived, route.continue()))
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/schedules${how === 'a link opens' ? `/${id}` : ''}`)
    const list = page.locator('[data-list-pane] [data-list-body]')
    await list.getByText('Your own').waitFor()
    await list.hover()
    await page.mouse.wheel(0, 50_000)
    await settles(() => list.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop))).toBeLessThan(2)
    expect(await list.locator('[aria-current="true"]').count()).toBe(0)
    const top = await list.evaluate((e) => e.scrollTop)
    expect(top).toBeGreaterThan(300)
    arrive()
    await list.locator('[aria-current="true"]').waitFor()
    await page.waitForTimeout(300)
    expect(await list.evaluate((e) => e.scrollTop)).toBeGreaterThanOrEqual(top)
    await page.context().close()
  })
})

describe('D17: meters on their equipment', () => {
  it('D17: adds a meter, enters a reading and deletes it from the equipment, which it never leaves', async () => {
    const pump = await unitFor('Bilge pump')
    const page = await openAt(app, `#/equipment/${pump}`, 'desktop')
    await page.getByRole('button', { name: 'Add meter' }).click()
    const dialog = page.getByRole('dialog')
    // The equipment is chosen already. Its name comes once the equipment is loaded.
    await settles(() => dialog.getByLabel('Equipment it measures').first().inputValue()).toBe('Bilge pump')
    await dialog.getByLabel('Name').fill('Bilge pump cycles')
    await select(page, 'Counts', 'Cycles')
    await dialog.getByRole('button', { name: 'Add meter' }).click()
    await dialog.waitFor({ state: 'detached' })
    const meters = page.getByRole('list', { name: 'Meters' })
    await meters.getByRole('link', { name: /Bilge pump cycles/ }).waitFor()
    const [meter] = Object.values<any>(await app.api.list('shipkeeperMeters')).filter((m) => m.componentId === pump)
    expect(meter).toMatchObject({ displayName: 'Bilge pump cycles', quantity: { kind: 'cycles' } })

    await page.getByRole('button', { name: 'Actions for Bilge pump cycles' }).click()
    await page.getByRole('menuitem', { name: 'Enter reading' }).click()
    await page.getByRole('dialog').getByLabel('Meter reading').fill('42')
    await page.getByRole('button', { name: 'Save reading' }).click()
    await meters.getByText('42 cycles').waitFor()
    expect(page.url()).toContain(`#/equipment/${pump}`)

    await page.getByRole('button', { name: 'Actions for Bilge pump cycles' }).click()
    await page.getByRole('menuitem', { name: 'Delete…' }).click()
    await page.getByRole('button', { name: 'Delete meter' }).click()
    await page.getByText('Bilge pump cycles was deleted.').waitFor()
    await meters.waitFor({ state: 'detached' })
    expect(Object.values<any>(await app.api.list('shipkeeperMeters')).some((m) => m.id === meter.id)).toBe(false)
    await page.context().close()
  })
})

it('puts the age limit and its unit on one line, half each, without a label for the unit', async () => {
  const page = await openAt(app, `#/equipment/${await unitFor('Age unit')}`, 'desktop')
  await page.getByRole('button', { name: 'Add meter' }).click()
  const dialog = page.getByRole('dialog')
  const age = (await dialog.getByRole('textbox', { name: 'Reading counts as old after' }).boundingBox())!
  const unit = (await dialog.getByLabel('Counted in').first().boundingBox())!
  expect(Math.abs(age.y - unit.y)).toBeLessThan(2)
  expect(unit.x).toBeGreaterThan(age.x + age.width)
  expect(Math.abs(age.width - unit.width)).toBeLessThan(age.width * 0.1)
  expect(await dialog.getByText('Counted in').count()).toBe(0)
  // The label covers both, on one line above them.
  const label = (await dialog.getByText('Reading counts as old after', { exact: true }).boundingBox())!
  expect(label.height).toBeLessThan(32)
  expect(label.y + label.height).toBeLessThan(age.y)
  await page.context().close()
})

it('D17: leads back from a meter to its equipment, beside the tree', async () => {
  const pump = await unitFor('Back pump')
  await app.api.create('shipkeeperMeters', { componentId: pump, displayName: 'Back pump hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const page = await openAt(app, `#/equipment/${pump}`, 'desktop')
  await page.getByRole('list', { name: 'Meters' }).getByRole('link', { name: /Back pump hours/ }).click()
  await page.getByRole('heading', { level: 1, name: 'Back pump hours' }).waitFor()
  await page.getByRole('link', { name: 'Back pump', exact: true }).first().click()
  await page.getByRole('heading', { level: 1, name: 'Back pump' }).waitFor()
  expect(page.url()).toContain(`#/equipment/${pump}`)
  await page.context().close()
})
