// What a second review of the views found. Each of these failed before it was fixed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { ago, bind, every, meter, select, serviced } from './boat.js'
import { block, choose, settles, shot } from './helpers.js'
import type { Locator, Page } from './playwright.js'
import { region } from './records.js'

let app: App
const vessel = { kind: 'vessel' }
beforeAll(async () => {
  app = await startApp()
})
afterAll(() => app?.close())

const own = (title: string, procedure: object, more: object = {}) => app.api.create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title, ...procedure }, ...more })
const yearly = { calendar: { kind: 'elapsed', interval: 1, unit: 'year' } }
const read = (type: string, id: string) => app.api.read(`shipkeeper${type}`, id)
const revision = async (type: string, id: string) => (await read(type, id)).revision as number
const done = (definitionId: string, serviceDate: string) => app.api.ok('recordService', { definitionId, completion: { serviceDate, dateQuality: 'actual' } })
const next = async (definitionId: string) => (await app.api.ok('createNextOccurrence', { definitionId })).task.id as string
const complete = async (taskId: string, completion: object) => app.api.ok('completeTask', { taskId, expectedRevision: await revision('Tasks', taskId), completion })
/** A scheduled task that was completed, with nothing outstanding since. */
async function completed(title: string, serviceDate = '2026-02-01') {
  const definitionId = await own(title, yearly)
  await done(definitionId, '2024-04-01')
  const taskId = await next(definitionId)
  await complete(taskId, { serviceDate, dateQuality: 'actual' })
  return { definitionId, taskId }
}
const typed = (scope: Page | Locator, name: string) => scope.getByRole('combobox', { name }).or(scope.getByRole('textbox', { name })).first()
const openCancel = async (page: Page) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
  await page.getByRole('dialog', { name: 'Cancel task' }).waitFor()
}
/** An engine counter replaced at 2,450 h, so the new one reads low. */
async function replaced(name: string, at: string, reading: number | null) {
  const id = await meter(app.api, name, null)
  await app.api.ok('recordReading', { meterId: id, physicalReading: 2400 * HOUR, observedAt: ago(24 * 20) })
  await app.api.ok('confirmMeterReset', {
    meterId: id, expectedRevision: await revision('Meters', id), kind: 'replacement', effectiveAt: at, reason: 'New counter', finalCumulative: 2450 * HOUR, initialPhysical: 0
  })
  if (reading !== null) await app.api.ok('recordReading', { meterId: id, physicalReading: reading * HOUR, observedAt: ago(0.1) })
  return id
}

it('1: keeps the scheduled date that was chosen when the schedule moves on meanwhile', async () => {
  const definitionId = await own('Renew the insurance survey', { calendar: { kind: 'fixedAnnual', firstDate: '2025-06-01' } })
  const page = await app.open(`#/history/new?schedule=${definitionId}`)
  // In the order of the page: first what it was for, then when it was done.
  await select(page, 'Scheduled date it was for', 'Jun 1, 2025')
  await choose(page, 'How well the service date is known', 'Exact date')
  await page.getByLabel('Service date', { exact: true }).fill('2025-05-02')
  await app.api.ok('recordService', { definitionId, fixedDate: '2025-06-01', completion: { serviceDate: '2025-05-28', dateQuality: 'actual' } })
  await page.getByRole('alert').getByText(/It is now Jun 1, 2026. This service still counts for Jun 1, 2025/).waitFor()
  expect(await typed(page, 'Scheduled date it was for').inputValue()).toBe('Jun 1, 2025')
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/signalk-shipkeeper/history')),
    page.getByRole('button', { name: 'Record service' }).click()
  ])
  expect(request.postDataJSON().fixedDate).toBe('2025-06-01')
  await page.getByText('Service recorded').first().waitFor()
  expect((await read('Definitions', definitionId)).schedule.nextFixedDate).toBe('2026-06-01')
  await page.context().close()
})

