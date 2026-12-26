// Walks history, documents, people and settings at every size in both color
// schemes. Set SHOTS_DIR to keep pictures of them.
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, HOUR, type Size, expectNoSideScroll, seedBoat, startApp } from './app.js'
import { addDocument, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, startPicking, upload } from './records.js'

let app: App
let ids: Record<string, string>
beforeAll(async () => {
  app = await startApp()
  const { ok, create, read, day } = app.api
  ids = await seedBoat(app.api)
  ids.photo = await upload(app, 'Worn impeller, port side', 'IMG_2041.jpg', 'x'.repeat(2_400_000), 'photo', 'image/jpeg')
  ids.report = await upload(app, 'Out-of-water survey with recommendations for the underwater fittings and shafts', 'survey-2026-final-signed.pdf', 'x'.repeat(840_000), 'report', 'application/pdf')
  const record = async (title: string, target: string, completion: object, more: object = {}) =>
    (await ok('recordService', { title, target: { kind: 'component', id: ids[target] }, completion, ...more })).task.id as string
  ids.rich = await record('Replace raw water impeller and clean the heat exchanger', 'port', {
    serviceDate: day(-40), dateQuality: 'estimated', performerId: ids.yard, cost: '1240.75', currency: 'USD', documentIds: [ids.photo, ids.report, ids.invoice],
    notes: 'Two vanes were missing. Found both in the heat exchanger.', reading: { meterId: ids.portMeter, quality: 'estimated', physicalReading: 890 * HOUR }
  }, { category: 'repair', assigneeId: ids.sam })
  await record('Haul out and antifoul', 'port', { serviceDate: day(-120), dateQuality: 'actual', performerId: ids.yard, cost: '2890', currency: 'EUR', documentIds: [ids.report] })
  await record('Adjust the stuffing box', 'starboard', { dateQuality: 'unknown', cost: '0', currency: 'USD' })
  const { settings } = await ok('getGenerationStatus')
  await ok('updateGenerationSettings', { expectedRevision: settings.revision, enabled: false })
  await ok('updateGenerationSettings', { expectedRevision: settings.revision + 1, enabled: true })
  ids.run = (await ok('listGenerationRuns')).items[0].id
  // An outstanding task whose due point a correction moved, for the review notice.
  const past = (await ok('listServiceHistory', { search: 'Change engine oil', componentId: ids.port })).items[0].task
  await ok('correctService', { taskId: past.id, expectedRevision: (await read('shipkeeperTasks', past.id)).revision, serviceDate: day(-190), reading: { meterId: ids.portMeter, quality: 'actual', physicalReading: 810 * HOUR } })
  ids.reviewed = past.id
  await create('shipkeeperParties', { kind: 'organization', displayName: 'Coastal Electronics and Navigation Services' })
})
afterAll(() => app?.close())

