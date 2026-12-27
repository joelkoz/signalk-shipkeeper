import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { PASSWORD } from '../integration/server.js'
import { type App, SIZES, expectNoSideScroll, startApp } from './app.js'
import { contrast, settles, shot } from './helpers.js'
import type { Locator, Page } from './playwright.js'
import { ALL, region, question } from './records.js'
import { at, listed, row, rows, scroller } from './scrolling.js'

let app: App
const ids: Record<string, string> = {}
const status = () => app.api.ok('getGenerationStatus')
async function configure(change: object) {
  await app.api.ok('updateGenerationSettings', { expectedRevision: (await status()).settings.revision, ...change })
}
beforeAll(async () => {
  app = await startApp()
  const { create, ok, day } = app.api
  const yearly = (title: string) => create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  ids.due = await yearly('Service the windlass')
  ids.future = await yearly('Wax the hull')
  ids.missing = await yearly('Check the anchor chain')
  await ok('recordService', { definitionId: ids.due, completion: { serviceDate: day(-400), dateQuality: 'actual' } })
  await ok('recordService', { definitionId: ids.future, completion: { serviceDate: day(-30), dateQuality: 'actual' } })
})
beforeEach(() => configure({ enabled: false }))
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

/** Stops the server, changes its stored runs, and starts it again. */
async function rewrite(change: (db: DatabaseSync) => void) {
  await app.signalk.stop()
  const dir = join(app.signalk.configDir, 'plugin-config-data', 'signalk-shipkeeper')
  const db = new DatabaseSync(join(dir, readdirSync(dir).find((f) => /\.(db|sqlite3?)$/.test(f))!))
  change(db)
  db.close()
  await app.signalk.start()
}

/** What a preview or a run found. It opens over the page. */
const checked = (page: Page, name: 'Preview' | 'Result') => page.getByRole('dialog', { name, exact: true })
async function close(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
}
const toggle = (page: Page) => page.getByRole('switch', { name: 'Create tasks automatically' })
const runNow = (page: Page) => page.getByRole('button', { name: 'Run now' })
const past = (page: Page) => page.getByRole('button', { name: 'Past runs section' })
/** Past runs start closed (D124). */
async function openRuns(page: Page) {
  await past(page).click()
  await rows(page).first().waitFor()
}
/** A schedule that has come due, for which no task is created while automatic tasks are off. */
async function dueOnce(title: string) {
  const id = await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  await app.api.ok('recordService', { definitionId: id, completion: { serviceDate: app.api.day(-60), dateQuality: 'actual' } })
}
const isFocused = (control: Locator) => control.evaluate((e) => e === document.activeElement)

