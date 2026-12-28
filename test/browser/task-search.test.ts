// Searching the task list, by itself, with filters and in saved filters (D100, D60).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { LIST, contrast, settles, shot, taskIds } from './helpers.js'
import type { Page } from './playwright.js'

const ALL: Size[] = ['phone', 'tablet', 'desktop']
const vessel = { kind: 'vessel' }
let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create, day } = app.api
  const place = { locationId: await create('shipkeeperLocations', { name: 'Engine room' }), systemIds: [await create('shipkeeperSystems', { name: 'Fresh water' })] }
  const pump = { kind: 'component', id: await create('shipkeeperComponents', { displayName: 'Pressure pump', ...place }) }
  const make = async (name: string, record: object) => void (ids[name] = await create('shipkeeperTasks', { target: vessel, ...record }))
  await make('strainer', { title: 'Clean the strainer', target: pump, severity: 'major', due: { date: day(-3) } })
  await make('hose', { title: 'Replace the hose', description: 'It runs from the pressure tank to the pump', severity: 'minor', due: { date: day(20) } })
  await make('leak', { title: 'Find the leak', notes: 'Only when the pump is under pressure', severity: 'major' })
  await make('job', { title: 'Spring launch', due: { date: day(60) } })
  await make('step', { title: 'Prime the pressure pump', parentTaskId: ids.job, due: { date: day(50) } })
  await make('step2', { title: 'Paint the bottom', parentTaskId: ids.job, due: { date: day(50) } })
  await make('other', { title: 'Oil the teak', severity: 'major' })
})
afterAll(() => app?.close())