const heading = (name: string | RegExp) => (p: Page) => p.getByRole('heading', { name, level: 1 }).waitFor()
const SCREENS: [name: string, path: (ids: Record<string, string>) => string, ready: (page: Page) => Promise<unknown>, dialog?: boolean][] = [
  ['history', () => '#/history', (p) => p.getByText(/^\d+ services$/).waitFor()],
  ['history-filtered', (i) => `#/history?component=${i.port}&from=2020-01-01&undated=true`, (p) => p.getByText('Covers this unit').waitFor()],
  ['history-selected', () => '#/history', async (p) => {
    await startPicking(p)
    await p.getByRole('checkbox', { name: /^Select Haul/ }).check()
    await p.getByText('1 selected').waitFor()
  }],
  ['export', () => '#/history?search=e', async (p) => {
    await p.getByRole('button', { name: 'Export', exact: true }).click()
    await p.getByLabel('Include supporting documents (ZIP)').check()
    await p.getByRole('list', { name: 'Documents to include' }).getByText(/Haul out/).waitFor()
    await p.getByRole('dialog').getByRole('status').filter({ hasText: 'files' }).waitFor()
  }, true],
  ['service', (i) => `#/history/${i.rich}`, async (p) => {
    await heading(/impeller/)(p)
    await p.getByRole('heading', { name: 'Change this record' }).waitFor()
    await p.getByRole('button', { name: /^View Document: Out-of-water survey/ }).waitFor()
  }],
  ['service-review', (i) => `#/history/${i.reviewed}`, (p) => p.getByText('The outstanding task needs your decision').waitFor()],
  ['correct', (i) => `#/history/${i.rich}`, async (p) => {
    await p.getByRole('button', { name: 'Correct details' }).click()
    await p.getByRole('button', { name: 'Save corrections' }).waitFor()
  }],
  ['record', () => '#/history/new', async (p) => {
    await pick(p, 'Schedule', 'Port', 'Change engine oil')
    await p.getByRole('heading', { name: /^Already in your records/ }).waitFor()
  }],
  ['add-document', () => '#/documents', async (p) => {
    await addDocument(p)
    await p.getByRole('dialog').getByLabel('Title').waitFor()
  }, true],
  ['documents', () => '#/documents', (p) => p.getByText('3 documents').waitFor()],
  ['document', (i) => `#/documents/${i.report}`, (p) => p.getByRole('heading', { name: 'Remove this document' }).waitFor()],
  ['people', (i) => `#/people/${i.yard}`, (p) => p.getByText(/Cannot be removed/).waitFor()],
  ['person', (i) => `#/people/${i.yard}`, async (p) => {
    await p.getByRole('button', { name: 'Edit', exact: true }).click()
    await p.getByRole('button', { name: 'Save', exact: true }).waitFor()
  }],
  ['settings', () => '#/settings', (p) => p.getByText('Address for the agent').waitFor()],
  ['preview', () => '#/settings', async (p) => {
    await p.getByRole('button', { name: 'Preview' }).click()
    await p.getByText('Preview only. Nothing was changed.').waitFor()
  }, true],
  ['past-runs', () => '#/settings?show=runs', (p) => p.getByText('How long to keep runs').waitFor()],
  ['run', (i) => `#/settings/generation/${i.run}`, (p) => p.getByRole('heading', { name: /^Skipped/ }).waitFor()]
]

describe.each(ALL as Size[])('on a %s', (size) => {
  it.each([false, true])('shows every screen (dark: %s)', async (dark) => {
    for (const [name, path, ready, dialog] of SCREENS) {
      const page = await app.open(path(ids), { size, dark })
      await ready(page).catch((error) => {
        throw new Error(`${name}: ${error}`)
      })
      await expectNoSideScroll(page)
      // The last change has to be painted before it can be pictured.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      if (process.env.SHOTS_DIR) await page.screenshot({ path: join(process.env.SHOTS_DIR, `${name}-${size}-${dark ? 'dark' : 'light'}.png`), fullPage: !dialog })
      await page.context().close()
    }
    expect(app.problems).toEqual([])
  })
})

it('D53: keeps the list beside an open service, and an unsaved edit through every width', async () => {
  const page = await app.open(`#/history/${ids.rich}?search=impeller`)
  await page.getByRole('region', { name: 'History' }).getByRole('link', { name: /impeller/ }).waitFor()
  await page.getByRole('button', { name: 'Correct details' }).click()
  const notes = page.getByLabel('Service notes')
  await notes.fill('Keep this.')
  for (const width of [820, 390, 320, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await notes.inputValue()).toBe('Keep this.')
    // The panes rearrange just after the window does.
    await settles(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  }
  expect((await app.api.read('shipkeeperTasks', ids.rich!)).revision).toBe(1)
  await page.context().close()
})

it('D53: fits 320 pixels', async () => {
  for (const path of ['#/history', '#/history/new', '#/documents', '#/people', '#/settings', '#/settings?show=runs', `#/documents/${ids.report}`]) {
    const page = await app.open(path, { size: 'phone' })
    await page.setViewportSize({ width: 320, height: 700 })
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.waitForLoadState('networkidle')
    await expectNoSideScroll(page)
    await page.context().close()
  }
})