it.each(ALL)('D70, D36: previews while off, turns on with the numbers shown, and runs now, on a %s', async (size) => {
  const tasksBefore = (await app.api.ok('listOutstandingTasks')).total
  const page = await app.open('#/settings', { size })
  await page.getByText(/Run now reads .* then creates the tasks that are due now and raises serious ones that are long overdue\. Automatic tasks stay off\./).waitFor()
  await page.getByText(/every night at 12:05\sAM \(/).waitFor()
  const runs = (await app.api.ok('listGenerationRuns')).total
  await page.getByRole('button', { name: 'Preview' }).click()
  const preview = checked(page, 'Preview')
  await preview.getByText('Preview only. Nothing was changed.').waitFor()
  const group = (name: string) => preview.getByRole('region', { name: new RegExp(`^${name}`) })
  await group(tasksBefore ? 'Already a task' : 'Would be created').getByText('Service the windlass').waitFor()
  await group('Not due yet').getByText('Wax the hull').waitFor()
  await group('Skipped').getByText('No date for the last service').waitFor()
  await expectNoSideScroll(page)
  expect((await app.api.ok('listGenerationRuns')).total).toBe(runs)
  expect((await app.api.ok('listOutstandingTasks')).total).toBe(tasksBefore)
  await close(page)

  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  const asked = question(page)
  await asked.getByText(/1 schedule is skipped\. Preview says why\./).waitFor()
  await asked.getByText(tasksBefore ? 'No tasks are due now' : '1 task is created now').waitFor()
  await asked.getByRole('button', { name: 'Cancel' }).click()
  expect((await status()).settings.enabled).toBe(false)
  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  await asked.getByRole('button', { name: 'Turn on' }).click()
  const result = checked(page, 'Result')
  await result.getByRole('region', { name: tasksBefore ? /^Already a task/ : /^Created/ }).getByText('Service the windlass').waitFor()
  expect((await status()).settings.enabled).toBe(true)
  const [task] = (await app.api.ok('listOutstandingTasks')).items
  await close(page)
  await page.getByRole('button', { name: 'Run now' }).click()
  await result.getByRole('region', { name: /^Already a task/ }).getByRole('link', { name: /Service the windlass/ }).waitFor()
  expect((await app.api.ok('listOutstandingTasks')).items.map((i: any) => i.task.id)).toEqual([task.task.id])
  await close(page)
  await openRuns(page)
  await region(page, /^Past runs/).getByRole('link', { name: /^Run now/ }).first().click()
  await page.getByRole('heading', { name: 'Run now', level: 1 }).waitFor()
  await region(page, /^Skipped/).getByText('Check the anchor chain').waitFor()
  await expectNoSideScroll(page)
  await page.context().close()
})

it('D70: Run Now uses what is recorded at that moment, not the preview', async () => {
  const { create, ok, day } = app.api
  const id = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Test the horn', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
  await configure({ enabled: true })
  const page = await app.open('#/settings')
  await page.getByRole('button', { name: 'Preview' }).click()
  await checked(page, 'Preview').getByRole('region', { name: /^Skipped/ }).getByText('Test the horn').waitFor()
  await close(page)
  await ok('recordService', { definitionId: id, completion: { serviceDate: day(), dateQuality: 'actual' } })
  await page.getByRole('button', { name: 'Run now' }).click()
  await checked(page, 'Result').getByRole('region', { name: /^Not due yet/ }).getByText('Test the horn').waitFor()
  await page.context().close()
})

it('D70, D19: says that the meters are read first, and which run did not wait for them all', async () => {
  await configure({ enabled: true })
  const page = await app.open('#/settings')
  await page.getByText('Run now reads the meters connected to Signal K first.').waitFor()
  let answer = () => {}
  let sent = 0
  const held = new Promise<void>((done) => (answer = done))
  await page.route(`**${PLUGIN_BASE}/generation/run`, async (route) => {
    sent++
    const response = await route.fetch()
    await held
    await route.fulfill({ response, json: { ...(await response.json()), metersPending: true } })
  })
  const button = page.getByRole('button', { name: 'Run now' })
  await button.click()
  await page.getByRole('status').getByText(/^Reading the meters connected to Signal K/).waitFor()
  expect(await button.isDisabled()).toBe(true)
  await shot(page, 'run-now-reading')
  answer()
  await checked(page, 'Result').getByText(/^Some meters have not been read yet/).waitFor()
  await checked(page, 'Result').getByText('Their schedules are checked again if a new reading arrives.').waitFor()
  await shot(page, 'run-now-pending')
  await close(page)
  await page.getByText('Run now reads the meters connected to Signal K first.').waitFor()
  expect(sent).toBe(1)
  await page.unroute(`**${PLUGIN_BASE}/generation/run`)
  await button.click()
  await checked(page, 'Result').getByText(/^Checked /).waitFor()
  expect(await checked(page, 'Result').getByText(/^Some meters have not been read yet/).count()).toBe(0)
  await page.context().close()
})

it('D70: says so when ShipKeeper stops during a run', async () => {
  await configure({ enabled: true })
  const page = await app.open('#/settings')
  await page.route(`**${PLUGIN_BASE}/generation/run`, (route) => route.fulfill({ status: 503, json: { code: 'stopped', message: 'ShipKeeper stopped before it had read the meters' } }))
  await page.getByRole('button', { name: 'Run now' }).click()
  await page.getByRole('alert').getByText('ShipKeeper stopped before it had read the meters').waitFor()
  expect(await page.getByRole('button', { name: 'Run now' }).isEnabled()).toBe(true)
  await page.getByText('Run now reads the meters connected to Signal K first.').waitFor()
  await page.context().close()
})

it('D36, D70, D19: turning on reads the meters before it counts, and says which are missing', async () => {
  const page = await app.open('#/settings')
  const steps: string[] = []
  let answer = () => {}
  /** Lets the request through once the test says so, as after a slow history. */
  const hold = (path: string, change: (body: any) => object) =>
    page.route(`**${PLUGIN_BASE}${path}`, async (route) => {
      steps.push(path)
      await new Promise<void>((done) => (answer = done))
      const response = await route.fetch()
      await route.fulfill({ response, json: change(await response.json()) })
    })
  await hold('/meters/read', () => ({ metersPending: true }))
  await hold('/generation/settings', (body) => ({ ...body, run: { ...body.run, metersPending: true } }))
  await page.route(`**${PLUGIN_BASE}/generation/preview`, (route) => (steps.push('preview'), route.continue()))
  const reading = page.getByRole('status').getByText(/^Reading the meters connected to Signal K/)
  await page.getByText(/^The meters connected to Signal K are read every night either way\./).waitFor()
  await toggle(page).click({ force: true })
  await reading.waitFor()
  expect(await toggle(page).isDisabled()).toBe(true)
  expect([steps, await question(page).count()]).toEqual([['/meters/read'], 0])
  answer()
  const asked = question(page)
  await asked.getByText(/^Some meters have not been read yet, so more work may be due/).waitFor()
  await shot(page, 'turn-on-pending')
  await asked.getByRole('button', { name: 'Turn on' }).click()
  await reading.waitFor()
  await settles(() => steps).toEqual(['/meters/read', 'preview', '/generation/settings'])
  await shot(page, 'turn-on-reading')
  answer()
  await checked(page, 'Result').getByText(/^Some meters have not been read yet/).waitFor()
  expect(await toggle(page).isChecked()).toBe(true)
  await page.context().close()
})

it('D36, D70: never asks about turning on, or turns on, behind the back of someone who left', async () => {
  const page = await app.open('#/settings')
  let answer = () => {}
  for (const path of ['/meters/read', '/generation/settings']) {
    await page.route(`**${PLUGIN_BASE}${path}`, async (route) => {
      await new Promise<void>((done) => (answer = done))
      await route.continue()
    })
  }
  const start = async () => {
    await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
    await page.getByRole('status').getByText(/^Reading the meters/).waitFor()
  }
  const menu = (name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })
  const leave = async () => {
    await menu('People').click()
    await page.getByRole('heading', { name: 'People', level: 1 }).waitFor()
    answer()
  }
  await start()
  await leave()
  await page.getByText('Automatic tasks are still off').waitFor()
  expect(await question(page).count()).toBe(0)
  // Also between the reading and the question, while the schedules are counted.
  let counting = false
  await page.route(`**${PLUGIN_BASE}/generation/preview`, async (route) => {
    counting = true
    await new Promise<void>((done) => (answer = done))
    await route.continue()
  })
  await menu('Settings').click()
  await page.reload()
  await start()
  answer()
  await settles(() => counting).toBe(true)
  await leave()
  await page.getByText('Automatic tasks are still off').waitFor()
  expect(await question(page).count()).toBe(0)
  // Also for someone who left and is back by then, on a page that knows nothing of it.
  await page.unroute(`**${PLUGIN_BASE}/generation/preview`)
  await menu('Settings').click()
  await page.reload()
  await start()
  await menu('People').click()
  await page.getByRole('heading', { name: 'People', level: 1 }).waitFor()
  await menu('Settings').click()
  await page.getByText(/^Preview shows what would happen/).waitFor()
  answer()
  await page.getByText('Automatic tasks are still off').waitFor()
  expect(await question(page).count()).toBe(0)
  expect((await status()).settings.enabled).toBe(false)
  // Once confirmed, it goes on, and says so.
  await start()
  answer()
  await question(page).getByRole('button', { name: 'Turn on' }).click()
  await page.getByRole('status').getByText(/^Reading the meters/).waitFor()
  await leave()
  await page.getByText(/^Automatic tasks are on\. Every schedule was checked\./).waitFor()
  expect((await status()).settings.enabled).toBe(true)
  await page.context().close()
})