describe('canceling work on a suspended schedule', () => {
  it.each([['Skip this one', 'skip'], ['Keep it for later', 'suspend']])('2: offers a choice, and the schedule stays suspended: %s', async (choice, action) => {
    const { definitionId, taskId } = await completed(`Service the liferaft, ${action}`)
    await app.api.ok('suspendSchedule', { definitionId, expectedRevision: await revision('Definitions', definitionId) })
    await app.api.ok('undoCompletion', { taskId, expectedRevision: await revision('Tasks', taskId) })
    const page = await app.open(`#/tasks/${taskId}`)
    await openCancel(page)
    await choose(page, 'What about the schedule?', choice)
    await page.getByLabel('Reason').fill('Ashore this year')
    await page.getByRole('button', { name: 'Cancel this task' }).click()
    await page.getByText('Task canceled. The schedule stays suspended.').waitFor()
    expect(await read('Tasks', taskId)).toMatchObject({ state: 'canceled', cancellation: { action } })
    expect((await read('Definitions', definitionId)).status).toBe('suspended')
    await page.context().close()
  })

  it('2: shows a problem with a field that the form left out', async () => {
    const taskId = await app.api.create('shipkeeperTasks', { title: 'Polish the rails', target: vessel })
    const page = await app.open(`#/tasks/${taskId}`)
    await page.route('**/tasks/*/cancel', (route) =>
      route.fulfill({ status: 400, json: { code: 'invalidField', message: 'Choose whether to skip it', fields: { action: 'Choose whether to skip it' } } })
    )
    await openCancel(page)
    await page.getByRole('button', { name: 'Cancel this task' }).click()
    const notice = page.getByRole('alert').filter({ hasText: 'Not saved' })
    await notice.getByText('Choose whether to skip it').waitFor()
    expect(await notice.getByText('Check the marked fields').count()).toBe(0)
    await page.context().close()
  })
})

describe('the review that a change in the history leaves behind', () => {
  it('3: shows the later service after an undo, and never speaks of a deleted entry', async () => {
    const { definitionId, taskId } = await completed('Replace the zincs')
    await app.api.ok('recordService', { definitionId, completion: { serviceDate: '2026-03-15', dateQuality: 'actual', notes: 'Done again at haul-out' } })
    const page = await app.open(`#/history/${taskId}`)
    await page.getByRole('button', { name: 'Undo completion' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Undo completion' }).click()
    await page.getByRole('heading', { name: 'Review a past service' }).waitFor()
    const evidence = region(page, 'Later service in the history')
    await evidence.getByText(/The completion of this task was undone/).waitFor()
    await evidence.getByText('Mar 15, 2026').waitFor()
    await evidence.getByText('Done again at haul-out').waitFor()
    await page.getByRole('heading', { name: 'Due with this service' }).waitFor()
    expect(await page.getByText(/deleted/).count()).toBe(0)
    await page.context().close()
  })

  it('3: says that an entry was deleted only when one was, without naming a service', async () => {
    const definitionId = await own('Inspect the rigging', yearly)
    await done(definitionId, '2024-04-01')
    const later = await done(definitionId, '2024-09-01')
    await next(definitionId)
    await app.api.ok('deleteServiceEntry', { taskId: later.task.id, expectedRevision: await revision('Tasks', later.task.id) })
    const page = await app.open(`#/schedules/${definitionId}/review`)
    await page.getByText('A past entry was deleted, which changes when this is due.').waitFor()
    await page.getByRole('heading', { name: 'Due without that entry' }).waitFor()
    await page.getByText(/The schedule continues from the history that is left/).waitFor()
    expect(await page.getByText(/this service/i).count()).toBe(0)
    await page.context().close()
  })

  /** A review opened by correcting the newer of two past services, with a task outstanding. */
  async function corrected(title: string) {
    const definitionId = await own(title, yearly)
    await done(definitionId, '2025-06-01')
    const newer = (await done(definitionId, '2026-01-10')).task.id as string
    const taskId = await next(definitionId)
    await app.api.ok('correctService', { taskId: newer, expectedRevision: await revision('Tasks', newer), serviceDate: '2025-01-10' })
    return { definitionId, newer, taskId }
  }
  const settle = async (page: Page, taskId: string) => {
    await page.getByRole('radio', { name: /^Cancel the task/ }).check()
    await page.getByLabel('Reason').fill('Entered by mistake')
    await page.getByRole('button', { name: 'Save decision' }).click()
    await page.getByText('Decision saved.').waitFor()
    expect((await read('Tasks', taskId)).state).toBe('canceled')
  }

  it('can be settled after the entry it named was deleted without moving any due point', async () => {
    const { definitionId, newer, taskId } = await corrected('Grease the steering')
    await app.api.ok('deleteServiceEntry', { taskId: newer, expectedRevision: await revision('Tasks', newer) })
    const page = await app.open(`#/schedules/${definitionId}/review`)
    await page.getByText('A past entry was deleted, which changes when this is due.').waitFor()
    await settle(page, taskId)
    await page.context().close()
  })

  it('says so and still offers the decision when the service it names cannot be found', async () => {
    const { definitionId, newer, taskId } = await corrected('Grease the rudder stock')
    const page = await app.open('#/more')
    // Whatever the reason, a review must never be a dead end.
    await page.route(`**/shipkeeperTasks/${newer}`, (route) => route.fulfill({ status: 404, json: { message: 'Not found' } }))
    await page.evaluate((to) => void (window.location.hash = to), `#/schedules/${definitionId}/review`)
    await page.getByText(/The service behind this review is no longer in the history/).waitFor()
    await page.getByRole('heading', { name: 'Due by the history now' }).waitFor()
    await settle(page, taskId)
    await page.context().close()
  })

  it('12: keeps the decision when the account loses write access, and says why it cannot be saved', async () => {
    const definitionId = await own('Test the bilge alarm', yearly)
    await done(definitionId, '2024-04-01')
    await next(definitionId)
    await done(definitionId, '2026-04-01')
    const page = await app.open(`#/schedules/${definitionId}/review`)
    await page.getByRole('radio', { name: /^Cancel the task/ }).check()
    await page.getByLabel('Reason').fill('Already covered')
    let level = 'readonly'
    // The page asks who is signed in once this cookie changes.
    const look = () => page.evaluate((v) => void (document.cookie = `skLoginInfo=${v}; path=/`), `changed-${level}`)
    await page.route('**/skServer/loginStatus', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), userLevel: level } })
    })
    await look()
    await page.getByText('Your account can view but not change these records.').waitFor()
    expect(await page.getByLabel('Reason').inputValue()).toBe('Already covered')
    expect(await page.getByRole('button', { name: 'Save decision' }).isDisabled()).toBe(true)
    level = 'readwrite'
    await look()
    await settles(() => page.getByRole('button', { name: 'Save decision' }).isDisabled()).toBe(false)
    expect(await page.getByLabel('Reason').inputValue()).toBe('Already covered')
    await page.context().close()
  })
})

