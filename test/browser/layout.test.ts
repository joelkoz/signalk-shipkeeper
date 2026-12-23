// The list beside its record (D82) and the equipment tree (D83).
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from './playwright.js'
import { type App, expectNoSideScroll, seedBoat, startApp } from './app.js'
import { settles, shot } from './helpers.js'

let app: App
let ids: Record<string, string>
beforeAll(async () => {
  app = await startApp()
  ids = await seedBoat(app.api)
  ids.cooling = await app.api.create('shipkeeperSystems', { name: 'Raw Water', parentSystemId: ids.propulsion })
  ids.pump = await app.api.create('shipkeeperComponents', { displayName: 'Raw Water Pump', locationId: ids.forward, systemIds: [ids.cooling], parentComponentId: ids.port, serialNumber: 'RW-55' })
}, 60_000)
afterAll(() => app?.close())

const at = (page: Page) => new URL(page.url()).hash.slice(1)
const path = (page: Page) => at(page).split('?')[0]
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
const pane = (page: Page, name: string) => page.getByRole('region', { name })
const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
const steps = (page: Page) => page.evaluate(() => history.length)

describe('D82: a list beside its record', () => {
  it.each([
    ['Tasks', 'Task list', /^\/tasks\/[0-9a-f-]{36}$/],
    ['Equipment', 'Equipment list', /^\/equipment\/systems\/[0-9a-f-]{36}$/],
    ['Schedules', 'Schedule list', /^\/schedules\/models\/[0-9a-f-]{36}$/],
    ['History', 'History', /^\/history\/[0-9a-f-]{36}$/],
    ['Documents', 'Documents', /^\/documents\/[0-9a-f-]{36}$/],
    ['People', 'People list', /^\/people\/[0-9a-f-]{36}$/]
  ])('opens the first entry of %s, and Back leaves however many were chosen', async (name, list, address) => {
    const page = await app.open('#/')
    await tab(page, name)
    await settles(() => path(page)).toMatch(address)
    // The latest service is a step of an open job. That is in the history only for context, and starts closed (D97).
    if (name === 'History') {
      const job = pane(page, list).locator('li').filter({ hasText: 'Open service inside' })
      expect(await job.locator('a').getAttribute('data-context')).toBe('true')
      await job.getByRole('button', { name: /^Steps of/ }).click()
    }
    const links = pane(page, list).locator('li a:not([data-context])')
    await expect.poll(() => pane(page, list).locator('[aria-current="true"]').count()).toBe(1)
    expect(await links.first().getAttribute('aria-current')).toBe('true')
    const before = await steps(page)
    for (let i = (await links.count()) - 1; i >= 0; i--) await links.nth(i).click()
    expect(await steps(page)).toBe(before)
    await expectNoSideScroll(page)
    await page.goBack()
    await settles(() => path(page)).toBe('/')
    await page.context().close()
  })

  it('returns to the entry viewed last in each tab', async () => {
    const page = await app.open('#/')
    await tab(page, 'Tasks')
    await pane(page, 'Task list').getByRole('link', { name: /Renew the vessel registration/ }).click()
    await tab(page, 'People')
    await pane(page, 'People list').getByRole('link', { name: /Sam Rivera/ }).click()
    await tab(page, 'Tasks')
    await title(page, 'Renew the vessel registration').waitFor()
    await tab(page, 'People')
    await title(page, 'Sam Rivera').waitFor()
    await page.context().close()
  })

  it('opens the first match when a link from elsewhere filters the list', async () => {
    const page = await app.open(`#/tasks/${ids.registration}`)
    await title(page, 'Renew the vessel registration').waitFor()
    await page.goto(`${page.url().split('#')[0]}#/tasks?severity=critical&priority=high`)
    await title(page, 'Replace the forward bilge pump float switch').waitFor()
    expect(at(page)).toContain('severity=critical')
    await page.context().close()
  })

  it('edits beside the list, and leaving the form goes nowhere else', async () => {
    const page = await app.open(`#/people`)
    await page.goto(`${page.url().split('#')[0]}#/tasks/${ids.registration}`)
    await title(page, 'Renew the vessel registration').waitFor()
    const before = await steps(page)
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await title(page, 'Edit task').waitFor()
    await pane(page, 'Task list').getByRole('link', { name: /Renew the vessel registration/ }).waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await title(page, 'Renew the vessel registration').waitFor()
    expect(await steps(page)).toBe(before)
    // Unsaved entries are asked about before another entry replaces them.
    await page.getByRole('link', { name: 'Edit', exact: true }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('Renew it')
    page.once('dialog', (d) => void d.dismiss())
    await pane(page, 'Task list').getByRole('link', { name: /Stop the leak/ }).click()
    await title(page, 'Edit task').waitFor()
    page.once('dialog', (d) => void d.accept())
    await pane(page, 'Task list').getByRole('link', { name: /Stop the leak/ }).click()
    await title(page, /Stop the leak/).waitFor()
    await page.context().close()
  })

  it('keeps the place in the list for the keyboard', async () => {
    const page = await app.open('#/people')
    const second = pane(page, 'People list').getByRole('link', { name: /Sam Rivera/ })
    await second.focus()
    await page.keyboard.press('Enter')
    await title(page, 'Sam Rivera').waitFor()
    expect(await second.evaluate((a) => a === document.activeElement)).toBe(true)
    await page.context().close()
  })

  it('stays one page at a time on a phone', async () => {
    const page = await app.open('#/tasks', { size: 'phone' })
    await title(page, 'Tasks').waitFor()
    await page.getByRole('link', { name: /Renew the vessel registration/ }).click()
    await title(page, 'Renew the vessel registration').waitFor()
    await expect.poll(() => title(page, 'Tasks').count()).toBe(0)
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
    await title(page, 'Tasks').waitFor()
    await page.context().close()
  })

  it('leads back to the list after the window narrows', async () => {
    const page = await app.open('#/')
    await tab(page, 'Tasks')
    await pane(page, 'Task list').getByRole('link', { name: /Renew the vessel registration/ }).click()
    await title(page, 'Renew the vessel registration').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('main header').getByRole('link', { name: 'Tasks' }).click()
    await title(page, 'Tasks').waitFor()
    expect(path(page)).toBe('/tasks')
    await page.context().close()
  })

  it('asks before another add form takes the place of one with entries, and leaves the filters', async () => {
    const page = await app.open(`#/tasks/${ids.job}?severity=minor`)
    await title(page, 'Annual engine service').waitFor()
    await page.getByRole('link', { name: 'Add step' }).click()
    await title(page, 'Add step').waitFor()
    await page.getByLabel('Title').fill('Check the mounts')
    let asked = 0
    page.on('dialog', (d) => void (asked++, d.dismiss()))
    await pane(page, 'Task list').getByRole('link', { name: 'Add task' }).click()
    await settles(() => asked).toBe(1)
    expect(await page.getByLabel('Title').inputValue()).toBe('Check the mounts')
    // The list beside it is filtered without closing the form.
    await pane(page, 'Task list').getByRole('button', { name: 'Remove filter: Minor' }).click()
    await settles(() => at(page)).not.toContain('severity')
    expect(await page.getByLabel('Title').inputValue()).toBe('Check the mounts')
    expect(asked).toBe(1)
    await page.context().close()
  })

  it('keeps an add dialog and its entries while the window changes width', async () => {
    const page = await app.open('#/people')
    await title(page, 'Harbor Yard').waitFor()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Jo Keeps')
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.getByRole('dialog').getByLabel('Name').inputValue()).toBe('Jo Keeps')
    }
    await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click()
    await title(page, 'Jo Keeps').waitFor()
    await page.context().close()
  })

  it('returns from a form to the screen it was opened from', async () => {
    const page = await app.open(`#/history/${ids.coolant}`)
    await title(page, 'Test the coolant').waitFor()
    await page.getByRole('link', { name: 'Edit the title, category or assignee' }).click()
    await title(page, 'Edit task').waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await settles(() => path(page)).toBe(`/history/${ids.coolant}`)
    await page.context().close()
  })

  it('opens another entry after one is deleted', async () => {
    const id = await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Aaron Brief' })
    const page = await app.open(`#/people/${id}`)
    await title(page, 'Aaron Brief').waitFor()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
    await title(page, 'Harbor Yard').waitFor()
    await page.context().close()
  })
})