it('D36, D70: stays off, and says so, when the meters cannot be read', async () => {
  const page = await app.open('#/settings')
  await page.route(`**${PLUGIN_BASE}/meters/read`, (route) => route.abort())
  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  const alert = page.getByRole('alert').filter({ hasText: 'Automatic tasks are still off' })
  await alert.waitFor()
  await shot(page, 'turn-on-failed')
  expect([await question(page).count(), await page.getByText(/not known whether this was saved/).count()]).toEqual([0, 0])
  // No longer true once another device turns them on.
  await configure({ enabled: true })
  await settles(() => alert.count()).toBe(0)
  await configure({ enabled: false })
  await page.unroute(`**${PLUGIN_BASE}/meters/read`)
  await settles(() => page.getByRole('switch', { name: 'Create tasks automatically' }).isChecked()).toBe(false)
  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  await question(page).getByRole('button', { name: 'Cancel' }).click()
  await settles(() => alert.count()).toBe(0)
  await page.context().close()
})

it('D70: tells someone who leaves during a run how it ended', async () => {
  await configure({ enabled: true })
  const page = await app.open('#/settings')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route(`**${PLUGIN_BASE}/generation/run`, async (route) => {
    await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Run now' }).click()
  await page.getByRole('status').getByText(/^Reading the meters/).waitFor()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'People' }).click()
  await page.getByRole('heading', { name: 'People', level: 1 }).waitFor()
  answer()
  await page.getByText('Every schedule was checked.').waitFor()
  await page.context().close()
})

it('D71: says what a shorter retention deletes, then deletes only that', async () => {
  await configure({ enabled: true, retentionDays: 30 })
  const old = randomUUID()
  const recent = randomUUID()
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  await rewrite((db) => {
    const columns = db.prepare('PRAGMA table_info(runs)').all().map((c) => c.name as string)
    const row = db.prepare('SELECT * FROM runs LIMIT 1').get() as Record<string, any>
    for (const [id, days] of [[old, 8], [recent, 6]] as const) {
      db.prepare(`INSERT INTO runs (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map((c) => (c === 'id' ? id : c === 'started_at' || c === 'finished_at' ? ago(days) : row[c])))
    }
  })
  const { total } = await app.api.ok('listGenerationRuns')
  const page = await app.open('#/settings')
  await openRuns(page)
  await page.getByLabel('Days', { exact: true }).fill('7')
  await page.getByText('Saving deletes 1 run older than 7 days.').waitFor()
  await region(page, /^Past runs/).getByRole('button', { name: 'Save' }).click()
  await page.getByText('Runs are kept for 7 days.').waitFor()
  expect((await status()).settings.retentionDays).toBe(7)
  const kept = (await app.api.ok('listGenerationRuns', { pageSize: 200 })).items.map((r: any) => r.id)
  expect(kept).toContain(recent)
  expect(kept).not.toContain(old)
  expect(kept).toHaveLength(total - 1)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/settings/generation/${old}`)
  await page.getByText('This run is no longer kept').waitFor()
  await page.context().close()
})

it('D72, D73: keeps an unresolved failure in view with its retry, until a run succeeds', async () => {
  await configure({ enabled: true })
  const failure = { failedAt: new Date().toISOString(), runId: randomUUID(), vesselWide: true, definitionIds: [], message: 'The database was locked.' }
  // The server is simulated here, because a real failure needs a broken disk.
  const page = await app.open('#/settings')
  let retry: object | null = { originRunId: failure.runId, attemptsUsed: 1, nextRetryAt: new Date(Date.now() + 900_000).toISOString(), nextAttempt: 2 }
  await page.route(`**${PLUGIN_BASE}/generation`, async (route) => {
    // A reload ends a request that is still being answered.
    try {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), failure, retry } })
    } catch {}
  })
  await page.reload()
  const alert = page.getByRole('alert').filter({ hasText: 'Task generation failed' })
  await alert.getByText(/Retry 2 of 3 at/).waitFor()
  // Its summary has expired, so there is no link to a missing page.
  expect(await alert.getByRole('link').count()).toBe(0)
  retry = { originRunId: failure.runId, attemptsUsed: 3, nextRetryAt: null, nextAttempt: null }
  await page.reload()
  await alert.getByText('Automatic retries are used up.').waitFor()
  expect(await page.getByRole('button', { name: 'Run now' }).isEnabled()).toBe(true)
  // While they are off nothing comes by itself, so nothing says that it will (D124).
  retry = null
  await configure({ enabled: false })
  await alert.getByText('Automatic tasks are off, so nothing is checked again until someone chooses Run now or turns them on.').waitFor()
  expect(await alert.getByText(/Retry|retries|next check/).count()).toBe(0)
  await dueOnce('Check the horn')
  await page.unroute(`**${PLUGIN_BASE}/generation`)
  await runNow(page).click()
  await question(page).getByRole('button', { name: 'Run now' }).click()
  await checked(page, 'Result').waitFor()
  await settles(() => alert.count()).toBe(0)
  await page.context().close()
})

it('D46, D47: switches agent access, with its address and what it means', async () => {
  const page = await app.open('#/settings')
  await page.getByText(`${app.signalk.origin}/plugins/signalk-shipkeeper/mcp`).waitFor()
  await page.getByText(/can do whatever that account can do/).waitFor()
  const toggle = page.getByRole('switch', { name: 'Let AI agents connect' })
  expect(await toggle.isChecked()).toBe(true)
  await toggle.click({ force: true })
  await settles(() => toggle.isChecked()).toBe(false)
  expect((await status()).settings.mcpEnabled).toBe(false)
  expect((await app.signalk.request(`${PLUGIN_BASE}/mcp`, { as: 'writer', method: 'POST', body: {} })).status).toBe(404)
  // It cannot be used until its own request is answered, which can be after the page has heard of the change.
  await settles(() => toggle.isEnabled()).toBe(true)
  await toggle.click({ force: true })
  await settles(async () => (await status()).settings.mcpEnabled).toBe(true)
  await page.context().close()
  const guest = await app.open('#/settings', { as: 'reader' })
  expect(await guest.getByRole('switch', { name: 'Create tasks automatically' }).isDisabled()).toBe(true)
  expect(await guest.getByRole('button', { name: 'Run now' }).count()).toBe(0)
  await guest.getByRole('button', { name: 'Preview' }).click()
  await checked(guest, 'Preview').waitFor()
  await guest.context().close()
})

