// The breadcrumb: the pages that led to this one, on every screen (D82).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, expectNoSideScroll, seedBoat, startApp } from './app.js'
import { choose, pick, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let ids: Record<string, string>
beforeAll(async () => {
  app = await startApp()
  const { api } = app
  ids = await seedBoat(api)
  ids.canceled = await api.create('shipkeeperTasks', { title: 'Paint the anchor locker', target: { kind: 'location', id: ids.forward } })
  await api.ok('cancelTask', { taskId: ids.canceled, expectedRevision: 1 })
  ids.pump = await api.create('shipkeeperComponents', { displayName: 'Raw Water Pump', locationId: ids.forward, systemIds: [ids.propulsion], parentComponentId: ids.port })
  await api.ok('linkDocument', { ownerKind: 'model', ownerId: ids.model, documentId: ids.invoice })
  // A reminder to read a meter, and a service that read a second one (D86, D87).
  const target = { kind: 'component', id: ids.pump }
  ids.count = await api.create('shipkeeperMeters', { displayName: 'Pump hours', componentId: ids.pump, quantity: { kind: 'cycles' }, sourceMode: 'manual' })
  ids.reminder = await api.create('shipkeeperDefinitions', { target, ownProcedure: { title: 'Read Pump hours', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } }, readingMeterId: ids.count, completedByReading: true })
  const usage = { quantity: { kind: 'runtime' }, interval: 360_000 }
  const both = await api.create('shipkeeperDefinitions', { target, meterId: ids.portMeter, readingMeterId: ids.count, ownProcedure: { title: 'Flush the pump', usage } })
  await api.ok('setScheduleBaseline', { definitionId: both, expectedRevision: (await api.read('shipkeeperDefinitions', both)).revision, choice: 'dueNow' })
  const { task } = await api.ok('createNextOccurrence', { definitionId: both })
  await api.ok('completeTask', { taskId: task.id, expectedRevision: task.revision, completion: { serviceDate: api.day(), dateQuality: 'actual', reading: { meterId: ids.portMeter, quality: 'unknown' }, secondReading: { physicalReading: 7, observedAt: new Date().toISOString() } } })
  ids.both = task.id
  ids.scheduled = (await api.ok('createNextOccurrence', { definitionId: ids.portOil! })).task.id
  ids.service = Object.values<any>(await api.list('shipkeeperTasks', { definitionId: ids.portOil!, state: 'completed' }))[0].id
  ids.incident = await api.create('shipkeeperIncidents', { title: 'Pump leaked', targets: [{ kind: 'component', id: ids.pump }, { kind: 'system', id: ids.propulsion }, { kind: 'location', id: ids.forward }], taskIds: [ids.belts, ids.service], documentIds: [ids.invoice] })
}, 60_000)
afterAll(() => app?.close())

const path = (page: Page) => new URL(page.url()).hash.slice(1).split('?')[0]
const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
const pane = (page: Page, name: string) => page.getByRole('region', { name })
const menu = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
const trail = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' })
const names = (page: Page) => trail(page).getByRole('listitem').allTextContents()
const crumb = (page: Page, name: string) => trail(page).getByRole('link', { name, exact: true })
const back = (page: Page) => trail(page).getByRole('link', { name: 'Back', exact: true })
/** Follows a link in the details, or on a page of its own. */
const follow = (page: Page, name: string | RegExp) => page.locator(LINKS).and(page.getByRole('link', { name })).first().click()
const go = (page: Page, hash: string) => page.goto(`${page.url().split('#')[0]}${hash}`)

