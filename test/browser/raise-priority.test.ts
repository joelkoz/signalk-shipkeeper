// Raising the priority of serious scheduled work that stays overdue (D125).
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, question, region } from './records.js'

let app: App
beforeAll(async () => {
  app = await startApp()
})
afterAll(() => app?.close())

const status = () => app.api.ok('getGenerationStatus')
async function configure(change: object) {
  await app.api.ok('updateGenerationSettings', { expectedRevision: (await status()).settings.revision, ...change })
}
/** Tasks from schedules that came due long ago, as if they had been on the list for 31 days. Gives their IDs. */
async function overdue(...titles: string[]) {
  const { create, ok, day } = app.api
  const schedules = await Promise.all(
    titles.map((title) => create('shipkeeperDefinitions', { target: { kind: 'vessel' }, severity: 'major', ownProcedure: { title, calendar: { kind: 'fixedAnnual', firstDate: day(-200) } } }))
  )
  await ok('runGeneration')
  const db = new DatabaseSync(join(app.signalk.configDir, 'plugin-config-data', 'signalk-shipkeeper', 'shipkeeper.sqlite'))
  db.exec('PRAGMA busy_timeout = 5000')
  for (const id of schedules) db.prepare('UPDATE tasks SET created_at = ? WHERE definition_id = ?').run(new Date(Date.now() - 31 * 86_400_000).toISOString(), id)
  db.close()
  const tasks = Object.values(await app.api.list('shipkeeperTasks'))
  return schedules.map((id) => tasks.find((t) => t.definitionId === id)!.id as string)
}
const dialog = (page: Page, name: 'Preview' | 'Result') => page.getByRole('dialog', { name, exact: true })
const days = (page: Page) => page.getByLabel('After this many days')
const setting = (page: Page) => region(page, /^Raise the priority of overdue tasks/)
const RAISED = /^ShipKeeper raised it from Normal on .+, because it was overdue for more than 30 days\.$/

it.each(ALL)('D125: previews, raises and says so in the result, in past runs and on the task, on a %s', async (size) => {
  await configure({ enabled: false, raisePriorityAfterDays: 30 })
  const titles = [`Service the raft (${size})`, `Check the rigging (${size})`]
  const ids = await overdue(...titles)
  const page = await app.open('#/settings', { size })
  await page.getByRole('button', { name: 'Preview' }).click()
  const wouldBe = dialog(page, 'Preview').getByRole('region', { name: /^Would be raised to High/ })
  for (const title of titles) await wouldBe.getByText(title).waitFor()
  await expectNoSideScroll(page)
  await dialog(page, 'Preview').getByRole('button', { name: 'Close' }).click()
  expect((await app.api.read('shipkeeperTasks', ids[0]!)).priority).toBe('normal')

  // It creates nothing, so there is nothing to ask.
  await page.getByRole('button', { name: 'Run now' }).click()
  const result = dialog(page, 'Result')
  await result.getByText('Succeeded', { exact: true }).waitFor()
  await result.getByRole('status').getByText(/2 raised to High/).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `raised-result-${size}`)
  await result.getByRole('region', { name: /^Raised to High/ }).getByRole('link', { name: new RegExp(titles[0]!.replace(/[()]/g, '.')) }).click()
  await page.getByRole('heading', { name: titles[0], level: 1 }).waitFor()
  await page.getByText(RAISED).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `raised-task-${size}`)

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/settings?show=runs`)
  const run = region(page, /^Past runs/).getByRole('link', { name: /^Run now/ }).first()
  await run.getByText('Succeeded', { exact: true }).waitFor()
  await run.getByText(/2 raised to High/).waitFor()
  await run.click()
  await region(page, /^Raised to High/).getByText(titles[1]!).waitFor()

  // Someone's own choice is not explained as ShipKeeper's, and stays.
  await app.api.edit('shipkeeperTasks', ids[0]!, { priority: 'normal' })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${ids[0]}`)
  await page.getByRole('heading', { name: titles[0], level: 1 }).waitFor()
  await settles(() => page.getByText(/ShipKeeper raised it/).count()).toBe(0)
  expect((await app.api.ok('runGeneration')).raisedCount).toBe(0)
  await page.context().close()
})

it('D125: takes a number of days, or nothing for never, and shows it to an account that may only read', async () => {
  await configure({ enabled: false, raisePriorityAfterDays: 30 })
  const page = await app.open('#/settings')
  const save = setting(page).getByRole('button', { name: 'Save' })
  expect([await days(page).inputValue(), await save.isDisabled()]).toEqual(['30', true])
  await days(page).fill('0')
  await save.click()
  await setting(page).getByText('Enter a whole number of days, 1 or more, or leave this empty').waitFor()
  expect((await status()).settings.raisePriorityAfterDays).toBe(30)
  await days(page).fill('45')
  await save.click()
  await page.getByText('The priority of overdue tasks is raised after 45 days.').waitFor()
  const reader = await app.open('#/settings', { as: 'reader' })
  await setting(reader).getByText(/^After 45 days\./).waitFor()
  expect(await days(reader).count()).toBe(0)

  await days(page).fill('')
  await save.click()
  await page.getByText('The priority of overdue tasks is no longer raised.').waitFor()
  expect((await status()).settings.raisePriorityAfterDays).toBeNull()
  await setting(reader).getByText('Never.', { exact: true }).waitFor()
  await page.reload()
  await days(page).waitFor()
  expect(await days(page).inputValue()).toBe('')

  // The switch above is a change to the same settings, and does not get in the way of what is typed.
  await days(page).fill('10')
  await configure({ enabled: true })
  await settles(() => page.getByRole('switch', { name: 'Create tasks automatically' }).isChecked()).toBe(true)
  await save.click()
  await page.getByText('The priority of overdue tasks is raised after 10 days.').waitFor()
  await Promise.all([page.context().close(), reader.context().close()])
})

it('D125, D36: counts what is raised in the question before automatic tasks are turned on', async () => {
  await configure({ enabled: false, raisePriorityAfterDays: 30 })
  await overdue('Test the bilge alarm')
  const page = await app.open('#/settings')
  await page.getByRole('switch', { name: 'Create tasks automatically' }).click({ force: true })
  await question(page).getByText('1 task is raised to High').waitFor()
  await question(page).getByRole('button', { name: 'Turn on' }).click()
  await dialog(page, 'Result').getByRole('region', { name: /^Raised to High/ }).getByText('Test the bilge alarm').waitFor()
  await configure({ enabled: false })
  await page.context().close()
})

it('D125: keeps what someone has typed in the form of a task that is raised meanwhile', async () => {
  await configure({ enabled: false, raisePriorityAfterDays: 30 })
  const [id] = await overdue('Inspect the steering')
  const page = await app.open(`#/tasks/${id}/edit`)
  const notes = page.getByLabel('Notes', { exact: true })
  await notes.fill('Bring the long wrench')
  expect((await app.api.ok('runGeneration')).raisedCount).toBe(1)
  await page.getByText('This was changed elsewhere').waitFor()
  expect(await notes.inputValue()).toBe('Bring the long wrench')
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  expect(await notes.inputValue()).toBe('Bring the long wrench')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(RAISED).waitFor()
  expect(await app.api.read('shipkeeperTasks', id!)).toMatchObject({ notes: 'Bring the long wrench', priority: 'high', priorityRaised: { afterDays: 30 } })
  await page.context().close()
})
