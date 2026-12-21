import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { block, choose, settles } from './helpers.js'
import { ALL, question } from './records.js'

let app: App
let yard: string
beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  await ok('recordService', { title: 'Haul out', target: { kind: 'vessel' }, assigneeId: yard, completion: { dateQuality: 'unknown', performerId: yard } })
  await create('shipkeeperTasks', { title: 'Fix the hatch', target: { kind: 'vessel' }, assigneeId: yard })
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

it.each(ALL)('D41: adds, renames and removes a person, on a %s', async (size) => {
  const page = await app.open('#/people', { size })
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await dialog.getByText('Enter a name').waitFor()
  await dialog.getByLabel('Name').fill('harbor yard')
  await dialog.getByText('Harbor Yard is already listed.').waitFor()
  await dialog.getByLabel('Name').fill(`Pat ${size}`)
  await choose(page, 'Kind', 'Person')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('heading', { name: `Pat ${size}`, level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expectNoSideScroll(page)
  await page.getByLabel('Name').fill(`Patricia ${size}`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('heading', { name: `Patricia ${size}`, level: 1 }).waitFor()
  expect(Object.values<any>(await app.api.list('shipkeeperParties')).find((p) => p.displayName === `Patricia ${size}`)).toMatchObject({ kind: 'person', revision: 2 })
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await question(page).getByRole('button', { name: 'Remove' }).click()
  await settles(() => page.getByText(`Patricia ${size}`, { exact: true }).count()).toBe(0)
  expect(Object.values<any>(await app.api.list('shipkeeperParties')).map((p) => p.displayName)).toEqual(['Harbor Yard'])
  await page.context().close()
})

it('D41: shows what refers to an organization and why it stays', async () => {
  const page = await app.open(`#/people/${yard}`)
  expect(await block(page, 'Assigned tasks').getByRole('link', { name: /^Assigned tasks/ }).getAttribute('href')).toBe(`#/tasks?assignee=${yard}`)
  await block(page, 'Assigned tasks').getByRole('link', { name: /Fix the hatch/ }).waitFor()
  await page.getByText(/Cannot be removed, because your records name them: 1 service they did and 2 tasks assigned to them\./).waitFor()
  expect(await page.getByRole('button', { name: 'Remove', exact: true }).count()).toBe(0)
  await block(page, 'Services done').getByRole('link', { name: /^Services done/ }).click()
  await page.getByRole('link', { name: /Haul out/ }).first().waitFor()
  expect(new URL(page.url()).hash).toContain(`performer=${yard}`)
  await page.context().close()
})

it('D41: counts only tasks on the work list as open, as the list it links to does', async () => {
  const { create, ok, read, day } = app.api
  const crew = await create('shipkeeperParties', { kind: 'person', displayName: 'Robin Vale' })
  const definitionId = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Polish the stanchions', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  await ok('recordService', { definitionId, completion: { serviceDate: day(-30), dateQuality: 'actual' } })
  const { task } = await ok('createNextOccurrence', { definitionId, assigneeId: crew })
  await ok('returnTaskToForecast', { taskId: task.id, expectedRevision: (await read('shipkeeperTasks', task.id)).revision })
  await create('shipkeeperTasks', { title: 'Splice the halyard', target: { kind: 'vessel' }, assigneeId: crew })
  const page = await app.open('#/people')
  await page.getByRole('link', { name: /^Robin Vale.*1 open task/ }).click()
  await page.getByText('1 planned task').waitFor()
  await block(page, 'Assigned tasks').getByRole('link', { name: /^Assigned tasks/ }).click()
  await page.getByText('1 matching task', { exact: true }).waitFor()
  await page.context().close()
})