const SCREENS: [string, () => string][] = [
  ['dashboard', () => '#/'],
  ['task', () => `#/tasks/${ids.belts}`],
  ['job', () => `#/tasks/${ids.job}`],
  ['scheduled task', () => `#/tasks/${ids.scheduled}`],
  ['canceled task', () => `#/tasks/${ids.canceled}?state=canceled`],
  ['upcoming', () => '#/upcoming?show=all'],
  ['equipment', () => `#/equipment/${ids.port}`],
  ['system', () => `#/equipment/systems/${ids.propulsion}`],
  ['location', () => `#/equipment/locations/${ids.engineRoom}`],
  ['meter', () => `#/equipment/meters/${ids.portMeter}`],
  ['meter with a reminder', () => `#/equipment/meters/${ids.count}`],
  ['service with two readings', () => `#/history/${ids.both}`],
  ['model', () => `#/equipment/models/${ids.model}`],
  ['schedule', () => `#/schedules/${ids.portOil}`],
  ['schedules of a model', () => `#/schedules/models/${ids.model}`],
  ['recommendation', () => `#/schedules/recommendations/${ids.oil}`],
  ['schedules of a unit', () => `#/schedules/for/component:${ids.port}`],
  ['service', () => `#/history/${ids.service}`],
  ['document', () => `#/documents/${ids.invoice}`],
  ['incident', () => `#/incidents/${ids.incident}`],
  ['person', () => `#/people/${ids.yard}`],
  ['settings', () => '#/settings'],
  ['past runs', () => '#/settings?show=runs'],
  ['editing a recommendation', () => `#/equipment/models/${ids.model}/recommendations/${ids.oil}`],
  ['changing a model', () => `#/equipment/${ids.port}/model`],
  ['retiring', () => `#/equipment/${ids.port}/retire`],
  ['replacing', () => `#/equipment/${ids.port}/replace`],
  ['past service', () => '#/history/new']
]
const LINKS = ':is([data-detail-pane], main:not(:has([data-detail-pane]))) a[href^="#/"]:not(nav[aria-label="Breadcrumb"] a, [data-up])'
const shape = (href: string) => href.replace(/[0-9a-f-]{36}/g, 'ID')

/** Follows one link of each kind on a screen, and comes back from each. Returns how many. */
async function walk(page: Page, screen: string, start: string, wrong: string[]) {
  await go(page, start)
  await page.reload()
  await page.locator('main h1').first().waitFor()
  await page.waitForLoadState('networkidle')
  const hash = () => page.evaluate(() => location.hash)
  // The pages themselves. What they are called depends on the page that is open.
  const pages = () => page.evaluate(() => JSON.stringify(((history.state.trail ?? []) as { index: number; hash: string }[]).map((c) => [c.index, c.hash])))
  const from = await page.evaluate(() => ({ title: document.title.replace(' · ShipKeeper', ''), hash: location.hash }))
  const hrefs = await page.locator(LINKS).evaluateAll((all) => [...new Set(all.filter((a) => a.checkVisibility()).map((a) => a.getAttribute('href')!))])
  let followed = 0
  // The same link to another record is the same code.
  for (const href of hrefs.filter((h, i) => h !== from.hash && hrefs.findIndex((o) => shape(o) === shape(h)) === i)) {
    const index = await page.evaluate(() => history.state.index as number)
    const before = await pages()
    const anchor = page.locator(LINKS).and(page.locator(`[href="${href}"]`)).first()
    await anchor.click()
    await settles(hash).not.toBe(from.hash)
    if ((await page.evaluate(() => history.state.index as number)) === index) {
      // Editing the open record beside its list, which has a Cancel button.
      if (!/\/edit\b/.test(href) || (await pages()) !== before) wrong.push(`${screen}: ${shape(href)} took its place`)
      await go(page, from.hash)
    } else {
      followed++
      const last = await trail(page).getByRole('listitem').last().textContent({ timeout: 3000 }).catch(() => null)
      // With its kind in front when the page it led to has the same name.
      if (last !== from.title && !last?.endsWith(`: ${from.title}`)) wrong.push(`${screen}: ${shape(href)} shows ${last}, not ${from.title}`)
      if (last === null) await page.goBack()
      else await back(page).click()
    }
    await settles(hash).toBe(from.hash)
    await anchor.waitFor()
  }
  return followed
}