/** Adds runs that finished one hour apart, from 10 days ago backwards, until there are this many. */
async function manyRuns(count: number) {
  const { total } = await app.api.ok('listGenerationRuns')
  if (total >= count) return
  await rewrite((db) => {
    const columns = db.prepare('PRAGMA table_info(runs)').all().map((c) => c.name as string)
    const run = db.prepare('SELECT * FROM runs LIMIT 1').get() as Record<string, any>
    const insert = db.prepare(`INSERT INTO runs (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
    for (let i = 0; i < count - total; i++) {
      const at = new Date(Date.now() - 10 * 86_400_000 - i * 3_600_000).toISOString()
      insert.run(...columns.map((c) => (c === 'id' ? randomUUID() : c === 'started_at' || c === 'finished_at' ? at : run[c])))
    }
  })
}
it.each(ALL)('D71, D94, D124: shows more runs only when asked, to the oldest one without a break, and returns to its place, on a %s', async (size) => {
  await configure({ enabled: true, retentionDays: 90 })
  await app.api.ok('runGeneration')
  await manyRuns(230)
  const page = await app.open('#/settings', { size })
  await region(page, /^Past runs/).getByRole('heading', { level: 3 }).waitFor()
  await openRuns(page)
  expect(await rows(page).count()).toBe(10)
  // What comes after them can be reached: nothing loads because of scrolling.
  await scroller(page, 'end')
  await region(page, 'About').getByText('Time zone aboard').waitFor()
  await page.waitForTimeout(300)
  expect(await rows(page).count()).toBe(10)
  await expectNoSideScroll(page)
  const all = (await Promise.all(['1', '2'].map((n) => app.api.ok('listGenerationRuns', { page: n, pageSize: '200' })))).flatMap((r) => r.items.map((i: any) => i.id)) as string[]
  const more = page.getByRole('button', { name: 'Show more' })
  for (let count = 50; count < all.length; count += 50) {
    await more.click()
    await settles(() => rows(page).count()).toBe(count)
    // The keyboard goes on from the first of the new ones.
    if (count === 50) expect(await isFocused(rows(page).nth(10).getByRole('link'))).toBe(true)
  }
  await more.click()
  await page.getByText(`All ${all.length} runs are loaded`).waitFor()
  expect(await listed(page)).toEqual(all)
  await expectNoSideScroll(page)

  const id = all[210]!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, id)
  await row(page, id).getByRole('link').click()
  await page.getByText('Outcome', { exact: true }).waitFor()
  await page.reload()
  await page.goBack()
  await settles(() => rows(page).count()).toBeGreaterThan(200)
  await settles(() => at(page, id)).toBe(top)
  await page.context().close()
})

it('D71, D94: keeps only the runs that are left when they are kept for less time', async () => {
  await configure({ enabled: true, retentionDays: 90 })
  await app.api.ok('runGeneration')
  await manyRuns(130)
  const page = await app.open('#/settings')
  await openRuns(page)
  for (const count of [50, 100]) {
    await page.getByRole('button', { name: 'Show more' }).click()
    await settles(() => rows(page).count()).toBe(count)
  }
  await page.getByLabel('Days', { exact: true }).fill('9')
  await page.getByText(/^Saving deletes .*older than 9 days\.$/).waitFor()
  await region(page, /^Past runs/).getByRole('button', { name: 'Save' }).click()
  await page.getByText('Runs are kept for 9 days.').waitFor()
  const left = (await app.api.ok('listGenerationRuns', { pageSize: '200' })).items.map((r: any) => r.id)
  expect(left.length).toBeLessThan(50)
  await settles(() => listed(page)).toEqual(left)
  await page.context().close()
})

it.each(ALL)('D124: runs while automatic tasks are off once someone agrees to the number of tasks, on a %s', async (size) => {
  const { ok } = app.api
  const title = `Rinse the bilge, ${size}`
  await dueOnce(title)
  const expected = (await ok('previewGeneration')).createdCount
  expect(expected).toBeGreaterThan(0)
  const before = (await ok('listGenerationRuns')).total
  const page = await app.open('#/settings', { size })
  await page.route(`**${PLUGIN_BASE}/generation/run`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), metersPending: true } })
  })
  await runNow(page).click()
  const asked = question(page)
  await asked.getByText(`${expected} ${expected === 1 ? 'task is' : 'tasks are'} created now`).waitFor()
  await asked.getByText(/^Do this once you have entered the past service/).waitFor()
  await asked.getByText(/^Automatic tasks stay off/).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `run-while-off-${size}`)
  await asked.getByRole('button', { name: 'Cancel' }).click()
  expect((await ok('listGenerationRuns')).total).toBe(before)
  await settles(() => isFocused(runNow(page))).toBe(true)

  await runNow(page).click()
  await asked.getByRole('button', { name: 'Run now' }).click()
  const result = checked(page, 'Result')
  await result.getByRole('region', { name: /^Created/ }).getByText(title).waitFor()
  await result.getByText(/If one is still being read, its schedules are checked when it answers\. For any other, choose Run now again once it has a reading\./).waitFor()
  expect((await status()).settings.enabled).toBe(false)
  await close(page)
  await settles(() => isFocused(runNow(page))).toBe(true)
  // Nothing is left to create, so there is nothing to agree to.
  await runNow(page).click()
  await result.getByText('Succeeded, no new tasks').waitFor()
  await page.keyboard.press('Escape')
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  // Turning them on repeats nothing.
  const tasks = (await ok('listOutstandingTasks')).total
  await toggle(page).click({ force: true })
  await asked.getByText('No tasks are due now').waitFor()
  await asked.getByRole('button', { name: 'Turn on' }).click()
  await result.getByRole('region', { name: /^Already a task/ }).getByText(title).waitFor()
  expect((await ok('listOutstandingTasks')).total).toBe(tasks)
  await page.context().close()
})

it('D124: asks although nothing is due yet while a meter is still being read, which could change that', async () => {
  await app.api.ok('runGeneration')
  const before = (await app.api.ok('listGenerationRuns')).total
  const page = await app.open('#/settings')
  await page.route(`**${PLUGIN_BASE}/meters/read`, (route) => route.fulfill({ json: { metersPending: true } }))
  await runNow(page).click()
  await question(page).getByText('No tasks are due now').waitFor()
  await question(page).getByText('Some meters have not been read yet, so more work may be due.').waitFor()
  await question(page).getByRole('button', { name: 'Cancel' }).click()
  expect((await app.api.ok('listGenerationRuns')).total).toBe(before)
  await page.context().close()
})

it('D124: creates nothing while off when the meters cannot be read, or for someone who left', async () => {
  const { ok } = app.api
  await dueOnce('Rinse the deck')
  const before = (await ok('listGenerationRuns')).total
  const page = await app.open('#/settings')
  await page.route(`**${PLUGIN_BASE}/meters/read`, (route) => route.abort())
  await runNow(page).click()
  await page.getByRole('alert').getByText('Could not read the meters. No tasks were created.').waitFor()
  await settles(() => isFocused(runNow(page))).toBe(true)
  await page.unroute(`**${PLUGIN_BASE}/meters/read`)
  await page.route(`**${PLUGIN_BASE}/generation/preview`, (route) => route.abort())
  await runNow(page).click()
  await page.getByRole('alert').getByText('Could not count the tasks. No tasks were created.').waitFor()
  await page.unroute(`**${PLUGIN_BASE}/generation/preview`)
  let answer = () => {}
  await page.route(`**${PLUGIN_BASE}/meters/read`, async (route) => {
    await new Promise<void>((done) => (answer = done))
    await route.continue()
  })
  await runNow(page).click()
  await page.getByRole('status').getByText(/^Reading the meters/).waitFor()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'People' }).click()
  await page.getByRole('heading', { name: 'People', level: 1 }).waitFor()
  answer()
  await page.getByText('No tasks were created').waitFor()
  expect([await question(page).count(), (await ok('listGenerationRuns')).total]).toEqual([0, before])
  await page.context().close()
})

it.each(ALL)('D124: shows the preview in a dialog that scrolls, closes with Escape or its button, and leads to schedules and back, on a %s', async (size) => {
  for (let i = 1; i <= 24; i++) await app.api.create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: `Locker check ${i}, ${size}`, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const page = await app.open('#/settings', { size })
  const open = page.getByRole('button', { name: 'Preview' })
  const dialog = checked(page, 'Preview')
  await open.focus()
  await page.keyboard.press('Enter')
  await dialog.getByText('Preview only. Nothing was changed.').waitFor()
  await dialog.getByText(/^Checked /).waitFor()
  await dialog.getByRole('region', { name: /^Skipped/ }).getByRole('listitem').first().waitFor()
  await shot(page, `preview-${size}`)
  const last = dialog.getByRole('listitem').last()
  await last.scrollIntoViewIfNeeded()
  const inside = (await last.boundingBox())!
  expect(inside.y + inside.height).toBeLessThanOrEqual(SIZES[size].height + 1)
  // Its button stays in reach, and what is behind it has not moved.
  const x = (await dialog.getByRole('button', { name: 'Close' }).boundingBox())!
  expect([x.y >= 0, x.width >= 44, x.height >= 44, await page.evaluate(() => scrollY)]).toEqual([true, true, true, 0])
  await expectNoSideScroll(page)
  await page.keyboard.press('Escape')
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  await settles(() => isFocused(open)).toBe(true)
  await page.keyboard.press('Enter')
  await close(page)
  await settles(() => isFocused(open)).toBe(true)
  await open.click()
  await dialog.getByRole('link', { name: `Locker check 24, ${size}` }).click()
  await page.getByRole('heading', { name: `Locker check 24, ${size}`, level: 1 }).waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
  await page.goBack()
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
  // The page can be scrolled again.
  await settles(async () => scroller(page, 'end')).toBeGreaterThan(0)
  await page.context().close()
})

it.each(ALL)('D124: keeps past runs closed and unread until someone opens them, and remembers that, on a %s', async (size) => {
  await configure({ enabled: true })
  await app.api.ok('runGeneration')
  const page = await app.open('#/settings', { size })
  const asked: string[] = []
  page.on('request', (q) => void (q.url().includes('/generation/runs') && asked.push(new URL(q.url()).searchParams.get('pageSize')!)))
  await page.reload()
  await region(page, 'About').getByText('Time zone aboard').waitFor()
  expect(await page.locator('main h2').allInnerTexts()).toEqual(['Appearance', 'Automatic tasks', 'AI agents (MCP)', 'About'])
  // The last part of the group, and not a section of the page.
  const parts = region(page, 'Automatic tasks').getByRole('heading', { level: 3 })
  await settles(() => parts.allInnerTexts()).toEqual(['Raise the priority of overdue tasks', expect.stringMatching(/^Past runs\s*\d+$/)])
  expect(await past(page).getAttribute('aria-expanded')).toBe('false')
  expect([await rows(page).count(), await page.getByLabel('Days', { exact: true }).isVisible(), [...new Set(asked)]]).toEqual([0, false, ['1']])
  await openRuns(page)
  const [keep, first] = [(await region(page, 'How long to keep runs').boundingBox())!, (await rows(page).first().boundingBox())!]
  expect(keep.y + keep.height).toBeLessThanOrEqual(first.y)
  await page.getByLabel('Days', { exact: true }).fill('77')
  await past(page).click()
  await past(page).click()
  expect(await page.getByLabel('Days', { exact: true }).inputValue()).toBe('77')
  await region(page, 'How long to keep runs').getByRole('button', { name: 'Cancel' }).click()
  await page.reload()
  await rows(page).first().waitFor()
  await past(page).click()
  await page.reload()
  await region(page, 'About').getByText('Time zone aboard').waitFor()
  expect(await past(page).getAttribute('aria-expanded')).toBe('false')
  await page.context().close()
})

it('D124, D71: says in the closed section that the retention could not be saved', async () => {
  const page = await app.open('#/settings')
  await openRuns(page)
  let answer = () => {}
  await page.route(`**${PLUGIN_BASE}/generation/settings`, async (route) => {
    await new Promise<void>((done) => (answer = done))
    await route.fulfill({ status: 400, json: { code: 'refused', message: 'Refused for this test.' } })
  })
  await page.getByLabel('Days', { exact: true }).fill('88')
  await region(page, /^Past runs/).getByRole('button', { name: 'Save', exact: true }).click()
  await past(page).click()
  answer()
  await region(page, /^Past runs/).getByRole('alert').filter({ visible: true }).getByText('Refused for this test.').waitFor()
  await page.context().close()
})

it.each(ALL)('D124: opens past runs in view for a link to them, and Settings for the old address, on a %s', async (size) => {
  await configure({ enabled: true, retentionDays: 90 })
  await manyRuns(60)
  const [run] = (await app.api.ok('listGenerationRuns')).items
  // As from a bookmark, a run leads up to the others.
  const page = await app.open(`#/settings/generation/${run.id}`, { size })
  await page.locator('[data-up]').getByText('Past runs').click()
  await rows(page).first().waitFor()
  const heading = region(page, /^Past runs/).getByRole('heading', { level: 3 })
  const top = async () => (await heading.boundingBox())!.y
  await settles(async () => (await top()) >= 0 && (await top()) < SIZES[size].height / 3).toBe(true)
  await expectNoSideScroll(page)
  await shot(page, `past-runs-${size}`)
  // It is where it was left after looking at one of them.
  await page.keyboard.press('Shift')
  const id = (await listed(page))[8]!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const place = await at(page, id)
  await row(page, id).getByRole('link').click()
  await settles(() => page.url()).toContain(id)
  await page.goBack()
  await settles(() => at(page, id)).toBe(place)
  await page.context().close()

  const old = await app.open('#/people', { size })
  await old.evaluate(() => void (location.hash = '#/settings/generation'))
  await region(old, 'Automatic tasks').waitFor()
  await settles(() => old.evaluate(() => location.hash)).toBe('#/settings')
  expect(await past(old).getAttribute('aria-expanded')).toBe('false')
  await old.goBack()
  await old.getByRole('heading', { name: 'People', level: 1 }).waitFor()
  await old.context().close()
})

const scheme = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
const theme = (page: Page, name: string) => region(page, 'Appearance').getByRole('radio', { name })

it.each(ALL)('D92: starts in Dark on a device that prefers light, and keeps another choice after a reload, on a %s', async (size) => {
  const page = await app.open('#/settings', { size })
  const choose = (name: string) => region(page, 'Appearance').getByText(name, { exact: true }).click()
  await region(page, 'About').waitFor()
  await expectNoSideScroll(page)
  await shot(page, `settings-${size}-dark`, true)
  // Large enough for a finger.
  for (const control of await region(page, 'Appearance').locator('label').all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  }
  expect([await theme(page, 'Dark').isChecked(), await scheme(page)]).toEqual([true, 'dark'])
  await choose('Light')
  await settles(() => scheme(page)).toBe('light')
  await page.reload()
  await settles(() => theme(page, 'Light').isChecked()).toBe(true)
  expect(await scheme(page)).toBe('light')
  await region(page, 'About').waitFor()
  await shot(page, `settings-${size}-light`, true)
  // Auto follows the device.
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await scheme(page)).toBe('light')
  await choose('Auto')
  await settles(() => scheme(page)).toBe('dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await settles(() => scheme(page)).toBe('light')
  await page.reload()
  await settles(() => theme(page, 'Auto').isChecked()).toBe(true)
  expect(await scheme(page)).toBe('light')
  await page.context().close()
})

it.each([
  [null, 'light', 'dark'],
  [null, 'dark', 'dark'],
  ['auto', 'light', 'light'],
  ['auto', 'dark', 'dark'],
  ['light', 'dark', 'light'],
  ['dark', 'light', 'dark']
] as const)('D92: with the choice %s, a device that prefers %s shows %s, also before the app has loaded', async (choice, device, expected) => {
  const page = await app.open('#/settings')
  await page.emulateMedia({ colorScheme: device })
  if (choice) await page.evaluate((c) => localStorage.setItem('mantine-color-scheme-value', c), choice)
  const drawn = () => page.evaluate(() => {
    const root = document.documentElement
    return [getComputedStyle(root).colorScheme, getComputedStyle(root).backgroundColor, getComputedStyle(document.body).backgroundColor]
  })
  const background = expected === 'dark' ? 'rgb(15, 24, 30)' : 'rgb(245, 244, 241)'
  let load = () => {}
  const held = new Promise<void>((done) => (load = done))
  await page.route('**/assets/*.js', async (route) => {
    await held
    await route.continue()
  })
  await page.reload({ waitUntil: 'commit' })
  await page.locator('#root').waitFor({ state: 'attached' })
  await settles(drawn).toEqual([expected, background, background])
  expect(await page.locator('#root > *').count()).toBe(0)
  load()
  await settles(() => theme(page, { auto: 'Auto', light: 'Light', dark: 'Dark' }[choice ?? 'dark']).isChecked()).toBe(true)
  expect(await drawn()).toEqual([expected, background, background])
  await page.context().close()
})

it('D92: prints in Light, and is as it was on the screen afterwards', async () => {
  const print = async (page: Page) => (await page.pdf({ format: 'A4', printBackground: true })).toString('latin1').replace(/\/(Creation|Mod)Date \(.*?\)/g, '')
  const pages = [await app.open('#/tasks/new', { dark: false }), await app.open('#/tasks/new')]
  for (const page of pages) {
    // Colors that fade would reach the paper halfway.
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.getByLabel('Notes').waitFor()
    // With everything that its fields offer.
    await page.waitForLoadState('networkidle')
  }
  const [light, dark] = [await print(pages[0]!), await print(pages[1]!)]
  expect(dark === light).toBe(true)
  expect([await scheme(pages[0]!), await scheme(pages[1]!)]).toEqual(['light', 'dark'])
  expect((await print(pages[1]!)) === light).toBe(true)
  expect(await scheme(pages[1]!)).toBe('dark')
  for (const page of pages) await page.context().close()
})

it('D92: follows what changes while a page is being printed', async () => {
  const page = await app.open('#/settings')
  const tell = (event: string) => page.evaluate((e) => void dispatchEvent(new Event(e)), event)
  await region(page, 'About').waitFor()
  // Another tab chooses Auto.
  const other = await page.context().newPage()
  await other.goto(page.url())
  await tell('beforeprint')
  expect(await scheme(page)).toBe('light')
  await region(other, 'Appearance').getByText('Auto', { exact: true }).click()
  await settles(() => theme(page, 'Auto').isChecked()).toBe(true)
  await tell('afterprint')
  expect(await scheme(page)).toBe('light')
  // The device turns dark at sunset.
  await tell('beforeprint')
  await page.emulateMedia({ colorScheme: 'dark' })
  await tell('afterprint')
  expect(await scheme(page)).toBe('dark')
  await page.context().close()
})

/** How well the edge of a control stands out from what is around it. */
const edge = (control: Locator) => control.evaluate((el) => {
  const light = (css: string) => {
    const [r, g, b] = css.match(/[\d.]+/g)!.slice(0, 3).map((v) => (+v / 255 <= 0.03928 ? +v / 255 / 12.92 : ((+v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  let around = el.parentElement
  while (around && getComputedStyle(around).backgroundColor === 'rgba(0, 0, 0, 0)') around = around.parentElement
  const a = light(getComputedStyle(el).borderTopColor)
  const b = light(getComputedStyle(around!).backgroundColor)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
})

it.each(['Light', 'Dark'])('D92: can be read in %s on its buttons, beside a field with an error, in a drop-down list and in the menu', async (name) => {
  const dark = name === 'Dark'
  await app.api.create('shipkeeperParties', { kind: 'person', displayName: `Sam Rivera, ${name}` })
  const page = await app.open('#/tasks/new', { dark })
  const add = page.getByRole('main').getByRole('button', { name: 'Add task' })
  expect(await contrast(add.locator('span').last())).toBeGreaterThan(4.5)
  expect(await add.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(dark ? 'rgb(45, 126, 161)' : 'rgb(33, 41, 54)')
  // The edge of a field and of an empty box.
  expect(await edge(page.getByLabel('Notes'))).toBeGreaterThan(3)
  await add.click()
  const error = page.locator('.mantine-InputWrapper-error').first()
  await error.waitFor()
  expect(await contrast(error)).toBeGreaterThan(4.5)

  await page.getByLabel('Assigned to').first().click()
  const chosen = page.locator('[data-combobox-selected]').filter({ visible: true })
  await settles(async () => {
    await page.keyboard.press('ArrowDown')
    return chosen.count()
  }).toBe(1)
  // The name of an entry, and what kind it is below it.
  const lines = chosen.locator('p, span, div').filter({ hasNot: page.locator('*') })
  expect(await lines.count()).toBeGreaterThan(1)
  for (const line of await lines.all()) expect(await contrast(line)).toBeGreaterThan(4.5)
  await page.keyboard.press('Escape')

  const menu = page.getByRole('navigation', { name: 'Main' })
  for (const text of [menu.getByText('ShipKeeper'), menu.getByText('Tasks'), menu.getByText('Settings')]) expect(await contrast(text)).toBeGreaterThan(4.5)
  // In Light the name is on a banner. In Dark it is on the menu itself.
  const behind = (text: string) => menu.getByText(text).evaluate((e) => {
    for (let at: Element | null = e; at; at = at.parentElement) {
      const color = getComputedStyle(at).backgroundColor
      if (color !== 'rgba(0, 0, 0, 0)') return color
    }
    return null
  })
  expect([await behind('ShipKeeper'), await behind('Settings')]).toEqual(dark ? ['rgb(23, 34, 42)', 'rgb(23, 34, 42)'] : ['rgb(33, 41, 54)', 'rgb(255, 255, 255)'])
  await page.context().close()

  const history = await app.open('#/history', { dark })
  await history.getByRole('button', { name: 'Export' }).first().click()
  expect(await edge(history.getByRole('checkbox', { name: /^Include supporting documents/ }))).toBeGreaterThan(3)
  await history.context().close()

  const locker = await app.open(`#/equipment/locations/${await app.api.create('shipkeeperLocations', { name: `Locker, ${name}` })}`, { dark })
  await locker.getByRole('button', { name: 'More', exact: true }).click()
  const last = locker.getByRole('menuitem', { name: 'Remove this location…' })
  await last.waitFor()
  await locker.mouse.move(0, 0)
  expect(await contrast(last.locator('div').last())).toBeGreaterThan(4.5)
  await last.hover()
  expect(await contrast(last.locator('div').last())).toBeGreaterThan(4.5)
  await locker.context().close()

  const schedule = await app.open(`#/schedules/${ids.missing}`, { dark })
  await schedule.getByRole('button', { name: 'Delete this schedule' }).click()
  const remove = question(schedule).getByRole('button', { name: 'Delete schedule' })
  await remove.waitFor()
  expect(await contrast(remove.locator('span').last())).toBeGreaterThan(4.5)
  await schedule.context().close()
})

it('D92: names who is signed in at the foot of the sidebar, and offers to switch', async () => {
  const page = await app.open('#/settings')
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  const link = sidebar.getByRole('button', { name: 'Account: writer' })
  const account = page.getByRole('dialog', { name: 'Account' })
  await link.waitFor()
  const inside = async () => [await sidebar.getByRole('link').count(), await sidebar.getByRole('button').allInnerTexts()]
  expect(await inside()).toEqual([10, ['writer']])
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  // Settings has the theme, not the account.
  await region(page, 'Appearance').waitFor()
  expect(await region(page, 'Account').count()).toBe(0)

  await link.click()
  await account.getByText('You can make changes.').waitFor()
  const change = account.getByRole('button', { name: 'Switch user' })
  await settles(async () => (await change.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  // Beside the sidebar, over none of its tabs.
  const beside = async () => (await account.boundingBox())!.x >= (await sidebar.boundingBox())!.width
  await settles(beside).toBe(true)
  await settles(() => change.evaluate((e) => e === document.activeElement)).toBe(true)
  await shot(page, 'account-desktop')
  await page.keyboard.press('Escape')
  await account.waitFor({ state: 'hidden' })
  await settles(() => link.evaluate((e) => e === document.activeElement)).toBe(true)
  // From the keyboard, it goes straight to the button.
  await page.keyboard.press('Enter')
  await settles(() => change.evaluate((e) => e === document.activeElement)).toBe(true)
  await page.mouse.click(900, 600)
  await account.waitFor({ state: 'hidden' })
  // Escape works wherever the focus went, and another page closes it.
  await link.click()
  await settles(() => change.evaluate((e) => e === document.activeElement)).toBe(true)
  await change.evaluate((e) => e.blur())
  await page.keyboard.press('Escape')
  await account.waitFor({ state: 'hidden' })
  await link.click()
  await account.waitFor()
  await page.evaluate(() => void (location.hash = '#/more'))
  await page.getByRole('heading', { name: 'More', level: 1 }).waitFor()
  await account.waitFor({ state: 'hidden' })
  await page.goBack()

  await page.setViewportSize(SIZES.tablet)
  await settles(inside).toEqual([10, ['writer', 'Expand']])
  await link.click()
  await settles(beside).toBe(true)
  await settles(async () => { const box = (await account.boundingBox())!; return box.y + box.height <= SIZES.tablet.height }).toBe(true)
  await settles(() => change.evaluate((e) => e === document.activeElement)).toBe(true)
  await expectNoSideScroll(page)
  await shot(page, 'account-tablet')
  await page.keyboard.press('Escape')
  await sidebar.getByRole('button', { name: 'Expand' }).click()
  await settles(inside).toEqual([10, ['writer', 'Collapse']])
  // The page makes room for it.
  await settles(async () => (await page.getByRole('heading', { name: 'Settings', level: 1 }).boundingBox())!.x >= (await sidebar.boundingBox())!.width).toBe(true)
  await page.context().close()
})

/** On the login page of Signal K. */
async function signInAs(page: Page, user: string) {
  // It looks for new versions on the internet before it goes back.
  await page.route('**/skServer/appstore/available*', (route) => route.fulfill({ status: 503, body: '' }))
  await page.getByPlaceholder('Username').fill(user)
  await page.getByPlaceholder('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Login' }).click()
}

it.each(['desktop', 'phone'] as const)('D92: switches user on the login page of Signal K, and comes back, on a %s', async (size) => {
  // Not one with a list, which opens its first record a moment later, and that closes the account.
  const start = size === 'phone' ? 'more' : 'upcoming'
  const page = await app.open(`#/${start}`, { size })
  const account = size === 'phone' ? region(page, 'writer') : page.getByRole('dialog', { name: 'Account' })
  if (size === 'desktop') await page.getByRole('button', { name: 'Account: writer' }).click()
  await account.getByText('You can make changes.').waitFor()
  const change = account.getByRole('button', { name: 'Switch user' })
  await settles(async () => (await change.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  await change.click()
  await signInAs(page, 'reader')
  await page.waitForURL(`**/signalk-shipkeeper/#/${start}`)
  if (size === 'desktop') await page.getByRole('button', { name: 'Account: reader' }).waitFor()
  else await region(page, 'reader').getByText('This account can view but not change records.').waitFor()
  await page.context().close()
})

it('D92: switches user in another tab while a form has entries, and says so when it cannot', async () => {
  const page = await app.open('#/tasks/new')
  const name = page.getByLabel('Notes')
  await name.fill('Typed before')
  const link = page.getByRole('button', { name: 'Account: writer' })
  const change = page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Switch user' })
  await page.route('**/auth/logout', (route) => route.fulfill({ status: 500, body: '{}' }))
  await link.click()
  await change.click()
  await page.getByText('Could not switch user').waitFor()
  // The keyboard is still where it was.
  expect(await change.evaluate((e) => e === document.activeElement)).toBe(true)
  await settles(() => page.context().pages().length).toBe(1)
  await page.unroute('**/auth/logout')
  const [login] = await Promise.all([page.context().waitForEvent('page'), change.click()])
  await signInAs(login, 'admin')
  await page.getByRole('button', { name: 'Account: admin' }).waitFor()
  expect(await name.inputValue()).toBe('Typed before')
  await page.context().close()
})

it('D92: keeps the icon beside a long name', async () => {
  const page = await app.open('#/people')
  await page.route('**/skServer/loginStatus', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), username: 'first-mate-and-chief-engineer@a-boat-with-a-long-name.example' } })
  })
  await page.reload()
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Account: first-mate/ })
  for (const size of [{ width: 1440, height: 900 }, SIZES.tablet]) {
    await page.setViewportSize(size)
    await settles(() => link.locator('svg').evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(22)
    expect(await link.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  }
  await page.context().close()
})

// Last, since it lets people read without signing in.
it('D92: lets a guest sign in, and choose the theme even when the other settings cannot be loaded', async () => {
  const file = join(app.signalk.configDir, 'security.json')
  await app.signalk.stop()
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), allow_readonly: true }))
  await app.signalk.start()
  const page = await app.open('#/more', { as: null })
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(`**${PLUGIN_BASE}/generation`, async (route) => {
    await held
    await route.fulfill({ status: 403, body: '{}' })
  })
  // Every page asks for these, so the first answer may be in already.
  await page.reload()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Account/ })
  const account = page.getByRole('dialog', { name: 'Account' })
  const expectSignIn = async () => {
    expect(await link.innerText()).toBe('Account')
    await link.click()
    await account.getByText('You can view records. Sign in to make changes.').waitFor()
    const signIn = account.getByRole('link', { name: 'Sign in' })
    expect(await signIn.getAttribute('href')).toBe(`/admin/#/login?redirect=${encodeURIComponent('/signalk-shipkeeper/#/settings')}`)
    // Opening it takes the keyboard there.
    await settles(() => signIn.evaluate((e) => e === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await account.waitFor({ state: 'hidden' })
    expect(await region(page, 'Appearance').getByRole('radio').count()).toBe(3)
  }
  await page.getByRole('status', { name: 'Loading the settings' }).waitFor()
  await expectSignIn()
  release()
  await page.getByText('Could not load the settings').waitFor()
  await expectSignIn()
  await shot(page, 'settings-desktop-guest', true)
  // The theme needs neither an account nor the server's settings.
  const light = theme(page, 'Light')
  await region(page, 'Appearance').getByText('Light', { exact: true }).click()
  await settles(() => light.isChecked()).toBe(true)
  await page.reload()
  await page.getByText('Could not load the settings').waitFor()
  expect(await light.isChecked()).toBe(true)
  await expectSignIn()
  // Once signed in, it says so and offers another account.
  await app.signIn(page.context(), 'reader')
  await settles(() => link.innerText()).toBe('reader')
  await link.click()
  await account.getByText('This account can view but not change records.').waitFor()
  await account.getByRole('button', { name: 'Switch user' }).waitFor()
  await page.context().close()
})