describe('tasks', () => {
  it('4: never calls closed work overdue', async () => {
    const due = { date: app.api.day(-30) }
    const finished = await app.api.create('shipkeeperTasks', { title: 'Oil the teak', target: vessel, due })
    await complete(finished, { serviceDate: app.api.day(-31), dateQuality: 'actual' })
    const dropped = await app.api.create('shipkeeperTasks', { title: 'Wax the hull', target: vessel, due })
    await app.api.ok('cancelTask', { taskId: dropped, expectedRevision: await revision('Tasks', dropped), reason: null })
    for (const id of [finished, dropped]) {
      const page = await app.open(`#/tasks/${id}`)
      await block(page, 'Details').getByText(/^Due \w{3} \d+, \d{4}\s*$/).waitFor()
      // What it says about the task. The explanation of Priority, which is beside its label, speaks of overdue work in general.
      const values = await block(page, 'Details').locator('dd').allInnerTexts()
      expect(values.filter((v) => /overdue/i.test(v))).toEqual([])
      await page.context().close()
    }
  })

  it('13: says up front that an account can only view', async () => {
    const id = await app.api.create('shipkeeperTasks', { title: 'Tune the rig', target: vessel })
    for (const path of ['#/tasks/new', `#/tasks/${id}/edit`]) {
      const page = await app.open(path, { as: 'reader' })
      await page.getByLabel('Title').waitFor()
      await page.getByText('Your account can view but not change these records.').waitFor()
      await page.context().close()
    }
  })

  it('14: shows the job a step belongs to while that job waits in the forecast', async () => {
    const definitionId = await own('Commission the boat', yearly)
    await done(definitionId, app.api.day(-30))
    const job = await next(definitionId)
    const step = await app.api.create('shipkeeperTasks', { title: 'Flush the tanks', target: vessel, parentTaskId: job })
    await app.api.ok('returnTaskToForecast', { taskId: job, expectedRevision: await revision('Tasks', job) })
    const page = await app.open(`#/tasks/${step}/edit`)
    await settles(() => typed(page, 'Part of').inputValue()).toBe('Commission the boat')
    await page.context().close()
  })
})

