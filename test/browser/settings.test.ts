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
import { at, listed, row, rows, scroller, toEnd } from './scrolling.js'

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

it.each(ALL)('D70, D36: previews while off, turns on with the numbers shown, and runs now, on a %s', async (size) => {
  const tasksBefore = (await app.api.ok('listOutstandingTasks')).total
  const page = await app.open('#/settings', { size })
  await page.getByRole('link', { name: 'Change' }).click()
  expect(await page.getByRole('button', { name: 'Run now' }).isDisabled()).toBe(true)
  await page.getByText(/Run now works once automatic tasks are on/).waitFor()
  await page.getByText(/every night at 12:05\sAM \(/).waitFor()
  const runs = (await app.api.ok('listGenerationRuns')).total
  await page.getByRole('button', { name: 'Preview' }).click()
  const preview = region(page, 'Preview')
  await preview.getByText('Preview only. Nothing was changed.').waitFor()
  const group = (name: string) => preview.getByRole('region', { name: new RegExp(`^${name}`) })
  await group(tasksBefore ? 'Already a task' : 'Would be created').getByText('Service the windlass').waitFor()
  await group('Not due yet').getByText('Wax the hull').waitFor()
  await group('Skipped').getByText('No date for the last service').waitFor()
  await expectNoSideScroll(page)
  expect((await app.api.ok('listGenerationRuns')).total).toBe(runs)
  expect((await app.api.ok('listOutstandingTasks')).total).toBe(tasksBefore)

  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  const asked = question(page)
  await asked.getByText(/1 schedule is skipped\. Preview says why\./).waitFor()
  await asked.getByText(tasksBefore ? 'No tasks are due now' : '1 task is created now').waitFor()
  await asked.getByRole('button', { name: 'Cancel' }).click()
  expect((await status()).settings.enabled).toBe(false)
  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  await asked.getByRole('button', { name: 'Turn on' }).click()
  const result = region(page, 'Result')
  await result.getByRole('region', { name: tasksBefore ? /^Already a task/ : /^Created/ }).getByText('Service the windlass').waitFor()
  expect((await status()).settings.enabled).toBe(true)
  const [task] = (await app.api.ok('listOutstandingTasks')).items
  await page.getByRole('button', { name: 'Run now' }).click()
  await result.getByRole('region', { name: /^Already a task/ }).getByRole('link', { name: /Service the windlass/ }).waitFor()
  expect((await app.api.ok('listOutstandingTasks')).items.map((i: any) => i.task.id)).toEqual([task.task.id])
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
  const page = await app.open('#/settings/generation')
  await page.getByRole('button', { name: 'Preview' }).click()
  await region(page, 'Preview').getByRole('region', { name: /^Skipped/ }).getByText('Test the horn').waitFor()
  await ok('recordService', { definitionId: id, completion: { serviceDate: day(), dateQuality: 'actual' } })
  await page.getByRole('button', { name: 'Run now' }).click()
  await region(page, 'Result').getByRole('region', { name: /^Not due yet/ }).getByText('Test the horn').waitFor()
  await page.context().close()
})

it('D70, D19: says that the meters are read first, and which run did not wait for them all', async () => {
  await configure({ enabled: true })
  const page = await app.open('#/settings/generation')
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
  await region(page, 'Result').getByText(/^Some meters have not been read yet/).waitFor()
  await page.getByText('Run now reads the meters connected to Signal K first.').waitFor()
  await shot(page, 'run-now-pending')
  expect(sent).toBe(1)
  await page.unroute(`**${PLUGIN_BASE}/generation/run`)
  await button.click()
  await settles(() => region(page, 'Result').getByText(/^Some meters have not been read yet/).count()).toBe(0)
  await page.context().close()
})

it('D70: says so when ShipKeeper stops during a run', async () => {
  await configure({ enabled: true })
  const page = await app.open('#/settings/generation')
  await page.route(`**${PLUGIN_BASE}/generation/run`, (route) => route.fulfill({ status: 503, json: { code: 'stopped', message: 'ShipKeeper stopped before it had read the meters' } }))
  await page.getByRole('button', { name: 'Run now' }).click()
  await page.getByRole('alert').getByText('ShipKeeper stopped before it had read the meters').waitFor()
  expect(await page.getByRole('button', { name: 'Run now' }).isEnabled()).toBe(true)
  await page.getByText('Run now reads the meters connected to Signal K first.').waitFor()
  await page.context().close()
})

it('D36, D70, D19: turning on reads the meters before it counts, and says which are missing', async () => {
  const page = await app.open('#/settings/generation')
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
  const toggle = page.getByRole('switch', { name: 'Create tasks automatically' })
  const reading = page.getByRole('status').getByText(/^Reading the meters connected to Signal K/)
  await page.getByText(/Turning it on reads the meters connected to Signal K/).waitFor()
  await toggle.click({ force: true })
  await reading.waitFor()
  expect(await toggle.isDisabled()).toBe(true)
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
  await region(page, 'Result').getByText(/^Some meters have not been read yet/).waitFor()
  expect(await toggle.isChecked()).toBe(true)
  await page.context().close()
})

it('D36, D70: never asks about turning on, or turns on, behind the back of someone who left', async () => {
  const page = await app.open('#/settings/generation')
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
  const leave = async () => {
    await page.getByRole('link', { name: 'Settings' }).first().click()
    await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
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
  await page.reload()
  await page.getByRole('link', { name: 'Change' }).click()
  await start()
  answer()
  await settles(() => counting).toBe(true)
  await leave()
  await page.getByText('Automatic tasks are still off').waitFor()
  expect(await question(page).count()).toBe(0)
  // Also for someone who left and is back by then, on a page that knows nothing of it.
  await page.unroute(`**${PLUGIN_BASE}/generation/preview`)
  await page.reload()
  await page.getByRole('link', { name: 'Change' }).click()
  await start()
  await page.getByRole('link', { name: 'Settings' }).first().click()
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
  await page.getByRole('link', { name: 'Change' }).click()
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
  const page = await app.open('#/settings/generation')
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
  const page = await app.open('#/settings/generation')
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await page.route(`**${PLUGIN_BASE}/generation/run`, async (route) => {
    await held
    await route.continue()
  })
  await page.getByRole('button', { name: 'Run now' }).click()
  await page.getByRole('status').getByText(/^Reading the meters/).waitFor()
  await page.getByRole('link', { name: 'Settings' }).first().click()
  await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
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
  const page = await app.open('#/settings/generation')
  await page.getByLabel('Days', { exact: true }).fill('7')
  await page.getByText('Saving deletes 1 run older than 7 days.').waitFor()
  await page.getByRole('button', { name: 'Save' }).click()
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
  const page = await app.open('#/settings/generation')
  let retry: object = { originRunId: failure.runId, attemptsUsed: 1, nextRetryAt: new Date(Date.now() + 900_000).toISOString(), nextAttempt: 2 }
  await page.route(`**${PLUGIN_BASE}/generation`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), failure, retry } })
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
  await page.unroute(`**${PLUGIN_BASE}/generation`)
  await page.getByRole('button', { name: 'Run now' }).click()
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
  await toggle.click({ force: true })
  await settles(async () => (await status()).settings.mcpEnabled).toBe(true)
  await page.context().close()
  const guest = await app.open('#/settings/generation', { as: 'reader' })
  expect(await guest.getByRole('switch', { name: 'Create tasks automatically' }).isDisabled()).toBe(true)
  expect(await guest.getByRole('button', { name: 'Run now' }).count()).toBe(0)
  await guest.getByRole('button', { name: 'Preview' }).click()
  await region(guest, 'Preview').waitFor()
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
it.each(ALL)('D71, D94: goes on to the oldest run without a break, and returns to its place, on a %s', async (size) => {
  await configure({ enabled: true, retentionDays: 90 })
  await app.api.ok('runGeneration')
  await manyRuns(230)
  const page = await app.open('#/settings/generation', { size })
  await rows(page).first().waitFor()
  await settles(() => rows(page).count()).toBe(50)
  // Nothing is out of reach below a list that goes on.
  const [keep, past] = await Promise.all(['How long to keep runs', /^Past runs/].map((name) => region(page, name).boundingBox()))
  expect(keep!.y).toBeLessThan(past!.y)
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBe(100)
  await shot(page, `runs-middle-${size}`)
  const order = async (): Promise<string[]> => (await Promise.all(['1', '2'].map((n) => app.api.ok('listGenerationRuns', { page: n, pageSize: '200' })))).flatMap((r) => r.items.map((i: any) => i.id))
  const all = await order()
  await toEnd(page, all.length)
  expect(await listed(page)).toEqual(all)
  await page.getByText(`All ${all.length} runs are loaded`).waitFor()
  await expectNoSideScroll(page)
  await scroller(page, 'end')
  await shot(page, `runs-end-${size}`)

  const id = all[210]!
  await row(page, id).evaluate((e) => e.scrollIntoView({ block: 'center' }))
  const top = await at(page, id)
  await row(page, id).getByRole('link').click()
  await page.getByRole('link', { name: 'Automatic tasks' }).first().waitFor()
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
  const page = await app.open('#/settings/generation')
  await rows(page).first().waitFor()
  await scroller(page, 'end')
  await settles(() => rows(page).count()).toBeGreaterThanOrEqual(100)
  await scroller(page, 0)
  await page.getByLabel('Days', { exact: true }).fill('9')
  await page.getByText(/^Saving deletes .*older than 9 days\.$/).waitFor()
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByText('Runs are kept for 9 days.').waitFor()
  const left = (await app.api.ok('listGenerationRuns', { pageSize: '200' })).items.map((r: any) => r.id)
  expect(left.length).toBeLessThan(50)
  await settles(() => listed(page)).toEqual(left)
  await page.context().close()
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
