import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, SIZES, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import { ALL, region, question } from './records.js'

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

it('D71: goes to the last page left when older runs have gone', async () => {
  const page = await app.open('#/settings/generation')
  await region(page, /^Past runs/).getByRole('link').first().waitFor()
  let total = 15
  await page.route(/generation\/runs\?/, async (route) => {
    const body = await (await route.fetch()).json()
    const second = route.request().url().includes('page=2')
    await route.fulfill({ json: { ...body, total, items: second && total <= 10 ? [] : body.items } })
  })
  await page.reload()
  await page.getByText('Page 1 of 2').waitFor()
  total = 4
  await page.getByRole('button', { name: 'Older' }).click()
  // Both at once, because neither shows while a page loads.
  await settles(async () => [(await region(page, /^Past runs/).getByRole('link').count()) > 0, await page.getByText(/^Page \d/).count()]).toEqual([true, 0])
  await page.context().close()
})

it.each(ALL)('D92: chooses the theme, which stays after a reload, on a %s', async (size) => {
  const page = await app.open('#/settings', { size })
  const theme = region(page, 'Appearance')
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  await region(page, 'About').waitFor()
  await expectNoSideScroll(page)
  await shot(page, `settings-${size}-light`, true)
  // Large enough for a finger.
  for (const control of [region(page, 'Account').getByRole('link', { name: 'Switch account' }), ...(await theme.locator('label').all())]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  }
  expect([await theme.getByRole('radio', { name: 'Auto' }).isChecked(), await scheme()]).toEqual([true, 'light'])
  await theme.getByText('Dark', { exact: true }).click()
  await settles(scheme).toBe('dark')
  await page.reload()
  await settles(() => theme.getByRole('radio', { name: 'Dark' }).isChecked()).toBe(true)
  expect(await scheme()).toBe('dark')
  await region(page, 'About').waitFor()
  await shot(page, `settings-${size}-dark`, true)
  // Auto follows the device again.
  await theme.getByText('Auto', { exact: true }).click()
  await settles(scheme).toBe('light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await settles(scheme).toBe('dark')
  await page.context().close()
})

it('D92: has only the tabs in the sidebar, and on a tablet the button that widens it', async () => {
  const page = await app.open('#/settings')
  const sidebar = page.getByRole('navigation', { name: 'Main' })
  await region(page, 'Account').getByText('writer', { exact: true }).waitFor()
  const inside = async () => [await sidebar.getByRole('link').count(), await sidebar.getByRole('button').allInnerTexts()]
  expect(await inside()).toEqual([9, []])
  await page.setViewportSize(SIZES.tablet)
  await settles(inside).toEqual([9, ['Expand']])
  await sidebar.getByRole('button', { name: 'Expand' }).click()
  await settles(inside).toEqual([9, ['Collapse']])
  // The page makes room for it.
  await settles(async () => (await page.getByRole('heading', { name: 'Settings', level: 1 }).boundingBox())!.x >= (await sidebar.boundingBox())!.width).toBe(true)
  await shot(page, 'settings-tablet-expanded-light', true)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'settings-tablet-expanded-dark', true)
  await page.context().close()
})

// Last, since it lets people read without signing in.
it('D92: lets a guest sign in from Settings, even when the other settings cannot be loaded', async () => {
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
  const account = region(page, 'Account')
  const expectSignIn = async () => {
    await account.getByText('You can view records. Sign in to make changes.').waitFor()
    expect(await account.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(`/admin/#/login?redirect=${encodeURIComponent('/signalk-shipkeeper/#/settings')}`)
    expect(await region(page, 'Appearance').getByRole('radio').count()).toBe(3)
  }
  await page.getByRole('status', { name: 'Loading the settings' }).waitFor()
  await expectSignIn()
  release()
  await page.getByText('Could not load the settings').waitFor()
  await expectSignIn()
  await shot(page, 'settings-desktop-guest', true)
  // The theme needs neither an account nor the server's settings.
  const dark = region(page, 'Appearance').getByRole('radio', { name: 'Dark' })
  await region(page, 'Appearance').getByText('Dark', { exact: true }).click()
  await settles(() => dark.isChecked()).toBe(true)
  await page.reload()
  await page.getByText('Could not load the settings').waitFor()
  expect(await dark.isChecked()).toBe(true)
  await expectSignIn()
  // Once signed in, it says so and offers another account.
  await app.signIn(page.context(), 'reader')
  await account.getByText('This account can view but not change records.').waitFor()
  await account.getByRole('link', { name: 'Switch account' }).waitFor()
  await page.context().close()
})