describe('what a decision rests on', () => {
  const notice = (page: Page) => page.getByRole('alert').filter({ hasText: 'This changed while you were here' })

  it('names the service behind a conflict in full, so that a correction to it asks again', async () => {
    const { definitionId, taskId } = await completed('Clean the strainers')
    const later = (await app.api.ok('recordService', { definitionId, completion: { serviceDate: '2026-03-15', dateQuality: 'actual', notes: 'By the crew' } })).task.id as string
    await app.api.ok('undoCompletion', { taskId, expectedRevision: await revision('Tasks', taskId) })
    const performerId = await app.api.create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
    const page = await app.open(`#/schedules/${definitionId}/review`)
    await page.getByRole('radio', { name: /^Cancel the task/ }).check()
    await page.getByLabel('Reason').fill('Already covered')
    await app.api.ok('correctService', { taskId: later, expectedRevision: await revision('Tasks', later), notes: 'By the yard', performerId, cost: '50.00', currency: 'USD' })
    for (const text of ['By the yard', 'Harbor Yard', '$50.00']) await notice(page).getByText(text).waitFor()
    expect(await page.getByRole('button', { name: 'Save decision' }).isDisabled()).toBe(true)
    await notice(page).getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Save decision' }).click()
    await page.getByText('Decision saved.').waitFor()
    expect(await read('Tasks', taskId)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Already covered' } })
    await page.context().close()
  })

  it('asks about the category and the larger job of a task, but not about a document that shows nowhere', async () => {
    const job = await app.api.create('shipkeeperTasks', { title: 'Spring refit', target: vessel })
    const id = await app.api.create('shipkeeperTasks', { title: 'Fit the new windvane', target: vessel })
    const documentId = await app.api.create('shipkeeperDocuments', { title: 'Windvane manual', type: 'manual', sourceKind: 'external', locator: 'Binder 1' })
    const page = await app.open(`#/tasks/${id}`)
    const evaluated = (least: number) => page.waitForResponse(async (r) => r.url().includes(`/tasks/${id}/evaluation`) && (await r.json()).task.revision >= least)
    await page.getByRole('button', { name: 'Complete', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Complete task' })
    await dialog.getByLabel('Service date', { exact: true }).waitFor()
    const linked = evaluated((await revision('Tasks', id)) + 1)
    await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: id, documentId })
    await linked
    const { title, target, revision: _, ...rest } = await read('Tasks', id)
    expect(rest.documentIds).toEqual([documentId])
    await app.api.edit('shipkeeperTasks', id, { title, target, category: 'upgrade', parentTaskId: job })
    await notice(page).getByText('Category:').waitFor()
    await notice(page).getByText('Spring refit').waitFor()
    expect(await notice(page).getByText(/document|Windvane manual/i).count()).toBe(0)
    await page.context().close()
  })

  it('asks again when the terms of a recommendation change under its removal', async () => {
    const modelId = await app.api.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'R1' })
    const id = await app.api.create('shipkeeperTemplates', { modelId, procedure: every(300, null, 'Change the belt') })
    const page = await app.open(`#/equipment/models/${modelId}/recommendations/${id}`)
    await page.getByRole('button', { name: 'Review removal' }).click()
    await page.getByRole('button', { name: 'Remove recommendation' }).waitFor()
    await app.api.ok('changeRecommendation', { templateId: id, expectedRevision: await revision('Templates', id), procedure: every(150, null, 'Change the belt') })
    await page.getByText('The recommendation itself was changed.').waitFor()
    expect(await page.getByRole('button', { name: 'Remove recommendation' }).isDisabled()).toBe(true)
    await page.context().close()
  })
})