describe('an empty boat', () => {
  it('adds the first system and the first person without asking anything else', async () => {
    const empty = await startApp()
    try {
      for (const [path, add, kind, name] of [['#/equipment', 'System', 'system', 'Plumbing'], ['#/people', null, 'person', 'Robin']] as const) {
        const page = await empty.open(path)
        const asked: string[] = []
        page.on('dialog', (d) => void (asked.push(d.message()), d.dismiss()))
        await page.getByRole('button', { name: 'Add', exact: true }).first().click()
        if (add) await page.getByRole('menuitem', { name: add }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByLabel('Name').fill(name)
        await dialog.getByRole('button', { name: kind === 'system' ? 'Add system' : 'Add', exact: true }).click()
        await title(page, name).waitFor()
        expect(asked).toEqual([])
        await page.context().close()
      }
    } finally {
      await empty.close()
    }
  })

  it('goes back to the tree after adding a system on a phone', async () => {
    const page = await app.open('#/equipment?view=system', { size: 'phone' })
    await page.getByRole('button', { name: 'Add', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'System' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Navigation')
    await page.getByRole('dialog').getByRole('button', { name: 'Add system' }).click()
    await title(page, 'Navigation').waitFor()
    await page.locator('main header').getByRole('link', { name: 'Equipment' }).click()
    await page.getByRole('searchbox', { name: 'Search equipment' }).waitFor()
    expect(path(page)).toBe('/equipment')
    await page.context().close()
  })
})

describe('D83: the equipment tree', () => {
  it.each(['phone', 'tablet', 'desktop'] as const)('D83: shows a part under its unit and under its own system, as one record (%s)', async (size) => {
    const page = await app.open('#/equipment', { size })
    const tree = page.getByRole('list', { name: 'Equipment', exact: true })
    await tree.getByRole('button', { name: 'Within Propulsion' }).click()
    await tree.getByRole('button', { name: 'Within Raw Water', exact: true }).click()
    await tree.getByRole('button', { name: 'Within Port Engine' }).click()
    const rows = tree.getByRole('link', { name: /^Raw Water Pump/ })
    expect(await rows.count()).toBe(2)
    await page.getByRole('status').filter({ hasText: /^4 units$/ }).waitFor()
    await shot(page, `tree-${size}`)
    for (const i of [0, 1]) {
      await rows.nth(i).click()
      await title(page, 'Raw Water Pump').waitFor()
      expect(path(page)).toBe(`/equipment/${ids.pump}`)
      if (size === 'phone') await page.goBack()
      // The row that was chosen is the one marked.
      else await expect.poll(() => rows.evaluateAll((all) => all.map((a) => a.getAttribute('aria-current')))).toEqual(i === 0 ? ['true', null] : [null, 'true'])
    }
    await expectNoSideScroll(page)
    await page.context().close()
  })

  it('filters the tree by text and status, keeping the rows that lead to a match', async () => {
    const page = await app.open('#/equipment?view=location')
    const tree = page.getByRole('list', { name: 'Equipment', exact: true })
    await page.getByRole('searchbox', { name: 'Search equipment' }).fill('rw-55')
    await page.getByRole('status').filter({ hasText: /^1 unit$/ }).waitFor()
    expect((await tree.getByRole('link').allTextContents()).map((t) => t.split(',')[0])).toEqual(['Engine Room', 'Forward', 'Raw Water Pump', 'Port Engine', 'Raw Water Pump'])
    await page.getByRole('combobox', { name: 'Status' }).selectOption('retired')
    await page.getByRole('button', { name: 'Show all equipment' }).click()
    await page.getByRole('status').filter({ hasText: /^4 units$/ }).waitFor()
    await page.context().close()
  })

  it('opens the way to a unit that was reached from elsewhere, in either tree', async () => {
    const page = await app.open(`#/equipment/${ids.pump}`)
    const marked = page.getByRole('list', { name: 'Equipment', exact: true }).locator('[aria-current="true"]')
    await marked.filter({ hasText: 'Raw Water Pump' }).waitFor()
    await page.getByRole('radiogroup', { name: 'Browse by' }).getByText('Location', { exact: true }).click()
    await page.getByRole('button', { name: 'Within Engine Room' }).waitFor()
    await marked.filter({ hasText: 'Raw Water Pump' }).waitFor()
    expect(path(page)).toBe(`/equipment/${ids.pump}`)
    await page.context().close()
  })

  it('adds a system or location, and equipment where the selected row is', async () => {
    const page = await app.open(`#/equipment/locations/${ids.forward}`)
    await title(page, 'Forward').waitFor()
    await page.getByRole('button', { name: 'Add', exact: true }).first().click()
    await expect.poll(() => page.getByRole('menuitem').allTextContents()).toEqual(['Location', 'New component'])
    await page.getByRole('menuitem', { name: 'Location' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a location' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Lazarette')
    await dialog.getByRole('button', { name: 'Add location' }).click()
    await title(page, 'Lazarette').waitFor()
    await page.getByRole('button', { name: 'Add', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'New component' }).click()
    await title(page, 'New component').waitFor()
    expect(await page.getByRole('combobox', { name: 'Location' }).or(page.getByRole('textbox', { name: 'Location' })).first().inputValue()).toBe('Lazarette')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await title(page, 'Lazarette').waitFor()
    // The tree's search stays while equipment is added beside it.
    await page.getByRole('searchbox', { name: 'Search equipment' }).fill('windlass')
    await page.getByRole('status').filter({ hasText: /^1 unit$/ }).waitFor()
    await page.getByRole('button', { name: 'Add', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'New component' }).click()
    await title(page, 'New component').waitFor()
    expect(await page.getByRole('searchbox', { name: 'Search equipment' }).inputValue()).toBe('windlass')
    await page.getByRole('status').filter({ hasText: /^1 unit$/ }).waitFor()
    await page.context().close()
  })

  it('edits a system beside the tree', async () => {
    const id = await app.api.create('shipkeeperSystems', { name: 'Lightning' })
    const page = await app.open(`#/equipment/systems/${id}`)
    await title(page, 'Lightning').waitFor()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Lighting')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await title(page, 'Lighting').waitFor()
    await pane(page, 'Equipment list').getByRole('link', { name: 'Lighting' }).waitFor()
    await page.context().close()
  })

  it('switches between equipment and models, each with its own list', async () => {
    const page = await app.open('#/equipment')
    await page.getByRole('link', { name: 'Equipment types', exact: true }).click()
    await title(page, 'Acme D100').waitFor()
    await page.getByRole('link', { name: /Change engine oil and filter/ }).click()
    await title(page, 'Recommended maintenance').waitFor()
    await page.getByRole('main').getByRole('link', { name: 'Acme D100', exact: true }).first().click()
    await title(page, 'Acme D100').waitFor()
    await page.getByRole('main').getByRole('link', { name: 'Equipment list', exact: true }).click()
    await pane(page, 'Equipment list').waitFor()
    await page.getByRole('link', { name: 'Equipment types', exact: true }).click()
    await page.getByRole('link', { name: 'Add model' }).click()
    await title(page, 'Add equipment model').waitFor()
    await page.context().close()
  })
})

it.each([false, true])('shows which of Equipment and Models is open, with nothing behind the other (dark: %s)', async (dark) => {
  const page = await app.open('#/equipment/models', { size: 'desktop', dark })
  const show = page.getByRole('group', { name: 'Show' })
  const style = (name: string) => show.getByRole('link', { name }).evaluate((a) => {
    const s = getComputedStyle(a)
    return { background: s.backgroundColor, bar: s.boxShadow, page: getComputedStyle(document.querySelector('main')!).backgroundColor }
  })
  await show.getByRole('link', { name: 'Equipment types' }).and(page.locator('[aria-current="page"]')).waitFor()
  const [hidden, shown] = [await style('Equipment list'), await style('Equipment types')]
  expect(hidden).toMatchObject({ background: 'rgba(0, 0, 0, 0)', bar: 'none' })
  // A bar along its foot, and a background unlike the page's, in either theme.
  expect(shown.bar).toContain('inset')
  expect(shown.background).not.toBe(shown.page)
  await page.context().close()
})

it.each(['tablet', 'desktop'] as const)('shows the icon of the App Store in the menu on a %s', async (size) => {
  const page = await app.open('#/', { size })
  const logo = page.getByRole('navigation', { name: 'Main' }).locator('img').first()
  await logo.waitFor()
  // Built in, so that it also shows while the server is out of reach.
  expect(await logo.getAttribute('src')).toMatch(/^data:/)
  const [shown, width] = await logo.evaluate(async (e: HTMLImageElement) => [await (await fetch(e.src)).text(), (await e.decode(), e.naturalWidth)] as const)
  // The build may write quotes and line breaks in another way.
  const plain = (svg: string) => svg.replace(/["'\s]/g, '')
  expect(plain(shown)).toBe(plain(readFileSync('assets/icon.svg', 'utf8')))
  expect(width).toBeGreaterThan(0)
  await shot(page, `logo-${size}`)
  await page.context().close()
})
