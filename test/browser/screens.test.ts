// Walks the main screens at every size in both color schemes. Set SHOTS_DIR to
// keep pictures of them.
import { afterAll, beforeAll, describe, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, seedBoat, startApp } from './app.js'
import { DETAIL, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let ids: Record<string, string>
beforeAll(async () => {
  app = await startApp()
  ids = await seedBoat(app.api)
  // Late evidence against the starboard oil change, for the review screen.
  await app.api.ok('createNextOccurrence', { definitionId: ids.starboardOil })
  await app.api.ok('recordService', {
    definitionId: ids.starboardOil,
    completion: { serviceDate: app.api.day(-5), dateQuality: 'actual', performerId: ids.yard, cost: '310.50', currency: 'USD', reading: { meterId: ids.starboardMeter, quality: 'actual', physicalReading: 915 * 3600 } }
  })
  const { items } = await app.api.ok('listOutstandingTasks', { view: 'flat' })
  ids.oilTask = items.find((i: any) => i.task.definitionId === ids.portOil).task.id
})
afterAll(() => app?.close())

const SCREENS: [name: string, path: (ids: Record<string, string>) => string, ready: (page: Page) => Promise<unknown>][] = [
  ['dashboard', () => '#/', (p) => p.getByRole('heading', { name: /^Meters/ }).waitFor()],
  ['work', () => '#/tasks?all=true', (p) => p.getByText('8 outstanding tasks').waitFor()],
  ['work-overdue', () => '#/tasks?status=overdue', (p) => p.getByText('Context only').waitFor()],
  ['task', (i) => `#/tasks/${i.leak}?all=true`, (p) => p.getByRole('button', { name: 'Complete' }).waitFor()],
  ['job', (i) => `#/tasks/${i.job}?all=true`, (p) => p.getByRole('link', { name: /Test the coolant/ }).waitFor()],
  ['edit', (i) => `#/tasks/${i.leak}/edit?all=true`, (p) => p.getByRole('button', { name: 'Save', exact: true }).waitFor()],
  ['complete', (i) => `#/tasks/${i.oilTask}?all=true`, async (p) => {
    await p.getByRole('button', { name: 'Complete' }).click()
    await p.getByRole('button', { name: 'More details' }).click()
    await p.getByLabel('Notes').waitFor()
  }],
  ['cancel', (i) => `#/tasks/${i.oilTask}?all=true`, async (p) => {
    await p.getByRole('button', { name: 'More', exact: true }).click()
    await p.getByRole('menuitem', { name: 'Cancel task…' }).click()
    await p.getByRole('radio', { name: 'Skip this one' }).waitFor()
  }],
  ['conflict', (i) => `#/schedules/${i.starboardOil}/review`, (p) => p.getByText('Due at 1,015 h').waitFor()],
  ['new-task', (i) => `#/tasks/new?parent=${i.job}`, (p) => p.locator(DETAIL).getByText('Part of Annual engine service').waitFor()],
  ['filters', () => '#/tasks?severity=critical', async (p) => {
    const button = p.getByRole('button', { name: 'Filters (1)' })
    await p.getByText('2 matching tasks').waitFor()
    if (await button.count()) await button.click()
  }],
  ['more', () => '#/more', (p) => p.getByRole('heading', { name: 'More' }).waitFor()]
]

// Each screen is a test of its own, so that a slow machine has the whole time limit for every one of them.
describe.concurrent.each(['phone', 'tablet', 'desktop'] as Size[])('on a %s', (size) => {
  describe.concurrent.each([false, true])('dark: %s', (dark) => {
    it.concurrent.each(SCREENS)('shows %s', async (name, path, ready) => {
      const page = await app.open(path(ids), { size, dark })
      try {
        await ready(page)
        await expectNoSideScroll(page)
      } finally {
        await shot(page, `${name}-${size}-${dark ? 'dark' : 'light'}`, !['complete', 'cancel', 'filters'].includes(name))
        await page.context().close()
      }
    })
  })
})