describe('changing a model', () => {
  let old: string
  let fresh: string
  const unit = async (displayName: string, meterId: string) => {
    const locationId = await app.api.create('shipkeeperLocations', { name: `Place for ${displayName}` })
    const systemId = await app.api.create('shipkeeperSystems', { name: `System for ${displayName}` })
    const id = await app.api.create('shipkeeperComponents', { displayName, modelId: old, locationId, systemIds: [systemId] })
    const [schedule] = Object.values<any>(await app.api.list('shipkeeperDefinitions', { componentId: id }))
    await bind(app.api, schedule.id, meterId)
    return { id, schedule: schedule.id as string }
  }
  const review = async (id: string, to = 'D200') => {
    const page = await app.open(`#/equipment/${id}/model`)
    await typed(page, 'New model').fill(to)
    await page.getByRole('option', { name: new RegExp(to) }).first().click()
    await region(page, /^Schedules that begin/).waitFor()
    return page
  }
  beforeAll(async () => {
    old = await app.api.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
    fresh = await app.api.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D200' })
    for (const modelId of [old, fresh]) await app.api.create('shipkeeperTemplates', { modelId, procedure: every(300, null, 'Replace impeller') })
  })

  it('5: says that there is no last service, rather than blaming the terms', async () => {
    const { id } = await unit('Genset', await meter(app.api, 'Genset hours', 100))
    const page = await review(id)
    await page.getByText('The old schedule has no last service to carry over.').waitFor()
    expect(await page.getByText(/counts differently/).count()).toBe(0)
    await page.context().close()
  })

  it('6: labels total usage once the counter has an offset', async () => {
    const meterId = await replaced('Main engine hours', ago(24 * 10), 160)
    const { id, schedule } = await unit('Main engine', meterId)
    await serviced(app.api, schedule, app.api.day(-1), meterId, 150)
    const page = await review(id)
    await region(page, /^Schedules that end/).getByText(/2,600 h cumulative$/).waitFor()
    await page.getByText(/^Counts from .*2,600 h cumulative, carried over/).waitFor()
    // The counter's own number leads in due points (D67).
    await page.getByText(/Next due: at 450 h \(2,900 h cumulative\)/).first().waitFor()
    await page.context().close()
  })

  it('says that a schedule coming back stays suspended', async () => {
    const { id, schedule } = await unit('Watermaker', await meter(app.api, 'Watermaker hours', 100))
    await app.api.ok('suspendSchedule', { definitionId: schedule, expectedRevision: await revision('Definitions', schedule) })
    await app.api.ok('changeComponentModel', { componentId: id, expectedRevision: await revision('Components', id), modelId: fresh, matches: [], tasks: [] })
    const page = await review(id, 'D100')
    await region(page, /^Schedules that begin/).getByText(/stays suspended. It creates no tasks until you resume it/).waitFor()
    await page.context().close()
  })

  it('does not ask about a task when nothing on screen changed, and sends its newest revision', async () => {
    const meterId = await meter(app.api, 'Thruster hours', 900)
    const { id, schedule } = await unit('Thruster', meterId)
    await serviced(app.api, schedule, '2025-01-01', meterId, 100)
    const taskId = await next(schedule)
    const documentId = await app.api.create('shipkeeperDocuments', { title: 'Thruster quote', type: 'quote', sourceKind: 'external', locator: 'Binder 2' })
    const page = await review(id)
    await page.getByText('This open task will be canceled.').waitFor()
    const refreshed = page.waitForResponse(async (r) => {
      if (!r.url().endsWith('/model/review')) return false
      const { retiring } = await r.json()
      return retiring[0].task.revision === (await revision('Tasks', taskId)) && retiring[0].task.revision > before
    })
    const before = await revision('Tasks', taskId)
    await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: taskId, documentId })
    await refreshed
    await page.getByRole('button', { name: /^Change model/ }).click()
    await page.getByText('Model changed.').waitFor()
    expect((await read('Tasks', taskId)).state).toBe('canceled')
    await page.context().close()
  })
})