const box = (page: Page) => page.getByRole('searchbox', { name: 'Search tasks' })
const go = (page: Page, hash: string) => page.goto(`${app.signalk.origin}/signalk-shipkeeper/${hash}`)
const found = (page: Page, ...names: string[]) => settles(async () => (await taskIds(page)).sort()).toEqual(names.map((n) => ids[n]).sort())
const searchOf = (page: Page) => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('search')
const openTasks = async (page: Page) => {
  await go(page, '#/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
  await page.getByRole('heading', { name: 'Tasks', exact: true }).waitFor()
}
const menu = async (page: Page, button: string, item: string) => {
  await page.getByRole('button', { name: button, exact: true }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}
/** Escape works once the menu has the focus, a few milliseconds after it appears. */
const leaveMenu = async (page: Page) => {
  const open = page.getByRole('menu')
  await settles(() => open.evaluate((e) => e.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await open.waitFor({ state: 'detached' })
}
const choose = async (page: Page, label: string, option: string) => {
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByRole('combobox', { name: label }).click()
  await page.getByRole('option', { name: option }).click()
}
const saveDialog = async (page: Page, button: string = 'Saved filters') => {
  await menu(page, button, 'Save these filters…')
  return page.getByRole('dialog', { name: 'Save these filters' })
}
const PREFERENCES = '/signalk/v1/applicationData/user/signalk-shipkeeper/1.0.0'
const stored = async (as: 'writer' | 'second' | 'admin') =>
  (await app.signalk.request(PREFERENCES, { as })).body.savedFilters as { name: string; criteria: object }[]

describe.each(ALL)('on a %s', (size) => {
  it.each([false, true])('D100, D63: finds tasks by title, description, equipment and notes, and says where (dark: %s)', async (dark) => {
    const page = await app.open('#/tasks?all=true', { size, dark })
    await page.getByText('7 outstanding tasks').waitFor()
    await box(page).pressSequentially('PUMP pressure')
    await page.getByText('4 matching tasks').waitFor()
    await found(page, 'strainer', 'hose', 'leak', 'job', 'step')
    // The focus stays, so that typing goes on.
    await settles(() => box(page).evaluate((e) => e === document.activeElement)).toBe(true)
    const list = page.locator(LIST)
    await list.getByText('Description: It runs from the pressure tank to the pump').waitFor()
    await list.getByText('Notes: Only when the pump is under pressure').waitFor()
    // Only what is out of sight is explained, and the job is there only for its step.
    expect(await list.getByText(/^(Description|Notes): /).count()).toBe(2)
    expect(await list.locator('[data-entry]').filter({ hasText: 'Context only' }).innerText()).toContain('Spring launch')
    expect(await contrast(list.getByText(/^Notes: /))).toBeGreaterThan(4.5)
    await expectNoSideScroll(page)
    await shot(page, `tasks-search-${size}-${dark ? 'dark' : 'light'}`)
    await page.getByText('Flat', { exact: true }).click()
    await settles(() => page.getByText('Context only').count()).toBe(0)
    await page.getByText('4 matching tasks').waitFor()
    await box(page).fill('pump varnish')
    await page.getByText('No tasks match', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Show all outstanding tasks' }).click()
    await page.getByText('7 outstanding tasks').waitFor()
    await settles(() => box(page).inputValue()).toBe('')
    await page.context().close()
  })

  it('D60: saves the search text with the filters when asked to', async () => {
    const page = await app.open('#/tasks?severity=major&search=pump', { as: 'writer', size })
    await page.getByText('2 matching tasks').waitFor()
    const dialog = await saveDialog(page)
    const include = dialog.getByRole('checkbox', { name: 'Include the search text “pump”' })
    expect([await include.isChecked(), await include.isEnabled()]).toEqual([true, true])
    await dialog.getByRole('textbox', { name: 'Name' }).fill(`Pump work ${size}`)
    await expectNoSideScroll(page)
    await shot(page, `save-filter-${size}`)
    await dialog.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name: `Pump work ${size}`, exact: true }).waitFor()
    expect((await stored('writer')).find((f) => f.name === `Pump work ${size}`)!.criteria).toEqual({ severity: 'major', search: 'pump' })
    await page.context().close()
  })
})

it('keeps the text through filters, sort, view and an open task, and removes it by its label', async () => {
  for (const size of ['desktop', 'phone'] as const) {
    const page = await app.open('#/tasks?all=true', { size })
    await box(page).fill('pressure')
    await page.getByText('4 matching tasks').waitFor()
    await choose(page, 'Severity', 'Major')
    await page.getByRole('button', { name: 'Show 2 tasks' }).click()
    await found(page, 'strainer', 'leak')
    await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Severity first' })
    await page.getByText('Flat', { exact: true }).click()
    await settles(() => page.url()).toContain('view=flat')
    await found(page, 'strainer', 'leak')
    await page.locator(LIST).getByRole('link', { name: /^Find the leak/ }).click()
    await page.getByRole('heading', { name: 'Find the leak', level: 1 }).waitFor()
    if (size === 'phone') await page.locator('main header').getByRole('link', { name: 'Tasks' }).click()
    await settles(() => box(page).inputValue()).toBe('pressure')
    await found(page, 'strainer', 'leak')
    // Each label removes its own part, and one button removes everything.
    await page.getByRole('button', { name: 'Remove filter: Major' }).click()
    await page.getByText('4 matching tasks').waitFor()
    await page.getByRole('button', { name: 'Remove filter: “pressure”' }).click()
    await page.getByText('7 outstanding tasks').waitFor()
    await settles(() => box(page).inputValue()).toBe('')
    await box(page).fill('pressure')
    await page.getByText('4 matching tasks').waitFor()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await page.getByText('7 outstanding tasks').waitFor()
    await settles(() => box(page).inputValue()).toBe('')
    await page.context().close()
  }
})

it('opens a closed job again when a search finds one of its steps', async () => {
  const page = await app.open('#/tasks?all=true')
  await page.getByRole('button', { name: 'Steps of Spring launch' }).click()
  await settles(async () => (await taskIds(page)).includes(ids.step!)).toBe(false)
  await box(page).fill('prime')
  await found(page, 'job', 'step')
  await box(page).fill('')
  await page.getByText('7 outstanding tasks').waitFor()
  await settles(async () => (await taskIds(page)).includes(ids.step!)).toBe(false)
  await page.context().close()
})

it.each(['tablet', 'desktop'] as const)('takes a click right after typing, though the number of filters appears, on a %s', async (size) => {
  const page = await app.open('#/tasks?all=true', { size })
  await page.getByText('7 outstanding tasks').waitFor()
  await box(page).fill('pump')
  await page.getByRole('button', { name: 'Saved filters', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Save these filters…' }).click()
  await page.getByRole('checkbox', { name: 'Include the search text “pump”' }).waitFor()
  await page.context().close()
})

describe('D60: saved filters and the search text', () => {
  it('fills the box, leaves typed text alone, and counts the text only for a filter that has it', async () => {
    const page = await app.open('#/tasks?severity=major&search=pump', { as: 'second' })
    // Left out, the text stays in the box but not in the filter.
    let dialog = await saveDialog(page)
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Major')
    await dialog.getByRole('checkbox', { name: /^Include the search text/ }).uncheck()
    await dialog.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name: 'Major', exact: true }).waitFor()
    await settles(() => box(page).inputValue()).toBe('pump')
    dialog = await saveDialog(page, 'Major')
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Major pump work')
    await dialog.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name: 'Major pump work', exact: true }).waitFor()
    await settles(() => stored('second')).toMatchObject([{ name: 'Major', criteria: { severity: 'major' } }, { name: 'Major pump work', criteria: { severity: 'major', search: 'pump' } }])
    expect((await stored('second'))[0]!.criteria).not.toHaveProperty('search')

    // Its own text is part of it.
    await box(page).fill('teak')
    await page.getByRole('button', { name: 'Major pump work (changed)' }).waitFor()
    await menu(page, 'Major pump work (changed)', 'Major pump work')
    await settles(() => box(page).inputValue()).toBe('pump')
    await found(page, 'strainer', 'leak')
    // It leaves with the filter it came with. Text that was typed stays.
    await menu(page, 'Major pump work', 'Major')
    await found(page, 'strainer', 'leak', 'other')
    expect([await box(page).inputValue(), searchOf(page)]).toEqual(['', null])
    await box(page).fill('teak')
    await found(page, 'other')
    await page.getByRole('button', { name: 'Major', exact: true }).waitFor()
    // Another filter without text is applied under it.
    await go(page, '#/')
    await go(page, '#/tasks?severity=minor&search=teak')
    await page.getByText('0 matching tasks').waitFor()
    await menu(page, 'Saved filters', 'Major')
    await found(page, 'other')
    expect([await box(page).inputValue(), searchOf(page)]).toEqual(['teak', 'teak'])

    // Updating never adds the text to a filter without one.
    await choose(page, 'Priority', 'Normal')
    await page.getByRole('button', { name: 'Show 1 task' }).click()
    await menu(page, 'Major (changed)', 'Update “Major”')
    await page.getByRole('button', { name: 'Major', exact: true }).waitFor()
    await settles(async () => (await stored('second'))[0]!.criteria).toEqual({ severity: 'major', priority: 'normal' })
    // For one with text it saves the new text.
    await menu(page, 'Major', 'Major pump work')
    await box(page).fill('strainer')
    await menu(page, 'Major pump work (changed)', 'Update “Major pump work”')
    await settles(async () => (await stored('second'))[1]!.criteria).toEqual({ severity: 'major', search: 'strainer' })
    await page.context().close()
  })

  it('saves text alone, never an empty filter, and opens Tasks with it as the default', async () => {
    const page = await app.open('#/tasks?all=true', { as: 'admin' })
    // The first task opens beside the list once that has loaded, and takes the focus.
    await page.getByRole('button', { name: 'Complete' }).waitFor()
    await page.getByRole('button', { name: 'Saved filters' }).click()
    expect(await page.getByRole('menuitem', { name: 'Save these filters…' }).isDisabled()).toBe(true)
    await leaveMenu(page)
    await box(page).fill('pump')
    const dialog = await saveDialog(page)
    const include = dialog.getByRole('checkbox', { name: 'Include the search text “pump”' })
    expect([await include.isChecked(), await include.isDisabled()]).toEqual([true, true])
    await dialog.getByText('No filter is set, so the text is all there is to save.').waitFor()
    await shot(page, 'save-filter-text-only-desktop')
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Pumps')
    await dialog.getByRole('checkbox', { name: 'Use when opening Tasks' }).check()
    await dialog.getByRole('button', { name: 'Save filter' }).click()
    await page.getByRole('button', { name: 'Pumps', exact: true }).waitFor()
    await settles(async () => (await stored('admin'))[0]!.criteria).toEqual({ search: 'pump' })

    await openTasks(page)
    await settles(() => box(page).inputValue()).toBe('pump')
    await page.getByText('4 matching tasks').waitFor()
    // Emptying the box does not bring the default back, and what is left cannot be saved over it.
    await box(page).fill('')
    await page.getByText('7 outstanding tasks').waitFor()
    await page.getByRole('button', { name: 'Pumps (changed)' }).click()
    expect(await page.getByRole('menuitem', { name: 'Update “Pumps”' }).isDisabled()).toBe(true)
    await leaveMenu(page)
    await settles(() => box(page).inputValue()).toBe('')
    // An address with text of its own is not overridden, nor is it once that text is removed.
    await go(page, '#/')
    await go(page, '#/tasks?search=teak')
    await found(page, 'other')
    await settles(() => box(page).inputValue()).toBe('teak')
    await page.getByRole('button', { name: 'Remove filter: “teak”' }).click()
    await page.getByText('7 outstanding tasks').waitFor()
    await page.context().close()
  })

  it('keeps what is being typed when the default arrives late', async () => {
    const savedFilters = [{ id: 'pumps', name: 'Pumps', criteria: { search: 'pump' } }]
    const { status } = await app.signalk.request(PREFERENCES, { as: 'admin', method: 'POST', body: { sort: 'priority', savedFilters, defaultFilterId: 'pumps' } })
    expect(status).toBe(200)
    const page = await app.open('#/', { as: 'admin' })
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/applicationData/user/signalk-shipkeeper/**', async (route) => (await held, route.continue()))
    await go(page, '#/tasks')
    await page.reload()
    // Key by key without a pause, so that the filter with its own text comes in between.
    await box(page).pressSequentially('tea', { delay: 30 })
    release()
    for (const key of ['k', ' ', 'o', 'i', 'l']) {
      await box(page).press(key)
      await page.waitForTimeout(150)
    }
    await found(page, 'other')
    await page.getByRole('button', { name: 'Pumps (changed)' }).waitFor()
    // The address follows once the typing has paused.
    await settles(async () => [await box(page).inputValue(), searchOf(page)]).toEqual(['teak oil', 'teak oil'])
    await page.context().close()
  })

  it('searches for an account that may only read, and keeps its choices when they cannot be stored', async () => {
    const page = await app.open('#/tasks?severity=major', { as: 'reader' })
    await box(page).fill('pump')
    await page.getByText('2 matching tasks').waitFor()
    const dialog = await saveDialog(page)
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Pumps')
    await dialog.getByRole('checkbox', { name: /^Include the search text/ }).uncheck()
    await dialog.getByRole('button', { name: 'Save filter' }).click()
    await dialog.getByText('This could not be saved. Try again.').waitFor()
    expect(await dialog.getByRole('checkbox', { name: /^Include the search text/ }).isChecked()).toBe(false)
    await settles(() => box(page).inputValue()).toBe('pump')
    await page.context().close()
  })
})