describe('D82: the breadcrumb', () => {
  it.each(['desktop', 'phone'] as const)('names the page left, and leads back to it, for the links in the details of every screen (%s)', async (size) => {
    const wrong: string[] = []
    let followed = 0
    // Several at once, each in its own window.
    const left = [...SCREENS]
    await Promise.all([1, 2, 3, 4].map(async () => {
      const page = await app.open('#/', { size })
      for (let next = left.shift(); next; next = left.shift()) {
        const more = await walk(page, next[0], next[1](), wrong)
        followed += more
      }
      await page.context().close()
    }))
    expect(wrong).toEqual([])
    expect(followed).toBeGreaterThan(80)
  }, 120_000)

  it('grows with each page, and leads back one at a time or straight to any of them', async () => {
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    expect(await trail(page).count()).toBe(0)
    // Another list of the same tab, then another tab, then a record of it.
    await follow(page, 'Acme D100')
    await title(page, 'Acme D100').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await follow(page, 'Yard invoice 1042')
    await title(page, 'Yard invoice 1042').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine', 'Acme D100'])
    await page.reload()
    await settles(() => names(page)).toEqual(['Port Engine', 'Acme D100'])
    await back(page).click()
    await title(page, 'Acme D100').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await back(page).click()
    await title(page, 'Port Engine').waitFor()
    await settles(() => trail(page).count()).toBe(0)
    // The browser's own buttons agree.
    await page.goForward()
    await page.goForward()
    await settles(() => names(page)).toEqual(['Port Engine', 'Acme D100'])
    await crumb(page, 'Port Engine').click()
    await title(page, 'Port Engine').waitFor()
    expect(path(page)).toBe(`/equipment/${ids.port}`)
    await page.context().close()
  })

  it('is cleared on every tab when an entry is chosen after going to the tab', async () => {
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await follow(page, 'Acme D100')
    await title(page, 'Acme D100').waitFor()
    // The tab alone is one more page to come back from.
    await menu(page, 'People')
    await title(page, /Harbor Yard|Sam Rivera/).waitFor()
    await settles(() => names(page)).toEqual(['Port Engine', 'Acme D100'])
    await pane(page, 'People list').getByRole('link', { name: /Sam Rivera/ }).click()
    await title(page, 'Sam Rivera').waitFor()
    await settles(() => trail(page).count()).toBe(0)
    // On every tab, and on the pages before it, until another link is followed.
    for (const [tab, open] of [['Equipment', /./], ['Tasks', /./], ['Documents', 'Yard invoice 1042'], ['People', 'Sam Rivera']] as const) {
      await menu(page, tab)
      await title(page, open).waitFor()
      await settles(() => path(page)).toMatch(new RegExp(`^/${tab.toLowerCase()}/.`))
      expect(await trail(page).count()).toBe(0)
    }
    await page.reload()
    await title(page, 'Sam Rivera').waitFor()
    for (let i = 0; i < 5; i++) await page.goBack()
    await title(page, 'Acme D100').waitFor()
    expect(await trail(page).count()).toBe(0)
    // Choosing the entry that the tab opened by itself clears it too, and so does the tab when it is open already.
    for (const again of [() => pane(page, 'People list').locator('[aria-current="true"]').click(), () => menu(page, 'People')]) {
      await go(page, `#/equipment/${ids.port}`)
      await title(page, 'Port Engine').waitFor()
      await follow(page, 'Acme D100')
      await title(page, 'Acme D100').waitFor()
      await menu(page, 'People')
      await settles(async () => (await names(page)).at(-1)).toMatch(/Acme D100$/)
      await again()
      await settles(() => trail(page).count()).toBe(0)
    }
    // Within Equipment, the two lists are such tabs too.
    await go(page, `#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await settles(() => names(page)).toEqual(['Sam Rivera'])
    await page.getByRole('link', { name: 'Equipment types', exact: true }).click()
    await title(page, 'Acme D100').waitFor()
    await settles(async () => (await names(page)).at(-1)).toBe('Port Engine')
    await pane(page, 'Model list').getByRole('link', { name: /Acme D100/ }).click()
    await settles(() => trail(page).count()).toBe(0)
    await page.context().close()
  })

  it('stays while entries are chosen in a list that a link led to', async () => {
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await go(page, `#/schedules/${ids.portOil}`)
    await settles(() => names(page)).toEqual(['Port Engine'])
    await pane(page, 'Schedule list').getByRole('link', { name: /^Vessel/ }).click()
    await title(page, 'Vessel').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await back(page).click()
    await title(page, 'Port Engine').waitFor()
    // Within its own list, a link to another unit is a step, and a choice in the tree starts again.
    await menu(page, 'Equipment')
    await title(page, 'Port Engine').waitFor()
    await follow(page, /Raw Water Pump/)
    await title(page, 'Raw Water Pump').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await pane(page, 'Equipment list').getByRole('link', { name: 'Electrical' }).click()
    await title(page, 'Electrical').waitFor()
    await settles(() => trail(page).count()).toBe(0)
    await page.context().close()
  })

  it('stays right after Back, another choice and Forward', async () => {
    const page = await app.open(`#/equipment/${ids.windlass}`)
    await title(page, 'Anchor Windlass').waitFor()
    await go(page, `#/schedules/${ids.portOil}`)
    await title(page, 'Change engine oil and filter').waitFor()
    await settles(() => names(page)).toEqual(['Anchor Windlass'])
    await go(page, `#/people/${ids.sam}`)
    await title(page, 'Sam Rivera').waitFor()
    await settles(() => names(page)).toEqual(['Anchor Windlass', 'Change engine oil and filter'])
    await crumb(page, 'Anchor Windlass').click()
    await title(page, 'Anchor Windlass').waitFor()
    await pane(page, 'Equipment list').getByRole('link', { name: 'Electrical' }).click()
    await title(page, 'Electrical').waitFor()
    await page.goForward()
    await title(page, 'Change engine oil and filter').waitFor()
    expect(await trail(page).count()).toBe(0)
    await page.goForward()
    await title(page, 'Sam Rivera').waitFor()
    expect(await trail(page).count()).toBe(0)
    // In a list that a link led to, the choice takes the place of the page before it and nothing is cleared.
    await go(page, `#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await settles(() => names(page)).toEqual(['Sam Rivera'])
    await go(page, `#/documents/${ids.invoice}`)
    await settles(() => names(page)).toEqual(['Sam Rivera', 'Port Engine'])
    await page.goBack()
    await title(page, 'Port Engine').waitFor()
    await pane(page, 'Equipment list').getByRole('link', { name: 'Electrical' }).click()
    await title(page, 'Electrical').waitFor()
    await page.goForward()
    await settles(() => names(page)).toEqual(['Sam Rivera', 'Electrical'])
    await crumb(page, 'Electrical').click()
    await title(page, 'Electrical').waitFor()
    await page.context().close()
  })

  it('leaves out a form once it is saved, and asks before it drops entries', async () => {
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await go(page, `#/history/new?schedule=${ids.portOil}`)
    await title(page, 'Record past service').waitFor()
    await page.getByLabel('Service notes').fill('Changed the gasket')
    page.once('dialog', (d) => void d.dismiss())
    await back(page).click()
    await settles(() => path(page)).toBe('/history/new')
    expect(await page.getByLabel('Service notes').inputValue()).toBe('Changed the gasket')
    page.once('dialog', (d) => void d.accept())
    await crumb(page, 'Port Engine').click()
    await title(page, 'Port Engine').waitFor()

    await go(page, `#/tasks/new?for=component:${ids.port}`)
    await page.getByLabel('Title').fill('Wipe down the engine')
    await page.getByRole('button', { name: 'Add task' }).click()
    await title(page, 'Wipe down the engine').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await page.context().close()
  })

  it('holds the list it was chosen from on a phone, and folds what does not fit', async () => {
    const page = await app.open(`#/equipment/${ids.port}`, { size: 'phone' })
    await title(page, 'Port Engine').waitFor()
    await go(page, `#/schedules?component=${ids.port}`)
    await title(page, 'Schedules').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await page.getByRole('link', { name: /^Change engine oil and filter, Port Engine/ }).click()
    await title(page, 'Change engine oil and filter').waitFor()
    await settles(() => names(page)).toEqual(['', 'Schedules'])
    await go(page, `#/people/${ids.yard}`)
    await title(page, 'Harbor Yard').waitFor()
    await settles(() => names(page)).toEqual(['', 'Change engine oil and filter'])
    await expectNoSideScroll(page)
    await shot(page, 'trail-phone')
    await trail(page).getByRole('button', { name: 'Show 2 earlier pages' }).click()
    // The button is gone, so the keyboard goes on from the first page it showed.
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Port Engine')
    await settles(() => names(page)).toEqual(['Port Engine', 'Schedules', 'Change engine oil and filter'])
    await expectNoSideScroll(page)
    // Beside the record the list is in sight, so it is no place to go back to.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('[data-list-pane]').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine', 'Change engine oil and filter'])
    await page.setViewportSize({ width: 390, height: 844 })
    await settles(async () => (await names(page)).at(-1)).toBe('Change engine oil and filter')

    // Chosen after going to the tab, only its list led to it.
    await menu(page, 'Tasks')
    await title(page, 'Tasks').waitFor()
    await page.getByRole('link', { name: /Renew the vessel registration/ }).click()
    await title(page, 'Renew the vessel registration').waitFor()
    await settles(() => names(page)).toEqual(['Tasks'])
    await menu(page, 'More')
    await page.getByRole('link', { name: 'People' }).click()
    await title(page, 'People').waitFor()
    await settles(() => names(page)).toEqual([])
    // Canceled tasks are like a tab, with a link to Tasks.
    await menu(page, 'Tasks')
    await follow(page, 'Canceled tasks')
    await title(page, 'Canceled tasks').waitFor()
    expect(await trail(page).count()).toBe(0)
    await page.locator('main header [data-up]', { hasText: 'Tasks' }).waitFor()
    await page.context().close()
  })

  it('says what kind of page it is when names are alike, and uses the name of a record being edited', async () => {
    const page = await app.open(`#/schedules/${ids.portOil}`)
    await title(page, 'Change engine oil and filter').waitFor()
    await go(page, `#/history/${ids.service}`)
    await settles(() => names(page)).toEqual(['Schedule: Change engine oil and filter'])
    await go(page, `#/people/${ids.sam}`)
    await settles(() => names(page)).toEqual(['Schedule: Change engine oil and filter', 'Service: Change engine oil and filter'])
    await title(page, 'Sam Rivera').waitFor()
    await page.locator('[data-detail-pane]').getByRole('button', { name: 'Edit' }).first().click()
    await title(page, 'Edit Sam Rivera').waitFor()
    await menu(page, 'Upcoming')
    await settles(async () => (await names(page)).at(-1)).toBe('Sam Rivera')
    await page.context().close()
  })

  it('never leads back to a past service form that was saved', async () => {
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await go(page, '#/history/new')
    await choose(page, 'Kind of service', 'Other task')
    await page.getByLabel('Task done').fill('Polish the stainless')
    await pick(page, 'For', 'vessel', 'Vessel')
    await page.getByRole('button', { name: 'Record service' }).click()
    await page.getByText('Service recorded').waitFor()
    // Leaving another way adds nothing either, and the browser's Back shows what was saved.
    await menu(page, 'People')
    await title(page, /Harbor Yard|Sam Rivera/).waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await page.goBack()
    await page.getByText('Service recorded').waitFor()
    await page.reload()
    await page.getByRole('link', { name: 'Open the record' }).click()
    await title(page, 'Polish the stainless').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await page.goBack()
    await title(page, 'Port Engine').waitFor()
    await page.context().close()
  })

  it('starts again on a phone after changing the filter of the list', async () => {
    const page = await app.open(`#/equipment/${ids.port}`, { size: 'phone' })
    await title(page, 'Port Engine').waitFor()
    await go(page, `#/people/${ids.sam}`)
    await title(page, 'Sam Rivera').waitFor()
    await menu(page, 'History')
    await title(page, 'History').waitFor()
    await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
    await settles(() => page.url()).toContain('sort=recorded')
    await settles(() => names(page)).toEqual(['', 'Sam Rivera'])
    await page.locator('main a[href^="#/history/"]:not([href*="/new"])').first().click()
    await settles(() => names(page)).toEqual(['History'])
    await page.context().close()
  })

  it('stays when a choice in the list is refused to keep entries', async () => {
    const page = await app.open(`#/people/${ids.sam}`)
    await title(page, 'Sam Rivera').waitFor()
    await go(page, `#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await menu(page, 'People')
    await title(page, 'Sam Rivera').waitFor()
    await page.locator('[data-detail-pane]').getByRole('button', { name: 'Edit' }).first().click()
    await page.locator('[data-detail-pane]').getByLabel('Name').fill('Sam R')
    for (const answer of ['dismiss', 'accept'] as const) {
      page.once('dialog', (d) => void d[answer]())
      await pane(page, 'People list').getByRole('link', { name: /Harbor Yard/ }).click()
      if (answer === 'accept') await title(page, 'Harbor Yard').waitFor()
      await settles(() => names(page)).toEqual(answer === 'dismiss' ? ['Sam Rivera', 'Port Engine'] : [])
    }
    await page.context().close()
  })

  it('forgets it on a phone too, before and after the page where it was cleared', async () => {
    const page = await app.open(`#/people/${ids.sam}`, { size: 'phone' })
    await title(page, 'Sam Rivera').waitFor()
    await go(page, `#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await menu(page, 'Tasks')
    await title(page, 'Tasks').waitFor()
    await settles(() => names(page)).toEqual(['', 'Port Engine'])
    await page.getByRole('link', { name: /Renew the vessel registration/ }).click()
    await title(page, 'Renew the vessel registration').waitFor()
    await settles(() => names(page)).toEqual(['Tasks'])
    await back(page).click()
    await title(page, 'Tasks').waitFor()
    await settles(() => names(page)).toEqual([])
    await page.goBack()
    await title(page, 'Port Engine').waitFor()
    await settles(() => names(page)).toEqual([])
    await page.context().close()
  })

  it('counts Settings as a page, not as a list', async () => {
    await app.api.ok('runGeneration')
    const page = await app.open('#/settings')
    await title(page, 'Settings').waitFor()
    const [run] = (await app.api.ok('listGenerationRuns')).items
    await go(page, `#/settings/generation/${run.id}`)
    await title(page, 'Run now').waitFor()
    await settles(() => names(page)).toEqual(['Settings'])
    await menu(page, 'People')
    await settles(() => names(page)).toEqual(['Settings', 'Run now'])
    await page.context().close()
  })

  it('leads back from canceled tasks to the task that was open beside the list', async () => {
    const page = await app.open(`#/people/${ids.sam}`)
    await title(page, 'Sam Rivera').waitFor()
    await go(page, `#/tasks/${ids.belts}`)
    await page.locator('main h1').first().waitFor()
    await settles(() => page.title()).not.toBe('Task · ShipKeeper')
    const open = (await page.title()).replace(' · ShipKeeper', '')
    await title(page, open).waitFor()
    await page.getByRole('link', { name: 'Canceled tasks' }).click()
    await title(page, 'Paint the anchor locker').waitFor()
    await settles(() => names(page)).toEqual(['Sam Rivera', open])
    await back(page).click()
    await title(page, open).waitFor()
    await page.context().close()
  })

  it('stays when the open record is deleted elsewhere', async () => {
    const id = await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Lee Park' })
    const page = await app.open(`#/equipment/${ids.port}`)
    await title(page, 'Port Engine').waitFor()
    await go(page, `#/people/${id}`)
    await title(page, 'Lee Park').waitFor()
    await app.api.ok('removeRecord', { type: 'parties', id, expectedRevision: 1 })
    await title(page, 'Person').waitFor()
    await settles(() => names(page)).toEqual(['Port Engine'])
    await page.context().close()
  })

  it('goes up from a meter to its equipment, wherever it was opened from', async () => {
    for (const size of ['desktop', 'phone'] as const) {
      const page = await app.open(`#/people/${ids.sam}`, { size })
      await title(page, 'Sam Rivera').waitFor()
      await go(page, `#/equipment/meters/${ids.portMeter}`)
      await settles(() => names(page)).toEqual(['Sam Rivera'])
      await page.locator('[data-up]').click()
      await title(page, 'Port Engine').waitFor()
      expect(path(page)).toBe(`/equipment/${ids.port}`)
      await page.context().close()
    }
  })

  it('stays on a page that is gone or cannot be loaded', async () => {
    const page = await app.open(`#/people/${ids.sam}`)
    await title(page, 'Sam Rivera').waitFor()
    const gone = '00000000-0000-4000-8000-000000000000'
    for (const to of ['tasks', 'equipment', 'equipment/systems', 'equipment/locations', 'equipment/meters', 'equipment/models', 'schedules', 'schedules/models', 'schedules/recommendations', 'history', 'incidents', 'documents', 'settings/generation']) {
      await go(page, `#/${to}/${gone}`)
      await settles(() => names(page)).toEqual(['Sam Rivera'])
      await page.locator('main').getByText(/not found|no longer (exists|kept)/i).first().waitFor({ timeout: 5000 }).catch(async () => { throw new Error(`${to}: ${await page.locator('main').innerText()}`) })
      expect(await page.getByRole('heading', { level: 1 }).count()).toBe(1)
      await back(page).click()
      await title(page, 'Sam Rivera').waitFor()
    }
    await page.context().close()
  })
})