describe('readings and totals', () => {
  const metered = async (title: string, meterId: string) => {
    const definitionId = await own(title, { usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, { meterId })
    await app.api.ok('setScheduleBaseline', { definitionId, expectedRevision: await revision('Definitions', definitionId), choice: 'baseline', cumulativeReading: 100 * HOUR })
    return { definitionId, taskId: await next(definitionId) }
  }
  const total = (scope: Page | Locator) => scope.getByRole('status').filter({ hasText: 'Cumulative usage' })

  it('7: shows the stored total while only the date of a metered service is corrected', async () => {
    const meterId = await replaced('Port engine hours', ago(24 * 10), 150)
    const { taskId } = await metered('Change the port oil', meterId)
    await complete(taskId, { serviceDate: app.api.day(), dateQuality: 'actual', observationId: (await read('Meters', meterId)).currentObservationId })
    const page = await app.open(`#/history/${taskId}`)
    await page.getByRole('button', { name: 'Correct details' }).click()
    await total(page).getByText('2,600 h').waitFor()
    await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-15))
    await settles(() => total(page).innerText()).toContain('2,600 h')
    // A number typed in instead follows the counter of the new date.
    await page.getByLabel('Meter reading').fill('151')
    await total(page).getByText('151 h').waitFor()
    await page.getByLabel('Meter reading').fill('150')
    await total(page).getByText('2,600 h').waitFor()
    await page.getByRole('button', { name: 'Save corrections' }).click()
    await page.getByText('Service corrected.').waitFor()
    expect((await read('Tasks', taskId)).completion.reading.cumulativeReading).toBe(2600 * HOUR)
    await page.context().close()
  })

  it('8: totals a reading on the counter that was chosen', async () => {
    const meterId = await replaced('Starboard engine hours', ago(0.01), null)
    const { taskId } = await metered('Change the starboard oil', meterId)
    const page = await app.open(`#/tasks/${taskId}`)
    await page.getByRole('button', { name: 'Complete', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Complete task' })
    await choose(page, 'How well the service date is known', 'Estimate')
    await dialog.getByRole('textbox', { name: 'Meter reading' }).fill('2400')
    await total(dialog).getByText('—').waitFor()
    await dialog.getByRole('radio', { name: /^Original counter/ }).check()
    await total(dialog).getByText('2,400 h').waitFor()
    await dialog.getByRole('button', { name: 'Confirm completion' }).click()
    await page.getByText('Service recorded.').waitFor()
    expect((await read('Tasks', taskId)).completion.reading).toMatchObject({ physicalReading: 2400 * HOUR, cumulativeReading: 2400 * HOUR })
    await page.context().close()
  })

  /** A meter at 1,000 h with a lower reading waiting. */
  const held = async (name: string) => {
    const id = await meter(app.api, name, null)
    for (const [hours, at] of [[1000, 3], [49, 2]] as const) await app.api.ok('recordReading', { meterId: id, physicalReading: hours * HOUR, observedAt: ago(at) })
    return id
  }
  const enterAnother = (page: Page, path: string, id: string) =>
    page.route(path, async (route) => {
      await app.api.ok('recordReading', { meterId: id, physicalReading: 51 * HOUR, observedAt: ago(1) })
      await route.continue()
    }, { times: 1 })

  it('9: does not discard a lower reading that nobody has seen', async () => {
    const id = await held('Generator hours')
    const page = await app.open(`#/equipment/meters/${id}`)
    await enterAnother(page, '**/dismiss', id)
    await page.getByRole('button', { name: 'Discard lower reading', exact: true }).click()
    await page.getByRole('alert').getByText('Another reading was entered meanwhile. Look at it before you decide.').waitFor()
    const statuses = async () => (await app.api.ok('listReadings', { meterId: id })).map((r: any) => [r.physicalReading / HOUR, r.status])
    expect(await statuses()).toEqual([[51, 'held'], [49, 'held'], [1000, 'accepted']])
    await page.getByRole('button', { name: 'Discard lower readings' }).click()
    await page.getByText('49 h and 51 h were discarded.').waitFor()
    await page.context().close()
  })

  it('9: does not settle a reset with a reading that nobody has seen', async () => {
    const id = await held('Dinghy hours')
    const page = await app.open(`#/equipment/meters/${id}`)
    await page.getByRole('button', { name: 'Reset or replaced' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('First number after the change').fill('40')
    await dialog.getByLabel('Reason').fill('New counter')
    await dialog.getByText(/The waiting reading of 49 h/).waitFor()
    await enterAnother(page, '**/reset', id)
    await dialog.getByRole('button', { name: /^Confirm/ }).click()
    await dialog.getByText('Another reading was entered meanwhile. Look at it before you decide.').waitFor()
    await dialog.getByText(/The waiting reading of 51 h/).waitFor()
    await dialog.getByRole('button', { name: /^Confirm/ }).click()
    await dialog.waitFor({ state: 'detached' })
    expect((await read('Meters', id)).physicalReading).toBe(51 * HOUR)
    await page.context().close()
  })

  it('says that a reading cannot be taken back before asking to', async () => {
    const id = await meter(app.api, 'Windlass hours', null)
    for (const [hours, at] of [[10, 3], [500, 2]] as const) await app.api.ok('recordReading', { meterId: id, physicalReading: hours * HOUR, observedAt: ago(at) })
    await app.api.ok('adjustMeterOffset', { meterId: id, expectedRevision: await revision('Meters', id), offset: -100 * HOUR, reason: 'Ran ashore' })
    const page = await app.open(`#/equipment/meters/${id}`)
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Take back the last reading' }).click()
    await page.getByText(/below zero. Correct the offset first/).waitFor()
    expect(await page.getByRole('dialog', { name: 'Take back the last reading?' }).count()).toBe(0)
    // The same choice, when a lower reading is waiting.
    await app.api.ok('recordReading', { meterId: id, physicalReading: 5 * HOUR, observedAt: ago(1) })
    await region(page, /lower reading needs your review/).getByText(/below zero. Correct the offset first/).waitFor()
    expect(await page.getByRole('button', { name: 'Discard 500 h' }).isDisabled()).toBe(true)
    expect(await page.getByText(/500 h is discarded/).count()).toBe(0)
    await page.context().close()
  })

  it('15: tells someone who has left that their reading needs a review, and leads to it', async () => {
    const id = await meter(app.api, 'Launch hours', 1000)
    const page = await app.open(`#/equipment/meters/${id}`)
    await page.getByRole('button', { name: 'Enter reading' }).click()
    await page.getByRole('dialog').getByLabel('Meter reading').fill('90')
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    let sent = 0
    await page.route('**/readings', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent++
      await gate
      await route.continue()
    })
    await page.getByRole('button', { name: 'Save reading' }).click()
    await settles(() => sent).toBe(1)
    page.on('dialog', (d) => void d.accept())
    await page.evaluate(() => void (window.location.hash = '#/people'))
    await page.getByRole('heading', { name: 'People' }).waitFor()
    release()
    const notice = page.getByRole('alert').filter({ hasText: 'A lower reading needs your review' })
    await notice.getByRole('link', { name: 'Review Launch hours' }).click()
    await page.getByRole('heading', { name: 'Launch hours' }).waitFor()
    expect(await page.getByText('Your earlier change was saved.').count()).toBe(0)
    await page.context().close()
  })

  it('gives no total for a service whose reading is waiting or was discarded', async () => {
    const id = await meter(app.api, 'Tender hours', 1000)
    const { taskId } = await metered('Change the tender oil', id)
    await complete(taskId, {
      serviceDate: app.api.day(), dateQuality: 'actual', updateCurrentMeter: true,
      reading: { meterId: id, quality: 'actual', physicalReading: 150 * HOUR, observedAt: new Date().toISOString() }
    })
    const page = await app.open(`#/history/${taskId}`)
    await page.getByText('Total unknown').first().waitFor()
    await page.getByRole('button', { name: 'Correct details' }).click()
    await total(page).getByText('—').waitFor()
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${taskId}`)
    await block(page, 'Completed').getByText('Total unknown').waitFor()
    await page.context().close()
  })
})

it('11: asks before Cancel throws the entries of a correction away', async () => {
  const { task } = await app.api.ok('recordService', { title: 'Sew the sail cover', target: vessel, completion: { serviceDate: '2026-01-05', dateQuality: 'actual' } })
  const documentId = await app.api.create('shipkeeperDocuments', { title: 'Sail plan', type: 'drawing', sourceKind: 'external', locator: 'Binder 9' })
  const cases = [
    [`#/history/${task.id}`, 'Correct details', 'Service notes'],
    [`#/documents/${documentId}`, 'Edit', 'Title']
  ] as const
  for (const [path, open, label] of cases) {
    const page = await app.open(path)
    const start = page.getByRole('button', { name: open, exact: true })
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
    await start.click()
    // Nothing typed, nothing asked.
    await cancel.click()
    await start.click()
    await page.getByLabel(label).fill('Typed by hand')
    await cancel.click()
    const ask = page.getByRole('dialog', { name: 'Discard your entries?' })
    await ask.getByRole('button', { name: 'Keep editing' }).click()
    expect(await page.getByLabel(label).inputValue()).toBe('Typed by hand')
    await cancel.click()
    await ask.getByRole('button', { name: 'Discard' }).click()
    await start.waitFor()
    await page.context().close()
  }
})

describe('automatic tasks', () => {
  it('10: does not give one reason for schedules skipped for different ones', async () => {
    const definitionId = await own('Dry the sails', yearly)
    await app.api.ok('suspendSchedule', { definitionId, expectedRevision: await revision('Definitions', definitionId) })
    await own('Air the lockers', yearly)
    const page = await app.open('#/settings')
    await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
    const ask = page.getByRole('dialog', { name: 'Turn on automatic tasks?' })
    await ask.getByText(/schedules are skipped\. Preview says why\./).waitFor()
    expect(await ask.getByText(/missing information/).count()).toBe(0)
    await page.context().close()
  })

  it('17: words due points with the counter’s own number first', async () => {
    const meterId = await replaced('Winch hours', ago(24 * 10), 250)
    const definitionId = await own('Grease the winch', { usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, { meterId })
    await app.api.ok('setScheduleBaseline', { definitionId, expectedRevision: await revision('Definitions', definitionId), choice: 'baseline', cumulativeReading: 2600 * HOUR })
    const page = await app.open('#/settings')
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByText('Due at 250 h (2,700 h cumulative)').first().waitFor()
    await page.context().close()
  })

  it('18: does not say that saving deletes at least 0 runs', async () => {
    const page = await app.open('#/settings')
    await page.route('**/generation/runs?*', async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), total: 500 } })
    })
    await page.getByRole('button', { name: 'Past runs section' }).click()
    await page.getByLabel('Days', { exact: true }).fill('7')
    await page.getByText(/Saving deletes any others older than 7 days/).waitFor()
    expect(await page.getByText(/at least 0/).count()).toBe(0)
    await page.context().close()
  })
})

it('says what to type for a number that could be read two ways', async () => {
  const meterId = await meter(app.api, 'Pump hours', 100)
  const definitionId = await own('Service the pump', { usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, { meterId })
  const message = 'This can be read two ways. Enter 1234 or 1.2340.'
  const page = await app.open(`#/equipment/meters/${meterId}`, { locale: 'de-DE' })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Adjust offset' }).click()
  await page.getByRole('textbox', { name: 'Offset' }).fill('1.234')
  await page.getByLabel('Reason').fill('Old gauge')
  await page.getByRole('dialog').getByRole('button', { name: 'Adjust offset' }).click()
  await page.getByText(message).waitFor()
  await page.context().close()

  const terms = await app.open(`#/schedules/${definitionId}/edit`, { locale: 'de-DE' })
  await terms.getByLabel('Every').first().fill('1.234')
  await terms.getByRole('button', { name: 'Review the change' }).or(terms.getByRole('button', { name: 'Continue' })).first().click()
  await terms.getByText(message).waitFor()
  await terms.context().close()
})

it('keeps a long name clear of the button that clears it, on a phone', async () => {
  const assigneeId = await app.api.create('shipkeeperParties', { kind: 'organization', displayName: 'Southern Harbor Marine Electronics and Refrigeration' })
  const id = await app.api.create('shipkeeperTasks', { title: 'Repair the freezer', target: vessel, assigneeId })
  const page = await app.open(`#/tasks/${id}/edit`, { size: 'phone' })
  const input = typed(page, 'Assigned to')
  await settles(() => input.inputValue()).toBe('Southern Harbor Marine Electronics and Refrigeration')
  const [textEnds, buttonStarts] = await input.evaluate((el) => {
    const button = el.parentElement!.querySelector('button')!
    return [el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight), button.getBoundingClientRect().left]
  })
  expect(textEnds).toBeLessThanOrEqual(buttonStarts!)
  await input.scrollIntoViewIfNeeded()
  await shot(page, 'long-name-phone')
  await page.context().close()
})
